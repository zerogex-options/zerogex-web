import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  acceptsSubscriptionPaymentStamp,
  freeFirstPeriodsFromAudit,
  hasPaidInvoiceAfterOpening,
  invoiceCoveredBy,
  isFreeFirstPeriodInvoice,
  isNothingOwedInvoice,
  isPaidUpFrontSignup,
  isSubscriptionPaymentEvidence,
  isSubscriptionPurchaseEvidence,
  readSubscriptionCharges,
  startsFreePeriodBeforeFirstPayment,
  subscriptionsSeenTrialing,
  SUBSCRIPTION_PAYMENT_AUDIT_TYPES,
} from '../core/subscriptionPayments.ts';
import { buildSubscriberLedger, classifySubscriberBucket, type LedgerPaymentEvent } from '../core/subscriberBucket.ts';
import { readSubscriptionPayments } from '../core/subscriberLedgerSource.ts';

// The rule deciding which audit rows prove a SUBSCRIPTION's own invoice was
// paid, plus the ledger behaviour that depends on it. Both halves matter and
// they fail in opposite directions: too strict and a paying member is parked on
// Converting forever, too loose and every trial is marked paid on day one and
// the Converting band disappears.

// The real message shapes, verbatim from the writers:
//   stripe_invoice_paid   — app/api/webhooks/stripe/route.ts, the invoice.paid case
//   stripe_first_payment  — app/api/webhooks/stripe/route.ts, maybeStampFirstPayment
// A stripe_invoice_paid row ends at `price=` unless it was written after
// `total=` was added to it; pass `total` for that newer shape. Both stay in the
// audit table for good, so both are real.
const invoicePaid = (over: { id?: string; sub?: string; amount?: number; reason?: string; total?: number } = {}) =>
  `Invoice ${over.id ?? 'in_1'} paid for sub ${over.sub ?? 'sub_1'}`
  + ` amount=${over.amount ?? 1900}`
  + ` billing_reason=${over.reason ?? 'subscription_cycle'}`
  + ' period_end=1792064603 price=price_pro'
  + (over.total === undefined ? '' : ` total=${over.total}`);

const firstPayment = (sub = 'sub_1') =>
  `First payment cleared on sub ${sub} (invoice in_1, 1900 usd)`;

// ── The rule ───────────────────────────────────────────────────────────────

test('both audit types are consulted, and nothing else is', () => {
  assert.deepEqual([...SUBSCRIPTION_PAYMENT_AUDIT_TYPES], [
    'stripe_first_payment',
    'stripe_invoice_paid',
  ]);
  // A sync carries a sub id and the word "paid" is nowhere near it, but the
  // type gate is what must reject it — a widened query cannot smuggle one in.
  assert.equal(
    isSubscriptionPaymentEvidence('stripe_subscription_sync', 'Subscription sub_1 status=active tier=pro'),
    false,
  );
  assert.equal(isSubscriptionPaymentEvidence('stripe_payment_failed', invoicePaid()), false);
});

test('a stripe_first_payment row always counts', () => {
  // maybeStampFirstPayment applies the trial-opening exclusion before writing,
  // so these arrive pre-filtered.
  assert.equal(isSubscriptionPaymentEvidence('stripe_first_payment', firstPayment()), true);
});

test('a real conversion or renewal invoice counts', () => {
  assert.equal(isSubscriptionPaymentEvidence('stripe_invoice_paid', invoicePaid()), true);
  assert.equal(
    isSubscriptionPaymentEvidence('stripe_invoice_paid', invoicePaid({ reason: 'subscription_create' })),
    true,
    'a no-trial signup pays a real amount on its subscription_create invoice',
  );
});

test('the $0 trial-OPENING invoice never counts', () => {
  // Stripe raises and settles this the instant a trial starts. Letting it
  // through would mark every trial as paid on day one.
  assert.equal(
    isSubscriptionPaymentEvidence(
      'stripe_invoice_paid',
      invoicePaid({ amount: 0, reason: 'subscription_create' }),
    ),
    false,
  );
  // $0 for any OTHER reason still counts on the audit trail: the row cannot say
  // whether credit paid it (a month bought) or a discount covered it (nothing
  // bought). The webhook can, and only stamps the first (isNothingOwedInvoice).
  assert.equal(
    isSubscriptionPaymentEvidence('stripe_invoice_paid', invoicePaid({ amount: 0, reason: 'subscription_cycle' })),
    true,
  );
});

test('an unparseable amount is kept, not dropped', () => {
  // Under-reporting a real payment parks a paying member on Converting, which
  // is the worse of the two failures — so the filter only excludes what it can
  // positively identify as the trial-opening invoice.
  assert.equal(
    isSubscriptionPaymentEvidence(
      'stripe_invoice_paid',
      'Invoice in_1 paid for sub sub_1 billing_reason=subscription_create price=price_pro',
    ),
    true,
  );
});

// ── Bought, or covered by a discount ───────────────────────────────────────
// Two kinds of invoice after a subscription's first settle at amount_paid = 0,
// and maybeStampFirstPayment (the Stripe webhook route) counts only one of them
// as a payment. Account credit pays an invoice that bills the price, so its
// total stays at the price: the month was bought. A discount covering the whole
// invoice takes the total to 0: nothing was.

test('a renewal a 100%-off code covered owed nothing', () => {
  // A code 100% off for three months, at its first renewal: $59 billed, $59 off.
  // The refer-a-friend first month free on a trial's first invoice reads the same.
  assert.equal(isNothingOwedInvoice({ amountPaid: 0, total: 0 }), true);
  // Below zero too: credit for unused time on a plan change, larger than the charge.
  assert.equal(isNothingOwedInvoice({ amountPaid: 0, total: -400 }), true);
});

test('an invoice paid with banked referral credit bought the month', () => {
  // $19 billed, nothing off, paid from the customer balance.
  assert.equal(isNothingOwedInvoice({ amountPaid: 0, total: 1900 }), false);
  // Credit paying what a partial discount left.
  assert.equal(isNothingOwedInvoice({ amountPaid: 0, total: 950 }), false);
});

test('money taken always counts, and a missing total reads as owed', () => {
  assert.equal(isNothingOwedInvoice({ amountPaid: 1900, total: 1900 }), false);
  assert.equal(isNothingOwedInvoice({ amountPaid: 950, total: 950 }), false, 'a code 50% off');
  assert.equal(isNothingOwedInvoice({ amountPaid: 1900, total: 0 }), false, 'whatever the total says');
  // How every invoice was treated before the rule, so a malformed payload can
  // never un-count a real payment.
  for (const total of [null, undefined, Number.NaN]) {
    assert.equal(isNothingOwedInvoice({ amountPaid: 0, total }), false, `total=${total}`);
  }
  for (const amountPaid of [null, undefined]) {
    assert.equal(isNothingOwedInvoice({ amountPaid, total: 0 }), false, `amountPaid=${amountPaid}`);
  }
});

