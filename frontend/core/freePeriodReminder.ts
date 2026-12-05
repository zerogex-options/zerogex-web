// Who gets the reminder before the first real charge after a FREE first period.
//
// A plan paid up front whose first period a discount covered opens on a $0
// invoice with no trial: the refer-a-friend first month free, or a 100%-off
// promotion code typed on Stripe's checkout page. Stripe calls that
// subscription `active` from the start, so the trial reminder (which selects
// subscription_status = 'trialing') never sees it, and the first real charge
// (say $59 for Pro monthly) arrives a period after a $0 signup with no notice.
// This decides who gets that notice. The email is the trial reminder's kind
// (core/mailer.ts buildFreePeriodReminderEmail), sent in the same window by the
// same job (scripts/send-trial-reminders.mts).
//
// Due when ALL of these hold:
//   - The member is inside an unpaid free first period: the same rule the admin
//     headcount uses (inUnpaidFreeFirstPeriod in core/subscriberBucket.ts).
//     users.free_first_period_subscription_id names the subscription they are
//     on, and nothing has cleared on it yet.
//   - It will actually be charged when the period ends: status `active`, not
//     paused, not scheduled to cancel. Stripe leaves a paused subscription
//     `active`; the webhook records the pause in users.paused_until (null for an
//     open-ended pause) and holds the tier at 'public' either way, so a missing
//     paid tier counts as paused too.
//   - The plan is not one the renewal reminder already covers. A quarterly or
//     annual plan's first charge after a free period is also its first renewal,
//     and core/renewalReminder.ts sends notice for those 7 or 30 days ahead,
//     with the exact amount and the cancel route, whatever was paid before. A
//     second notice of the same charge 48 hours out is not needed. A monthly
//     plan, which the renewal reminder skips by design, gets this one, and so
//     does a price we cannot place on a plan (it may be either).
//   - Not already sent for THIS subscription (users.free_period_reminder_sent_for
//     holds the subscription id it went out for). A subscription has one first
//     period, so this is once per free period; a member who comes back later on
//     a new subscription that opens free is reminded again.
//   - The period end, when the first real charge is attempted, falls inside the
//     send window: the trial reminder's window, passed in by the job.
//
// Pure (no I/O): tests/freePeriodReminder.test.ts.

import type { BillingCadence } from './billingPlans.ts';
import { RENEWAL_REMINDER_LEAD_DAYS } from './renewalReminder.ts';
import { inUnpaidFreeFirstPeriod, normalizeBucketTier } from './subscriberBucket.ts';

export type FreePeriodReminderInput = {
  subscriptionStatus: string | null;
  // users.tier: 'basic' / 'pro' (or a legacy id) while the member has access.
  tier: string | null;
  cancelAtPeriodEnd: boolean;
  // users.paused_until: set while collection is paused.
  pausedUntil: string | null;
  // The subscription the member is on, and the pointers that say whether it
  // opened free and whether anything has cleared on it since (see
  // SubscriberBucketInput in core/subscriberBucket.ts).
  stripeSubscriptionId: string | null;
  lastPaidSubscriptionId: string | null;
  lastPaidInvoiceAt: string | null;
  freeFirstPeriodSubscriptionId: string | null;
  // The plan's billing period, from its price id (core/stripe.ts priceIdToSku,
  // the same lookup the renewal reminder uses). Null when the price is not one
  // we can place.
  cadence: BillingCadence | null;
  // users.current_period_end: when the free period ends and the first real
  // charge is attempted.
  periodEndIso: string | null;
  // users.free_period_reminder_sent_for.
  sentForSubscriptionId: string | null;
  // The send window, inclusive at both ends.
  windowStartIso: string;
  windowEndIso: string;
};

export type FreePeriodReminderSkip =
  | 'not_free_period'
  | 'paused'
  | 'canceling'
  | 'renewal_reminder_covers'
  | 'already_sent'
  | 'outside_window';

// What each skip means, for the job's dry-run listing.
export const FREE_PERIOD_REMINDER_SKIP_LABELS: Record<FreePeriodReminderSkip, string> = {
  not_free_period: 'not in an unpaid free first period',
  paused: 'paused, so nothing is charged when the period ends',
  canceling: 'scheduled to cancel, so nothing is charged',
  renewal_reminder_covers: 'quarterly or annual: the renewal reminder gives notice 7 or 30 days ahead',
  already_sent: 'already reminded for this subscription',
  outside_window: 'the period does not end inside this window',
};

// True for a plan whose next charge the renewal reminder already announces
// (core/renewalReminder.ts): quarterly and annual.
export function renewalReminderCovers(cadence: BillingCadence | null): boolean {
  return cadence != null && RENEWAL_REMINDER_LEAD_DAYS[cadence] != null;
}

// Why this member gets no reminder now, or null when one is due. The order is
// the order a reader would ask in: is this a free period at all, will anything
// be charged, does another email cover it, has this one gone out, is it time.
export function freePeriodReminderSkip(input: FreePeriodReminderInput): FreePeriodReminderSkip | null {
  if (input.subscriptionStatus !== 'active') return 'not_free_period';
  if (!input.stripeSubscriptionId) return 'not_free_period';
  if (!inUnpaidFreeFirstPeriod(input)) return 'not_free_period';

  const tier = normalizeBucketTier(input.tier);
  if (input.pausedUntil != null || (tier !== 'basic' && tier !== 'pro')) return 'paused';
  if (input.cancelAtPeriodEnd) return 'canceling';
  if (renewalReminderCovers(input.cadence)) return 'renewal_reminder_covers';
  if (input.sentForSubscriptionId === input.stripeSubscriptionId) return 'already_sent';

  if (!input.periodEndIso) return 'outside_window';
  const periodEndMs = Date.parse(input.periodEndIso);
  const startMs = Date.parse(input.windowStartIso);
  const endMs = Date.parse(input.windowEndIso);
  if (![periodEndMs, startMs, endMs].every(Number.isFinite)) return 'outside_window';
  if (periodEndMs < startMs || periodEndMs > endMs) return 'outside_window';
  return null;
}

export function isFreePeriodReminderDue(input: FreePeriodReminderInput): boolean {
  return freePeriodReminderSkip(input) === null;
}
