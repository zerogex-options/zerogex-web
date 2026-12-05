import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFreePeriodReminderEmail } from '../core/mailer.ts';
import {
  awaitingFirstCharge,
  freePeriodReminderSkip,
  freePeriodsOnSubscription,
  isFreePeriodReminderDue,
  openedOnFreePeriod,
  renewalReminderCovers,
  severalFreePeriods,
  type FreePeriodReminderInput,
} from '../core/freePeriodReminder.ts';
import { isRenewalReminderDue } from '../core/renewalReminder.ts';
import { inUnpaidFreeFirstPeriod } from '../core/subscriberBucket.ts';
import { readSubscriptionCharges } from '../core/subscriptionPayments.ts';

// The notice before the first real charge after a FREE period: a plan paid up
// front whose first period a discount covered (the refer-a-friend month, a
// 100%-off promotion code), or a trial whose first bill after it a discount
// covered (the same month stacked onto the Basic monthly trial, or a 100%-off
// code typed at checkout with a trial). Stripe calls both `active` through the
// free time, so the trial reminder, which looks for `trialing`, never sees
// them, and the first real charge ($59 on Pro monthly) used to arrive a month
// after the last notice with no word. Who is due is core/freePeriodReminder.ts;
// the copy is buildFreePeriodReminderEmail; the job is
// scripts/send-trial-reminders.mts (run end to end in
// tests/freePeriodReminderJob.test.ts).

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 8, 12, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
// The job's window: the trial reminder's, around 48 hours out.
const WINDOW = { windowStartIso: iso(NOW + 36 * HOUR), windowEndIso: iso(NOW + 51 * HOUR) };

// A Pro monthly member a month into a free first period that ends in 48 hours:
// due. Each test changes one thing.
function freeMonth(overrides: Partial<FreePeriodReminderInput> = {}): FreePeriodReminderInput {
  return {
    subscriptionStatus: 'active',
    tier: 'pro',
    cancelAtPeriodEnd: false,
    pausedUntil: null,
    stripeSubscriptionId: 'sub_free',
    freeFirstPeriodSubscriptionId: 'sub_free',
    trialedOnSubscription: false,
    chargedOnSubscription: false,
    freeRenewalsOnSubscription: 0,
    cadence: 'monthly',
    periodEndIso: iso(NOW + 48 * HOUR),
    sentForSubscriptionId: null,
    remindedPeriodEnds: [],
    ...WINDOW,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Who is due
// ---------------------------------------------------------------------------

test('a monthly member whose free first period ends in the window is due', () => {
  assert.equal(freePeriodReminderSkip(freeMonth()), null);
  assert.equal(isFreePeriodReminderDue(freeMonth()), true);
  // Basic too, and a legacy tier id that maps to a paid tier.
  assert.equal(freePeriodReminderSkip(freeMonth({ tier: 'basic' })), null);
  assert.equal(freePeriodReminderSkip(freeMonth({ tier: 'starter' })), null);
});

test('only a subscription with a free billing period on it, and no money taken on it yet', () => {
  // A trial is the trial reminder's.
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'trialing' })), 'not_free_period');
  // An ordinary paid start never opened free, and no renewal on it was free.
  assert.equal(freePeriodReminderSkip(freeMonth({ freeFirstPeriodSubscriptionId: null })), 'not_free_period');
  // The free period belonged to an earlier subscription; this one is paid.
  assert.equal(freePeriodReminderSkip(freeMonth({ freeFirstPeriodSubscriptionId: 'sub_old' })), 'not_free_period');
  // The first real charge has already cleared on this subscription.
  assert.equal(freePeriodReminderSkip(freeMonth({ chargedOnSubscription: true })), 'already_charged');
  // Past due, canceled, or no subscription at all.
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'past_due' })), 'not_free_period');
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'canceled' })), 'not_free_period');
  assert.equal(freePeriodReminderSkip(freeMonth({ stripeSubscriptionId: null })), 'not_free_period');
});

