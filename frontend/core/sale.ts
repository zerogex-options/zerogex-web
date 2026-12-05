// Sales: a percentage off the first year of any plan, for a first-time member
// who PAYS TODAY. Black Friday 2026 (50% off) and the 2026 holiday sale (40%
// off) are the same offer at different rates, so they share every rule here.
// One PURE module (no Stripe, no DB, no clock, and env only through a reader the
// caller passes in), so the pricing page, checkout, the session and the unit
// tests all read the same answers. core/stripe.ts reads the env for checkout
// (getOpenSale); scripts/setup-sale.mts creates and checks each sale's Stripe
// coupon.
//
// THE OFFER
//   • A sale's percentOff off every payment in the member's first 12 months, on
//     every plan: twelve monthly payments, four quarterly payments, or the first
//     annual payment. One Stripe coupon (percent off, repeating for 12 months)
//     does all six plans, because a repeating coupon discounts every invoice
//     inside its window whatever the billing period.
//   • First-time members only: an account that has never held a subscription,
//     the same rule as the free trial. A member who has paid before, or let a
//     trial lapse, is not eligible: the win-back owns them, and a sale open to
//     them would invite current members to cancel and come back at the sale
//     price.
//   • Paid today, never with a free trial. On every plan but Basic monthly
//     that changes nothing: those plans are paid up front already. On Basic
//     monthly the member chooses: the sale price, charged today, or the regular
//     7-day free trial at the regular price.
//   • Final: NOT covered by the 7-day money-back guarantee, on any plan. The
//     Black Friday 2026 sale covered sale purchases; from the 2026-12-03 Terms
//     on, a sale price is final, and checkout leaves the money_back stamp off
//     (app/api/billing/checkout/route.ts). The pricing page, the checkout terms
//     line and the help pages all say so before payment.
//   • Exclusive: it replaces a referral or partner discount for that checkout
//     rather than stacking with it. Both are worth less than the sale (the
//     referral bonus is at most a month, the partner rate 25%), so nobody gets
//     a worse deal than the page shows them. Partner commission follows
//     users.referred_by_code, not the coupon, so it is unaffected.
//   • Never over a campaign rate: an account that signed up through a campaign
//     code (the business card's TARGET, core/campaigns.ts) keeps its campaign
//     rate, and neither sees the sale nor gets it. The card's 50% off the first
//     year is at least as good as any sale here; a sale that replaced it would
//     charge a cardholder more than the card promised.
//
// THE WINDOW
//   <SALE>_START_AT (optional) to <SALE>_END_AT, start inclusive and end
//   exclusive, like PROMO_END_AT. Both are instants: the end of Thursday,
//   December 31 in New York is 2027-01-01T04:59:59Z (EST is UTC-5). Set them
//   ahead of time and the sale opens and closes on its own. With no start the
//   sale opens as soon as its env is read.
//
// Locked down in tests/sale.test.ts.

import { CADENCE_MONTHS, LIST_PRICE_USD, type Sku } from './billingPlans.ts';

// ---------------------------------------------------------------------------
// The sales
// ---------------------------------------------------------------------------

export type SaleId = 'black_friday_2026' | 'holiday_2026';

export type Sale = {
  id: SaleId;
  percentOff: number;
  // How many months of payments the discount covers. 12 reads as "your first
  // year" on every billing period.
  months: number;
  // The env keys it is configured by, in frontend/.env.local.
  env: { couponId: string; startAt: string; endAt: string };
  // What scripts/setup-sale.mts creates by default: the Stripe coupon id and
  // the window it prints for .env.local (a null start opens the sale on the
  // restart that loads it).
  defaults: { couponId: string; startAt: string | null; endAt: string };
};

// Newest first. If two windows were ever configured to overlap, the first sale
// here that is on wins (findOpenSale); scripts/setup-sale.mts warns about it.
// A finished sale stays in this list for good: its coupon id has to stay in
// .env.local so a later plan switch still recognizes its members
// (core/switchDiscounts.ts).
export const SALES: readonly Sale[] = [
  {
    id: 'holiday_2026',
    percentOff: 40,
    months: 12,
    env: {
      couponId: 'STRIPE_COUPON_HOLIDAY_SALE',
      startAt: 'HOLIDAY_SALE_START_AT',
      endAt: 'HOLIDAY_SALE_END_AT',
    },
    defaults: {
      couponId: 'ZGX_HOLIDAY_2026_40_OFF_12M',
      startAt: null,
      // 11:59:59 PM ET, Thursday, December 31, 2026.
      endAt: '2027-01-01T04:59:59Z',
    },
  },
  {
    id: 'black_friday_2026',
    percentOff: 50,
    months: 12,
    env: {
      couponId: 'STRIPE_COUPON_BLACK_FRIDAY',
      startAt: 'BLACK_FRIDAY_START_AT',
      endAt: 'BLACK_FRIDAY_END_AT',
    },
    defaults: {
      couponId: 'ZGX_BLACK_FRIDAY_2026_50_OFF_12M',
      // 12:00 AM ET, Thursday, November 19 to 11:59:59 PM ET, Tuesday, December 1.
      startAt: '2026-11-19T05:00:00Z',
      endAt: '2026-12-02T04:59:59Z',
    },
  },
];

