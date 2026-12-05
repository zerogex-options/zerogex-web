// The weekly free levels email to free accounts: who gets it, how often, in
// what order under the warm-up cap, which closing line, when a run may send,
// and what the weekly edition of the digest says that the daily one does not.
//
// The cadence rules are the safety rules. A weekly email to thousands of free
// accounts is the riskiest thing this sender does for its reputation, and the
// same sender carries password resets and receipts, so "who stops getting it"
// is pinned as carefully as "who gets it".

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ZEROGEX_END_USER_TOKEN_SECRET =
  process.env.ZEROGEX_END_USER_TOKEN_SECRET || 'test-secret-do-not-use-in-production';

import {
  FREE_WEEKLY_DEFAULT_LIMIT,
  compareFreeWeekly,
  freeWeeklyClosing,
  freeWeeklyDecision,
  freeWeeklyLimit,
  freeWeeklyWindowOk,
  resolveFreeWeeklyPlan,
  type FreeWeeklyAccount,
} from '../core/freeWeekly.ts';
import { buildDigestModel, renderDailyLevelsEmail, type SymbolSnapshot } from '../core/dailyLevelsDigest.ts';
import { nextTradingDay } from '../core/levelsEmail.ts';
import { buildNyseHolidayCalendar, parseNyseHolidays } from '../core/optionsCalendar.ts';
import type { GexSummary } from '../core/gexSummary.ts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-06T22:12:00Z'); // Sunday 17:12 ET
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

function account(over: Partial<FreeWeeklyAccount> = {}): FreeWeeklyAccount {
  return {
    id: 'usr_1',
    email: 'trader@example.com',
    tier: 'public',
    created_at: ago(30),
    last_seen_at: ago(10),
    email_verified_at: ago(30),
    deleted_at: null,
    marketing_unsubscribed_at: null,
    paused_until: null,
    stripe_subscription_id: null,
    subscription_status: null,
    paid_welcome_email_sent_at: null,
    subscription_lapsed: null,
    referred_by_code: null,
    free_weekly_sent_at: null,
    ...over,
  };
}

const skip = (over: Partial<FreeWeeklyAccount>, levels: Parameters<typeof freeWeeklyDecision>[1] = 'none') => {
  const d = freeWeeklyDecision(account(over), levels, NOW);
  return d.send ? 'send' : d.reason;
};

// ── Who ─────────────────────────────────────────────────────────────────────

test('a recently active free account gets it weekly', () => {
  const d = freeWeeklyDecision(account(), 'none', NOW);
  assert.equal(d.send, true);
  assert.equal(d.send && d.cadence, 'weekly');
});

test('paying members, opt-outs and unusable accounts never get it', () => {
  assert.equal(skip({ tier: 'basic' }), 'not-free');
  assert.equal(skip({ tier: 'pro' }), 'not-free');
  assert.equal(skip({ deleted_at: ago(1) }), 'deleted');
  assert.equal(skip({ email_verified_at: null }), 'unverified');
  assert.equal(skip({ marketing_unsubscribed_at: ago(40) }), 'unsubscribed');
  assert.equal(skip({ paused_until: new Date(NOW + 10 * DAY).toISOString() }), 'paused');
  assert.equal(skip({ stripe_subscription_id: 'sub_1', subscription_status: 'past_due' }), 'has-subscription');
});

test('a checkout that never started does not count as a subscription', () => {
  assert.equal(skip({ stripe_subscription_id: 'sub_1', subscription_status: 'incomplete' }), 'send');
  assert.equal(skip({ paused_until: ago(2) }), 'send', 'a pause that has ended');
});

test('a former member, now free, is included', () => {
  assert.equal(skip({ subscription_lapsed: 1, paid_welcome_email_sent_at: ago(90) }), 'send');
});

test('the first three days belong to the welcome notes', () => {
  assert.equal(skip({ created_at: ago(2), last_seen_at: ago(2) }), 'too-new');
  assert.equal(skip({ created_at: ago(3.1), last_seen_at: ago(3.1) }), 'send');
});

test('an inbox on the daily email, or opted out of it, is left alone', () => {
  assert.equal(skip({}, 'active'), 'gets-daily');
  assert.equal(skip({}, 'unsubscribed'), 'opted-out-of-levels');
  assert.equal(skip({}, 'pending'), 'send', 'a form signup never confirmed still gets the weekly');
});

// ── How often ───────────────────────────────────────────────────────────────

test('quiet for 90 days drops to monthly, and a year ends it', () => {
  const monthly = freeWeeklyDecision(account({ created_at: ago(200), last_seen_at: ago(120) }), 'none', NOW);
  assert.equal(monthly.send && monthly.cadence, 'monthly');
  assert.equal(skip({ created_at: ago(500), last_seen_at: ago(366) }), 'dormant');
  assert.equal(skip({ created_at: ago(500), last_seen_at: null }), 'dormant');
});

