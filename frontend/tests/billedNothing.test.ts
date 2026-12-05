import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  billedNothing,
  invoiceRowBilledNothing,
  isSubscriptionPaymentEvidence,
} from '../core/subscriptionPayments.ts';
import {
  buildSubscriberLedger,
  summarizeLedger,
  type LedgerPaymentEvent,
  type LedgerSyncEvent,
} from '../core/subscriberBucket.ts';

// A bill that came to nothing is not a payment. A promotion code that is 100%
// off for several months makes Stripe settle every renewal inside those months
// at $0, and the webhook used to book the first of them as the member's first
// payment: a purchase reported to the ad platform and the funnel, the member
// moved onto Full Subscriber, and `make diagnose-user` saying money had been
// collected. A bill paid from account credit (a banked referral month) is the
// exception that still counts: the month was bought, just not with the card.

// The DB-backed checks below need their own database; core/db.ts reads
// AUTH_DB_PATH when it loads, so the modules that open it are imported after.
const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-billed-nothing-')), 'auth.db');
process.env.AUTH_DB_PATH = dbPath;
const { getDb } = await import('../core/db.ts');
const { readSubscriptionPayments } = await import('../core/subscriberLedgerSource.ts');
const { findUserByCustomerId } = await import('../core/billingUser.ts');

// The stripe_invoice_paid message as the webhook writes it now (with total=),
// and as it wrote it before (without).
const invoicePaid = (over: {
  id?: string;
  sub?: string;
  amount: number;
  total?: number | 'unknown' | null;
  reason?: string;
}) =>
  `Invoice ${over.id ?? 'in_1'} paid for sub ${over.sub ?? 'sub_1'}` +
  ` amount=${over.amount}` +
  ` billing_reason=${over.reason ?? 'subscription_cycle'}` +
  ' period_end=1792064603 price=price_pro' +
  (over.total === null || over.total === undefined ? '' : ` total=${over.total}`);

// ── The rule ───────────────────────────────────────────────────────────────

test('a renewal a 100%-off code covered in full billed nothing', () => {
  assert.equal(billedNothing({ amountPaid: 0, total: 0 }), true);
});

test('a bill paid from account credit billed something: credit comes off after the total', () => {
  // A banked referral month: the total is the plan price, the credit pays it.
  assert.equal(billedNothing({ amountPaid: 0, total: 5900 }), false);
});

test('a bill that took money billed something', () => {
  assert.equal(billedNothing({ amountPaid: 5900, total: 5900 }), false);
  // A balance owed from before can make a $0 total collect money; it did.
  assert.equal(billedNothing({ amountPaid: 1900, total: 0 }), false);
});

test('a plan change that prorates below zero billed nothing', () => {
  assert.equal(billedNothing({ amountPaid: 0, total: -1200 }), true);
});

test('a missing total or amount reads as billed something, as every invoice did before', () => {
  assert.equal(billedNothing({ amountPaid: 0, total: null }), false);
  assert.equal(billedNothing({ amountPaid: 0, total: undefined }), false);
  assert.equal(billedNothing({ amountPaid: null, total: 0 }), false);
  assert.equal(billedNothing({ amountPaid: undefined, total: 0 }), false);
});

// ── The audit row ──────────────────────────────────────────────────────────

test('a recorded invoice row says it billed nothing only when it carries a $0 total', () => {
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 0, total: 0 })), true);
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 0, total: -500 })), true);
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 0, total: 5900 })), false, 'paid from credit');
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 5900, total: 5900 })), false, 'a real charge');
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 0, total: 'unknown' })), false);
});

test('a row written before the total was recorded is left as it was counted', () => {
  // History is not guessed at: without a total, a $0 renewal cannot be told
  // from one paid with account credit, so it stays a payment.
  assert.equal(invoiceRowBilledNothing(invoicePaid({ amount: 0, total: null })), false);
  assert.equal(invoiceRowBilledNothing('Invoice in_1 paid for sub sub_1 amount=0 billing_reason=subscription_cycle'), false);
});