// The trial-conversion confirmation words a $0 bill by what covered it.
test('a $0 bill names what covered it: a discount, or account credit', () => {
  assert.equal(invoiceCoveredBy({ amountPaid: 0, total: 0 }), 'discount', 'the referral month after a trial');
  assert.equal(invoiceCoveredBy({ amountPaid: 0, total: -400 }), 'discount', 'below zero');
  assert.equal(invoiceCoveredBy({ amountPaid: 0, total: 1900 }), 'credit', 'paid from the customer balance');
  assert.equal(invoiceCoveredBy({ amountPaid: 0, total: 950 }), 'credit', 'credit paying what a discount left');
  // A total Stripe did not send reads as credit: how every $0 bill was worded
  // before discounts were told apart.
  for (const total of [null, undefined, Number.NaN]) {
    assert.equal(invoiceCoveredBy({ amountPaid: 0, total }), 'credit', `total=${total}`);
  }
});

test('a bill that took money, or cannot say, is worded as a charge', () => {
  assert.equal(invoiceCoveredBy({ amountPaid: 1900, total: 1900 }), null);
  assert.equal(invoiceCoveredBy({ amountPaid: 1900, total: 0 }), null, 'whatever the total says');
  for (const amountPaid of [null, undefined]) {
    assert.equal(invoiceCoveredBy({ amountPaid, total: 0 }), null, `amountPaid=${amountPaid}`);
  }
});

// The same line drawn on the audit trail, for the ledger and the conveyor.
test('a paid-invoice row a discount covered in full is not a purchase', () => {
  const purchase = (message: string) => isSubscriptionPurchaseEvidence('stripe_invoice_paid', message);
  assert.equal(purchase(invoicePaid({ amount: 0, total: 0 })), false, 'a free month after a trial');
  assert.equal(purchase(invoicePaid({ amount: 0, total: -400 })), false, 'below zero');
  assert.equal(purchase(invoicePaid({ amount: 0, total: 1900 })), true, 'paid with banked credit');
  assert.equal(purchase(invoicePaid({ amount: 1900, total: 1900 })), true, 'paid with money');
  // The $0 opening invoice is no payment at all, as before.
  assert.equal(purchase(invoicePaid({ amount: 0, reason: 'subscription_create', total: 0 })), false);
});

test('a row that cannot say what its total was counts as it always has', () => {
  const purchase = (message: string) => isSubscriptionPurchaseEvidence('stripe_invoice_paid', message);
  assert.equal(purchase(invoicePaid({ amount: 0 })), true, 'written before total= was added');
  assert.equal(purchase(`${invoicePaid({ amount: 0 })} total=unknown`), true, 'Stripe sent no total');
  assert.equal(isSubscriptionPurchaseEvidence('stripe_first_payment', firstPayment()), true);
  assert.equal(isSubscriptionPurchaseEvidence('stripe_subscription_sync', invoicePaid()), false);
});

// maybeStampFirstPayment needs the database and Stripe, so this replays it over
// one member's paid invoices, in order, and keeps what it writes: the
// free-period marker (users.free_first_period_subscription_id), the
// per-subscription pointer the admin chart reads (users.last_paid_subscription_id
// / last_paid_invoice_at), and the once-per-account first payment, which stamps
// users.first_payment_at, writes the stripe_first_payment row and fires the
// SubscriptionPaid funnel event and the ad-platform purchase, all behind one
// claim. The wiring tests below pin the route to the same order.
// `previousRule` drops the discount exclusion: before it, only the $0 invoice
// opening a subscription was left out.
type PaidInvoice = { billingReason: string; amountPaid: number; subtotal: number; total: number };

function replayPaidInvoices(subId: string, invoices: PaidInvoice[], opts: { previousRule?: boolean } = {}) {
  let freeFirstPeriodSubscriptionId: string | null = null;
  let lastPaidSubscriptionId: string | null = null;
  let lastPaidInvoiceAt: string | null = null;
  // Which invoice was the first payment, by position.
  let firstPaymentOn: number | null = null;
  for (const [i, invoice] of invoices.entries()) {
    if (invoice.billingReason === 'subscription_create' && invoice.amountPaid === 0) {
      // recordFreeFirstPeriod
      if (isFreeFirstPeriodInvoice(invoice)) freeFirstPeriodSubscriptionId = subId;
      continue;
    }
    if (!opts.previousRule && isNothingOwedInvoice(invoice)) {
      // recordFreePeriodBeforeFirstPayment
      const starts = startsFreePeriodBeforeFirstPayment({
        ...invoice,
        invoiceSubscriptionId: subId,
        currentSubscriptionId: subId,
        lastPaidSubscriptionId,
      });
      if (starts) freeFirstPeriodSubscriptionId = subId;
      continue;
    }
    lastPaidSubscriptionId = subId;
    lastPaidInvoiceAt = new Date(Date.UTC(2026, i, 1)).toISOString();
    firstPaymentOn ??= i;
  }
  return { freeFirstPeriodSubscriptionId, lastPaidSubscriptionId, lastPaidInvoiceAt, firstPaymentOn };
}

// The admin chart's line for the member after those invoices: `active`, or
// `past_due` once their first real charge has been declined. A decline more
// than two days after a trial ends opens a 'renewal' grace window (the webhook's
// trialConversion signal), so that is the reason the chart is given.
const chartLine = (
  replay: ReturnType<typeof replayPaidInvoices>,
  member: { subId: string; tier: string },
  opts: { declined?: boolean } = {},
) =>
  classifySubscriberBucket({
    subscriptionStatus: opts.declined ? 'past_due' : 'active',
    tier: member.tier,
    paymentGraceReason: opts.declined ? 'renewal' : null,
    stripeSubscriptionId: member.subId,
    lastPaidSubscriptionId: replay.lastPaidSubscriptionId,
    lastPaidInvoiceAt: replay.lastPaidInvoiceAt,
    freeFirstPeriodSubscriptionId: replay.freeFirstPeriodSubscriptionId,
  }).bucket;

test('a code 100% off for three months counts nothing until the first real charge', () => {
  // Pro monthly at $59, paid up front with the code: the opening invoice is the
  // free first period, and the code covers the next two renewals as well.
  const invoices: PaidInvoice[] = [
    { billingReason: 'subscription_create', amountPaid: 0, subtotal: 5900, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 5900, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 5900, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 5900, subtotal: 5900, total: 5900 },
  ];
  const member = { subId: 'sub_promo', tier: 'pro' };

  for (const settled of [1, 2, 3]) {
    const replay = replayPaidInvoices(member.subId, invoices.slice(0, settled));
    assert.equal(replay.firstPaymentOn, null, `no first payment after ${settled} free invoice(s)`);
    assert.equal(chartLine(replay, member), 'freeTrial', `still on Free Trial after ${settled}`);
  }

  const charged = replayPaidInvoices(member.subId, invoices);
  assert.equal(charged.firstPaymentOn, 3, 'the $59 is the first payment');
  assert.equal(chartLine(charged, member), 'fullSubscriber');

  // What this replaced: the first $0 renewal was the first payment.
  const before = replayPaidInvoices(member.subId, invoices.slice(0, 2), { previousRule: true });
  assert.equal(before.firstPaymentOn, 1);
  assert.equal(chartLine(before, member), 'fullSubscriber');
});