test('a visit brings a quiet account straight back to weekly', () => {
  const d = freeWeeklyDecision(account({ created_at: ago(500), last_seen_at: ago(1) }), 'none', NOW);
  assert.equal(d.send && d.cadence, 'weekly');
});

test('weekly means at least six days apart; monthly at least 27', () => {
  assert.equal(skip({ free_weekly_sent_at: ago(5) }), 'sent-recently');
  assert.equal(skip({ free_weekly_sent_at: ago(6.99) }), 'send', "last Sunday's send, a few minutes later in the evening");
  const quiet = { created_at: ago(200), last_seen_at: ago(120) };
  assert.equal(skip({ ...quiet, free_weekly_sent_at: ago(21) }), 'sent-recently');
  assert.equal(skip({ ...quiet, free_weekly_sent_at: ago(28) }), 'send');
});

test('an unreadable stamp is read as just sent', () => {
  assert.equal(skip({ free_weekly_sent_at: 'garbage' }), 'sent-recently');
  assert.equal(skip({ created_at: 'garbage' }), 'bad-data');
});

// ── Order under the cap ─────────────────────────────────────────────────────

test('never-sent first, then longest waiting, then most recently active', () => {
  const rows = [
    { account: account({ id: 'a', free_weekly_sent_at: ago(7) }), activityMs: NOW - 1 * DAY },
    { account: account({ id: 'b', free_weekly_sent_at: null }), activityMs: NOW - 50 * DAY },
    { account: account({ id: 'c', free_weekly_sent_at: null }), activityMs: NOW - 2 * DAY },
    { account: account({ id: 'd', free_weekly_sent_at: ago(14) }), activityMs: NOW - 30 * DAY },
  ];
  assert.deepEqual(rows.sort(compareFreeWeekly).map((r) => r.account.id), ['c', 'b', 'd', 'a']);
});

test('the per-run cap reads FREE_WEEKLY_LIMIT and ignores nonsense', () => {
  assert.equal(freeWeeklyLimit(undefined), FREE_WEEKLY_DEFAULT_LIMIT);
  assert.equal(freeWeeklyLimit('1500'), 1500);
  assert.equal(freeWeeklyLimit('0'), FREE_WEEKLY_DEFAULT_LIMIT);
  assert.equal(freeWeeklyLimit('lots'), FREE_WEEKLY_DEFAULT_LIMIT);
});

// ── Closing line ────────────────────────────────────────────────────────────

test('no trial is offered to someone who has held a plan', () => {
  assert.equal(freeWeeklyClosing(account(), false), 'trial');
  assert.equal(freeWeeklyClosing(account({ paid_welcome_email_sent_at: ago(60) }), false), 'returning');
  assert.equal(freeWeeklyClosing(account({ subscription_lapsed: 1 }), false), 'returning');
});

test('the sale line goes only to first-timers while a sale is on', () => {
  assert.equal(freeWeeklyClosing(account(), true), 'sale');
  assert.equal(freeWeeklyClosing(account({ subscription_lapsed: 1 }), true), 'returning');
});

// ── When ────────────────────────────────────────────────────────────────────

test('sends only while the market is closed, 10:00 to 21:00 ET', () => {
  const weekend = (iso: string) => !['2026-12-05', '2026-12-06'].includes(iso);
  assert.equal(freeWeeklyWindowOk({ date: '2026-12-06', minutesOfDay: 17 * 60 + 12 }, weekend), true);
  assert.equal(freeWeeklyWindowOk({ date: '2026-12-06', minutesOfDay: 9 * 60 + 59 }, weekend), false);
  assert.equal(freeWeeklyWindowOk({ date: '2026-12-06', minutesOfDay: 21 * 60 + 1 }, weekend), false);
  assert.equal(freeWeeklyWindowOk({ date: '2026-12-08', minutesOfDay: 17 * 60 }, weekend), false, 'a Tuesday');
});

test('the week ahead starts at the next session, skipping a holiday Monday', () => {
  const none = buildNyseHolidayCalendar([]);
  assert.equal(nextTradingDay('2026-12-06', none), '2026-12-07');
  assert.equal(nextTradingDay('2026-12-04', none), '2026-12-07', 'Friday → Monday');
  const mlk = buildNyseHolidayCalendar(parseNyseHolidays('2027-01-18'));
  assert.equal(nextTradingDay('2027-01-17', mlk), '2027-01-19', 'MLK Day');
});

// ── Preview until live ──────────────────────────────────────────────────────

test('until FREE_WEEKLY_LIVE=1 the timer only previews to the operator', () => {
  assert.deepEqual(resolveFreeWeeklyPlan({ CANCELLATION_ALERT_EMAIL: 'me@example.com' }), {
    mode: 'preview',
    to: 'me@example.com',
  });
  assert.deepEqual(
    resolveFreeWeeklyPlan({ FREE_WEEKLY_PREVIEW_TO: 'p@example.com', CANCELLATION_ALERT_EMAIL: 'me@example.com' }),
    { mode: 'preview', to: 'p@example.com' },
  );
  assert.equal(resolveFreeWeeklyPlan({}).mode, 'none');
});

