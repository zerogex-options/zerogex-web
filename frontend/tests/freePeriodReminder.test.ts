import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFreePeriodReminderEmail } from '../core/mailer.ts';
import {
  freePeriodReminderSkip,
  isFreePeriodReminderDue,
  renewalReminderCovers,
  type FreePeriodReminderInput,
} from '../core/freePeriodReminder.ts';
import { isRenewalReminderDue } from '../core/renewalReminder.ts';

// The notice before the first real charge after a FREE first period: a plan
// paid up front whose first period a discount covered (the refer-a-friend
// month, a 100%-off promotion code). Stripe calls that subscription `active`
// from day one, so the trial reminder, which looks for `trialing`, never sees
// it, and the first real charge ($59 on Pro monthly) used to arrive a month
// after a $0 signup with no word. Who is due is core/freePeriodReminder.ts; the
// copy is buildFreePeriodReminderEmail; the job is scripts/send-trial-reminders.mts
// (run end to end in tests/freePeriodReminderJob.test.ts).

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
    lastPaidSubscriptionId: null,
    lastPaidInvoiceAt: null,
    freeFirstPeriodSubscriptionId: 'sub_free',
    cadence: 'monthly',
    periodEndIso: iso(NOW + 48 * HOUR),
    sentForSubscriptionId: null,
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

test('only a free first period with nothing paid on it yet', () => {
  // A trial is the trial reminder's.
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'trialing' })), 'not_free_period');
  // An ordinary paid start never opened free.
  assert.equal(freePeriodReminderSkip(freeMonth({ freeFirstPeriodSubscriptionId: null })), 'not_free_period');
  // The free period belonged to an earlier subscription; this one is paid.
  assert.equal(freePeriodReminderSkip(freeMonth({ freeFirstPeriodSubscriptionId: 'sub_old' })), 'not_free_period');
  // The first real charge has already cleared on this subscription.
  assert.equal(
    freePeriodReminderSkip(freeMonth({ lastPaidSubscriptionId: 'sub_free', lastPaidInvoiceAt: iso(NOW - HOUR) })),
    'not_free_period',
  );
  // Past due, canceled, or no subscription at all.
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'past_due' })), 'not_free_period');
  assert.equal(freePeriodReminderSkip(freeMonth({ subscriptionStatus: 'canceled' })), 'not_free_period');
  assert.equal(freePeriodReminderSkip(freeMonth({ stripeSubscriptionId: null })), 'not_free_period');
});

test('a payment recorded on an earlier subscription does not count against this one', () => {
  // A returning member keeps the record of their previous subscription's
  // payment; it says nothing about the free one they are on now.
  assert.equal(
    freePeriodReminderSkip(freeMonth({ lastPaidSubscriptionId: 'sub_old', lastPaidInvoiceAt: iso(NOW - 90 * 24 * HOUR) })),
    null,
  );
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