export function getSale(id: unknown): Sale | null {
  return SALES.find((sale) => sale.id === id) ?? null;
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

export type SaleWindow = {
  // Null when no start is set: open from the moment the env is read.
  startMs: number | null;
  endMs: number;
};

function parseInstant(raw: string | null | undefined): number | null | 'invalid' {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 'invalid';
}

// The configured window, or null when there is none or it cannot be trusted:
// no end, an end or start that does not parse, or a start at or after the end.
// Null means closed. A garbled value must close the sale rather than open it
// with no end, and must never take checkout down.
export function parseSaleWindow(
  startAt: string | null | undefined,
  endAt: string | null | undefined,
): SaleWindow | null {
  const endMs = parseInstant(endAt);
  if (endMs === null || endMs === 'invalid') return null;
  const startMs = parseInstant(startAt);
  if (startMs === 'invalid') return null;
  if (startMs !== null && startMs >= endMs) return null;
  return { startMs, endMs };
}

export function isSaleWindowOpen(window: SaleWindow | null, nowMs: number): boolean {
  if (!window) return false;
  if (window.startMs !== null && nowMs < window.startMs) return false;
  return nowMs < window.endMs;
}

export type SaleConfig = {
  couponId: string | null | undefined;
  startAt: string | null | undefined;
  endAt: string | null | undefined;
};

// A sale's window while it is on (the coupon is configured and now is inside
// the window); null otherwise. A blank coupon counts as unset:
// deploy/steps/036.billing seeds blank placeholders (KEY=).
export function openSaleWindow(config: SaleConfig, nowMs: number): SaleWindow | null {
  if (!(config.couponId ?? '').trim()) return null;
  const saleWindow = parseSaleWindow(config.startAt, config.endAt);
  return isSaleWindowOpen(saleWindow, nowMs) ? saleWindow : null;
}

// Reads one env key; process.env in the app, the parsed .env.local in a script.
export type EnvReader = (key: string) => string | null | undefined;

export type OpenSale = { sale: Sale; couponId: string; window: SaleWindow };

// The sale that is on right now, or null. The one definition of "on" that
// checkout (core/stripe.ts getOpenSale), the pricing page, the session's
// banner and the daily levels email all read, so they can never disagree.
export function findOpenSale(readEnv: EnvReader, nowMs: number): OpenSale | null {
  for (const sale of SALES) {
    const couponId = (readEnv(sale.env.couponId) ?? '').trim();
    const saleWindow = openSaleWindow(
      { couponId, startAt: readEnv(sale.env.startAt), endAt: readEnv(sale.env.endAt) },
      nowMs,
    );
    if (saleWindow) return { sale, couponId, window: saleWindow };
  }
  return null;
}

// Every sale coupon configured, on or not. A plan switch reads it to recognize
// a member on a sale rate, whose coupon stays as it is (core/switchDiscounts.ts).
export function configuredSaleCouponIds(readEnv: EnvReader): string[] {
  const ids = new Set<string>();
  for (const sale of SALES) {
    const couponId = (readEnv(sale.env.couponId) ?? '').trim();
    if (couponId) ids.add(couponId);
  }
  return [...ids];
}

// What a page needs to show the open sale: serializable, so it can cross from
// the server to the client (the pricing page's props, the session response).
export type SaleOffer = {
  id: SaleId;
  percentOff: number;
  months: number;
  // When the sale ends (ISO).
  endsAt: string;
};

export function saleOfferFrom(open: OpenSale | null): SaleOffer | null {
  if (!open) return null;
  return {
    id: open.sale.id,
    percentOff: open.sale.percentOff,
    months: open.sale.months,
    endsAt: new Date(open.window.endMs).toISOString(),
  };
}

// Whether the site-wide sale banner is for this signed-in member: someone
// checkout would sell the sale to, which means a free account ('public') with
// no live subscription or trial that has never held one, and that did not sign
// up through a campaign code (its campaign rate stands instead). A paid tier
// with no subscription (a comped member, a creator partner) already has the
// product, so it doesn't see the banner. An admin sees it as a preview, as on
// /pricing: an admin can't subscribe, so nothing can be bought from it.
export function showsSaleBanner(member: {
  tier: string;
  hasActiveSubscription: boolean;
  hasHeldSubscription: boolean;
  campaignMember: boolean;
}): boolean {
  if (member.tier !== 'public' && member.tier !== 'admin') return false;
  if (member.tier === 'public' && member.campaignMember) return false;
  return !member.hasActiveSubscription && !member.hasHeldSubscription;
}

// The last day of the sale as the page states it, in New York time and the
// member's language: "Thursday, December 31". Formatted one second before the
// end, so an end set at midnight reads as the day it closes rather than the
// day after.
export function formatSaleDeadline(endMs: number, locale: string = 'en-US'): string {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: 'America/New_York',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  };
  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(endMs - 1000));
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(new Date(endMs - 1000));
  }
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