test('such a row is still evidence the invoice was settled for every other reader', () => {
  // Only the Subscriber Ledger drops it, and only on a subscription that opened
  // free (below). The plan offer and the Conversion Conveyor keep reading it as
  // they always have.
  assert.equal(isSubscriptionPaymentEvidence('stripe_invoice_paid', invoicePaid({ amount: 0, total: 0 })), true);
});

// ── The Subscriber Ledger ──────────────────────────────────────────────────
// The history behind the admin chart has to agree with the live headcount,
// which keeps a subscription that opened free on the Free Trial line until a
// bill takes money.

const FREE_SUB = 'sub_free';
const sync = (at: string, subId = FREE_SUB): LedgerSyncEvent => ({
  subId,
  userId: 'u1',
  email: 'a@example.com',
  at,
  status: 'active',
  tier: 'pro',
  cancelAtPeriodEnd: false,
});
const pay = (at: string, billedNothingFlag: boolean, subId = FREE_SUB): LedgerPaymentEvent => ({
  subId,
  userId: 'u1',
  email: 'a@example.com',
  at,
  billingReason: 'subscription_cycle',
  billedNothing: billedNothingFlag,
});

// Three months free on a monthly plan paid up front: a $0 opening invoice (never
// a payment), two $0 renewals, then the first real charge.
const SIGNUP = '2026-12-02T15:49:08.000Z';
const RENEWALS = ['2027-01-02T15:49:08.000Z', '2027-02-02T15:49:08.000Z', '2027-03-02T15:49:08.000Z'];
const PAID = ['2027-01-02T16:49:10.000Z', '2027-02-02T16:49:10.000Z', '2027-03-02T16:49:10.000Z'];
const SYNCS = [sync(SIGNUP), ...RENEWALS.map((at) => sync(at))];
const FREE = { freeFirstPeriods: [FREE_SUB] };

test('the ledger keeps a several-months-free member on the free period through its $0 renewals', () => {
  const rows = buildSubscriberLedger(
    SYNCS.slice(0, 3),
    [],
    [pay(PAID[0], true), pay(PAID[1], true)],
    [],
    Date.parse('2027-02-20T00:00:00Z'), // long past the two-day fallback
    FREE,
  );
  assert.deepEqual(rows.map((r) => r.kind), ['freePeriodStarted']);
  const net = summarizeLedger(rows);
  assert.equal(net.freeTrial, 1);
  assert.equal(net.fullSubscriber, 0);
  assert.equal(net.converting, 0);
});

test('the first real charge after the free months books the conversion, on its own date', () => {
  const rows = buildSubscriberLedger(
    SYNCS,
    [],
    [pay(PAID[0], true), pay(PAID[1], true), pay(PAID[2], false)],
    [],
    Date.parse('2027-03-10T00:00:00Z'),
    FREE,
  );
  assert.deepEqual(rows.map((r) => r.kind), ['converted', 'freePeriodStarted']);
  assert.equal(rows[0].at, PAID[2]);
  assert.equal(rows[0].fullSubscriberDelta, 1);
  assert.equal(rows[0].freeTrialDelta, -1);
  assert.match(rows[0].detail, /first real payment after a free first period/);
});

test('a renewal paid from account credit still converts a free-first-period member', () => {
  // Unchanged: a banked referral month bought that renewal.
  const rows = buildSubscriberLedger(SYNCS.slice(0, 2), [], [pay(PAID[0], false)], [], Date.parse('2027-01-10T00:00:00Z'), FREE);
  assert.deepEqual(rows.map((r) => r.kind), ['converted', 'freePeriodStarted']);
  assert.equal(rows[0].at, PAID[0]);
});

test('on any other subscription a bill that came to nothing still settles it, as the chart reads it', () => {
  // A trial whose first bill the refer-a-friend first month covered: the chart's
  // paid pointer still moves for it (no charge is in flight), so the ledger
  // books the conversion there too, exactly as before.
  const TRIAL_SUB = 'sub_trial';
  const rows = buildSubscriberLedger(
    [
      { ...sync('2026-12-02T15:00:00.000Z', TRIAL_SUB), status: 'trialing' },
      sync('2026-12-09T15:00:00.000Z', TRIAL_SUB),
    ],
    [],
    [pay('2026-12-09T16:00:05.000Z', true, TRIAL_SUB)],
    [],
    Date.parse('2026-12-20T00:00:00Z'),
    FREE,
  );
  assert.equal(rows[0].kind, 'converted');
  assert.equal(rows[0].at, '2026-12-09T16:00:05.000Z');
});