test('a payment recorded on an earlier subscription does not count against this one', () => {
  // A returning member keeps the record of their previous subscription's
  // payment; it says nothing about the free one they are on now.
  const charges = readSubscriptionCharges('sub_free', {
    invoicePaidMessages: [
      'Invoice in_old paid for sub sub_old amount=5900 billing_reason=subscription_cycle period_end=1 price=price_pro',
      'Invoice in_open paid for sub sub_free amount=0 billing_reason=subscription_create period_end=2 price=price_pro',
    ],
    importedInvoices: [{ subscriptionId: 'sub_old', status: 'paid', amountPaid: 5900 }],
  });
  assert.equal(freePeriodReminderSkip(freeMonth({ chargedOnSubscription: charges.charged })), null);
});

test('a code free for several months keeps the member due through its $0 renewals', () => {
  // Three free months: the opening invoice and two renewals, all $0. The admin
  // headcount's pointer (last_paid_subscription_id) moved at the first $0
  // renewal (as it did before the webhook learned to skip one a discount
  // covered), so by its rule this member left the free period two months
  // before the first real charge, and the reminder used to drop them there.
  const records = {
    invoicePaidMessages: [
      'Invoice in_1 paid for sub sub_free amount=0 billing_reason=subscription_create period_end=1 price=price_pro',
      'Invoice in_2 paid for sub sub_free amount=0 billing_reason=subscription_cycle period_end=2 price=price_pro',
      'Invoice in_3 paid for sub sub_free amount=0 billing_reason=subscription_cycle period_end=3 price=price_pro',
    ],
    importedInvoices: [],
  };
  assert.equal(
    inUnpaidFreeFirstPeriod({
      stripeSubscriptionId: 'sub_free',
      freeFirstPeriodSubscriptionId: 'sub_free',
      lastPaidSubscriptionId: 'sub_free',
      lastPaidInvoiceAt: iso(NOW - 30 * 24 * HOUR),
    }),
    false,
    "the headcount's rule, which counts a $0 renewal as paid",
  );
  const charges = readSubscriptionCharges('sub_free', records);
  assert.deepEqual(charges, { charged: false, freeRenewals: 2 });
  const freeTime = {
    stripeSubscriptionId: 'sub_free',
    freeFirstPeriodSubscriptionId: 'sub_free',
    trialedOnSubscription: false,
    chargedOnSubscription: charges.charged,
    freeRenewalsOnSubscription: charges.freeRenewals,
  };
  assert.equal(awaitingFirstCharge(freeTime), true);
  assert.equal(severalFreePeriods(freeTime), true, 'three free months, so "free period"');
  assert.equal(
    freePeriodReminderSkip(freeMonth({ chargedOnSubscription: charges.charged, freeRenewalsOnSubscription: 2 })),
    null,
  );

  // Once the first real charge clears, never again.
  const paid = readSubscriptionCharges('sub_free', {
    ...records,
    invoicePaidMessages: [
      ...records.invoicePaidMessages,
      'Invoice in_4 paid for sub sub_free amount=5900 billing_reason=subscription_cycle period_end=4 price=price_pro',
    ],
  });
  assert.equal(freePeriodReminderSkip(freeMonth({ chargedOnSubscription: paid.charged })), 'already_charged');
});

