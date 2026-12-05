import test from 'node:test';
import assert from 'node:assert/strict';

// What a sale's announcement states about the sale, and when it may go out
// (core/saleEmail.ts). The email's numbers must be the pricing page's numbers,
// and a real send must never reach people before the sale is on. Black Friday
// is the worked example below; the holiday sale's numbers follow it.

import {
  MIN_SALE_EMAIL_LEAD_HOURS,
  REQUIRED_SALE_PLACEHOLDERS,
  buildSaleEmailPlaceholders,
  saleEmailProblems,
  saleLastDayProblem,
} from '../core/saleEmail.ts';
import { formatUsd } from '../core/billingPlans.ts';
import { getSale, parseSaleWindow, salePriceUsd, type Sale } from '../core/sale.ts';

function sale(id: string): Sale {
  const found = getSale(id);
  assert.ok(found, id);
  return found;
}

const BLACK_FRIDAY = sale('black_friday_2026');
const HOLIDAY = sale('holiday_2026');

const START = '2026-11-19T05:00:00Z'; // 12:00 AM ET, Thursday, November 19
const END = '2026-12-02T04:59:59Z'; // 11:59:59 PM ET, Tuesday, December 1
const WINDOW = parseSaleWindow(START, END);
const HOUR = 3_600_000;

test('the email states the rate, the deadline and the prices the pricing page shows', () => {
  assert.deepEqual(buildSaleEmailPlaceholders(BLACK_FRIDAY, Date.parse(END)), {
    SALE_NAME: 'Black Friday',
    SALE_PERCENT: '50%',
    SALE_DEADLINE: '11:59 PM ET on Tuesday, December 1',
    SALE_DEADLINE_SHORT: 'December 1',
    SALE_BASIC_MONTHLY: '$19.50/month',
    SALE_BASIC_MONTHLY_THEN: 'for your first year, then $39/month',
    SALE_BASIC_ANNUAL: '$99.50',
    SALE_BASIC_ANNUAL_THEN: 'for your first year, then $199/year',
    SALE_PRO_MONTHLY: '$29.50/month',
    SALE_PRO_MONTHLY_THEN: 'for your first year, then $59/month',
    SALE_PRO_ANNUAL: '$149.50',
    SALE_PRO_ANNUAL_THEN: 'for your first year, then $299/year',
  });
  // Straight from the module the page and checkout read.
  const p = buildSaleEmailPlaceholders(BLACK_FRIDAY, Date.parse(END));
  assert.equal(p.SALE_PRO_ANNUAL, formatUsd(salePriceUsd({ tier: 'pro', cadence: 'annual' }, BLACK_FRIDAY)));
});

// 11:59:59 PM ET, Thursday, December 31: the holiday sale's default end.
const HOLIDAY_END = '2027-01-01T04:59:59Z';

test('the holiday email states 40% off, the holiday prices and New Year’s Eve', () => {
  assert.deepEqual(buildSaleEmailPlaceholders(HOLIDAY, Date.parse(HOLIDAY_END)), {
    SALE_NAME: 'Holiday sale',
    SALE_PERCENT: '40%',
    SALE_DEADLINE: '11:59 PM ET on Thursday, December 31',
    SALE_DEADLINE_SHORT: 'December 31',
    SALE_BASIC_MONTHLY: '$23.40/month',
    SALE_BASIC_MONTHLY_THEN: 'for your first year, then $39/month',
    SALE_BASIC_ANNUAL: '$119.40',
    SALE_BASIC_ANNUAL_THEN: 'for your first year, then $199/year',
    SALE_PRO_MONTHLY: '$35.40/month',
    SALE_PRO_MONTHLY_THEN: 'for your first year, then $59/month',
    SALE_PRO_ANNUAL: '$179.40',
    SALE_PRO_ANNUAL_THEN: 'for your first year, then $299/year',
  });
  assert.equal(HOLIDAY.defaults.endAt, HOLIDAY_END);
});

test('a window ending exactly at midnight is still the day before', () => {
  const p = buildSaleEmailPlaceholders(BLACK_FRIDAY, Date.parse('2026-12-02T05:00:00Z'));
  assert.equal(p.SALE_DEADLINE_SHORT, 'December 1');
  assert.match(p.SALE_DEADLINE, /Tuesday, December 1$/);
});

test('every required placeholder is one the builder fills, for every sale', () => {
  for (const s of [BLACK_FRIDAY, HOLIDAY]) {
    const p = buildSaleEmailPlaceholders(s, Date.parse(END));
    for (const key of REQUIRED_SALE_PLACEHOLDERS) assert.ok(p[key], `${s.id} ${key}`);
  }
});

function problems(nowIso: string, overrides: Partial<Parameters<typeof saleEmailProblems>[0]> = {}) {
  return saleEmailProblems({
    sale: BLACK_FRIDAY,
    couponConfigured: true,
    window: WINDOW,
    nowMs: Date.parse(nowIso),
    requireOpen: true,
    ...overrides,
  });
}

