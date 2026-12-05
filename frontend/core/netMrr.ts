// What members actually pay: MRR net of sale, promo, save and founding
// discounts, read off Stripe's own invoices instead of the plan catalogue.
//
// WHY THIS EXISTS. The income-replacement card priced every subscriber at the
// list (or founding) rate of their plan, and said so: "promo-rate subs price at
// list, so treat it as a close estimate". That was close while the only
// discount was the October $10-off promo. It stopped being close when the Black
// Friday sale (50% off every payment for a year) and the holiday sale (40% off
// for a year) landed: on 2026-12-05 the card read $10,961 while members were
// paying roughly $9,250, and the gap keeps growing through December before it
// shrinks back as those coupons run out in late 2027. A target tracked against
// the list figure would be reached on the dashboard months before it is reached
// in the bank.
//
// THE RULE. A member's monthly amount is the latest billing-period invoice paid
// on their CURRENT subscription at their CURRENT price (a first payment or a
// renewal; never a plan-change proration), less anything refunded on it, spread
// over the months it pays for. A repeating coupon is on every one of those
// invoices, so the figure tracks the coupon for exactly as long as it lasts and
// returns to full price on the first renewal after it ends, with no coupon
// bookkeeping here at all.
//
// Two cases cannot be read off an invoice and are said out loud instead:
//   * a member in a FREE FIRST PERIOD (users.free_first_period_subscription_id:
//     the refer-a-friend free month, a 100%-off code) is paying $0 and counts $0;
//     Stripe never issues a paid invoice for that period and the importer skips
//     $0 invoices on purpose;
//   * a member with no matching invoice yet (they subscribed or switched plans
//     since the nightly import) is priced at list, as before, and counted, so
//     the card can say how many are.
//
// Pure: no DB, no env, no `server-only`, so it runs under node --test. The
// monitoring layer reads the rows (core/monitoring.ts) and hands them here.

import { CADENCE_MONTHS, type BillableTier, type BillingCadence } from './billingPlans.ts';
import type { AmountTable, MrrBreakdownRow, MrrSnapshot, RateClass, SubscriptionState } from './pricing.ts';

// Only these are billing periods. A `subscription_update` invoice is a plan
// change: real money, but its amount is the new price less a credit for the
// unused old plan, so it says nothing about what the member pays each month.
export const BILLING_PERIOD_REASONS: ReadonlySet<string> = new Set([
  'subscription_create',
  'subscription_cycle',
]);

// One paid invoice, as imported into stripe_invoice_history, plus whatever was
// refunded on it (money-back guarantee and courtesy refunds).
export type PaidInvoice = {
  subscriptionId: string | null;
  priceId: string | null;
  billingReason: string | null;
  amountPaidCents: number;
  refundedCents: number;
  // ISO instants of the period the invoice pays for. Null on rows imported
  // without a line period; those fall back to `paidAt` for ordering and count
  // as one month.
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string;
  // Months the invoice pays for: the plan's cadence when its price id is known,
  // else read off the period length (monthsFromPeriod). Set by the caller.
  months: number;
};

// One active or trialing subscriber, classified the way the MRR card groups
// them (tier, cadence, rate, state), plus what the net figure needs.
export type NetSubscriber = {
  subscriptionId: string | null;
  priceId: string | null;
  tier: BillableTier;
  cadence: BillingCadence;
  rate: RateClass;
  state: SubscriptionState;
  // Active on a subscription whose first period a discount covered in full,
  // with nothing charged on it yet.
  freePeriod: boolean;
};

export type NetPriceSource = 'invoice' | 'free-period' | 'list';

// How the active subscribers were priced, so the card can say how much of the
// figure came from real invoices.
export type NetPricingCounts = {
  fromInvoices: number;
  freePeriod: number;
  atList: number;
};

const DAY_MS = 86_400_000;

// Billing months from a period's length: about 30, 91 or 365 days. Snapped to
// the three cadences that exist, so a 28-day February or a 92-day quarter still
// reads as what it is.
export function monthsFromPeriod(periodStart: string | null, periodEnd: string | null): number {
  if (!periodStart || !periodEnd) return 1;
  const start = Date.parse(periodStart);
  const end = Date.parse(periodEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  const days = (end - start) / DAY_MS;
  if (days <= 45) return 1;
  if (days <= 135) return 3;
  return 12;
}

function netCents(inv: PaidInvoice): number {
  return Math.max(0, inv.amountPaidCents - Math.max(0, inv.refundedCents));
}

function sortKey(inv: PaidInvoice): string {
  return inv.periodStart ?? inv.paidAt;
}

// Billing-period invoices grouped by subscription, newest period first.
export function groupBillingInvoices(invoices: readonly PaidInvoice[]): Map<string, PaidInvoice[]> {
  const bySub = new Map<string, PaidInvoice[]>();
  for (const inv of invoices) {
    if (!inv.subscriptionId) continue;
    if (!inv.billingReason || !BILLING_PERIOD_REASONS.has(inv.billingReason)) continue;
    const list = bySub.get(inv.subscriptionId);
    if (list) list.push(inv);
    else bySub.set(inv.subscriptionId, [inv]);
  }
  for (const list of bySub.values()) {
    list.sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : sortKey(a) > sortKey(b) ? -1 : 0));
  }
  return bySub;
}