test('awaitingFirstCharge: a free period and nothing taken since, on the subscription they are on', () => {
  const base = {
    stripeSubscriptionId: 'sub_free',
    freeFirstPeriodSubscriptionId: 'sub_free',
    trialedOnSubscription: false,
    chargedOnSubscription: false,
    freeRenewalsOnSubscription: 0,
  };
  assert.equal(awaitingFirstCharge(base), true);
  assert.equal(awaitingFirstCharge({ ...base, chargedOnSubscription: true }), false);
  assert.equal(awaitingFirstCharge({ ...base, freeFirstPeriodSubscriptionId: 'sub_old' }), false);
  assert.equal(awaitingFirstCharge({ ...base, freeFirstPeriodSubscriptionId: null }), false);
  assert.equal(awaitingFirstCharge({ ...base, stripeSubscriptionId: null }), false);
  // A trial whose first bill after it was $0, unmarked (as one is whose free
  // month began before the webhook marked them): the free renewal decides.
  const trial = { ...base, freeFirstPeriodSubscriptionId: null, freeRenewalsOnSubscription: 1 };
  assert.equal(awaitingFirstCharge(trial), true);
  assert.equal(awaitingFirstCharge({ ...trial, chargedOnSubscription: true }), false);
  assert.equal(awaitingFirstCharge({ ...trial, stripeSubscriptionId: null }), false);
});

test('a trial whose first month after it was free is reminded before the first real charge', () => {
  // The refer-a-friend month on the Basic monthly trial: the trial reminder
  // went out before the trial ended, but that bill was $0, and the first real
  // charge comes when this month ends.
  const trialFreeMonth = (overrides: Partial<FreePeriodReminderInput> = {}) =>
    freeMonth({
      tier: 'basic',
      stripeSubscriptionId: 'sub_trial',
      freeFirstPeriodSubscriptionId: null,
      freeRenewalsOnSubscription: 1,
      ...overrides,
    });
  assert.equal(freePeriodReminderSkip(trialFreeMonth()), null);
  // While still trialing it is the trial reminder's; with no $0 bill after the
  // trial, the charge at its end was the first and the trial reminder named it.
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ subscriptionStatus: 'trialing' })), 'not_free_period');
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ freeRenewalsOnSubscription: 0 })), 'not_free_period');
  // Paid since: an ordinary member.
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ chargedOnSubscription: true })), 'already_charged');
  // The same rules as any free period after that.
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ cancelAtPeriodEnd: true })), 'canceling');
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ tier: 'public' })), 'paused');
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ cadence: 'annual' })), 'renewal_reminder_covers');
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ sentForSubscriptionId: 'sub_trial' })), 'already_sent');
  assert.equal(freePeriodReminderSkip(trialFreeMonth({ periodEndIso: iso(NOW + 20 * HOUR) })), 'outside_window');
});

test('how many periods were free: the opening one if it was, and each $0 renewal; a trial is not one', () => {
  const opened = {
    stripeSubscriptionId: 'sub_free',
    freeFirstPeriodSubscriptionId: 'sub_free',
    trialedOnSubscription: false,
    chargedOnSubscription: false,
    freeRenewalsOnSubscription: 0,
  };
  assert.equal(freePeriodsOnSubscription(opened), 1);
  assert.equal(severalFreePeriods(opened), false, 'one free month: "your free month"');
  assert.equal(severalFreePeriods({ ...opened, freeRenewalsOnSubscription: 1 }), true);

  const trial = { ...opened, freeFirstPeriodSubscriptionId: null, freeRenewalsOnSubscription: 1 };
  assert.equal(freePeriodsOnSubscription(trial), 1);
  assert.equal(severalFreePeriods(trial), false, 'the referral month after a trial: "your free month"');
  assert.equal(severalFreePeriods({ ...trial, freeRenewalsOnSubscription: 3 }), true, 'a longer code after a trial');
  assert.equal(freePeriodsOnSubscription({ ...trial, freeRenewalsOnSubscription: 0 }), 0);
  assert.equal(freePeriodsOnSubscription({ ...opened, stripeSubscriptionId: null }), 0);
});

