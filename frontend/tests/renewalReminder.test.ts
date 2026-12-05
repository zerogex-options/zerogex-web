import test from 'node:test';
import assert from 'node:assert/strict';

// Renewal reminders for prepaid (quarterly / annual) plans — core/renewalReminder.ts.

import { isRenewalReminderDue, RENEWAL_REMINDER_LEAD_DAYS } from '../core/renewalReminder.ts';
import { buildFreePeriodReminderEmail, buildRenewalReminderEmail } from '../core/mailer.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

function input(over: Partial<Parameters<typeof isRenewalReminderDue>[0]> = {}) {
  return {
    cadence: 'annual' as const,
    status: 'active',
    cancelAtPeriodEnd: false,
    periodEndIso: iso(NOW + 20 * DAY),
    sentForIso: null,
    nowMs: NOW,
    ...over,
  };
}

test('lead times: 30 days for annual, 7 for quarterly, none for monthly', () => {
  assert.deepEqual(RENEWAL_REMINDER_LEAD_DAYS, { monthly: null, quarterly: 7, annual: 30 });
});

test('an annual plan inside its 30-day window is due; outside it is not', () => {
  assert.equal(isRenewalReminderDue(input({ periodEndIso: iso(NOW + 30 * DAY) })), true);
  assert.equal(isRenewalReminderDue(input({ periodEndIso: iso(NOW + 30 * DAY + 1) })), false);
  assert.equal(isRenewalReminderDue(input({ periodEndIso: iso(NOW + 1) })), true);
  // Already past: the renewal has happened (or is happening) — too late to remind.
  assert.equal(isRenewalReminderDue(input({ periodEndIso: iso(NOW - 1) })), false);
});

test('a quarterly plan is reminded a week out', () => {
  assert.equal(isRenewalReminderDue(input({ cadence: 'quarterly', periodEndIso: iso(NOW + 7 * DAY) })), true);
  assert.equal(isRenewalReminderDue(input({ cadence: 'quarterly', periodEndIso: iso(NOW + 8 * DAY) })), false);
});

test('monthly plans are never reminded', () => {
  assert.equal(isRenewalReminderDue(input({ cadence: 'monthly', periodEndIso: iso(NOW + DAY) })), false);
});

test('exactly once per renewal: the latch holds for this period and re-arms for the next', () => {
  const periodEndIso = iso(NOW + 10 * DAY);
  assert.equal(isRenewalReminderDue(input({ periodEndIso, sentForIso: periodEndIso })), false);
  assert.equal(isRenewalReminderDue(input({ periodEndIso, sentForIso: iso(NOW - 355 * DAY) })), true);
});

test('only live subscriptions that will actually renew', () => {
  assert.equal(isRenewalReminderDue(input({ cancelAtPeriodEnd: true })), false);
  for (const status of ['trialing', 'past_due', 'canceled', null]) {
    assert.equal(isRenewalReminderDue(input({ status })), false, String(status));
  }
  assert.equal(isRenewalReminderDue(input({ cadence: null })), false);
  assert.equal(isRenewalReminderDue(input({ periodEndIso: null })), false);
  assert.equal(isRenewalReminderDue(input({ periodEndIso: 'not a date' })), false);
});

// ---------------------------------------------------------------------------
// What it says. A quarterly or annual plan whose first period a 100%-off code
// made free gets this email before its first real charge (the 48h reminder in
// send-trial-reminders.mts leaves these plans to it), so for those members it
// must not talk about a renewal of a period they paid for: they paid nothing.
// ---------------------------------------------------------------------------

const RENEWS = '2026-10-14T16:00:00.000Z';
const paidRenewal = { planLabel: 'Pro (annual)', renewalIso: RENEWS, amountFormatted: '$299.00' };
const freeYear = (moneyBack: boolean, amountFormatted: string | null = '$299.00') => ({
  ...paidRenewal,
  amountFormatted,
  freeFirstPeriod: { cadence: 'annual' as const, moneyBack },
});

