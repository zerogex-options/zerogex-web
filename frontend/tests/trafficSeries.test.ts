import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  TRAFFIC_DAILY_DAYS,
  calendarDayKeys,
  compactDailyBuckets,
  countUsersByTier,
  higherTrafficTier,
  normalizeDailyTrafficSummary,
  summarizeTrafficBucket,
  trafficTierOf,
  type DailyTrafficSummary,
  type TrafficBucketCounts,
  type TrafficTier,
} from '../core/trafficSeries.ts';

// The traffic charts on Admin → Monitoring → Frontend: the tier split of
// Unique Users (Logged In) and the year-long Daily axis.

const bucket = (over: Partial<TrafficBucketCounts> = {}): TrafficBucketCounts => ({
  apiCalls: 0,
  pageAccesses: 0,
  users: [],
  userTiers: {},
  ipCounts: {},
  ...over,
});

test('trafficTierOf folds every stored tier into Public, Basic or Pro', () => {
  assert.equal(trafficTierOf('public'), 'public');
  assert.equal(trafficTierOf('basic'), 'basic');
  assert.equal(trafficTierOf('pro'), 'pro');
  // Admins have every Pro feature and the chart has no fourth tier.
  assert.equal(trafficTierOf('admin'), 'pro');
  // Legacy ids fold the way normalizeTier folds them everywhere else.
  assert.equal(trafficTierOf('starter'), 'basic');
  assert.equal(trafficTierOf('elite'), 'pro');
  for (const unknown of [null, undefined, '', 'gold']) assert.equal(trafficTierOf(unknown), 'public');
});

test('a user who changes tier inside a bucket keeps the highest one', () => {
  assert.equal(higherTrafficTier(undefined, 'public'), 'public');
  assert.equal(higherTrafficTier(undefined, 'basic'), 'basic');
  assert.equal(higherTrafficTier('public', 'basic'), 'basic');
  assert.equal(higherTrafficTier('basic', 'pro'), 'pro');
  // Downgrades later in the bucket don't lower it.
  assert.equal(higherTrafficTier('pro', 'public'), 'pro');
  assert.equal(higherTrafficTier('pro', 'basic'), 'pro');
  assert.equal(higherTrafficTier('basic', 'public'), 'basic');

  // Replays recordRequest's fold over one user's requests: Basic, upgraded to
  // Pro, then lapsed to Public, all in one hour → counted once, as Pro.
  let tier: TrafficTier | undefined;
  for (const seen of ['basic', 'pro', 'public'] as const) tier = higherTrafficTier(tier, seen);
  assert.equal(tier, 'pro');
});

test('the tier split always adds up to the unique-user total', () => {
  const users = ['u1', 'u2', 'u3', 'u4', 'u5'];
  const split = countUsersByTier(users, { u1: 'pro', u2: 'basic', u3: 'public', u4: 'pro' });
  assert.deepEqual(split, { usersPro: 2, usersBasic: 1, usersPublic: 1, usersUntracked: 1 });
  assert.equal(split.usersPro + split.usersBasic + split.usersPublic + split.usersUntracked, users.length);

  // A bucket from before tiers were saved: everyone is untracked, none guessed.
  assert.deepEqual(countUsersByTier(['a', 'b'], {}), { usersPro: 0, usersBasic: 0, usersPublic: 0, usersUntracked: 2 });
  // Tiers for users outside the bucket's user list don't count.
  assert.deepEqual(countUsersByTier(['a'], { a: 'basic', ghost: 'pro' }), {
    usersPro: 0,
    usersBasic: 1,
    usersPublic: 0,
    usersUntracked: 0,
  });
});

test('a bucket summary carries the four charts and nothing else', () => {
  const summary = summarizeTrafficBucket(
    bucket({
      apiCalls: 120,
      pageAccesses: 34,
      users: ['u1', 'u2', 'u3'],
      userTiers: { u1: 'pro', u2: 'public' },
      ipCounts: { '1.1.1.1': 50, '2.2.2.2': 4 },
    }),
  );
  assert.deepEqual(summary, {
    apiCalls: 120,
    pageAccesses: 34,
    uniqueUsers: 3,
    uniqueIps: 2,
    usersPro: 1,
    usersBasic: 0,
    usersPublic: 1,
    usersUntracked: 1,
  });
});

