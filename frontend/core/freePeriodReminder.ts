// Who gets the reminder before the first real charge after a FREE period.
//
// Two ways a member reaches a first real charge with no notice before it:
//   - A plan paid up front whose first period a discount covered opens on a $0
//     invoice with no trial: the refer-a-friend first month free, or a 100%-off
//     promotion code typed on Stripe's checkout page. Stripe calls that
//     subscription `active` from the start, so the trial reminder (which
//     selects subscription_status = 'trialing') never sees it, and the first
//     real charge (say $59 for Pro monthly) arrives a period after a $0 signup.
//   - A trial whose first bill after the trial a discount covered: the
//     refer-a-friend first month free stacked onto the Basic monthly trial, or
//     a 100%-off promotion code typed at checkout with a trial. The trial
//     reminder goes out before the trial ends, but nothing is charged then; the
//     first real charge comes a month later (several, on a longer code).
// This decides who gets that notice. The email is the trial reminder's kind
// (core/mailer.ts buildFreePeriodReminderEmail), sent in the same window by the
// same job (scripts/send-trial-reminders.mts).
//
// Due when ALL of these hold:
//   - The member's next real charge is their first payment on this subscription
//     (awaitingFirstCharge below): a billing period on it was free, the first
//     one (users.free_first_period_subscription_id names the subscription, and
//     it did not begin with a trial) or a later one (a paid $0 renewal, which on
//     a trial is the period right after it, or the $0 plan-change bill that ends
//     a trial when the member switches plans early in it), and no invoice on it
//     has taken money since. The webhook marks a trial in that column too once
//     it ends into a free period, for the admin headcount; that period is the
//     trial's first $0 bill after it (its first renewal, or the plan change
//     that ended it early), so it is counted once, among the renewals
//     (freePeriodsOnSubscription below). What has taken money, and which bills
//     were free, is read from the payment records (readSubscriptionCharges in
//     core/subscriptionPayments.ts), not from users.last_paid_subscription_id,
//     the admin headcount's pointer
//     (inUnpaidFreeFirstPeriod in core/subscriberBucket.ts): it moves for a $0
//     renewal account credit paid, and before the webhook learned to skip them
//     it moved for one a discount covered too, with the member's first real
//     charge still to come. So a member on a longer free code stays here,
//     period after period, until the charge is real; the job checks Stripe's
//     next invoice before sending and skips one that is $0.
//   - It will actually be charged when the period ends: status `active`, not
//     paused, not scheduled to cancel. Stripe leaves a paused subscription
//     `active`; the webhook records the pause in users.paused_until (null for an
//     open-ended pause) and holds the tier at 'public' either way, so a missing
//     paid tier counts as paused too.
//   - The plan is not one the renewal reminder already covers. A quarterly or
//     annual plan's first charge after a free period is also a renewal, and
//     core/renewalReminder.ts sends notice for those 7 or 30 days ahead,
//     with the exact amount and the cancel route, whatever was paid before. A
//     second notice of the same charge 48 hours out is not needed. A monthly
//     plan, which the renewal reminder skips by design, gets this one, and so
//     does a price we cannot place on a plan (it may be either).
//   - Not already sent for THIS subscription (users.free_period_reminder_sent_for
//     holds the subscription id it went out for). A subscription has one first
//     payment, so this is once per free period however many billing periods it
//     lasts; a member who comes back later on a new subscription that opens free
//     is reminded again. A reminder the job had to send without Stripe
//     confirming the charge sets no latch: the period end it announced may turn
//     out free (a code 100% off for several months), and the reminder before
//     the real charge must still go out. That one is kept to once per period
//     end instead (remindedPeriodEnds).
//   - The period end, when the first real charge is attempted, falls inside the
//     send window: the trial reminder's window, passed in by the job.
//
// Pure (no I/O): tests/freePeriodReminder.test.ts.

import type { BillingCadence } from './billingPlans.ts';
import { RENEWAL_REMINDER_LEAD_DAYS } from './renewalReminder.ts';
import { normalizeBucketTier } from './subscriberBucket.ts';

export type FreePeriodReminderInput = {
  subscriptionStatus: string | null;
  // users.tier: 'basic' / 'pro' (or a legacy id) while the member has access.
  tier: string | null;
  cancelAtPeriodEnd: boolean;
  // users.paused_until: set while collection is paused.
  pausedUntil: string | null;
  // The subscription the member is on, whether its first billing period was
  // free (users.free_first_period_subscription_id), and whether it began with a
  // trial (the sync stream saw it `trialing`: subscriptionsSeenTrialing in
  // core/subscriptionPayments.ts). On a subscription that trialed, that first
  // billing period is the one after the trial, already among its free renewals.
  stripeSubscriptionId: string | null;
  freeFirstPeriodSubscriptionId: string | null;
  trialedOnSubscription: boolean;
  // Whether a paid invoice on that subscription has taken money, more than $0,
  // and how many of its renewals were free: readSubscriptionCharges(...)
  // .charged and .freeRenewals in core/subscriptionPayments.ts.
  chargedOnSubscription: boolean;
  freeRenewalsOnSubscription: number;
  // The plan's billing period, from its price id (core/stripe.ts priceIdToSku,
  // the same lookup the renewal reminder uses). Null when the price is not one
  // we can place.
  cadence: BillingCadence | null;
  // users.current_period_end: when this period ends and the next charge is
  // attempted (the first real one, unless Stripe's next invoice is $0 too).
  periodEndIso: string | null;
  // users.free_period_reminder_sent_for.
  sentForSubscriptionId: string | null;
  // The period ends a reminder has already gone out for on this subscription:
  // the job's own free_period_reminder_email_sent audit rows. Only one sent
  // without the latch changes anything (the latch rules out the rest): when
  // Stripe cannot confirm the charge on the last run before a period end, the
  // job sends without the amount and sets no latch, and this keeps that to one
  // email per period end.
  remindedPeriodEnds: readonly string[];
  // The send window, inclusive at both ends.
  windowStartIso: string;
  windowEndIso: string;
};