test('a trial the webhook marked once it ended into its free month counts that month once', () => {
  // The webhook marks the trial in free_first_period_subscription_id when the
  // trial ends into the referral month, so the admin headcount counts the member
  // on Free Trial. That month is the trial's first $0 renewal, counted already:
  // the marker adds no period, and the email still says "your free month".
  const marked = {
    stripeSubscriptionId: 'sub_trial',
    freeFirstPeriodSubscriptionId: 'sub_trial',
    trialedOnSubscription: true,
    chargedOnSubscription: false,
    freeRenewalsOnSubscription: 1,
  };
  assert.equal(openedOnFreePeriod(marked), false, 'it opened on its trial');
  assert.equal(freePeriodsOnSubscription(marked), 1);
  assert.equal(severalFreePeriods(marked), false, 'the referral month after a trial: "your free month"');
  assert.equal(awaitingFirstCharge(marked), true);
  assert.equal(awaitingFirstCharge({ ...marked, chargedOnSubscription: true }), false);
  assert.equal(severalFreePeriods({ ...marked, freeRenewalsOnSubscription: 3 }), true, 'a longer code after a trial');
  assert.equal(freePeriodReminderSkip(freeMonth({ tier: 'basic', ...marked })), null, 'due, as an unmarked one is');

  // The same marker on a subscription that never trialed is the period it
  // opened with, and a $0 renewal after it makes two.
  const openedFree = { ...marked, trialedOnSubscription: false };
  assert.equal(openedOnFreePeriod(openedFree), true);
  assert.equal(freePeriodsOnSubscription(openedFree), 2);
  assert.equal(severalFreePeriods(openedFree), true);
  // And a trial is no opening free period whatever the column says.
  assert.equal(openedOnFreePeriod({ ...marked, freeFirstPeriodSubscriptionId: null }), false);
  assert.equal(openedOnFreePeriod({ ...openedFree, stripeSubscriptionId: null }), false);
});

test('nothing is charged while paused or set to cancel, so no notice', () => {
  assert.equal(freePeriodReminderSkip(freeMonth({ pausedUntil: iso(NOW + 30 * 24 * HOUR) })), 'paused');
  // An open-ended pause leaves paused_until null but holds the tier at public.
  assert.equal(freePeriodReminderSkip(freeMonth({ tier: 'public' })), 'paused');
  assert.equal(freePeriodReminderSkip(freeMonth({ cancelAtPeriodEnd: true })), 'canceling');
});

test('quarterly and annual plans are left to the renewal reminder', () => {
  assert.equal(freePeriodReminderSkip(freeMonth({ cadence: 'quarterly' })), 'renewal_reminder_covers');
  assert.equal(freePeriodReminderSkip(freeMonth({ cadence: 'annual' })), 'renewal_reminder_covers');
  assert.equal(renewalReminderCovers('monthly'), false);
  // A price the app cannot place could be monthly: remind rather than risk silence.
  assert.equal(freePeriodReminderSkip(freeMonth({ cadence: null })), null);
});

test('the renewal reminder really does reach a quarterly or annual member in a free first period', () => {
  // The skip above is only safe if this holds: the renewal reminder's rule
  // looks at status, the period end and its own latch, never at whether
  // anything was paid, so a free first period on a prepaid plan gets its 7- or
  // 30-day notice of the same first charge.
  for (const [cadence, days] of [['quarterly', 7], ['annual', 30]] as const) {
    const periodEndIso = iso(NOW + days * 24 * HOUR - HOUR);
    assert.equal(freePeriodReminderSkip(freeMonth({ cadence, periodEndIso })), 'renewal_reminder_covers');
    assert.equal(
      isRenewalReminderDue({ cadence, status: 'active', cancelAtPeriodEnd: false, periodEndIso, sentForIso: null, nowMs: NOW }),
      true,
      `${cadence}: the renewal reminder is due ${days} days out`,
    );
  }
  // And it skips monthly, which is why monthly gets this reminder.
  assert.equal(
    isRenewalReminderDue({
      cadence: 'monthly',
      status: 'active',
      cancelAtPeriodEnd: false,
      periodEndIso: iso(NOW + 48 * HOUR),
      sentForIso: null,
      nowMs: NOW,
    }),
    false,
  );
});