// What one payment costs at the sale price, in dollars to the cent. Stripe
// takes the percentage off the amount in cents and rounds to the cent, and so
// does this. Every plan comes out exact at both rates: at 40%, $23.40, $35.40,
// $45, $69, $119.40 and $179.40; at 50%, $19.50, $29.50, $37.50, $57.50,
// $99.50 and $149.50.
export function salePriceUsd(sku: Sku, sale: { percentOff: number }): number {
  const listCents = LIST_PRICE_USD[sku.tier][sku.cadence] * 100;
  const offCents = Math.round((listCents * sale.percentOff) / 100);
  return (listCents - offCents) / 100;
}

// The sale price spread over the months one payment covers, to the cent.
export function salePerMonthUsd(sku: Sku, sale: { percentOff: number }): number {
  return Math.round((salePriceUsd(sku, sale) / CADENCE_MONTHS[sku.cadence]) * 100) / 100;
}

// How many payments the discount covers on this billing period: 12 monthly, 4
// quarterly, 1 annual.
export function salePayments(sku: Sku, sale: { months: number }): number {
  return Math.max(1, Math.floor(sale.months / CADENCE_MONTHS[sku.cadence]));
}

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------

export type SaleCheckoutInput = {
  // A sale is on (core/stripe.ts getOpenSale) and, when the member asked for
  // one, it is the sale they asked for.
  saleOpen: boolean;
  // The account has never held a subscription of any kind (checkout's
  // hasHeldSubscriptionBefore, negated): the free-trial population.
  firstTime: boolean;
  // The account signed up through a campaign code (core/campaigns.ts): its
  // campaign rate stands, and the sale is not for it.
  campaignMember: boolean;
  // Whether this checkout would start a free trial without the sale: the
  // Basic monthly trial, or the extended reactivation trial an invited member
  // gets on any plan.
  trialOtherwise: boolean;
  // The member picked the sale price on the pricing page. The page sends it
  // whenever it showed them the sale price on the plan they chose, so a sale
  // that closed between page load and click is refused rather than charged at
  // a price they were not shown.
  saleRequested: boolean;
};

export type SaleRefusal = 'closed' | 'not_first_time' | 'campaign';

export type SaleCheckoutDecision = { kind: 'sale' } | { kind: 'none' } | { kind: 'refuse'; reason: SaleRefusal };

// Whether this checkout is sold at the sale price.
//
//   • Asked for: sold at the sale price if the sale is on and the member is
//     first-time with no campaign rate, even on a plan that would otherwise
//     trial (that is the choice the Basic monthly card offers). Otherwise
//     refused, with a reason the page can show.
//   • Not asked for: a first-time member checking out a plan that is paid
//     today anyway still gets the sale price, so a checkout started anywhere
//     but the pricing page cannot charge more than the page advertises. A
//     checkout that would start a trial keeps its trial and the regular price:
//     the sale is never given alongside a free trial.
export function decideSaleCheckout(input: SaleCheckoutInput): SaleCheckoutDecision {
  if (input.saleRequested) {
    if (!input.saleOpen) return { kind: 'refuse', reason: 'closed' };
    if (!input.firstTime) return { kind: 'refuse', reason: 'not_first_time' };
    if (input.campaignMember) return { kind: 'refuse', reason: 'campaign' };
    return { kind: 'sale' };
  }
  if (input.saleOpen && input.firstTime && !input.campaignMember && !input.trialOtherwise) {
    return { kind: 'sale' };
  }
  return { kind: 'none' };
}

// What checkout tells a member whose sale request it refused. 'closed' covers
// both sides of the window (not open yet, or over), so it names neither.
export const SALE_REFUSAL_MESSAGE: Record<SaleRefusal, string> = {
  closed:
    "That sale isn't on right now, so that price isn't available. Refresh the page to see current prices.",
  not_first_time:
    'The sale price is for new members only. Refresh the page to see the plans available to you.',
  campaign:
    'The discount you signed up with applies instead of the sale price. Refresh the page to see your price.',
};