test('a stored summary reads back as numbers, and junk reads back as nothing', () => {
  const stored: DailyTrafficSummary = {
    apiCalls: 9,
    pageAccesses: 8,
    uniqueUsers: 7,
    uniqueIps: 6,
    usersPro: 3,
    usersBasic: 2,
    usersPublic: 1,
    usersUntracked: 1,
  };
  assert.deepEqual(normalizeDailyTrafficSummary(JSON.parse(JSON.stringify(stored))), stored);
  assert.deepEqual(normalizeDailyTrafficSummary({ apiCalls: 'x', uniqueUsers: -1, uniqueIps: 4 }), {
    apiCalls: 0,
    pageAccesses: 0,
    uniqueUsers: 0,
    uniqueIps: 4,
    usersPro: 0,
    usersBasic: 0,
    usersPublic: 0,
    usersUntracked: 0,
  });
  assert.equal(normalizeDailyTrafficSummary(null), null);
  assert.equal(normalizeDailyTrafficSummary(42), null);
});

test('days past the full-detail window fold into summaries instead of disappearing', () => {
  const daily: Record<string, TrafficBucketCounts> = {
    '2026-01-01': bucket({ apiCalls: 1, users: ['a'], userTiers: { a: 'basic' }, ipCounts: { ip: 1 } }),
    '2026-01-02': bucket({ apiCalls: 2 }),
    '2026-01-03': bucket({ apiCalls: 3 }),
    '2026-01-04': bucket({ apiCalls: 4 }),
  };
  const history: Record<string, DailyTrafficSummary> = {};

  assert.equal(compactDailyBuckets(daily, history, 2, 10), true);
  assert.deepEqual(Object.keys(daily).sort(), ['2026-01-03', '2026-01-04']);
  assert.deepEqual(Object.keys(history).sort(), ['2026-01-01', '2026-01-02']);
  assert.deepEqual(history['2026-01-01'], {
    apiCalls: 1,
    pageAccesses: 0,
    uniqueUsers: 1,
    uniqueIps: 1,
    usersPro: 0,
    usersBasic: 1,
    usersPublic: 0,
    usersUntracked: 0,
  });

  // Within both caps there is nothing to do and nothing reported changed. This
  // is what keeps the instrumentation-side copy of the store, which never
  // records, from ever writing its stale copy over the live file.
  assert.equal(compactDailyBuckets(daily, history, 2, 10), false);
});

test('summaries past the history cap are dropped, oldest first', () => {
  const daily: Record<string, TrafficBucketCounts> = { '2026-01-05': bucket(), '2026-01-06': bucket() };
  const history: Record<string, DailyTrafficSummary> = {};
  for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) {
    history[day] = summarizeTrafficBucket(bucket());
  }
  assert.equal(compactDailyBuckets(daily, history, 1, 3), true);
  assert.deepEqual(Object.keys(daily), ['2026-01-06']);
  assert.deepEqual(Object.keys(history).sort(), ['2026-01-02', '2026-01-03', '2026-01-05']);
});

test('the Daily axis is a year of consecutive calendar days ending today', () => {
  const keys = calendarDayKeys('2026-12-01', TRAFFIC_DAILY_DAYS);
  assert.equal(keys.length, 365);
  assert.equal(keys[0], '2025-12-02');
  assert.equal(keys.at(-1), '2026-12-01');
  // Consecutive across both 2026 clock changes (Mar 8, Nov 1) and New Year:
  // stepping 24 hours back from late evening used to skip March 8.
  for (let i = 1; i < keys.length; i++) {
    const gap = Date.parse(`${keys[i]}T00:00:00Z`) - Date.parse(`${keys[i - 1]}T00:00:00Z`);
    assert.equal(gap, 86_400_000, `${keys[i - 1]} → ${keys[i]}`);
  }
  assert.ok(keys.includes('2026-03-08'));

  assert.deepEqual(calendarDayKeys('2028-03-01', 2), ['2028-02-29', '2028-03-01']);
  assert.deepEqual(calendarDayKeys('2026-12-01', 1), ['2026-12-01']);
  assert.deepEqual(calendarDayKeys('not a day', 5), []);
});

test('the request proxy passes the viewer tier through to the traffic store', () => {
  // recordRequest's `tier` is optional, so dropping it would still compile and
  // every user would quietly land in "Not tracked".
  const proxy = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'proxy.ts'), 'utf8');
  assert.match(proxy, /recordRequest\(\{[^}]*\btier: viewer\?\.tier\b/);
});