// ── Reading the rows back from the database ────────────────────────────────

test('the ledger source flags a recorded bill that came to nothing, and nothing else', () => {
  const db = getDb();
  const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const insert = db.prepare(
    `INSERT INTO audit_events (id, type, user_id, email, message, created_at) VALUES (?, ?, 'u1', 'a@example.com', ?, ?)`,
  );
  insert.run('a1', 'stripe_invoice_paid', invoicePaid({ id: 'in_free', sub: 'sub_a', amount: 0, total: 0 }), at(5));
  insert.run('a2', 'stripe_invoice_paid', invoicePaid({ id: 'in_credit', sub: 'sub_b', amount: 0, total: 5900 }), at(4));
  insert.run('a3', 'stripe_invoice_paid', invoicePaid({ id: 'in_old', sub: 'sub_c', amount: 0, total: null }), at(3));
  insert.run('a4', 'stripe_first_payment', 'First payment cleared on sub sub_d (invoice in_d, 1900 usd)', at(2));

  const flags = Object.fromEntries(readSubscriptionPayments(30, db).map((row) => [row.subId, row.billedNothing]));
  assert.deepEqual(flags, { sub_a: true, sub_b: false, sub_c: false, sub_d: false });
});

test("the webhook's member lookup carries the free-first-period pointer", () => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, tier, created_at, updated_at, stripe_customer_id, free_first_period_subscription_id)
     VALUES ('u_free', 'free@example.com', 'pro', ?, ?, 'cus_FREE', 'sub_free')`,
  ).run(now, now);
  assert.equal(findUserByCustomerId('cus_FREE')?.free_first_period_subscription_id, 'sub_free');
});

// ── Wiring ─────────────────────────────────────────────────────────────────
// maybeStampFirstPayment cannot run here (Stripe, Next), so pin its call site.

const route = fs.readFileSync(new URL('../app/api/webhooks/stripe/route.ts', import.meta.url), 'utf8');

test('wiring: a bill that came to nothing returns before the first payment is stamped or reported', () => {
  const stamp = route.slice(
    route.indexOf('async function maybeStampFirstPayment'),
    route.indexOf('async function maybeSendTrialConvertedEmail'),
  );
  const check = stamp.indexOf('billedNothing({ amountPaid: invoice.amount_paid, total: invoice.total })');
  assert.ok(check > 0, 'maybeStampFirstPayment asks billedNothing');
  const branch = stamp.slice(check, stamp.indexOf('\n  }\n', check));
  assert.ok(branch.includes('return;'), 'and returns from that branch');
  for (const later of [
    'first_payment_at = ?',
    "type: 'stripe_first_payment'",
    'TelemetryEvent.SubscriptionPaid',
    'captureTwitterConversion(',
  ]) {
    assert.ok(stamp.indexOf(later) > check, `${later} comes after the check`);
  }
  // The per-subscription pointer is left alone only while a subscription that
  // opened free is still unpaid.
  assert.ok(branch.includes('inUnpaidFreeFirstPeriod({'));
  assert.ok(branch.includes('freeFirstPeriodSubscriptionId: user.free_first_period_subscription_id'));
  assert.ok(branch.includes('if (!freePeriodRunsOn) stampSubscriptionPayment(user, subId);'));
});

test('wiring: the paid-invoice audit row records the total the ledger reads', () => {
  const paid = route.slice(route.indexOf("case 'invoice.paid'"), route.indexOf("case 'charge.refunded'"));
  assert.ok(
    paid.includes(
      "price=${paidUser.stripe_price_id ?? 'unknown'} total=${typeof invoice.total === 'number' ? invoice.total : 'unknown'}`",
    ),
  );
});