test('a referred trial whose first month is free counts on Free Trial until the first real charge', () => {
  // Basic monthly at $19: a seven-day trial, then the refer-a-friend first
  // month free, which lands on the invoice that ends the trial.
  const invoices: PaidInvoice[] = [
    { billingReason: 'subscription_create', amountPaid: 0, subtotal: 0, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 1900, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 1900, subtotal: 1900, total: 1900 },
  ];
  const member = { subId: 'sub_referred', tier: 'basic' };

  // The trial's own opening invoice marks nothing: a trial is not a free period.
  assert.equal(replayPaidInvoices(member.subId, invoices.slice(0, 1)).freeFirstPeriodSubscriptionId, null);

  // The free month: marked, nothing paid, counted with the free trials rather
  // than on Converting, which is for a charge in flight.
  const freeMonth = replayPaidInvoices(member.subId, invoices.slice(0, 2));
  assert.equal(freeMonth.freeFirstPeriodSubscriptionId, member.subId);
  assert.equal(freeMonth.firstPaymentOn, null);
  assert.equal(chartLine(freeMonth, member), 'freeTrial');
  // Their first real charge declined: Trial Grace, not Full Subscriber.
  assert.equal(chartLine(freeMonth, member, { declined: true }), 'trialGrace');

  const charged = replayPaidInvoices(member.subId, invoices);
  assert.equal(charged.firstPaymentOn, 2, 'the $19 is the first payment');
  assert.equal(chartLine(charged, member), 'fullSubscriber');
});

test('a trial a plan switch ended early on a free month counts on Free Trial until the first real charge', () => {
  // A Basic monthly trialer with the referral month pending switches to Pro
  // monthly two days in. The switch ends the trial at once and keeps the month,
  // so its bill for Pro's first month comes to $0, and the first real charge,
  // $59, comes a month later.
  const invoices: PaidInvoice[] = [
    { billingReason: 'subscription_create', amountPaid: 0, subtotal: 0, total: 0 },
    { billingReason: 'subscription_update', amountPaid: 0, subtotal: 5900, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 5900, subtotal: 5900, total: 5900 },
  ];
  const member = { subId: 'sub_switched', tier: 'pro' };

  const freeMonth = replayPaidInvoices(member.subId, invoices.slice(0, 2));
  assert.equal(freeMonth.freeFirstPeriodSubscriptionId, member.subId);
  assert.equal(freeMonth.firstPaymentOn, null);
  assert.equal(chartLine(freeMonth, member), 'freeTrial', 'not Converting: no charge is in flight');
  // Their first real charge declined: Trial Grace, not Full Subscriber.
  assert.equal(chartLine(freeMonth, member, { declined: true }), 'trialGrace');

  const charged = replayPaidInvoices(member.subId, invoices);
  assert.equal(charged.firstPaymentOn, 2, 'the $59 is the first payment');
  assert.equal(chartLine(charged, member), 'fullSubscriber');

  // The same switch with nothing pending charges $59 at once: a paying member
  // from that moment, and never marked.
  const paidAtSwitch = replayPaidInvoices(member.subId, [
    invoices[0],
    { billingReason: 'subscription_update', amountPaid: 5900, subtotal: 5900, total: 5900 },
  ]);
  assert.equal(paidAtSwitch.freeFirstPeriodSubscriptionId, null);
  assert.equal(paidAtSwitch.firstPaymentOn, 1);
  assert.equal(chartLine(paidAtSwitch, member), 'fullSubscriber');
});

test('a conversion paid with banked referral credit counts exactly as before', () => {
  // Basic monthly at $19: a trial, then a first invoice that the member's
  // banked referral free month paid from their customer balance.
  const invoices: PaidInvoice[] = [
    { billingReason: 'subscription_create', amountPaid: 0, subtotal: 0, total: 0 },
    { billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 1900, total: 1900 },
  ];
  const member = { subId: 'sub_credit', tier: 'basic' };

  const now = replayPaidInvoices(member.subId, invoices);
  assert.deepEqual(now, replayPaidInvoices(member.subId, invoices, { previousRule: true }));
  assert.equal(now.freeFirstPeriodSubscriptionId, null, 'a bought month is not a free period');
  assert.equal(now.firstPaymentOn, 1, 'the credit-paid conversion is the first payment');
  assert.equal(chartLine(now, member), 'fullSubscriber');
});

test("a code covering a paying member's renewal leaves them a paying member", () => {
  // Pro monthly paid up front, then a renewal a 100%-off code covered.
  const invoices: PaidInvoice[] = [
    { billingReason: 'subscription_create', amountPaid: 5900, subtotal: 5900, total: 5900 },
    { billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 5900, total: 0 },
  ];
  const member = { subId: 'sub_paying', tier: 'pro' };

  const replay = replayPaidInvoices(member.subId, invoices);
  assert.equal(replay.freeFirstPeriodSubscriptionId, null);
  assert.equal(replay.firstPaymentOn, 0);
  assert.equal(chartLine(replay, member), 'fullSubscriber');
});

const webhookRoute = () =>
  readFileSync(new URL('../app/api/webhooks/stripe/route.ts', import.meta.url), 'utf8');

