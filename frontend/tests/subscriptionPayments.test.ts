import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptsSubscriptionPaymentStamp,
  freeFirstPeriodsFromAudit,
  isFreeFirstPeriodInvoice,
  isPaidUpFrontSignup,
  isSubscriptionPaymentEvidence,
  readSubscriptionCharges,
  SUBSCRIPTION_PAYMENT_AUDIT_TYPES,
} from '../core/subscriptionPayments.ts';
import { buildSubscriberLedger, type LedgerPaymentEvent } from '../core/subscriberBucket.ts';

// The rule deciding which audit rows prove a SUBSCRIPTION's own invoice was
// paid, plus the ledger behaviour that depends on it. Both halves matter and
// they fail in opposite directions: too strict and a paying member is parked on
// Converting forever, too loose and every trial is marked paid on day one and
// the Converting band disappears.

// The real message shapes, verbatim from the writers:
//   stripe_invoice_paid   — app/api/webhooks/stripe/route.ts, the invoice.paid case
//   stripe_first_payment  — app/api/webhooks/stripe/route.ts, maybeStampFirstPayment
const invoicePaid = (over: { id?: string; sub?: string; amount?: number; reason?: string } = {}) =>
  `Invoice ${over.id ?? 'in_1'} paid for sub ${over.sub ?? 'sub_1'}`
  + ` amount=${over.amount ?? 1900}`
  + ` billing_reason=${over.reason ?? 'subscription_cycle'}`
  + ' period_end=1792064603 price=price_pro';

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
  // $0 for any OTHER reason is a real billing period bought with credit.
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

// ── The ledger, end to end ─────────────────────────────────────────────────

// What readSubscriptionPayments in core/monitoring.ts does to each audit row,
// reproduced here so these exercise the real shape rather than a tidied one.
function toPayments(
  rows: Array<{ type: string; message: string; at: string }>,
): LedgerPaymentEvent[] {
  return rows
    .filter((row) => isSubscriptionPaymentEvidence(row.type, row.message))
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
  // The admin pointer moves on each of these, which is why the reminders read
  // the invoices themselves.
  assert.deepEqual(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: THREE_FREE_MONTHS, importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewal: true },
  );
  // Only the opening invoice so far: one free period, nothing taken.
  assert.deepEqual(
    readSubscriptionCharges('sub_free', { invoicePaidMessages: THREE_FREE_MONTHS.slice(0, 1), importedInvoices: NO_IMPORT }),
    { charged: false, freeRenewal: false },
  );
  // No records at all reads the same way.
  assert.deepEqual(readSubscriptionCharges('sub_free', { invoicePaidMessages: [], importedInvoices: NO_IMPORT }), {
    charged: false,
    freeRenewal: false,
  });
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
  assert.deepEqual(readSubscriptionCharges('sub_free', records), { charged: false, freeRenewal: true });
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