test('a real send waits until the sale is on', () => {
  const before = problems('2026-11-18T21:00:00Z');
  assert.equal(before.length, 1);
  assert.match(before[0], /hasn't opened yet \(it opens Thursday, November 19 at 12:00 AM ET\)/);
  assert.deepEqual(problems('2026-11-19T05:00:00Z'), []);
  assert.deepEqual(problems('2026-11-23T14:00:00Z'), []);
});

test('a preview may go out before the sale opens', () => {
  assert.deepEqual(problems('2026-11-18T21:00:00Z', { requireOpen: false }), []);
});

test('no send with less than two days left, or after the end', () => {
  const end = Date.parse(END);
  assert.deepEqual(problems(new Date(end - MIN_SALE_EMAIL_LEAD_HOURS * HOUR).toISOString()), []);
  const late = problems(new Date(end - MIN_SALE_EMAIL_LEAD_HOURS * HOUR + 1000).toISOString());
  assert.equal(late.length, 1);
  assert.match(late[0], /ends in 47 hour\(s\)/);
  assert.deepEqual(problems(END), ['the sale has already ended']);
  // A preview of a sale that is over is refused too: there is nothing to check.
  assert.deepEqual(problems(END, { requireOpen: false }), ['the sale has already ended']);
});

test('a sale that is not configured is refused, for a preview as much as a send', () => {
  const noCoupon = problems('2026-11-23T14:00:00Z', { couponConfigured: false, requireOpen: false });
  assert.equal(noCoupon.length, 1);
  assert.match(noCoupon[0], /STRIPE_COUPON_BLACK_FRIDAY is not set/);
  const noWindow = problems('2026-11-23T14:00:00Z', { window: null, requireOpen: false });
  assert.equal(noWindow.length, 1);
  assert.match(noWindow[0], /BLACK_FRIDAY_END_AT is missing/);
});

test('the problems name the env keys of the sale being announced', () => {
  const noCoupon = problems('2026-12-07T14:00:00Z', { sale: HOLIDAY, couponConfigured: false, window: null });
  assert.equal(noCoupon.length, 2);
  assert.match(noCoupon[0], /^STRIPE_COUPON_HOLIDAY_SALE is not set/);
  assert.match(noCoupon[1], /^HOLIDAY_SALE_END_AT is missing/);
});

// --- the last call ------------------------------------------------------------
//
// The last-call email says the sale ends tonight, so a real send is refused on
// any day but the last one in New York, and with less than its six hours left.

const LAST_CALL = { minLeadHours: 6, lastDayOnly: true };

test('the last call goes out on the last day, with six hours to spare', () => {
  // 8:00 AM ET on Tuesday, December 1, and 5:59 PM ET with six hours to go.
  assert.deepEqual(problems('2026-12-01T13:00:00Z', LAST_CALL), []);
  assert.deepEqual(problems('2026-12-01T22:59:59Z', LAST_CALL), []);
  // Midnight ET at the start of the last day already counts.
  assert.deepEqual(problems('2026-12-01T05:00:00Z', LAST_CALL), []);
});

test('the last call is refused on any other day, naming the day it is for', () => {
  const dayBefore = problems('2026-11-30T15:00:00Z', LAST_CALL);
  assert.equal(dayBefore.length, 1);
  assert.match(dayBefore[0], /says the sale ends tonight, so it can only go out on its last day, Tuesday, December 1/);
  // 11:59 PM ET on Monday is still the day before.
  assert.equal(problems('2026-12-01T04:59:00Z', LAST_CALL).length, 1);
  // A week out: the lead time is fine, the day is not.
  assert.equal(problems('2026-11-23T14:00:00Z', LAST_CALL).length, 1);
});

test('too late on the last day is refused by the lead time, and after the end, by the end', () => {
  const late = problems('2026-12-02T00:00:00Z', LAST_CALL); // 7:00 PM ET
  assert.equal(late.length, 1);
  assert.match(late[0], /ends in 4 hour\(s\)\. This email needs at least 6/);
  assert.deepEqual(problems(END, LAST_CALL), ['the sale has already ended']);
});

test('a last-call preview may go out ahead of the day', () => {
  assert.deepEqual(problems('2026-11-30T15:00:00Z', { ...LAST_CALL, requireOpen: false }), []);
});

test('a sale ending exactly at midnight has the day before as its last day', () => {
  const end = Date.parse('2026-12-02T05:00:00Z'); // 12:00 AM ET, Wednesday
  assert.equal(saleLastDayProblem(end, Date.parse('2026-12-01T17:00:00Z')), null);
  assert.match(saleLastDayProblem(end, Date.parse('2026-11-30T17:00:00Z')) ?? '', /Tuesday, December 1/);
});

test('the announcement keeps its two days, whatever the last call allows', () => {
  // No minLeadHours and no lastDayOnly: the defaults the announcement runs on.
  assert.equal(problems('2026-12-01T13:00:00Z').length, 1);
  assert.deepEqual(problems('2026-11-23T14:00:00Z'), []);
});

// --- the holiday sale ---------------------------------------------------------
//
// No start (it opens on the restart that loads it), and a last day of Thursday,
// December 31 in New York.

const HOLIDAY_WINDOW = parseSaleWindow('', HOLIDAY_END);

function holidayProblems(nowIso: string, overrides: Partial<Parameters<typeof saleEmailProblems>[0]> = {}) {
  return problems(nowIso, { sale: HOLIDAY, window: HOLIDAY_WINDOW, ...overrides });
}

test('the holiday announcement can go out any time the sale is on with two days left', () => {
  assert.deepEqual(holidayProblems('2026-12-07T14:00:00Z'), []);
  assert.deepEqual(holidayProblems('2026-12-29T23:00:00Z'), []);
  const late = holidayProblems('2026-12-30T12:00:00Z');
  assert.equal(late.length, 1);
  assert.match(late[0], /ends in 40 hour\(s\)/);
});

test('the holiday last call goes out only on Thursday, December 31', () => {
  // 9:00 AM ET on December 31.
  assert.deepEqual(holidayProblems('2026-12-31T14:00:00Z', LAST_CALL), []);
  const dayBefore = holidayProblems('2026-12-30T15:00:00Z', LAST_CALL);
  assert.equal(dayBefore.length, 1);
  assert.match(dayBefore[0], /only go out on its last day, Thursday, December 31/);
  assert.deepEqual(holidayProblems(HOLIDAY_END, LAST_CALL), ['the sale has already ended']);
});
