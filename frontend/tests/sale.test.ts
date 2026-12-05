import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The sales (core/sale.ts): the 2026 holiday sale and Black Friday 2026 before
// it. What each costs on each plan, when it is open, which one is on, who
// checkout sells it to, who the site-wide bar is for, and the page copy that
// states it. The prices are what the pricing page shows and the setup script
// checks the Stripe coupon against, so they are pinned here rather than trusted
// to stay in step by eye.

import {
  SALES,
  SALE_REFUSAL_MESSAGE,
  configuredSaleCouponIds,
  decideSaleCheckout,
  findOpenSale,
  formatSaleDeadline,
  getSale,
  isSaleWindowOpen,
  openSaleWindow,
  parseSaleWindow,
  saleOfferFrom,
  salePayments,
  salePerMonthUsd,
  salePriceUsd,
  showsSaleBanner,
  type Sale,
  type SaleCheckoutInput,
} from '../core/sale.ts';
import { SALE_NAMES, saleNames } from '../core/saleNames.ts';
import { BILLABLE_TIERS, BILLING_CADENCES, LIST_PRICE_USD, formatUsd } from '../core/billingPlans.ts';
import { LOCALES } from '../core/i18n/locales.ts';
import { dict } from '../app/pricing/Client.i18n.ts';
import { dict as barDict } from '../components/SaleBar.i18n.ts';

const fsRead = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

const HOLIDAY = getSale('holiday_2026') as Sale;
const BLACK_FRIDAY = getSale('black_friday_2026') as Sale;

const BF_START = '2026-11-19T05:00:00Z'; // 12:00 AM ET, Thursday, November 19
const BF_END = '2026-12-02T04:59:59Z'; // 11:59:59 PM ET, Tuesday, December 1
const HOLIDAY_END = '2027-01-01T04:59:59Z'; // 11:59:59 PM ET, Thursday, December 31

// --- the sales ------------------------------------------------------------------

test('the holiday sale is 40% off the first year, Black Friday was half off', () => {
  assert.ok(HOLIDAY && BLACK_FRIDAY);
  assert.equal(HOLIDAY.percentOff, 40);
  assert.equal(HOLIDAY.months, 12);
  assert.equal(BLACK_FRIDAY.percentOff, 50);
  assert.equal(BLACK_FRIDAY.months, 12);
  assert.equal(getSale('cyber_monday'), null);
  assert.equal(getSale(undefined), null);
});

test('each sale has its own env keys, coupon and window', () => {
  assert.deepEqual(HOLIDAY.env, {
    couponId: 'STRIPE_COUPON_HOLIDAY_SALE',
    startAt: 'HOLIDAY_SALE_START_AT',
    endAt: 'HOLIDAY_SALE_END_AT',
  });
  // Black Friday's keys are unchanged, so its coupon id, left in .env.local,
  // still marks its members on a plan switch.
  assert.deepEqual(BLACK_FRIDAY.env, {
    couponId: 'STRIPE_COUPON_BLACK_FRIDAY',
    startAt: 'BLACK_FRIDAY_START_AT',
    endAt: 'BLACK_FRIDAY_END_AT',
  });
  assert.deepEqual(HOLIDAY.defaults, {
    couponId: 'ZGX_HOLIDAY_2026_40_OFF_12M',
    startAt: null,
    endAt: HOLIDAY_END,
  });
  const keys = SALES.flatMap((sale) => Object.values(sale.env));
  assert.equal(new Set(keys).size, keys.length, 'no two sales share an env key');
  const ids = SALES.map((sale) => sale.id);
  assert.equal(new Set(ids).size, ids.length);
  const coupons = SALES.map((sale) => sale.defaults.couponId);
  assert.equal(new Set(coupons).size, coupons.length);
});

// --- prices ---------------------------------------------------------------------

test('every plan comes out at an exact holiday price, shown to the cent', () => {
  const expected = {
    basic: { monthly: 23.4, quarterly: 45, annual: 119.4 },
    pro: { monthly: 35.4, quarterly: 69, annual: 179.4 },
  };
  for (const tier of BILLABLE_TIERS) {
    for (const cadence of BILLING_CADENCES) {
      assert.equal(salePriceUsd({ tier, cadence }, HOLIDAY), expected[tier][cadence], `${tier} ${cadence}`);
    }
  }
  // The page formats with formatUsd, never the whole-dollar formatBilledUsd,
  // which would show $23.40 as $23.
  assert.equal(formatUsd(salePriceUsd({ tier: 'basic', cadence: 'monthly' }, HOLIDAY)), '$23.40');
  assert.equal(formatUsd(salePriceUsd({ tier: 'basic', cadence: 'quarterly' }, HOLIDAY)), '$45');
  assert.equal(formatUsd(salePriceUsd({ tier: 'pro', cadence: 'annual' }, HOLIDAY)), '$179.40');
});

