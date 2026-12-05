import test from 'node:test';
import assert from 'node:assert/strict';

import { computeMrr, DEFAULT_AMOUNTS, DEFAULT_MRR_CONFIG, type SubscriberBucket } from '../core/pricing.ts';
import {
  applyNetPricing,
  groupBillingInvoices,
  monthsFromPeriod,
  netMonthlyFor,
  netMrrByDay,
  type NetSubscriber,
  type PaidInvoice,
} from '../core/netMrr.ts';

const PRO_MONTHLY = 'price_pro_monthly';
const PRO_ANNUAL = 'price_pro_annual';
const BASIC_MONTHLY = 'price_basic_monthly';

function inv(over: Partial<PaidInvoice> & { subscriptionId: string }): PaidInvoice {
  return {
    priceId: PRO_MONTHLY,
    billingReason: 'subscription_cycle',
    amountPaidCents: 5900,
    refundedCents: 0,
    periodStart: '2026-11-05T15:00:00.000Z',
    periodEnd: '2026-12-05T15:00:00.000Z',
    paidAt: '2026-11-05T15:00:05.000Z',
    months: 1,
    ...over,
  };
}

function sub(over: Partial<NetSubscriber> & { subscriptionId: string }): NetSubscriber {
  return {
    priceId: PRO_MONTHLY,
    tier: 'pro',
    cadence: 'monthly',
    rate: 'list',
    state: 'active',
    freePeriod: false,
    ...over,
  };
}

function bucketsFor(subs: NetSubscriber[]): SubscriberBucket[] {
  const map = new Map<string, SubscriberBucket>();
  for (const s of subs) {
    const key = `${s.tier}|${s.cadence}|${s.rate}|${s.state}`;
    const b = map.get(key);
    if (b) b.count += 1;
    else map.set(key, { tier: s.tier, cadence: s.cadence, rate: s.rate, state: s.state, count: 1 });
  }
  return [...map.values()];
}

function snapshotFor(subs: NetSubscriber[], invoices: PaidInvoice[], unpricedActive = 0) {
  const list = computeMrr({
    buckets: bucketsFor(subs),
    unpricedActive,
    unpricedTrialing: 0,
    config: DEFAULT_MRR_CONFIG,
  });
  return applyNetPricing(list, subs, invoices, DEFAULT_AMOUNTS);
}

test('a period length reads as the cadence it is', () => {
  assert.equal(monthsFromPeriod('2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'), 1);
  assert.equal(monthsFromPeriod('2026-01-01T00:00:00Z', '2026-04-02T00:00:00Z'), 3);
  assert.equal(monthsFromPeriod('2026-06-01T00:00:00Z', '2027-06-01T00:00:00Z'), 12);
  assert.equal(monthsFromPeriod(null, '2026-06-01T00:00:00Z'), 1);
  assert.equal(monthsFromPeriod('2026-06-01T00:00:00Z', '2026-05-01T00:00:00Z'), 1);
});

test('a member on a 50%-off-for-a-year sale counts at what they pay, not list', () => {
  const subs = [sub({ subscriptionId: 'sub_bf' })];
  const snap = snapshotFor(subs, [inv({ subscriptionId: 'sub_bf', amountPaidCents: 2950 })]);
  assert.equal(snap.listMrr, 59);
  assert.equal(snap.estMrr, 29.5);
  assert.equal(snap.discountMrr, 29.5);
  assert.deepEqual(snap.netPricing, { fromInvoices: 1, freePeriod: 0, atList: 0 });
  assert.equal(snap.breakdown[0].paidTotal, 29.5);
});

test('an annual invoice is spread over twelve months', () => {
  const subs = [sub({ subscriptionId: 'sub_a', priceId: PRO_ANNUAL, cadence: 'annual' })];
  const snap = snapshotFor(subs, [
    inv({
      subscriptionId: 'sub_a',
      priceId: PRO_ANNUAL,
      amountPaidCents: 17940, // $299 at 40% off
      periodEnd: '2027-11-05T15:00:00.000Z',
      months: 12,
    }),
  ]);
  assert.equal(snap.estMrr, 179.4 / 12);
});

test('the newest invoice wins, so a coupon that ran out shows up at its next renewal', () => {
  const subs = [sub({ subscriptionId: 'sub_x' })];
  const snap = snapshotFor(subs, [
    inv({ subscriptionId: 'sub_x', amountPaidCents: 2950, periodStart: '2026-10-05T15:00:00.000Z' }),
    inv({ subscriptionId: 'sub_x', amountPaidCents: 5900, periodStart: '2026-11-05T15:00:00.000Z' }),
  ]);
  assert.equal(snap.estMrr, 59);
});

test('a refund comes off the invoice it refunded', () => {
  const subs = [sub({ subscriptionId: 'sub_r' })];
  const snap = snapshotFor(subs, [inv({ subscriptionId: 'sub_r', refundedCents: 5900 })]);
  assert.equal(snap.estMrr, 0);
});

test('a free first period counts $0, not list', () => {
  const subs = [sub({ subscriptionId: 'sub_free', freePeriod: true })];
  const snap = snapshotFor(subs, []);
  assert.equal(snap.estMrr, 0);
  assert.equal(snap.listMrr, 59);
  assert.deepEqual(snap.netPricing, { fromInvoices: 0, freePeriod: 1, atList: 0 });
});