test('live needs a postal address, and says so instead of sending without one', () => {
  assert.equal(resolveFreeWeeklyPlan({ FREE_WEEKLY_LIVE: '1', CANCELLATION_ALERT_EMAIL: 'me@example.com' }).mode, 'blocked');
  assert.deepEqual(resolveFreeWeeklyPlan({ FREE_WEEKLY_LIVE: '1', MARKETING_POSTAL_ADDRESS: 'PO Box 1, Town, ST 00000' }), {
    mode: 'accounts',
  });
});

// ── The weekly edition of the email ─────────────────────────────────────────

const FRI_CLOSE = '2026-12-04T21:00:00+00:00';
function snap(symbol: string): SymbolSnapshot {
  const data: GexSummary = {
    timestamp: FRI_CLOSE,
    symbol,
    spot_price: 6850.25,
    total_call_gex: 1,
    total_put_gex: -1,
    net_gex: 1_200_000_000,
    net_gex_at_spot: 1_200_000_000,
    gamma_flip: 6812,
    call_wall: 6900,
    put_wall: 6750,
    max_pain: 6825,
  } as GexSummary;
  return { symbol, data };
}
const model = buildDigestModel({
  snapshots: ['SPX', 'SPY', 'QQQ', 'NDX', 'ES', 'NQ'].map(snap),
  sessionDate: '2026-12-07',
  basis: 'prior-session',
})!;
const UNSUB = 'https://zerogex.io/unsubscribe?u=usr_1&t=tok';
const JOIN = 'https://zerogex.io/levels-email/join?u=usr_1&t=tok';

const weekly = (over: Partial<Parameters<typeof renderDailyLevelsEmail>[1]['weekly'] & object> = {}, sale = null as null | { name: string; percentOff: number; deadline: string }) =>
  renderDailyLevelsEmail(model, {
    unsubUrl: UNSUB,
    siteUrl: 'https://zerogex.io',
    sale,
    weekly: { joinUrl: JOIN, postalAddress: 'PO Box 1, Town, ST 00000', closing: 'trial', ...over },
  });

test('the weekly edition is framed as the week ahead, with the join link up top', () => {
  const e = weekly();
  assert.match(e.subject, /^Week ahead: SPX gamma map · flip 6812 · call wall 6900$/);
  assert.match(e.html, /Where dealers sit going into the week/);
  assert.ok(e.html.indexOf('Send me the daily levels') < e.html.indexOf('<table'), 'join button before the table');
  assert.ok(e.text.includes(JOIN));
  assert.doesNotMatch(e.text, /this morning/);
});

test('its footer is the account opt-out and carries the postal address', () => {
  const e = weekly();
  assert.match(e.html, /because you have a free ZeroGEX account/);
  assert.match(e.html, /Unsubscribe from emails like this/);
  assert.ok(e.html.includes(UNSUB.replace(/&/g, '&amp;')));
  assert.match(e.html, /PO Box 1, Town, ST 00000/);
  assert.match(e.text, /PO Box 1, Town, ST 00000/);
  assert.doesNotMatch(e.html, /confirmed a subscription to the free ZeroGEX daily levels email/);
});

test('a returning member is not offered a trial', () => {
  const e = weekly({ closing: 'returning' });
  assert.doesNotMatch(e.text, /free trial/);
  assert.match(e.text, /whenever you want them back/);
});

test('the sale line appears only for the accounts it is for', () => {
  const sale = { name: 'Holiday sale', percentOff: 40, deadline: 'Thursday, December 31' };
  assert.match(weekly({ closing: 'sale' }, sale).text, /Holiday sale: every paid plan is 40% off/);
  assert.doesNotMatch(weekly({ closing: 'returning' }, sale).text, /Holiday sale/);
  assert.doesNotMatch(weekly({ closing: 'trial' }, sale).text, /Holiday sale/);
});

test('no join link means no join block', () => {
  const e = weekly({ joinUrl: null });
  assert.doesNotMatch(e.html, /Send me the daily levels/);
  assert.doesNotMatch(e.text, /every trading morning\? One click/);
});

test('the daily edition is unchanged by any of this', () => {
  const daily = renderDailyLevelsEmail(model, { unsubUrl: UNSUB, siteUrl: 'https://zerogex.io' });
  assert.equal(daily.subject, model.subject);
  assert.match(daily.html, /Dealer positioning for Monday/);
  assert.match(daily.html, /confirmed a subscription to the free ZeroGEX daily levels email/);
  assert.doesNotMatch(daily.html, /Send me the daily levels/);
});
