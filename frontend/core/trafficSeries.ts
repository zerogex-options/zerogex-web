// Pure helpers behind the traffic charts on Admin → Monitoring → Frontend
// (Unique Users, Page Accesses, API Calls, Unique Source IPs): which tier a
// signed-in request counts under, the users-by-tier split of a bucket, the
// count-only summary a daily bucket is folded into once it ages out of full
// detail, and the calendar day axis. No `server-only`, DB, fs or "@/" imports,
// so the tests load it directly; core/monitoring.ts does the I/O.

import { normalizeTier } from './auth.ts';

// How far back the Daily traffic charts reach.
export const TRAFFIC_DAILY_DAYS = 365;

export type TrafficTier = 'public' | 'basic' | 'pro';

const TIER_RANK: Record<TrafficTier, number> = { public: 0, basic: 1, pro: 2 };

export function isTrafficTier(value: unknown): value is TrafficTier {
  return value === 'public' || value === 'basic' || value === 'pro';
}

// The tier a signed-in request counts under on the Unique Users chart. Legacy
// ids fold the way they do everywhere else (normalizeTier). Admin folds into
// Pro: the chart has three tiers, Pro is the top one, and an admin has every
// Pro feature.
export function trafficTierOf(rawTier: string | null | undefined): TrafficTier {
  const tier = normalizeTier(rawTier);
  if (tier === 'admin' || tier === 'pro') return 'pro';
  return tier === 'basic' ? 'basic' : 'public';
}

// A user seen at more than one tier inside a bucket counts once, at the highest
// (Pro > Basic > Public).
export function higherTrafficTier(current: TrafficTier | undefined, next: TrafficTier): TrafficTier {
  return current !== undefined && TIER_RANK[current] >= TIER_RANK[next] ? current : next;
}

export type UsersByTier = {
  usersPro: number;
  usersBasic: number;
  usersPublic: number;
  // Users recorded before the site saved tiers. Counting them here, rather
  // than guessing a tier, keeps the four adding up to the bucket's Unique Users.
  usersUntracked: number;
};

export function countUsersByTier(
  users: readonly string[],
  userTiers: Readonly<Record<string, TrafficTier>>,
): UsersByTier {
  const out: UsersByTier = { usersPro: 0, usersBasic: 0, usersPublic: 0, usersUntracked: 0 };
  for (const user of users) {
    const tier = Object.hasOwn(userTiers, user) ? userTiers[user] : undefined;
    if (tier === 'pro') out.usersPro += 1;
    else if (tier === 'basic') out.usersBasic += 1;
    else if (tier === 'public') out.usersPublic += 1;
    else out.usersUntracked += 1;
  }
  return out;
}

// The parts of a stored monitoring bucket the traffic charts read.
export type TrafficBucketCounts = {
  apiCalls: number;
  pageAccesses: number;
  users: readonly string[];
  userTiers: Readonly<Record<string, TrafficTier>>;
  ipCounts: Readonly<Record<string, number>>;
};

// What a daily bucket keeps once it ages out of full detail: the four charts'
// numbers and nothing else. The per-IP and per-user maps (Top Source IPs, Top
// Users) are dropped, which is what lets a year of days sit in the store
// without growing the file several times over.
export type DailyTrafficSummary = UsersByTier & {
  apiCalls: number;
  pageAccesses: number;
  uniqueUsers: number;
  uniqueIps: number;
};

export function summarizeTrafficBucket(bucket: TrafficBucketCounts): DailyTrafficSummary {
  return {
    apiCalls: bucket.apiCalls,
    pageAccesses: bucket.pageAccesses,
    uniqueUsers: bucket.users.length,
    uniqueIps: Object.keys(bucket.ipCounts).length,
    ...countUsersByTier(bucket.users, bucket.userTiers),
  };
}

// A stored summary read back from disk; null when it isn't one.
export function normalizeDailyTrafficSummary(raw: unknown): DailyTrafficSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    apiCalls: count(r.apiCalls),
    pageAccesses: count(r.pageAccesses),
    uniqueUsers: count(r.uniqueUsers),
    uniqueIps: count(r.uniqueIps),
    usersPro: count(r.usersPro),
    usersBasic: count(r.usersBasic),
    usersPublic: count(r.usersPublic),
    usersUntracked: count(r.usersUntracked),
  };
}

// Ages daily buckets out of full detail: every bucket past the newest
// `keepFull` is folded into its summary in `history` and removed from `daily`,
// then summaries past the newest `keepSummaries` are dropped for good. Mutates
// both maps and returns whether anything changed.
//
// Keyed on counts, never on dates. The instrumentation-side copy of
// core/monitoring.ts runs the same hourly prune on the store it loaded at boot
// and never records into; a count it never exceeds leaves that copy untouched,
// while a date-based rule would start aging it and write it over the live file.
export function compactDailyBuckets(
  daily: Record<string, TrafficBucketCounts>,
  history: Record<string, DailyTrafficSummary>,
  keepFull: number,
  keepSummaries: number,
): boolean {
  let changed = false;
  const dailyKeys = Object.keys(daily).sort();
  while (dailyKeys.length > keepFull) {
    const oldest = dailyKeys.shift() as string;
    history[oldest] = summarizeTrafficBucket(daily[oldest]);
    delete daily[oldest];
    changed = true;
  }
  const historyKeys = Object.keys(history).sort();
  while (historyKeys.length > keepSummaries) {
    const oldest = historyKeys.shift() as string;
    delete history[oldest];
    changed = true;
  }
  return changed;
}

// The `count` calendar days ending on `todayKey` ("YYYY-MM-DD"), oldest first.
// Walks the calendar instead of stepping back 24 hours at a time from now: a
// fixed 24-hour step across the March clock change lands two calendar days
// back during one hour of the night, so a year-long axis built that way loses
// March 8 for that hour every night.
export function calendarDayKeys(todayKey: string, count: number): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey);
  if (!m) return [];
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    keys.push(new Date(Date.UTC(year, monthIndex, day - i)).toISOString().slice(0, 10));
  }
  return keys;
}