test('an ordinary renewal keeps its renewal wording', () => {
  const { subject, text } = buildRenewalReminderEmail(paidRenewal);
  assert.equal(subject, 'Your ZeroGEX Pro (annual) plan renews on October 14, 2026');
  assert.match(text, /subscription renews automatically on October 14, 2026 at 12:00 PM EDT, and \$299\.00 will be charged/);
  assert.match(text, /you keep access until the end of the period you've already paid for\./);
  assert.doesNotMatch(text, /money-back|refund/i);
  // freeFirstPeriod null or absent: the same email.
  assert.deepEqual(buildRenewalReminderEmail({ ...paidRenewal, freeFirstPeriod: null }), buildRenewalReminderEmail(paidRenewal));
});

test('after a free first year it is the first payment, not a renewal', () => {
  const { subject, text, html } = buildRenewalReminderEmail(freeYear(false));
  assert.equal(subject, 'Your free year of ZeroGEX ends on October 14, 2026');
  assert.match(
    text,
    /The free year on your ZeroGEX Pro \(annual\) subscription ends on October 14, 2026 at 12:00 PM EDT\. Your first payment, \$299\.00, will be charged automatically then to your payment method on file\./,
  );
  for (const part of [subject, text, html]) {
    assert.doesNotMatch(part, /renew/i);
    assert.doesNotMatch(part, /already paid/i);
  }
});

test('after a free first period, canceling in time means no charge, and access lasts the free period', () => {
  const { text, html } = buildRenewalReminderEmail(freeYear(false));
  assert.match(text, /Cancel subscription link on your account page \(https?:\/\/[^)]+\/account\) any time before then and you won't be charged;/);
  assert.match(text, /If you cancel, you keep access until your free year ends\./);
  assert.match(html, /<strong>Cancel subscription<\/strong> link on your <a href="https?:\/\/[^"]+\/account"/);
  assert.match(text, /there's nothing to do/);
});

test('a free first quarter is named as one', () => {
  const { subject, text } = buildRenewalReminderEmail({
    planLabel: 'Pro (quarterly)',
    renewalIso: '2027-01-14T15:00:00.000Z',
    amountFormatted: '$115.00',
    freeFirstPeriod: { cadence: 'quarterly', moneyBack: false },
  });
  assert.equal(subject, 'Your free quarter of ZeroGEX ends on January 14, 2027');
  assert.match(text, /The free quarter on your ZeroGEX Pro \(quarterly\) subscription ends on January 14, 2027 at 10:00 AM EST\./);
  assert.match(text, /you keep access until your free quarter ends\./);
});

test('after several free quarters it speaks of the free period', () => {
  // A code 100% off for six months on a quarterly plan: two free quarters, and
  // the first real charge at the end of the second.
  const { subject, text, html } = buildRenewalReminderEmail({
    planLabel: 'Pro (quarterly)',
    renewalIso: '2027-01-14T15:00:00.000Z',
    amountFormatted: '$115.00',
    freeFirstPeriod: { cadence: 'quarterly', moneyBack: false, severalPeriods: true },
  });
  assert.equal(subject, 'Your free period of ZeroGEX ends on January 14, 2027');
  assert.match(
    text,
    /The free period on your ZeroGEX Pro \(quarterly\) subscription ends on January 14, 2027 at 10:00 AM EST\. Your first payment, \$115\.00, will be charged automatically then/,
  );
  assert.match(text, /If you cancel, you keep access until your free period ends\./);
  for (const part of [subject, text, html]) {
    assert.doesNotMatch(part, /free quarter|renew|already paid/i);
  }
  // Off or omitted, one free quarter is still named as one.
  assert.equal(
    buildRenewalReminderEmail({
      planLabel: 'Pro (quarterly)',
      renewalIso: '2027-01-14T15:00:00.000Z',
      amountFormatted: '$115.00',
      freeFirstPeriod: { cadence: 'quarterly', moneyBack: false, severalPeriods: false },
    }).subject,
    'Your free quarter of ZeroGEX ends on January 14, 2027',
  );
});

test('after a free first period with no amount from Stripe, it names no figure', () => {
  const { text } = buildRenewalReminderEmail(freeYear(false, null));
  assert.match(text, /Your first payment will be charged automatically then, at your plan's current rate, to your payment method on file\./);
  assert.doesNotMatch(text, /\$\d/);
});

test('the money-back guarantee is stated only when sold under it, in the same words as the 48h reminder', () => {
  const covered = buildRenewalReminderEmail(freeYear(true));
  assert.match(covered.text, /your first payment is covered by our 7-day money-back guarantee: request a full refund from your account page \(https?:\/\/[^)]+\/account\) within 7 days of the charge\./);
  assert.match(covered.html, /<strong>7-day money-back guarantee<\/strong>/);

  // One set of terms: the paragraph is the 48h free-period reminder's, verbatim.
  const paragraph = (text: string) => text.split('\n').find((line) => line.includes('money-back guarantee'));
  const fortyEightHour = buildFreePeriodReminderEmail({ periodEndIso: RENEWS, cadence: 'monthly', moneyBack: true });
  assert.ok(paragraph(covered.text));
  assert.equal(paragraph(covered.text), paragraph(fortyEightHour.text));

  const uncovered = buildRenewalReminderEmail(freeYear(false));
  assert.doesNotMatch(uncovered.text, /money-back|refund/i);
  assert.doesNotMatch(uncovered.html, /money-back|refund/i);
});