export type FreePeriodReminderSkip =
  | 'not_free_period'
  | 'already_charged'
  | 'paused'
  | 'canceling'
  | 'renewal_reminder_covers'
  | 'already_sent'
  | 'already_sent_for_period'
  | 'outside_window';

// What each skip means, for the job's dry-run listing.
export const FREE_PERIOD_REMINDER_SKIP_LABELS: Record<FreePeriodReminderSkip, string> = {
  not_free_period: 'no billing period on this subscription has been free',
  already_charged: 'already charged on this subscription, so the next charge is not their first',
  paused: 'paused, so nothing is charged when the period ends',
  canceling: 'scheduled to cancel, so nothing is charged',
  renewal_reminder_covers: 'quarterly or annual: the renewal reminder gives notice 7 or 30 days ahead',
  already_sent: 'already reminded for this subscription',
  already_sent_for_period:
    'already reminded before this period end, without the amount, since Stripe could not confirm the charge',
  outside_window: 'the period does not end inside this window',
};

// True for a plan whose next charge the renewal reminder already announces
// (core/renewalReminder.ts): quarterly and annual.
export function renewalReminderCovers(cadence: BillingCadence | null): boolean {
  return cadence != null && RENEWAL_REMINDER_LEAD_DAYS[cadence] != null;
}

type SubscriptionFreeTime = {
  stripeSubscriptionId: string | null;
  freeFirstPeriodSubscriptionId: string | null;
  trialedOnSubscription: boolean;
  chargedOnSubscription: boolean;
  freeRenewalsOnSubscription: number;
};

// Whether the subscription OPENED on a free billing period: its first period was
// free (users.free_first_period_subscription_id names it) and it did not begin
// with a trial. The webhook marks a trial too once it ends into a free period
// (startsFreePeriodBeforeFirstPayment in core/subscriptionPayments.ts); that
// subscription opened on its trial.
export function openedOnFreePeriod(
  input: Pick<SubscriptionFreeTime, 'stripeSubscriptionId' | 'freeFirstPeriodSubscriptionId' | 'trialedOnSubscription'>,
): boolean {
  if (!input.stripeSubscriptionId) return false;
  if (input.freeFirstPeriodSubscriptionId !== input.stripeSubscriptionId) return false;
  return !input.trialedOnSubscription;
}

// How many billing periods on the subscription have been free: the one it
// opened with, if that was free, and every $0 renewal since. A trial is not
// counted: it is the trial reminder's to announce. Nor is the marker on a
// subscription that trialed: the free period it marks is the trial's first $0
// bill after it (a renewal, or the plan change that ended it early), counted
// among the renewals already.
export function freePeriodsOnSubscription(input: SubscriptionFreeTime): number {
  if (!input.stripeSubscriptionId) return 0;
  return (openedOnFreePeriod(input) ? 1 : 0) + Math.max(0, input.freeRenewalsOnSubscription);
}

// Whether the member's next real charge is their first payment on the
// subscription they are on: at least one billing period on it was free, and
// nothing on it has taken money since, however many $0 renewals it has had.
// The renewal reminder asks the same question to word a quarterly or annual
// plan's first charge (scripts/send-renewal-reminders.mts).
export function awaitingFirstCharge(input: SubscriptionFreeTime): boolean {
  if (input.chargedOnSubscription) return false;
  return freePeriodsOnSubscription(input) > 0;
}

// Whether more than one billing period has been free, so the email speaks of
// the free period rather than naming one ("your free month") and undercounting
// it.
export function severalFreePeriods(input: SubscriptionFreeTime): boolean {
  return freePeriodsOnSubscription(input) > 1;
}

// Why this member gets no reminder now, or null when one is due. The order is
// the order a reader would ask in: is this a free period at all, will anything
// be charged, does another email cover it, has this one gone out, is it time.
export function freePeriodReminderSkip(input: FreePeriodReminderInput): FreePeriodReminderSkip | null {
  if (input.subscriptionStatus !== 'active') return 'not_free_period';
  if (freePeriodsOnSubscription(input) === 0) return 'not_free_period';
  if (input.chargedOnSubscription) return 'already_charged';

  const tier = normalizeBucketTier(input.tier);
  if (input.pausedUntil != null || (tier !== 'basic' && tier !== 'pro')) return 'paused';
  if (input.cancelAtPeriodEnd) return 'canceling';
  if (renewalReminderCovers(input.cadence)) return 'renewal_reminder_covers';
  if (input.sentForSubscriptionId === input.stripeSubscriptionId) return 'already_sent';

  if (!input.periodEndIso) return 'outside_window';
  const periodEndMs = Date.parse(input.periodEndIso);
  if (Number.isFinite(periodEndMs) && input.remindedPeriodEnds.some((iso) => Date.parse(iso) === periodEndMs)) {
    return 'already_sent_for_period';
  }
  const startMs = Date.parse(input.windowStartIso);
  const endMs = Date.parse(input.windowEndIso);
  if (![periodEndMs, startMs, endMs].every(Number.isFinite)) return 'outside_window';
  if (periodEndMs < startMs || periodEndMs > endMs) return 'outside_window';
  return null;
}

export function isFreePeriodReminderDue(input: FreePeriodReminderInput): boolean {
  return freePeriodReminderSkip(input) === null;
}