// What one subscriber pays per month, and where the number came from.
export function netMonthlyFor(
  sub: NetSubscriber,
  invoicesBySub: ReadonlyMap<string, readonly PaidInvoice[]>,
  amounts: AmountTable,
): { monthly: number; source: NetPriceSource } {
  if (sub.freePeriod) return { monthly: 0, source: 'free-period' };
  const cadenceMonths = CADENCE_MONTHS[sub.cadence];
  const candidates = sub.subscriptionId ? invoicesBySub.get(sub.subscriptionId) ?? [] : [];
  // The newest invoice at the member's current price. An invoice with no price
  // id recorded (older Stripe API shapes) still counts when its period matches
  // the plan's cadence; one at a different price is the plan they switched
  // away from and is skipped.
  const match = candidates.find((inv) =>
    inv.priceId ? inv.priceId === sub.priceId : inv.months === cadenceMonths,
  );
  if (match) {
    return { monthly: netCents(match) / 100 / cadenceMonths, source: 'invoice' };
  }
  return { monthly: amounts[sub.tier][sub.cadence][sub.rate], source: 'list' };
}

function rowKey(r: { tier: string; cadence: string; rate: string; state: string }): string {
  return `${r.tier}|${r.cadence}|${r.rate}|${r.state}`;
}

// Re-price a list-price snapshot (computeMrr) at what members actually pay.
// estMrr becomes the net figure and everything derived from it (ARR, ARPU,
// progress, gap, subscribers to target) follows; the list figure is kept as
// listMrr, and the difference as discountMrr. Trials have paid nothing yet,
// so "paying + trials" adds them at the price their plan lists.
export function applyNetPricing(
  list: MrrSnapshot,
  subs: readonly NetSubscriber[],
  invoices: readonly PaidInvoice[],
  amounts: AmountTable,
): MrrSnapshot {
  const invoicesBySub = groupBillingInvoices(invoices);
  const paidByRow = new Map<string, number>();
  const counts: NetPricingCounts = { fromInvoices: 0, freePeriod: 0, atList: 0 };
  let netMrr = 0;
  for (const sub of subs) {
    if (sub.state !== 'active') continue;
    const { monthly, source } = netMonthlyFor(sub, invoicesBySub, amounts);
    netMrr += monthly;
    paidByRow.set(rowKey(sub), (paidByRow.get(rowKey(sub)) ?? 0) + monthly);
    if (source === 'invoice') counts.fromInvoices += 1;
    else if (source === 'free-period') counts.freePeriod += 1;
    else counts.atList += 1;
  }

  const breakdown: MrrBreakdownRow[] = list.breakdown.map((row) => {
    if (row.state !== 'active') return { ...row, paidTotal: null };
    return { ...row, paidTotal: paidByRow.get(rowKey(row)) ?? 0 };
  });

  const trialsAtList = Math.max(0, list.committedMrr - list.estMrr);
  const pricedActive = list.activeSubscribers - list.unpricedActive;
  const arpu = pricedActive > 0 ? netMrr / pricedActive : 0;
  const gapMrr = Math.max(0, list.targetMrr - netMrr);
  const progressPct =
    list.targetMrr > 0 ? Math.min(100, Math.max(0, (netMrr / list.targetMrr) * 100)) : 0;

  return {
    ...list,
    estMrr: netMrr,
    committedMrr: netMrr + trialsAtList,
    listMrr: list.estMrr,
    discountMrr: list.estMrr - netMrr,
    netPricing: counts,
    arpu,
    gapMrr,
    progressPct,
    subscribersToTarget: arpu > 0 ? Math.ceil(gapMrr / arpu) : null,
    breakdown,
  };
}

// The net figure for each past day: every billing-period invoice counts, at its
// monthly amount, on each day of the period it paid for (its start day up to,
// not including, its end day, so a renewal never double-counts the day it
// lands). This is what members were actually paying on that day; a refunded
// invoice counts only what was kept. `dayKeyOf` turns an ISO instant into the
// same ET day key the chart is drawn on.
//
// `carry` closes the one gap that coverage alone leaves: invoices arrive by a
// nightly import, so a member who renewed since it ran has an invoice that
// ended and no successor yet. For subscriptions still active (`subscriptionIds`)
// the newest invoice keeps counting through `throughDay`, the way the card's
// own figure carries it forward. Without it the last day or two would dip every
// morning, and a missed import would draw a cliff that never happened.
export function netMrrByDay(
  invoices: readonly PaidInvoice[],
  dayKeys: readonly string[],
  dayKeyOf: (iso: string) => string,
  carry?: { subscriptionIds: ReadonlySet<string>; throughDay: string },
): Map<string, number> {
  const out = new Map<string, number>();
  for (const day of dayKeys) out.set(day, 0);
  if (dayKeys.length === 0) return out;
  const first = dayKeys[0];
  const last = dayKeys[dayKeys.length - 1];

  // The newest billing-period invoice of each still-active subscription.
  const newestOfActive = new Set<PaidInvoice>();
  if (carry) {
    for (const [subId, list] of groupBillingInvoices(invoices)) {
      if (carry.subscriptionIds.has(subId) && list.length > 0) newestOfActive.add(list[0]);
    }
  }

  for (const inv of invoices) {
    if (!inv.billingReason || !BILLING_PERIOD_REASONS.has(inv.billingReason)) continue;
    if (!inv.periodStart || !inv.periodEnd) continue;
    const monthly = netCents(inv) / 100 / Math.max(1, inv.months);
    if (monthly <= 0) continue;
    const startKey = dayKeyOf(inv.periodStart);
    const endKey = dayKeyOf(inv.periodEnd);
    // Inclusive last day this invoice counts on.
    const carried = carry && newestOfActive.has(inv) && carry.throughDay >= endKey;
    if (startKey > last) continue;
    if (!carried && endKey <= first) continue;
    for (const day of dayKeys) {
      if (day < startKey) continue;
      const covered = carried ? day <= carry.throughDay : day < endKey;
      if (covered) out.set(day, (out.get(day) ?? 0) + monthly);
    }
  }
  return out;
}