test('Black Friday prices are unchanged', () => {
  const expected = {
    basic: { monthly: 19.5, quarterly: 37.5, annual: 99.5 },
    pro: { monthly: 29.5, quarterly: 57.5, annual: 149.5 },
  };
  for (const tier of BILLABLE_TIERS) {
    for (const cadence of BILLING_CADENCES) {
      assert.equal(salePriceUsd({ tier, cadence }, BLACK_FRIDAY), expected[tier][cadence], `${tier} ${cadence}`);
    }
  }
});

test('the sale price is the list price less the advertised share, on every plan, for every sale', () => {
  for (const sale of SALES) {
    for (const tier of BILLABLE_TIERS) {
      for (const cadence of BILLING_CADENCES) {
        const list = LIST_PRICE_USD[tier][cadence];
        const price = salePriceUsd({ tier, cadence }, sale);
        assert.equal(Math.round((1 - price / list) * 100), sale.percentOff, `${sale.id} ${tier} ${cadence}`);
        // Exact to the cent: what Stripe charges is what the page shows.
        assert.equal(Math.round(price * 100), price * 100, `${sale.id} ${tier} ${cadence} cents`);
      }
    }
  }
});

test('monthly equivalents and payments covered', () => {
  assert.equal(salePerMonthUsd({ tier: 'basic', cadence: 'monthly' }, HOLIDAY), 23.4);
  assert.equal(salePerMonthUsd({ tier: 'basic', cadence: 'quarterly' }, HOLIDAY), 15);
  assert.equal(salePerMonthUsd({ tier: 'basic', cadence: 'annual' }, HOLIDAY), 9.95);
  assert.equal(salePerMonthUsd({ tier: 'pro', cadence: 'monthly' }, HOLIDAY), 35.4);
  assert.equal(salePerMonthUsd({ tier: 'pro', cadence: 'quarterly' }, HOLIDAY), 23);
  assert.equal(salePerMonthUsd({ tier: 'pro', cadence: 'annual' }, HOLIDAY), 14.95);
  assert.equal(salePerMonthUsd({ tier: 'basic', cadence: 'annual' }, BLACK_FRIDAY), 8.29);
  // 12 months of payments: twelve monthly, four quarterly, one annual.
  assert.equal(salePayments({ tier: 'basic', cadence: 'monthly' }, HOLIDAY), 12);
  assert.equal(salePayments({ tier: 'pro', cadence: 'quarterly' }, HOLIDAY), 4);
  assert.equal(salePayments({ tier: 'pro', cadence: 'annual' }, HOLIDAY), 1);
});

// --- the window -----------------------------------------------------------------

test('the window: start inclusive, end exclusive', () => {
  const window = parseSaleWindow(BF_START, BF_END);
  assert.ok(window);
  const start = Date.parse(BF_START);
  const end = Date.parse(BF_END);
  assert.equal(isSaleWindowOpen(window, start - 1), false);
  assert.equal(isSaleWindowOpen(window, start), true);
  assert.equal(isSaleWindowOpen(window, end - 1), true);
  assert.equal(isSaleWindowOpen(window, end), false);
});

test('no start means open from now until the end', () => {
  const window = parseSaleWindow('', HOLIDAY_END);
  assert.deepEqual(window, { startMs: null, endMs: Date.parse(HOLIDAY_END) });
  assert.equal(isSaleWindowOpen(window, Date.parse('2026-12-05T12:00:00Z')), true);
  assert.equal(isSaleWindowOpen(window, Date.parse(HOLIDAY_END)), false);
});

test('a missing or garbled window closes the sale rather than opening it', () => {
  assert.equal(parseSaleWindow(BF_START, undefined), null);
  assert.equal(parseSaleWindow(BF_START, ''), null);
  assert.equal(parseSaleWindow(BF_START, 'December 31st'), null);
  assert.equal(parseSaleWindow('soon', BF_END), null);
  assert.equal(parseSaleWindow(BF_END, BF_START), null);
  assert.equal(parseSaleWindow(BF_END, BF_END), null);
  assert.equal(isSaleWindowOpen(null, Date.parse('2026-12-10T12:00:00Z')), false);
});