test('the webhook leaves a discount-covered invoice out before stamping anything', () => {
  // maybeStampFirstPayment can't run here (database + Stripe), so pin its order:
  // the skip sits after the opening invoice is decided and before every write,
  // and all it does is consider a free period and return.
  const src = webhookRoute();
  const start = src.indexOf('async function maybeStampFirstPayment(');
  assert.ok(start >= 0, 'maybeStampFirstPayment is in the route');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  const at = (needle: string) => {
    const i = body.indexOf(needle);
    assert.ok(i >= 0, `maybeStampFirstPayment no longer contains: ${needle}`);
    return i;
  };
  const skip = at('if (isNothingOwedInvoice({ amountPaid: invoice.amount_paid, total: invoice.total })) {');
  const skipEnd = body.indexOf('\n  }\n', skip);
  assert.match(
    body.slice(skip, skipEnd),
    /\{\s*recordFreePeriodBeforeFirstPayment\(invoice, customerId, subId\);\s*return;$/,
  );
  assert.ok(at('recordFreeFirstPeriod(') < skip, 'the opening invoice is decided first');
  for (const write of [
    'stampSubscriptionPayment(user, subId)',
    'SET first_payment_at = ?',
    "type: 'stripe_first_payment'",
    'TelemetryEvent.SubscriptionPaid',
    'captureTwitterConversion(',
  ]) {
    assert.ok(skipEnd < at(write), `${write} comes after the skip`);
  }
});

test('the trial-conversion confirmation words a $0 bill by what covered it', () => {
  // maybeSendTrialConvertedEmail can't run here (database + Stripe), so pin the
  // one input this rule feeds: the email is told discount or credit from the
  // invoice's own total, never from amount_paid alone.
  const src = webhookRoute();
  const start = src.indexOf('async function maybeSendTrialConvertedEmail(');
  assert.ok(start >= 0, 'maybeSendTrialConvertedEmail is in the route');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  const send = body.indexOf('await sendTrialConvertedEmail(user.email, {');
  assert.ok(send >= 0, 'it sends the confirmation');
  const args = body.slice(send, body.indexOf('\n    });', send));
  assert.match(
    args,
    /\n\s*coveredBy: invoiceCoveredBy\(\{ amountPaid: invoice\.amount_paid, total: invoice\.total \}\),\n/,
  );
  assert.doesNotMatch(args, /fullyCredited/);
});

test('the webhook marks a free period only through the rule, with the member as they are now', () => {
  const src = webhookRoute();
  const start = src.indexOf('function recordFreePeriodBeforeFirstPayment(');
  assert.ok(start >= 0, 'recordFreePeriodBeforeFirstPayment is in the route');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  assert.match(body, /currentSubscriptionId: user\.stripe_subscription_id,/);
  assert.match(body, /lastPaidSubscriptionId: user\.last_paid_subscription_id,/);
  assert.match(body, /subtotal: invoice\.subtotal,/);
  assert.match(body, /total: invoice\.total,/);
  const rule = body.indexOf('startsFreePeriodBeforeFirstPayment(');
  const write = body.indexOf('SET free_first_period_subscription_id = ?');
  assert.ok(rule >= 0 && write > rule, 'the rule is asked before the marker is written');
});

test('every paid-invoice row records its total, after the fields already read', () => {
  assert.match(
    webhookRoute(),
    /price=\$\{paidUser\.stripe_price_id \?\? 'unknown'\} total=\$\{invoice\.total \?\? 'unknown'\}`/,
  );
  // And the readers parse a row with it exactly as one without.
  const opening = invoicePaid({ sub: 'sub_free', amount: 0, reason: 'subscription_create', total: 0 });
  assert.equal(isSubscriptionPaymentEvidence('stripe_invoice_paid', opening), false);
  assert.equal(
    isSubscriptionPaymentEvidence('stripe_invoice_paid', invoicePaid({ amount: 0, total: 1900 })),
    true,
  );
  assert.equal(
    isPaidUpFrontSignup('stripe_invoice_paid', invoicePaid({ reason: 'subscription_create', amount: 5900, total: 5900 })),
    true,
  );
  assert.deepEqual(
    freeFirstPeriodsFromAudit([{ userId: 'u_free', type: 'stripe_invoice_paid', message: opening }], new Set()),
    [{ userId: 'u_free', subId: 'sub_free' }],
  );
});

// ── Has the conversion invoice settled ─────────────────────────────────────
// The cancellation acknowledgment asks this rather than "has money moved": a
// member whose trial ended into a free month, and who cancels then, has no
// charge in flight (conversionChargeInFlight in the Stripe webhook route).

test('with only the opening invoice on record, the conversion has not settled', () => {
  assert.equal(hasPaidInvoiceAfterOpening('sub_1', []), false);
  assert.equal(
    hasPaidInvoiceAfterOpening('sub_1', [invoicePaid({ amount: 0, reason: 'subscription_create', total: 0 })]),
    false,
  );
});

test('a settled conversion invoice counts, whatever it came to', () => {
  const opening = invoicePaid({ id: 'in_open', amount: 0, reason: 'subscription_create', total: 0 });
  const settled = (over: { amount?: number; total?: number }) =>
    hasPaidInvoiceAfterOpening('sub_1', [opening, invoicePaid({ id: 'in_conv', ...over })]);
  assert.equal(settled({ amount: 0, total: 0 }), true, 'a discount covered it');
  assert.equal(settled({ amount: 0, total: 1900 }), true, 'credit paid it');
  assert.equal(settled({ amount: 1900, total: 1900 }), true, 'the card paid it');
  assert.equal(settled({ amount: 0 }), true, 'a row written before total= was added');
});

test("another subscription's invoices say nothing about this one", () => {
  assert.equal(hasPaidInvoiceAfterOpening('sub_1', [invoicePaid({ sub: 'sub_old' })]), false);
  assert.equal(
    hasPaidInvoiceAfterOpening('sub_1', [invoicePaid({ sub: 'sub_12' })]),
    false,
    'an id that starts with this one',
  );
});

test('the cancellation acknowledgment reads the paid-invoice rows when the pointer says in flight', () => {
  const src = webhookRoute();
  assert.match(src, /conversionChargePending: conversionChargeInFlight\(user, subscription\),/);
  const start = src.indexOf('function conversionChargeInFlight(');
  assert.ok(start >= 0, 'conversionChargeInFlight is in the route');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  assert.ok(body.indexOf('if (!inFlight) return false;') < body.indexOf('hasPaidInvoiceAfterOpening('));
});

// ── The ledger, end to end ─────────────────────────────────────────────────

test('the ledger and the conveyor read purchases only off the audit trail', () => {
  // readSubscriptionPayments itself, on a real table. A $0 invoice a discount
  // covered is left out (the trial's opening, and the free month after it); a
  // conversion paid with banked credit and real money stay; and a row from
  // before the total was recorded counts as it always has.
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE audit_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      user_id TEXT,
      email TEXT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  const insert = db.prepare(
    `INSERT INTO audit_events (id, type, user_id, email, message, created_at)
     VALUES (?, 'stripe_invoice_paid', 'u1', 'a@example.com', ?, ?)`,
  );
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  insert.run('a1', invoicePaid({ id: 'in_open', sub: 'sub_trial', amount: 0, reason: 'subscription_create', total: 0 }), daysAgo(40));
  insert.run('a2', invoicePaid({ id: 'in_free', sub: 'sub_trial', amount: 0, total: 0 }), daysAgo(33));
  insert.run('a3', invoicePaid({ id: 'in_real', sub: 'sub_trial', amount: 1900, total: 1900 }), daysAgo(3));
  insert.run('a4', invoicePaid({ id: 'in_credit', sub: 'sub_credit', amount: 0, total: 1900 }), daysAgo(2));
  insert.run('a5', invoicePaid({ id: 'in_old', sub: 'sub_old', amount: 0 }), daysAgo(1));

  assert.deepEqual(
    readSubscriptionPayments(60, db).map((row) => row.subId),
    ['sub_trial', 'sub_credit', 'sub_old'],
  );
  db.close();
});

// What readSubscriptionPayments in core/subscriberLedgerSource.ts does to each
// audit row, reproduced here so these exercise the real shape rather than a
// tidied one.
function toPayments(
  rows: Array<{ type: string; message: string; at: string }>,
): LedgerPaymentEvent[] {
  return rows
    .filter((row) => isSubscriptionPurchaseEvidence(row.type, row.message))
    .map((row) => ({
      subId: row.message.match(/sub_[A-Za-z0-9]+/)![0],
      userId: 'u1',
      email: 'a@example.com',
      at: row.at,
    }));
}

const sync = (at: string, status: string) => ({
  subId: 'sub_1UDNQu4AOiqteMYYHThhMgaZ',
  userId: 'u1',
  email: 'lukaszrymarczyk79@example.test',
  at,
  status,
  tier: 'pro',
  cancelAtPeriodEnd: false,
});

test('a RETURNING payer leaves Converting when their invoice clears', () => {
  // lukaszrymarczyk79's real production sequence. This account already had
  // users.first_payment_at set from a PREVIOUS subscription, so the webhook's
  // once-per-account stamp short-circuited and no stripe_first_payment row was
  // ever written for this one. On that stream alone the ledger booked
  // "Conversion charge pending" at 11:44 and then went silent — the $19 that
  // cleared an hour later was invisible, and the fallback window would have
  // promoted him two days later under "never reported as failed".
  const rows = buildSubscriberLedger(
    [
      sync('2026-09-08T11:43:25.291Z', 'trialing'),
      sync('2026-09-08T11:43:37.238Z', 'trialing'),
      sync('2026-09-09T05:22:26.669Z', 'trialing'),
      sync('2026-09-15T11:44:02.437Z', 'active'),
    ],
    [],
    toPayments([
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-15T12:44:36.348Z',
        message: invoicePaid({
          id: 'in_1UFumL4AOiqteMYYvOsN67A4',
          sub: 'sub_1UDNQu4AOiqteMYYHThhMgaZ',
        }),
      },
    ]),
    [],
    Date.parse('2026-09-15T14:44:00.000Z'),
  );

  assert.deepEqual(rows.map((r) => r.kind), ['converted', 'conversionPending', 'trialStarted']);
  const converted = rows[0];
  assert.equal(converted.at, '2026-09-15T12:44:36.348Z', 'booked when the money moved');
  assert.equal(converted.fullSubscriberDelta, 1);
  assert.equal(converted.convertingDelta, -1);
  assert.match(converted.detail, /first payment cleared/);
});

test('the trial-opening invoice does not collapse the Converting band', () => {
  // The same trial, with Stripe's $0 subscription_create invoice in the stream
  // and the conversion charge NOT yet paid. If that invoice were treated as the
  // subscription's first payment, the trial->paid step would classify straight
  // to Full Subscriber and Converting would never be entered at all.
  const rows = buildSubscriberLedger(
    [
      sync('2026-09-08T11:43:25.291Z', 'trialing'),
      sync('2026-09-15T11:44:02.437Z', 'active'),
    ],
    [],
    toPayments([
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-08T11:43:24.000Z',
        message: invoicePaid({
          sub: 'sub_1UDNQu4AOiqteMYYHThhMgaZ',
          amount: 0,
          reason: 'subscription_create',
        }),
      },
    ]),
    [],
    Date.parse('2026-09-15T14:44:00.000Z'),
  );

  assert.deepEqual(rows.map((r) => r.kind), ['conversionPending', 'trialStarted']);
  assert.equal(rows[0].convertingDelta, 1);
  assert.equal(
    rows.reduce((m, r) => m + r.fullSubscriberDelta, 0),
    0,
    'the paying line must not move until the charge clears',
  );
});

test('a renewal after the first payment adds no second row', () => {
  // The stream now carries every paid invoice, not just the first, so the
  // builder's "a renewal, not the first payment" guard is load-bearing.
  const rows = buildSubscriberLedger(
    [
      sync('2026-09-08T11:43:25.291Z', 'trialing'),
      sync('2026-09-15T11:44:02.437Z', 'active'),
    ],
    [],
    toPayments([
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-15T12:44:36.348Z',
        message: invoicePaid({ sub: 'sub_1UDNQu4AOiqteMYYHThhMgaZ' }),
      },
      {
        type: 'stripe_invoice_paid',
        at: '2026-10-15T12:44:36.348Z',
        message: invoicePaid({ id: 'in_next', sub: 'sub_1UDNQu4AOiqteMYYHThhMgaZ' }),
      },
    ]),
    [],
    Date.parse('2026-10-16T00:00:00.000Z'),
  );

  assert.equal(rows.filter((r) => r.kind === 'converted').length, 1);
  assert.equal(
    rows.reduce((m, r) => m + r.fullSubscriberDelta, 0),
    1,
    'one member, counted once',
  );
});

test('a referred trial stays on Free Trial through its free month and converts at the first real charge', () => {
  // The trial ends into the month the referral coupon covers: Stripe raises a
  // $0 subscription_cycle invoice (total 0) and the subscription turns
  // `active`. The webhook marks it as a free period then, which is what the
  // ledger is fed as freeFirstPeriods. The member's first purchase is the
  // $19 a month later, and that is the only row that moves them.
  const sub = 'sub_1UDNQu4AOiqteMYYHThhMgaZ';
  const rows = buildSubscriberLedger(
    [
      sync('2026-09-08T11:43:25.291Z', 'trialing'),
      sync('2026-09-15T11:44:02.437Z', 'active'),
      sync('2026-10-15T11:44:02.437Z', 'active'),
    ],
    [],
    toPayments([
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-08T11:43:24.000Z',
        message: invoicePaid({ id: 'in_open', sub, amount: 0, reason: 'subscription_create', total: 0 }),
      },
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-15T12:44:36.348Z',
        message: invoicePaid({ id: 'in_free', sub, amount: 0, total: 0 }),
      },
      {
        type: 'stripe_invoice_paid',
        at: '2026-10-15T12:44:36.348Z',
        message: invoicePaid({ id: 'in_real', sub, amount: 1900, total: 1900 }),
      },
    ]),
    [],
    Date.parse('2026-10-16T00:00:00.000Z'),
    { freeFirstPeriods: [sub] },
  );

  assert.deepEqual(rows.map((r) => r.kind), ['converted', 'trialStarted']);
  const converted = rows[0];
  assert.equal(converted.at, '2026-10-15T12:44:36.348Z', 'booked when the money moved, not at the $0 invoice');
  assert.equal(converted.freeTrialDelta, -1);
  assert.equal(converted.fullSubscriberDelta, 1);
  assert.equal(
    rows.reduce((m, r) => m + r.convertingDelta, 0),
    0,
    'never on Converting: the free month is not a charge in flight',
  );
});

test('a trial a plan switch ended early on a free month stays on Free Trial until the first real charge', () => {
  // The member switches plans in the app two days in, with the referral month
  // pending. The switch ends the trial at once and keeps the month, so its bill
  // (billing_reason subscription_update) is $0, and the app records the switch
  // ("Trial ended for paid switch …"). The webhook marks the free month at that
  // bill, so the ledger is fed it as freeFirstPeriods. Nothing was paid at the
  // switch, so the row that books the $59 a month later must not say it was.
  const sub = 'sub_1UDNQu4AOiqteMYYHThhMgaZ';
  const rows = buildSubscriberLedger(
    [
      sync('2026-09-08T11:43:25.291Z', 'trialing'),
      sync('2026-09-10T09:00:02.000Z', 'active'),
      sync('2026-10-10T09:00:02.000Z', 'active'),
    ],
    [],
    toPayments([
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-08T11:43:24.000Z',
        message: invoicePaid({ id: 'in_open', sub, amount: 0, reason: 'subscription_create', total: 0 }),
      },
      {
        type: 'stripe_invoice_paid',
        at: '2026-09-10T09:00:03.000Z',
        message: invoicePaid({ id: 'in_switch', sub, amount: 0, reason: 'subscription_update', total: 0 }),
      },
      {
        type: 'stripe_invoice_paid',
        at: '2026-10-10T10:00:04.000Z',
        message: invoicePaid({ id: 'in_real', sub, amount: 5900, total: 5900 }),
      },
    ]),
    [],
    Date.parse('2026-10-11T00:00:00.000Z'),
    { freeFirstPeriods: [sub], trialSwitches: [{ subId: sub, at: '2026-09-10T09:00:04.000Z' }] },
  );

  assert.deepEqual(rows.map((r) => r.kind), ['converted', 'trialStarted']);
  const converted = rows[0];
  assert.equal(converted.at, '2026-10-10T10:00:04.000Z', 'booked when the money moved, not at the $0 switch');
  assert.equal(converted.detail, 'The first payment cleared — now a paying subscriber');
  assert.equal(converted.freeTrialDelta, -1);
  assert.equal(converted.fullSubscriberDelta, 1);
  assert.equal(
    rows.reduce((m, r) => m + r.convertingDelta, 0),
    0,
    'never on Converting: the free month is not a charge in flight',
  );
});

// ── Which paid invoice moves the pointer ───────────────────────────────────
// users.last_paid_subscription_id is what separates Full Subscriber from
// Converting. It is never cleared, so every question about it is "does this
// invoice move it".

const accepts = (lastPaid: string | null, current: string | null, invoice: string) =>
  acceptsSubscriptionPaymentStamp({
    lastPaidSubscriptionId: lastPaid,
    currentSubscriptionId: current,
    invoiceSubscriptionId: invoice,
  });

test('a first payment moves the pointer, whatever order the webhooks arrive in', () => {
  // The ordering case the pointer design exists for. A no-trial signup can have
  // invoice.paid delivered before customer.subscription.created, so the users
  // row still carries no subscription id — refusing here would park a paying
  // member on Converting until their next renewal.
  assert.equal(accepts(null, null, 'sub_new'), true);
  assert.equal(accepts(null, 'sub_new', 'sub_new'), true);
});

test('a renewal on the same subscription moves the date forward', () => {
  assert.equal(accepts('sub_a', 'sub_a', 'sub_a'), true);
});

test("a returning member's first payment moves the pointer off the old sub", () => {
  // lukaszrymarczyk79 at 12:44: the pointer names August's subscription, the
  // $19 just cleared on the reactivated one. This is the write that takes him
  // from Converting to Full Subscriber.
  assert.equal(accepts('sub_august', 'sub_reactivated', 'sub_reactivated'), true);
});

test('a LATE invoice on an abandoned subscription does NOT drag the pointer back', () => {
  // The only write to refuse: an old invoice paid after the member moved on
  // would read as an established subscriber falling back into Converting.
  assert.equal(accepts('sub_new', 'sub_new', 'sub_old'), false);
});

test('a late invoice is still accepted while the current sub has never paid', () => {
  // The pointer already names the old sub and the new one has not been charged,
  // so accepting only moves the date within a subscription they have left — the
  // member stays on Converting either way, which is correct.
  assert.equal(accepts('sub_old', 'sub_new', 'sub_old'), true);
});

// ── Paid up front ──────────────────────────────────────────────────────────
// Every plan but Basic monthly is charged at checkout with no trial. Those
// members never board the Conversion Conveyor's belt; this is how it counts them.

test('a first invoice paid for a real amount is a signup paid up front', () => {
  assert.equal(isPaidUpFrontSignup('stripe_invoice_paid', invoicePaid({ reason: 'subscription_create', amount: 5900 })), true);
});

test('neither trial path, nor a renewal, reads as paid up front', () => {
  // The $0 invoice that opens a trial.
  assert.equal(isPaidUpFrontSignup('stripe_invoice_paid', invoicePaid({ reason: 'subscription_create', amount: 0 })), false);
  // The trial's first real charge.
  assert.equal(isPaidUpFrontSignup('stripe_invoice_paid', invoicePaid({ reason: 'subscription_cycle' })), false);
  // A trial member switching to a paid plan mid-trial.
  assert.equal(isPaidUpFrontSignup('stripe_invoice_paid', invoicePaid({ reason: 'subscription_update' })), false);
  // The account-level first-payment stamp is not an invoice row.
  assert.equal(isPaidUpFrontSignup('stripe_first_payment', firstPayment()), false);
});

test('an amount that does not parse is not claimed as a sale', () => {
  assert.equal(
    isPaidUpFrontSignup('stripe_invoice_paid', 'Invoice in_1 paid for sub sub_1 amount=unknown billing_reason=subscription_create'),
    false,
  );
});

// ── Free first periods ─────────────────────────────────────────────────────
// A plan paid up front whose first period a discount covered (the refer-a-friend
// first month free, a 100%-off code) opens on a $0 invoice exactly like a trial
// does. Neither is a payment; what differs is where the member is counted until
// one clears, so the two have to be told apart.

test('a $0 opening invoice that billed the full price is a free first period', () => {
  // omnibutkucherva's invoice: $59 billed, 100% off, $0 paid.
  assert.equal(
    isFreeFirstPeriodInvoice({ billingReason: 'subscription_create', amountPaid: 0, subtotal: 5900 }),
    true,
  );
});

test("a trial's $0 opening invoice is not, nor is anything that took money", () => {
  // A trial bills a $0 trial line, so its subtotal is zero too.
  assert.equal(
    isFreeFirstPeriodInvoice({ billingReason: 'subscription_create', amountPaid: 0, subtotal: 0 }),
    false,
  );
  // Paid up front for real.
  assert.equal(
    isFreeFirstPeriodInvoice({ billingReason: 'subscription_create', amountPaid: 5900, subtotal: 5900 }),
    false,
  );
  // A renewal settled at $0 by a banked credit is a bought month, not an opening.
  assert.equal(
    isFreeFirstPeriodInvoice({ billingReason: 'subscription_cycle', amountPaid: 0, subtotal: 5900 }),
    false,
  );
  // No subtotal to go by: say no, which leaves the member where they were.
  assert.equal(
    isFreeFirstPeriodInvoice({ billingReason: 'subscription_create', amountPaid: 0, subtotal: null }),
    false,
  );
});

// A trial that ends into a free period is marked at the invoice that ends it.
const startsFree = (over: Partial<Parameters<typeof startsFreePeriodBeforeFirstPayment>[0]> = {}) =>
  startsFreePeriodBeforeFirstPayment({
    billingReason: 'subscription_cycle',
    amountPaid: 0,
    subtotal: 1900,
    total: 0,
    invoiceSubscriptionId: 'sub_1',
    currentSubscriptionId: 'sub_1',
    lastPaidSubscriptionId: null,
    ...over,
  });

test("a trial's first invoice a discount covered starts a free period", () => {
  // The refer-a-friend first month free, landing on the invoice that ends the trial.
  assert.equal(startsFree(), true);
  // A pointer naming an earlier subscription says nothing about this one.
  assert.equal(startsFree({ lastPaidSubscriptionId: 'sub_old' }), true);
});

test('nothing starts a free period once something has been bought on the subscription', () => {
  // A code covering a paying member's renewal.
  assert.equal(startsFree({ lastPaidSubscriptionId: 'sub_1' }), false);
  // Paid with banked credit, or with money: a bought month.
  assert.equal(startsFree({ total: 1900 }), false);
  assert.equal(startsFree({ amountPaid: 1900, total: 1900 }), false);
});

test("a plan change that ends a trial into a free month starts a free period", () => {
  // A trialer switches plans early with the referral month pending: the switch
  // ends the trial at once and keeps the month, so the bill for the new plan's
  // first month comes to $0.
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: 5900 }), true);
  // A switch that keeps the trial bills no period: its subtotal is zero.
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: 0 }), false);
  // A subtotal that is missing reads as no.
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: null }), false);
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: undefined }), false);
  // The same guards as a renewal: bought on already, or owed something.
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: 5900, lastPaidSubscriptionId: 'sub_1' }), false);
  assert.equal(startsFree({ billingReason: 'subscription_update', subtotal: 5900, total: 5900 }), false);
});

test('only a bill for a period on the subscription the member is on starts a free period', () => {
  // The opening invoice is isFreeFirstPeriodInvoice's, and nothing else bills a period.
  for (const billingReason of ['subscription_create', 'manual', 'subscription_threshold', 'subscription', null]) {
    assert.equal(startsFree({ billingReason }), false, String(billingReason));
  }
  // A late invoice on a subscription they have left must not move the marker
  // off the one they are on.
  assert.equal(startsFree({ invoiceSubscriptionId: 'sub_old', currentSubscriptionId: 'sub_new' }), false);
  assert.equal(startsFree({ currentSubscriptionId: null }), false);
  // A total that is missing reads as owed, as everywhere else.
  assert.equal(startsFree({ total: null }), false);
});

test('the audit trail recovers free first periods, and leaves trials out', () => {
  const rows = [
    // A referral month: $0 opening, the subscription never synced `trialing`.
    { userId: 'u_free', type: 'stripe_invoice_paid', message: invoicePaid({ sub: 'sub_free', amount: 0, reason: 'subscription_create' }) },
    // A trial's opening invoice reads exactly the same on the audit trail.
    { userId: 'u_trial', type: 'stripe_invoice_paid', message: invoicePaid({ sub: 'sub_trial', amount: 0, reason: 'subscription_create' }) },
    // Paid up front for real.
    { userId: 'u_paid', type: 'stripe_invoice_paid', message: invoicePaid({ sub: 'sub_paid', amount: 5900, reason: 'subscription_create' }) },
    // A renewal settled at $0.
    { userId: 'u_cycle', type: 'stripe_invoice_paid', message: invoicePaid({ sub: 'sub_cycle', amount: 0, reason: 'subscription_cycle' }) },
    // No member on the row, or not an invoice row at all.
    { userId: null, type: 'stripe_invoice_paid', message: invoicePaid({ sub: 'sub_orphan', amount: 0, reason: 'subscription_create' }) },
    { userId: 'u_sync', type: 'stripe_subscription_sync', message: 'Subscription sub_sync status=active tier=pro amount=0 billing_reason=subscription_create' },
  ];
  assert.deepEqual(freeFirstPeriodsFromAudit(rows, new Set(['sub_trial'])), [
    { userId: 'u_free', subId: 'sub_free' },
  ]);
});

test('the sync stream says which subscriptions began with a trial', () => {
  // The webhook's stripe_subscription_sync message, verbatim in shape.
  const sync = (sub: string, status: string) =>
    `Subscription ${sub} status=${status} tier=basic cancelAtPeriodEnd=false`;
  assert.deepEqual(
    [
      ...subscriptionsSeenTrialing([
        sync('sub_trial', 'trialing'),
        sync('sub_trial', 'active'),
        // The whole id, whatever it is made of.
        sync('sub_free_year', 'trialing'),
        // Opened free: active from the first sync.
        sync('sub_free', 'active'),
        sync('sub_late', 'past_due'),
        sync('sub_gone', 'incomplete_expired'),
        // A status merely starting with the word is not one.
        sync('sub_odd', 'trialing_ended'),
        // No subscription id to name.
        'Subscription status=trialing tier=basic',
      ]),
    ],
    ['sub_trial', 'sub_free_year'],
  );
});

// ── Whether money has been taken on a subscription (the first-charge reminders) ──

// A Pro monthly subscription that opened on a code 100% off for three months:
// the opening invoice and two renewals, all settled at $0.
const THREE_FREE_MONTHS = [
  invoicePaid({ id: 'in_open', sub: 'sub_free', amount: 0, reason: 'subscription_create' }),
  invoicePaid({ id: 'in_m2', sub: 'sub_free', amount: 0, reason: 'subscription_cycle' }),
  invoicePaid({ id: 'in_m3', sub: 'sub_free', amount: 0, reason: 'subscription_cycle' }),
];
const NO_IMPORT: Array<{ subscriptionId: string | null; status: string; amountPaid: number }> = [];

test('$0 renewals under a longer free code are not money taken', () => {
  // The admin pointer moved on each of these before the webhook learned to
  // skip them, which is why the reminders read the invoices themselves.
  assert.deepEqual(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: THREE_FREE_MONTHS, importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewals: 2 },
  );
  // Only the opening invoice so far: one free period, nothing taken.
  assert.deepEqual(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: THREE_FREE_MONTHS.slice(0, 1), importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewals: 0 },
  );
  // No records at all reads the same way.
  assert.deepEqual(readSubscriptionCharges('sub_free', { invoicePaidMessages: [], importedInvoices: NO_IMPORT }), {
    charged: false,
    freeRenewals: 0,
  });
});

test("a trial's first bill a discount covered is a free renewal, and the next real charge its first", () => {
  // The Basic monthly trial with the refer-a-friend month stacked on it: the
  // trial opens on a $0 invoice (no free period: the trial reminder's), and
  // the first bill after it is $0 too. As the webhook writes them, total= last.
  const trialThenFreeMonth = [
    invoicePaid({ id: 'in_trial', sub: 'sub_trial', amount: 0, reason: 'subscription_create', total: 0 }),
    invoicePaid({ id: 'in_m1', sub: 'sub_trial', amount: 0, reason: 'subscription_cycle', total: 0 }),
  ];
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', { invoicePaidMessages: trialThenFreeMonth, importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewals: 1 },
  );
  // A month a banked referral credit paid is free to the member too: nothing
  // was taken from their card, so the next real charge is still their first.
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', {
      invoicePaidMessages: [
        trialThenFreeMonth[0],
        invoicePaid({ id: 'in_m1', sub: 'sub_trial', amount: 0, reason: 'subscription_cycle', total: 3900 }),
      ],
      importedInvoices: NO_IMPORT,
    }),
    { charged: false, freeRenewals: 1 },
  );
  // Just the trial: nothing free yet.
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', { invoicePaidMessages: trialThenFreeMonth.slice(0, 1), importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewals: 0 },
  );
});

test('each free renewal is counted once, however many rows record it', () => {
  // A delivery the webhook retries after a failure writes its row again.
  const twice = [...THREE_FREE_MONTHS, THREE_FREE_MONTHS[1], THREE_FREE_MONTHS[2]];
  assert.equal(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: twice, importedInvoices: NO_IMPORT }).freeRenewals,
    2,
  );
  // A row whose invoice id cannot be read still counts, once per distinct row.
  const noId = 'paid for sub sub_free amount=0 billing_reason=subscription_cycle period_end=1 price=price_pro';
  assert.equal(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: [noId, noId], importedInvoices: NO_IMPORT }).freeRenewals,
    1,
  );
});

test('a trial a plan switch ended on a free month has that bill as its free period', () => {
  // Switching plans early in the trial ends it there and then
  // (app/api/billing/change-plan/route.ts, trial_end 'now'), and the switch
  // keeps the pending refer-a-friend month or once-only code
  // (core/switchDiscounts.ts), so the plan-change bill for the new plan is $0
  // and the first real charge comes a month later.
  const switchedOntoFreeMonth = [
    invoicePaid({ id: 'in_trial', sub: 'sub_trial', amount: 0, reason: 'subscription_create', total: 0 }),
    invoicePaid({ id: 'in_switch', sub: 'sub_trial', amount: 0, reason: 'subscription_update', total: 0 }),
  ];
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', { invoicePaidMessages: switchedOntoFreeMonth, importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewals: 1 },
  );
  // A redelivered webhook writes the row again: still one free period.
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', {
      invoicePaidMessages: [...switchedOntoFreeMonth, switchedOntoFreeMonth[1]],
      importedInvoices: NO_IMPORT,
    }),
    { charged: false, freeRenewals: 1 },
  );
  // A switch that charged for the new plan was the first payment.
  assert.deepEqual(
    readSubscriptionCharges('sub_trial', {
      invoicePaidMessages: [
        switchedOntoFreeMonth[0],
        invoicePaid({ id: 'in_switch', sub: 'sub_trial', amount: 5900, reason: 'subscription_update', total: 5900 }),
      ],
      importedInvoices: NO_IMPORT,
    }),
    { charged: true, freeRenewals: 0 },
  );
  // A $0 invoice drawn by hand bills no period of the plan.
  assert.equal(
    readSubscriptionCharges('sub_trial', {
      invoicePaidMessages: [invoicePaid({ id: 'in_x', sub: 'sub_trial', amount: 0, reason: 'manual', total: 0 })],
      importedInvoices: NO_IMPORT,
    }).freeRenewals,
    0,
  );
});

test('any invoice that took money on the subscription counts, in either record', () => {
  const firstRealCharge = invoicePaid({ id: 'in_m4', sub: 'sub_free', amount: 5900, reason: 'subscription_cycle' });
  assert.equal(
    readSubscriptionCharges('sub_free', {
      invoicePaidMessages: [...THREE_FREE_MONTHS, firstRealCharge],
      importedInvoices: NO_IMPORT,
    }).charged,
    true,
  );
  // A prorated charge for a plan switch is money too.
  assert.equal(
    readSubscriptionCharges('sub_free', {
      invoicePaidMessages: [invoicePaid({ sub: 'sub_free', amount: 1200, reason: 'subscription_update' })],
      importedInvoices: NO_IMPORT,
    }).charged,
    true,
  );
  // Only Stripe's imported list has it (the audit row is missing).
  assert.equal(
    readSubscriptionCharges('sub_free', {
      invoicePaidMessages: THREE_FREE_MONTHS,
      importedInvoices: [{ subscriptionId: 'sub_free', status: 'paid', amountPaid: 5900 }],
    }).charged,
    true,
  );
});

test("another subscription's payments say nothing about this one", () => {
  // A returning member's earlier subscription, and an id that merely starts
  // with this one's.
  const records = {
    invoicePaidMessages: [
      ...THREE_FREE_MONTHS,
      invoicePaid({ sub: 'sub_old', amount: 5900 }),
      invoicePaid({ sub: 'sub_free2', amount: 5900 }),
    ],
    importedInvoices: [
      { subscriptionId: 'sub_old', status: 'paid', amountPaid: 5900 },
      { subscriptionId: null, status: 'paid', amountPaid: 5900 },
    ],
  };
  assert.deepEqual(readSubscriptionCharges('sub_free', records), { charged: false, freeRenewals: 2 });
});

test('an amount that does not parse counts as money taken', () => {
  // Never tell a paying member their free period is ending.
  assert.equal(
    readSubscriptionCharges('sub_free', {
      invoicePaidMessages: ['Invoice in_1 paid for sub sub_free amount=unknown billing_reason=subscription_cycle'],
      importedInvoices: NO_IMPORT,
    }).charged,
    true,
  );
  assert.equal(
    readSubscriptionCharges('sub_free', {
      invoicePaidMessages: ['Invoice in_1 paid for sub sub_free billing_reason=subscription_cycle'],
      importedInvoices: NO_IMPORT,
    }).charged,
    true,
  );
});