test('once per free period: latched to the subscription it went out for', () => {
  assert.equal(freePeriodReminderSkip(freeMonth({ sentForSubscriptionId: 'sub_free' })), 'already_sent');
  // Sent for an earlier free subscription: a new one that opens free is reminded again.
  assert.equal(freePeriodReminderSkip(freeMonth({ sentForSubscriptionId: 'sub_old' })), null);
});

test('a reminder sent without the charge holds back only its own period end', () => {
  // Stripe could not confirm the charge on the last run before this period
  // end, so the job sent without the amount and set no latch.
  const periodEnd = iso(NOW + 48 * HOUR);
  assert.equal(freePeriodReminderSkip(freeMonth({ remindedPeriodEnds: [periodEnd] })), 'already_sent_for_period');
  // The same instant, written without the milliseconds.
  assert.equal(
    freePeriodReminderSkip(freeMonth({ remindedPeriodEnds: [periodEnd.replace('.000Z', 'Z')] })),
    'already_sent_for_period',
  );
  // That period end turned out free (a code 100% off for several months), so
  // the reminder before the next one, the real charge, still goes out.
  const monthBefore = iso(NOW + 48 * HOUR - 30 * 24 * HOUR);
  assert.equal(
    freePeriodReminderSkip(freeMonth({ freeRenewalsOnSubscription: 1, remindedPeriodEnds: [monthBefore] })),
    null,
  );
});

test('only when the period ends inside the window, bounds included', () => {
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: iso(NOW + 30 * HOUR) })), 'outside_window');
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: iso(NOW + 60 * HOUR) })), 'outside_window');
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: WINDOW.windowStartIso })), null);
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: WINDOW.windowEndIso })), null);
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: null })), 'outside_window');
  assert.equal(freePeriodReminderSkip(freeMonth({ periodEndIso: 'not a date' })), 'outside_window');
});

// ---------------------------------------------------------------------------
// What it says
// ---------------------------------------------------------------------------

const END_EDT = new Date(Date.UTC(2026, 8, 14, 10, 3, 14)).toISOString();
const END_EST = new Date(Date.UTC(2026, 0, 14, 10, 3, 14)).toISOString();
const CARD = { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' };

test('the subject names the free period, not a trial', () => {
  assert.equal(buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly' }).subject, 'Your free month of ZeroGEX ends in 2 days');
  assert.equal(buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'annual' }).subject, 'Your free year of ZeroGEX ends in 2 days');
  assert.equal(buildFreePeriodReminderEmail({ periodEndIso: END_EDT }).subject, 'Your free period on ZeroGEX ends in 2 days');
});

test('after several free months it speaks of the free period, not "your free month"', () => {
  const several = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD, severalPeriods: true });
  assert.equal(several.subject, 'Your free period on ZeroGEX ends in 2 days');
  assert.match(several.text, /the free period on your ZeroGEX subscription ends on September 14, 2026 at 6:03 AM EDT\./);
  assert.doesNotMatch(several.text, /free month/);
  // Everything else is the same notice: the first payment, the amount, the cancel route.
  assert.match(several.text, /Your first payment will be charged automatically then, unless you cancel before that\./);
  assert.match(several.text, /begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.match(several.text, /and you won't be charged\./);
  // Off or omitted, one free month is still named as one.
  for (const severalPeriods of [false, undefined]) {
    const one = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD, severalPeriods });
    assert.equal(one.subject, 'Your free month of ZeroGEX ends in 2 days');
  }
});

test('it names the exact time the charge runs, in ET, DST-correct, and cancel names the same instant', () => {
  const summer = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD });
  assert.match(summer.text, /the free month on your ZeroGEX subscription ends on September 14, 2026 at 6:03 AM EDT\./);
  assert.match(summer.text, /cancel anytime before September 14, 2026 at 6:03 AM EDT/);
  assert.doesNotMatch(summer.text, /September 14, 2026(?! at 6:03 AM EDT)/, 'no other date or time for the same deadline');
  assert.match(summer.html, /September 14, 2026 at 6:03 AM EDT/);

  const winter = buildFreePeriodReminderEmail({ periodEndIso: END_EST, cadence: 'monthly' });
  assert.match(winter.text, /January 14, 2026 at 5:03 AM EST/);
  assert.doesNotMatch(winter.text, /EDT/);
});

