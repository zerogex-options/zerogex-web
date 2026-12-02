import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  backupTakenAt,
  compactDailyBuckets,
  countUsersByTier,
  higherTrafficTier,
  mergeTrafficDays,
  normalizeDailyTrafficSummary,
  parseTrafficArchive,
  pickBackups,
  summarizeTrafficBucket,
  trafficDaysFromStore,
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

// ---------------------------------------------------------------------------
// Recovering older days from the monitoring backups
// ---------------------------------------------------------------------------

const summary = (apiCalls: number, uniqueUsers = 1): DailyTrafficSummary => ({
  apiCalls,
  pageAccesses: 0,
  uniqueUsers,
  uniqueIps: 1,
  usersPro: 0,
  usersBasic: 0,
  usersPublic: 0,
  usersUntracked: uniqueUsers,
});

test('a backup copy of the store yields every day it can chart', () => {
  // The shape every backup taken before the year-long charts has: full daily
  // buckets only, no userTiers, plus keys that aren't days.
  const legacy = {
    version: 1,
    hourly: { '2026-03-01T10': { apiCalls: 99, users: ['x'] } },
    daily: {
      '2026-03-01': { apiCalls: 40, pageAccesses: 7, users: ['a', 'b'], userCounts: { a: 3, b: 1 }, ipCounts: { ip1: 2, ip2: 9 } },
      '2026-03-02': { apiCalls: 5, users: ['a', 42], ipCounts: {} },
      'not-a-day': { apiCalls: 1 },
    },
    lastFlushAt: null,
  };
  const days = trafficDaysFromStore(legacy);
  assert.deepEqual(Object.keys(days).sort(), ['2026-03-01', '2026-03-02']);
  assert.deepEqual(days['2026-03-01'], {
    apiCalls: 40,
    pageAccesses: 7,
    uniqueUsers: 2,
    uniqueIps: 2,
    usersPro: 0,
    usersBasic: 0,
    usersPublic: 0,
    usersUntracked: 2,
  });
  // Non-string user ids are dropped rather than counted.
  assert.equal(days['2026-03-02'].uniqueUsers, 1);

  // Newer backups also carry folded summaries, and tiers on full buckets.
  const current = {
    daily: { '2026-06-02': { apiCalls: 3, users: ['p'], userTiers: { p: 'pro' }, ipCounts: { ip: 1 } } },
    dailyHistory: { '2026-03-05': summary(12, 4), '2026-06-02': summary(1) },
  };
  const fromCurrent = trafficDaysFromStore(current);
  assert.deepEqual(fromCurrent['2026-03-05'], summary(12, 4));
  assert.equal(fromCurrent['2026-06-02'].apiCalls, 3, 'a full bucket beats a summary of the same day');
  assert.equal(fromCurrent['2026-06-02'].usersPro, 1);

  for (const junk of [null, 'x', 42, [], {}]) assert.deepEqual(trafficDaysFromStore(junk), {});
});

test('the archive file reads back its days and nothing else', () => {
  const days = { '2026-02-01': summary(10), '2026-02-02': summary(20) };
  assert.deepEqual(parseTrafficArchive(JSON.parse(JSON.stringify({ version: 1, importedAt: 'x', days }))), days);
  assert.deepEqual(parseTrafficArchive({ version: 2, days }), {}, 'an unknown version is ignored, not guessed at');
  assert.deepEqual(parseTrafficArchive({ version: 1, days: { nope: summary(1), '2026-02-03': 'junk' } }), {});
  assert.deepEqual(parseTrafficArchive(null), {});
});

test('backup names give the time each was taken', () => {
  assert.equal(backupTakenAt('monitoring-data-20260115-060012.tar.gz'), Date.UTC(2026, 0, 15, 6, 0, 12));
  for (const other of ['auth-20260115-060012.db.gz', 'monitoring-data-2026-01-15.tar.gz', 'monitoring-data-20260115-060012.tar.gz.tmp', '']) {
    assert.equal(backupTakenAt(other), null, other);
  }
});

test('about one backup a month is read, back to the oldest one in the window', () => {
  const day = (n: number) => Date.UTC(2026, 0, 1) + n * 86_400_000;
  // Four backups a day for 200 days, as the 6-hour timer takes them.
  const all = Array.from({ length: 800 }, (_, i) => ({ takenAt: day(0) + i * 6 * 3_600_000 }));
  const windowStart = day(20);
  const picked = pickBackups(all, windowStart, 30 * 86_400_000);

  assert.equal(picked[0].takenAt, all.at(-1)!.takenAt, 'starts from the newest');
  for (let i = 1; i < picked.length - 1; i++) {
    assert.ok(picked[i - 1].takenAt - picked[i].takenAt >= 30 * 86_400_000, 'at least a month apart');
  }
  const oldestInWindow = all.find((b) => b.takenAt >= windowStart)!;
  assert.equal(picked.at(-1), oldestInWindow, 'always ends on the oldest backup inside the window');
  assert.ok(picked.every((b) => b.takenAt >= windowStart), 'nothing from before the window');
  assert.ok(picked.length <= 8, `${picked.length} backups, not hundreds`);

  // Every day from the window start on sits inside some pick's 90-day span.
  for (let d = 20; d < 200; d++) {
    assert.ok(
      picked.some((b) => b.takenAt >= day(d) && b.takenAt - 89 * 86_400_000 <= day(d)),
      `day ${d} is covered`,
    );
  }

  assert.deepEqual(pickBackups([], windowStart, 30 * 86_400_000), []);
  assert.deepEqual(pickBackups([{ takenAt: day(1) }], windowStart, 30 * 86_400_000), [], 'too old to hold a charted day');
});

test('merging keeps the most complete copy of each day and drops days off the chart', () => {
  const existing = { '2026-01-10': summary(50), '2025-12-01': summary(5) };
  // The older backup caught Jan 20 mid-day; the newer one has it whole.
  const olderCopy = { '2026-01-10': summary(50), '2026-01-20': summary(8) };
  const newerCopy = { '2026-01-20': summary(30), '2026-01-21': summary(4) };
  const merged = mergeTrafficDays(existing, [olderCopy, newerCopy], '2026-01-01');
  assert.deepEqual(Object.keys(merged).sort(), ['2026-01-10', '2026-01-20', '2026-01-21']);
  assert.equal(merged['2026-01-20'].apiCalls, 30);
  // Order doesn't matter: a partial copy read last still loses.
  assert.equal(mergeTrafficDays({}, [newerCopy, olderCopy], '2026-01-01')['2026-01-20'].apiCalls, 30);
  // An earlier import is kept when no backup has the day any more.
  assert.equal(mergeTrafficDays(existing, [], '2026-01-01')['2026-01-10'].apiCalls, 50);
});

test('the request proxy passes the viewer tier through to the traffic store', () => {
  // recordRequest's `tier` is optional, so dropping it would still compile and
  // every user would quietly land in "Not tracked".
  const proxy = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'proxy.ts'), 'utf8');
  assert.match(proxy, /recordRequest\(\{[^}]*\btier: viewer\?\.tier\b/);
});