test('no invoice for the current plan yet prices at list, and is counted', () => {
  const subs = [
    sub({ subscriptionId: 'sub_new' }),
    // Switched to Basic: the only invoice on the subscription is the Pro one.
    sub({ subscriptionId: 'sub_switch', priceId: BASIC_MONTHLY, tier: 'basic' }),
  ];
  const snap = snapshotFor(subs, [inv({ subscriptionId: 'sub_switch', priceId: PRO_MONTHLY })]);
  assert.equal(snap.estMrr, 59 + 39);
  assert.deepEqual(snap.netPricing, { fromInvoices: 0, freePeriod: 0, atList: 2 });
});

test('an invoice with no price id still counts when its period matches the plan', () => {
  const s = sub({ subscriptionId: 'sub_old' });
  const grouped = groupBillingInvoices([inv({ subscriptionId: 'sub_old', priceId: null, amountPaidCents: 4900 })]);
  assert.deepEqual(netMonthlyFor(s, grouped, DEFAULT_AMOUNTS), { monthly: 49, source: 'invoice' });
  const annual = sub({ subscriptionId: 'sub_old', priceId: PRO_ANNUAL, cadence: 'annual' });
  assert.equal(netMonthlyFor(annual, grouped, DEFAULT_AMOUNTS).source, 'list');
});

test('plan-change prorations are never read as a monthly price', () => {
  const subs = [sub({ subscriptionId: 'sub_p' })];
  const snap = snapshotFor(subs, [
    inv({ subscriptionId: 'sub_p', billingReason: 'subscription_update', amountPaidCents: 1200 }),
  ]);
  assert.equal(snap.netPricing?.atList, 1);
  assert.equal(snap.estMrr, 59);
});

test('progress, gap, ARPU and subscribers to target follow the net figure', () => {
  const subs = [
    sub({ subscriptionId: 's1' }),
    sub({ subscriptionId: 's2' }),
    sub({ subscriptionId: 's3', state: 'trialing', priceId: BASIC_MONTHLY, tier: 'basic' }),
  ];
  const snap = snapshotFor(
    subs,
    [inv({ subscriptionId: 's1', amountPaidCents: 2950 }), inv({ subscriptionId: 's2' })],
    1,
  );
  assert.equal(snap.estMrr, 88.5);
  // Unpriced active subscribers stay out of the ARPU denominator.
  assert.equal(snap.arpu, 44.25);
  // Trials have paid nothing: added at list on top of what members pay.
  assert.equal(snap.committedMrr, 88.5 + 39);
  assert.equal(snap.gapMrr, snap.targetMrr - 88.5);
  assert.equal(snap.progressPct, (88.5 / snap.targetMrr) * 100);
  assert.equal(snap.subscribersToTarget, Math.ceil((snap.targetMrr - 88.5) / 44.25));
  const trialRow = snap.breakdown.find((r) => r.state === 'trialing');
  assert.equal(trialRow?.paidTotal, null);
});

test('history counts each invoice on the days it paid for, never the end day twice', () => {
  const days = ['2026-11-04', '2026-11-05', '2026-11-06', '2026-12-04', '2026-12-05', '2026-12-06'];
  const invoices = [
    inv({ subscriptionId: 'h1', amountPaidCents: 2950, periodStart: '2026-11-05T15:00:00Z', periodEnd: '2026-12-05T15:00:00Z' }),
    inv({ subscriptionId: 'h1', amountPaidCents: 2950, periodStart: '2026-12-05T15:00:00Z', periodEnd: '2027-01-05T15:00:00Z' }),
  ];
  const byDay = netMrrByDay(invoices, days, (iso) => iso.slice(0, 10));
  assert.deepEqual([...byDay.values()], [0, 29.5, 29.5, 29.5, 29.5, 29.5]);
});

test('history carries an active member forward until their renewal is imported', () => {
  const days = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  const invoices = [
    inv({ subscriptionId: 'live', periodStart: '2026-11-04T15:00:00Z', periodEnd: '2026-12-04T15:00:00Z' }),
    inv({ subscriptionId: 'gone', periodStart: '2026-11-04T15:00:00Z', periodEnd: '2026-12-04T15:00:00Z' }),
  ];
  const byDay = netMrrByDay(invoices, days, (iso) => iso.slice(0, 10), {
    subscriptionIds: new Set(['live']),
    throughDay: '2026-12-05',
  });
  // 'gone' stops at its period end; 'live' counts through today, not beyond.
  assert.deepEqual([...byDay.values()], [118, 59, 59, 0]);
});

test('history skips prorations, refunded invoices and rows with no period', () => {
  const days = ['2026-11-10'];
  const invoices = [
    inv({ subscriptionId: 'a', billingReason: 'subscription_update' }),
    inv({ subscriptionId: 'b', refundedCents: 5900 }),
    inv({ subscriptionId: 'c', periodStart: null }),
    inv({ subscriptionId: 'd', amountPaidCents: 3900 }),
  ];
  const byDay = netMrrByDay(invoices, days, (iso) => iso.slice(0, 10));
  assert.equal(byDay.get('2026-11-10'), 39);
});