test('the page names the last day of the sale in New York time, in every language', () => {
  const end = Date.parse(HOLIDAY_END);
  assert.equal(formatSaleDeadline(end), 'Thursday, December 31');
  // An end set at exactly midnight still names the day the sale closes.
  assert.equal(formatSaleDeadline(Date.parse('2027-01-01T05:00:00Z')), 'Thursday, December 31');
  assert.equal(formatSaleDeadline(end, 'it'), 'giovedì 31 dicembre');
  assert.equal(formatSaleDeadline(end, 'de'), 'Donnerstag, 31. Dezember');
  assert.equal(formatSaleDeadline(end, 'es'), 'jueves, 31 de diciembre');
  assert.equal(formatSaleDeadline(end, 'fr'), 'jeudi 31 décembre');
  assert.equal(formatSaleDeadline(Date.parse(BF_END)), 'Tuesday, December 1');
});

// --- one definition of "on", and which sale -------------------------------------

test('a sale is on only with its coupon set and inside its window', () => {
  const inside = Date.parse('2026-11-23T14:00:00Z');
  const config = { couponId: 'ZGX_BLACK_FRIDAY_2026_50_OFF_12M', startAt: BF_START, endAt: BF_END };
  assert.deepEqual(openSaleWindow(config, inside), { startMs: Date.parse(BF_START), endMs: Date.parse(BF_END) });
  assert.equal(openSaleWindow({ ...config, couponId: '' }, inside), null);
  assert.equal(openSaleWindow({ ...config, couponId: '   ' }, inside), null);
  assert.equal(openSaleWindow({ ...config, couponId: undefined }, inside), null);
  assert.equal(openSaleWindow(config, Date.parse(BF_START) - 1), null);
  assert.equal(openSaleWindow(config, Date.parse(BF_END)), null);
  assert.equal(openSaleWindow({ ...config, endAt: 'soon' }, inside), null);
});

// The production .env.local after the holiday sale is set up: Black Friday's
// keys are still there (its coupon has to stay), its window long closed.
const PRODUCTION_ENV: Record<string, string> = {
  STRIPE_COUPON_BLACK_FRIDAY: 'ZGX_BLACK_FRIDAY_2026_50_OFF_12M',
  BLACK_FRIDAY_START_AT: BF_START,
  BLACK_FRIDAY_END_AT: BF_END,
  STRIPE_COUPON_HOLIDAY_SALE: 'ZGX_HOLIDAY_2026_40_OFF_12M',
  HOLIDAY_SALE_START_AT: '',
  HOLIDAY_SALE_END_AT: HOLIDAY_END,
};
const reader = (env: Record<string, string>) => (key: string) => env[key];

test('the holiday sale is the one on through December 31, and nothing after', () => {
  const open = findOpenSale(reader(PRODUCTION_ENV), Date.parse('2026-12-06T15:00:00Z'));
  assert.ok(open);
  assert.equal(open.sale.id, 'holiday_2026');
  assert.equal(open.couponId, 'ZGX_HOLIDAY_2026_40_OFF_12M');
  assert.equal(open.window.endMs, Date.parse(HOLIDAY_END));
  assert.equal(findOpenSale(reader(PRODUCTION_ENV), Date.parse(HOLIDAY_END) - 1)?.sale.id, 'holiday_2026');
  assert.equal(findOpenSale(reader(PRODUCTION_ENV), Date.parse(HOLIDAY_END)), null);
  // During Black Friday's window it was Black Friday (the holiday keys weren't
  // set then; with no start they would read as open, which is why the setup
  // script only prints them when asked to run the sale).
  const bfOnly = { ...PRODUCTION_ENV, STRIPE_COUPON_HOLIDAY_SALE: '' };
  assert.equal(findOpenSale(reader(bfOnly), Date.parse('2026-11-27T15:00:00Z'))?.sale.id, 'black_friday_2026');
  assert.equal(findOpenSale(reader(bfOnly), Date.parse('2026-12-06T15:00:00Z')), null);
});

test('with no coupon or no end, no sale is on', () => {
  const now = Date.parse('2026-12-06T15:00:00Z');
  assert.equal(findOpenSale(reader({}), now), null);
  assert.equal(findOpenSale(reader({ ...PRODUCTION_ENV, STRIPE_COUPON_HOLIDAY_SALE: ' ' }), now), null);
  assert.equal(findOpenSale(reader({ ...PRODUCTION_ENV, HOLIDAY_SALE_END_AT: '' }), now), null);
  assert.equal(findOpenSale(reader({ ...PRODUCTION_ENV, HOLIDAY_SALE_START_AT: '2026-12-07T05:00:00Z' }), now), null);
});

