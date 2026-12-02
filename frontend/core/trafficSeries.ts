// Pure helpers behind the traffic charts on Admin → Monitoring → Frontend
// (Unique Users, Page Accesses, API Calls, Unique Source IPs): which tier a
// signed-in request counts under, the users-by-tier split of a bucket, the
// count-only summary a daily bucket is folded into once it ages out of full
// detail, and the days recovered from backups. No `server-only`, DB, fs or "@/"
// imports, so the tests load it directly; core/monitoring.ts and
// scripts/import-traffic-history.mts do the I/O.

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

// ---------------------------------------------------------------------------
// Days recovered from the monitoring backups (scripts/import-traffic-history.mts)
// ---------------------------------------------------------------------------

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

// A daily bucket from a copy of monitoring.json, in any shape the store has
// had (backups predate userTiers); null when it isn't one.
function storedTrafficBucket(raw: unknown): TrafficBucketCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const userTiers: Record<string, TrafficTier> = {};
  if (r.userTiers && typeof r.userTiers === 'object') {
    for (const [user, tier] of Object.entries(r.userTiers)) {
      if (isTrafficTier(tier)) userTiers[user] = tier;
    }
  }
  return {
    apiCalls: count(r.apiCalls),
    pageAccesses: count(r.pageAccesses),
    users: Array.isArray(r.users) ? r.users.filter((u): u is string => typeof u === 'string') : [],
    userTiers,
    ipCounts: r.ipCounts && typeof r.ipCounts === 'object' ? (r.ipCounts as Record<string, number>) : {},
  };
}

// Every day a copy of monitoring.json can put on the Daily charts: its full
// daily buckets, summarized, and the summaries it kept for older days. Where a
// copy holds both for one day, the full bucket wins.
export function trafficDaysFromStore(raw: unknown): Record<string, DailyTrafficSummary> {
  const out: Record<string, DailyTrafficSummary> = {};
  if (!raw || typeof raw !== 'object') return out;
  const store = raw as Record<string, unknown>;
  if (store.dailyHistory && typeof store.dailyHistory === 'object') {
    for (const [day, value] of Object.entries(store.dailyHistory)) {
      const summary = DAY_KEY.test(day) ? normalizeDailyTrafficSummary(value) : null;
      if (summary) out[day] = summary;
    }
  }
  if (store.daily && typeof store.daily === 'object') {
    for (const [day, value] of Object.entries(store.daily)) {
      const bucket = DAY_KEY.test(day) ? storedTrafficBucket(value) : null;
      if (bucket) out[day] = summarizeTrafficBucket(bucket);
    }
  }
  return out;
}

// frontend/data/monitoring-archive.json: the days the import recovered. The app
// reads it for days its live store doesn't hold and never writes it, so the
// import can run while the site is up without racing the store's writer.
export type TrafficArchiveFile = {
  version: 1;
  importedAt: string;
  days: Record<string, DailyTrafficSummary>;
};

export function parseTrafficArchive(raw: unknown): Record<string, DailyTrafficSummary> {
  const out: Record<string, DailyTrafficSummary> = {};
  if (!raw || typeof raw !== 'object') return out;
  const file = raw as Record<string, unknown>;
  if (file.version !== 1 || !file.days || typeof file.days !== 'object') return out;
  for (const [day, value] of Object.entries(file.days)) {
    const summary = DAY_KEY.test(day) ? normalizeDailyTrafficSummary(value) : null;
    if (summary) out[day] = summary;
  }
  return out;
}

// When a backup was taken, from the name `make backup-monitoring` gives it
// (monitoring-data-YYYYMMDD-HHMMSS.tar.gz, in the server's clock, read as UTC:
// it only orders and spaces the backups). Null for any other file.
export function backupTakenAt(name: string): number | null {
  const m = /^monitoring-data-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.tar\.gz$/.exec(name);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const at = Date.UTC(year, month - 1, day, hour, minute, second);
  return Number.isNaN(at) ? null : at;
}

// Which backups to read. Each one holds at least the 90 days before it was
// taken, so one every `spacingMs` (a month) covers every day several times
// over: the newest, then each next one at least `spacingMs` older than the
// last pick, and always the oldest, which alone holds the earliest days.
// Anything taken before `windowStartMs` holds no day the charts show.
export function pickBackups<T extends { takenAt: number }>(backups: readonly T[], windowStartMs: number, spacingMs: number): T[] {
  const inWindow = backups.filter((b) => b.takenAt >= windowStartMs).sort((a, b) => b.takenAt - a.takenAt);
  const picked: T[] = [];
  for (const backup of inWindow) {
    const last = picked.at(-1);
    if (!last || last.takenAt - backup.takenAt >= spacingMs) picked.push(backup);
  }
  const oldest = inWindow.at(-1);
  if (oldest && picked.at(-1) !== oldest) picked.push(oldest);
  return picked;
}

// Folds the days read from backup copies into what the archive already holds,
// dropping days before `firstDay`. A day counts only up, so where two copies
// disagree, the one with more recorded hits is the more complete: a copy taken
// mid-day holds that day only in part.
export function mergeTrafficDays(
  existing: Readonly<Record<string, DailyTrafficSummary>>,
  copies: ReadonlyArray<Readonly<Record<string, DailyTrafficSummary>>>,
  firstDay: string,
): Record<string, DailyTrafficSummary> {
  const hits = (s: DailyTrafficSummary) => s.apiCalls + s.pageAccesses;
  const merged: Record<string, DailyTrafficSummary> = {};
  for (const days of [existing, ...copies]) {
    for (const [day, summary] of Object.entries(days)) {
      if (day < firstDay) continue;
      const held = merged[day];
      if (!held || hits(summary) > hits(held)) merged[day] = summary;
    }
  }
  return merged;
}