test('it names the charge: amount, card, and that it is automatic', () => {
  const { text, html } = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD });
  assert.match(text, /Your first payment will be charged automatically then, unless you cancel before that\./);
  assert.match(text, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.match(html, /<strong>\$59\.00\/month<\/strong> using your Visa card ending in <strong>4242<\/strong>/);
});

test('Link or a wallet has no card to name: the amount stays, the method is neutral', () => {
  const { text } = buildFreePeriodReminderEmail({
    periodEndIso: END_EDT,
    cadence: 'monthly',
    billing: { chargeLabel: '$39.00/month', cardBrand: null, cardLast4: null },
  });
  assert.match(text, /begin at \$39\.00\/month using the payment method on file\./);
  assert.doesNotMatch(text, /ending in/);
  // A card whose brand we cannot name still gets its last four.
  const unbranded = buildFreePeriodReminderEmail({
    periodEndIso: END_EDT,
    billing: { chargeLabel: '$39.00/month', cardBrand: null, cardLast4: '1881' },
  });
  assert.match(unbranded.text, /using the payment method ending in 1881\./);
});

test('without Stripe it names no figure rather than guess one', () => {
  const { text, html } = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly' });
  assert.match(text, /charged at your plan's current rate to the payment method on file/);
  assert.doesNotMatch(text, /\$/);
  assert.doesNotMatch(html, /\$\d/);
});

test('it says there is nothing to do to keep it, and how to cancel from the Account page', () => {
  const { text, html } = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD });
  assert.match(text, /there's nothing you need to do/);
  assert.match(text, /with the Cancel subscription link on your account page \(https?:\/\/[^)]+\/account\) and you won't be charged\./);
  assert.match(html, /<strong>Cancel subscription<\/strong> link on your <a href="https?:\/\/[^"]+\/account"/);
  assert.match(html, />Manage subscription<\/a>/);
});

test('what the bank will see, and the debit-card note, as in the trial reminder', () => {
  const { text } = buildFreePeriodReminderEmail({
    periodEndIso: END_EDT,
    cadence: 'monthly',
    billing: { ...CARD, statementDescriptor: 'ZEROGEX', cardFunding: 'debit' },
  });
  assert.match(text, /On your statement it will read ZEROGEX\./);
  assert.match(text, /your card on file is a debit card, so the funds need to be available on the day the charge runs/);
});

test('the money-back guarantee is stated only for a subscription sold under it, dated from this charge', () => {
  const covered = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD, moneyBack: true });
  assert.match(covered.text, /your first payment is covered by our 7-day money-back guarantee/);
  assert.match(covered.text, /request a full refund from your account page \(https?:\/\/[^)]+\/account\) within 7 days of the charge\./);
  assert.match(covered.text, /limited to one refund per customer/);
  assert.match(covered.html, /<strong>7-day money-back guarantee<\/strong>/);

  for (const moneyBack of [false, undefined]) {
    const plain = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing: CARD, moneyBack });
    assert.doesNotMatch(plain.text, /money-back|refund/i);
    assert.doesNotMatch(plain.html, /money-back|refund/i);
  }
});

test('it never calls the free period a trial, and carries no discount', () => {
  for (const moneyBack of [true, false]) {
    for (const billing of [CARD, null]) {
      const { subject, text, html } = buildFreePeriodReminderEmail({ periodEndIso: END_EDT, cadence: 'monthly', billing, moneyBack });
      for (const part of [subject, text, html]) {
        assert.doesNotMatch(part, /trial/i);
        assert.doesNotMatch(part, /discount|% off|coupon|\/convert/i);
      }
    }
  }
});