test('if two windows ever overlapped, the newest sale wins', () => {
  const overlapping = { ...PRODUCTION_ENV, BLACK_FRIDAY_END_AT: HOLIDAY_END };
  assert.equal(findOpenSale(reader(overlapping), Date.parse('2026-12-06T15:00:00Z'))?.sale.id, 'holiday_2026');
});

test('every configured sale coupon is known, open or not', () => {
  assert.deepEqual(configuredSaleCouponIds(reader(PRODUCTION_ENV)).sort(), [
    'ZGX_BLACK_FRIDAY_2026_50_OFF_12M',
    'ZGX_HOLIDAY_2026_40_OFF_12M',
  ]);
  assert.deepEqual(configuredSaleCouponIds(reader({ STRIPE_COUPON_HOLIDAY_SALE: '' })), []);
});

test('what a page is told about the open sale', () => {
  const open = findOpenSale(reader(PRODUCTION_ENV), Date.parse('2026-12-06T15:00:00Z'));
  assert.deepEqual(saleOfferFrom(open), {
    id: 'holiday_2026',
    percentOff: 40,
    months: 12,
    endsAt: '2027-01-01T04:59:59.000Z',
  });
  assert.equal(saleOfferFrom(null), null);
});

// --- who checkout sells it to ---------------------------------------------------

function decide(overrides: Partial<SaleCheckoutInput>) {
  return decideSaleCheckout({
    saleOpen: true,
    firstTime: true,
    campaignMember: false,
    trialOtherwise: false,
    saleRequested: false,
    ...overrides,
  });
}

test('a first-time member buying a plan that is paid today gets the sale, asked for or not', () => {
  assert.deepEqual(decide({ saleRequested: true }), { kind: 'sale' });
  // Not asked for (a checkout started anywhere but the pricing page): still the
  // sale, so nobody is charged more than the page advertises.
  assert.deepEqual(decide({ saleRequested: false }), { kind: 'sale' });
});

test('the sale never comes with a free trial', () => {
  // Basic monthly, or a reactivation invitee: the trial stays, at the regular
  // price, unless the member picks the sale.
  assert.deepEqual(decide({ trialOtherwise: true }), { kind: 'none' });
  // Picking the sale takes it, paid today (checkout drops the trial).
  assert.deepEqual(decide({ trialOtherwise: true, saleRequested: true }), { kind: 'sale' });
});

test('returning members and closed windows never get it', () => {
  assert.deepEqual(decide({ firstTime: false }), { kind: 'none' });
  assert.deepEqual(decide({ saleOpen: false }), { kind: 'none' });
  assert.deepEqual(decide({ saleOpen: false, trialOtherwise: true }), { kind: 'none' });
});

test('a campaign member keeps the campaign rate and is never sold the sale', () => {
  assert.deepEqual(decide({ campaignMember: true }), { kind: 'none' });
  assert.deepEqual(decide({ campaignMember: true, trialOtherwise: true }), { kind: 'none' });
  assert.deepEqual(decide({ campaignMember: true, saleRequested: true }), { kind: 'refuse', reason: 'campaign' });
});

test('asking for a sale that is not available is refused, not charged at another price', () => {
  assert.deepEqual(decide({ saleRequested: true, saleOpen: false }), { kind: 'refuse', reason: 'closed' });
  assert.deepEqual(decide({ saleRequested: true, firstTime: false }), { kind: 'refuse', reason: 'not_first_time' });
  // Closed wins: there is no point telling a returning member about eligibility
  // for a sale that is over.
  assert.deepEqual(decide({ saleRequested: true, saleOpen: false, firstTime: false }), {
    kind: 'refuse',
    reason: 'closed',
  });
  for (const message of Object.values(SALE_REFUSAL_MESSAGE)) {
    assert.match(message, /Refresh the page/);
    // Generic, so they stay true whichever sale was asked for.
    assert.doesNotMatch(message, /Black Friday|holiday/i);
  }
});

test('checkout asks for the sale it was shown: another sale, or a stale Black Friday page, is closed', () => {
  const route = fsRead('../app/api/billing/checkout/route.ts');
  assert.match(route, /openSale !== null && \(requestedSaleId === null \|\| openSale\.sale\.id === getSale\(requestedSaleId\)\?\.id\)/);
  assert.match(route, /body\.blackFriday === true\s+\? \('black_friday_2026' satisfies SaleId\)/);
  assert.match(route, /campaignMember: normalizeCampaignCode\(row\?\.referred_by_code \?\? null\) !== null/);
});

// --- who the site-wide bar is for ---------------------------------------------

test('the banner is for exactly who checkout sells the sale to (plus an admin, as a preview)', () => {
  const free = { tier: 'public', hasActiveSubscription: false, hasHeldSubscription: false, campaignMember: false };
  assert.equal(showsSaleBanner(free), true);
  assert.equal(showsSaleBanner({ ...free, tier: 'admin' }), true);
  // A current plan or trial, or one held before: checkout refuses them.
  assert.equal(showsSaleBanner({ ...free, hasActiveSubscription: true }), false);
  assert.equal(showsSaleBanner({ ...free, hasHeldSubscription: true }), false);
  // Signed up through a campaign code: their campaign rate stands.
  assert.equal(showsSaleBanner({ ...free, campaignMember: true }), false);
  // A paid tier with no subscription (comped, creator partner) already has it.
  assert.equal(showsSaleBanner({ ...free, tier: 'basic' }), false);
  assert.equal(showsSaleBanner({ ...free, tier: 'pro' }), false);
});

// --- the page copy ------------------------------------------------------------

const SALE_KEYS = [
  'saleBannerHeadline',
  'saleBannerTerms',
  'salePriceNoteMonthly',
  'salePriceNoteQuarterly',
  'salePriceNoteAnnual',
  'saleCtaLabel',
  'saleTrialInstead',
  'heroTrialSubtitleSale',
  'salePolicyBody',
  'saleFinalNote',
];

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

test('every sale string is in every language, with the same placeholders', () => {
  for (const key of SALE_KEYS) {
    const english = dict.en[key];
    assert.ok(english, `en is missing ${key}`);
    for (const locale of LOCALES) {
      const text = dict[locale]?.[key];
      assert.ok(text, `${locale} is missing ${key}`);
      assert.deepEqual(placeholders(text), placeholders(english), `${locale}.${key} placeholders`);
    }
  }
  for (const key of Object.keys(barDict.en)) {
    for (const locale of LOCALES) {
      const text = barDict[locale]?.[key];
      assert.ok(text, `sale bar: ${locale} is missing ${key}`);
      assert.deepEqual(placeholders(text), placeholders(barDict.en[key]), `sale bar: ${locale}.${key}`);
    }
  }
});

test('the page copy names no particular sale: the name comes from core/saleNames.ts', () => {
  for (const key of SALE_KEYS) {
    for (const locale of LOCALES) {
      assert.doesNotMatch(dict[locale]?.[key] ?? '', /Black Friday|Black-Friday/, `${locale}.${key}`);
    }
  }
  for (const locale of LOCALES) {
    assert.doesNotMatch(barDict[locale]?.text ?? '', /Black Friday|Black-Friday/, `sale bar ${locale}`);
  }
});

test('every sale is named in every language', () => {
  for (const sale of SALES) {
    for (const locale of LOCALES) {
      const names = SALE_NAMES[sale.id][locale];
      assert.ok(names, `${sale.id} ${locale}`);
      assert.ok(names.banner.startsWith('[ ') && names.banner.endsWith(' ]'), `${sale.id} ${locale} banner`);
      assert.ok(names.short.length > 0 && names.policy.endsWith('.'), `${sale.id} ${locale}`);
    }
  }
  assert.deepEqual(saleNames('holiday_2026', 'en'), {
    banner: '[ HOLIDAY SALE ]',
    short: 'Holiday sale',
    policy: 'Holiday sale.',
  });
  // A language the site doesn't speak falls back to English.
  assert.equal(saleNames('holiday_2026', 'pt').short, 'Holiday sale');
});

test('the copy states the terms checkout enforces', () => {
  // Paid today, never with the trial, final with no guarantee, first year only.
  assert.match(dict.en.saleBannerTerms, /pay today/);
  assert.match(dict.en.salePolicyBody, /Sale purchases are final: they aren’t covered by the 7-day money-back guarantee/);
  assert.match(dict.en.saleFinalNote, /^Sale price is final: no \{days\}-day money-back guarantee\.$/);
  assert.match(dict.en.salePolicyBody, /can’t be combined with a free trial or any other discount/);
  assert.match(dict.en.salePolicyBody, /renews at the regular price/);
  assert.match(dict.en.salePriceNoteMonthly, /12 monthly payments/);
  assert.match(dict.en.salePriceNoteQuarterly, /4 quarterly payments/);
  // The bar also reaches visitors who aren't signed in, so it says who it's for.
  assert.match(barDict.en.text, /^New members: /);
});
