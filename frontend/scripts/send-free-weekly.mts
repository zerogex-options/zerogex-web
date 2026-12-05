#!/usr/bin/env node
// Run from the frontend/ directory (or via `make free-weekly`):
//   node --experimental-strip-types scripts/send-free-weekly.mts \
//     [--auto | --dry-run | --yes | --preview-to <email>] [--force] \
//     [--limit N] [--throttle-ms N]
//
// The WEEKLY FREE LEVELS EMAIL: once a week, Sunday evening, the SPX-led levels
// table from the daily digest goes to free accounts (tier 'public') that are not
// already on the daily email, with a one-click "send me the daily levels" link.
// Who gets it and how often is decided in core/freeWeekly.ts: weekly for an
// account active in the last 90 days, about monthly up to a year, then never.
// docs/free-weekly-email.md is the operator's page.
//
// PREVIEW UNTIL LIVE. The timer runs --auto. Until FREE_WEEKLY_LIVE=1 is set in
// frontend/.env.local, --auto mails ONE preview to the operator and nothing to
// accounts. A live run also needs MARKETING_POSTAL_ADDRESS (the footer's postal
// address); without it the run refuses and exits non-zero, so the unit's
// failure alert says why.
//
// SAFE BY DEFAULT. Without --yes or a live --auto it sends nothing to accounts.
// --dry-run prints the cohort, the skip reasons and the text body.
//
// GUARDS, EACH OF WHICH STOPS A SEND TO ACCOUNTS:
//   1. Day and hour: only while the market is closed (weekend or holiday),
//      10:00-21:00 ET. The timer has Persistent=false; this is the second lock.
//      --force skips it for a deliberate manual run.
//   2. Freshness: the SPX snapshot must be from the last session before the
//      one the email names (or that session itself), exactly as the daily
//      digest checks. A frozen feed never goes out as "the week ahead".
//
// EACH SEND IS CLAIMED FIRST. users.free_weekly_sent_at is stamped just before
// the email goes, and put back if the send fails for good, so two overlapping
// runs cannot both mail one account and a failed send can be retried the same
// evening with FORCE=1.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  buildDigestModel,
  renderDailyLevelsEmail,
  DIGEST_SYMBOL_ORDER,
  type DigestSale,
  type SymbolSnapshot,
} from '../core/dailyLevelsDigest.ts';
import { SALES, findOpenSale, formatSaleDeadline } from '../core/sale.ts';
import { saleNames } from '../core/saleNames.ts';
import { mailboxKey } from '../core/mailboxKey.ts';
import { summarizeForecastHistory, FORECAST_HISTORY_LIMIT, type ForecastDateEntry, type HistorySummary } from '../core/trackRecord.ts';
import {
  buildLevelsJoinUrl,
  checkFreshness,
  etParts,
  isTradingDay,
  nextTradingDay,
  previousTradingDay,
} from '../core/levelsEmail.ts';
import type { GexSummary } from '../core/gexSummary.ts';
import { delayedPath } from '../core/freeDelay.ts';
import { sendDailyLevelsEmail } from '../core/mailer.ts';
import { deliverAll, isRetryable } from '../core/resendRetry.ts';
import { buildUnsubUrl } from '../core/unsubToken.ts';
import {
  compareFreeWeekly,
  freeWeeklyClosing,
  freeWeeklyDecision,
  freeWeeklyLimit,
  freeWeeklyWindowOk,
  resolveFreeWeeklyPlan,
  type FreeWeeklyAccount,
  type FreeWeeklyClosing,
  type LevelsInboxStatus,
} from '../core/freeWeekly.ts';

const PRIMARY_SYMBOL = 'SPX';
// Same pace as the daily digest: at most 4 Resend requests a second, leaving
// the rest of the account's 10/s for transactional mail.
const DEFAULT_THROTTLE_MS = 250;

type Args = {
  auto: boolean;
  dryRun: boolean;
  yes: boolean;
  force: boolean;
  help: boolean;
  previewTo: string | null;
  limit: number | null;
  throttleMs: number;
};

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const env: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    auto: false, dryRun: false, yes: false, force: false, help: false,
    previewTo: null, limit: null, throttleMs: DEFAULT_THROTTLE_MS,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--auto') args.auto = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--force') args.force = true;
    else if (arg === '--preview-to') args.previewTo = argv[++i] ?? null;
    else if (arg === '--limit') {
      const v = Number(argv[++i] ?? '');
      if (!Number.isInteger(v) || v < 1) {
        console.error(`Error: --limit expects a positive integer, got "${argv[i]}".`);
        process.exit(1);
      }
      args.limit = v;
    } else if (arg === '--throttle-ms') {
      const v = Number(argv[++i] ?? '');
      if (!Number.isFinite(v) || v < 0) {
        console.error(`Error: --throttle-ms expects a non-negative number, got "${argv[i]}".`);
        process.exit(1);
      }
      args.throttleMs = v;
    } else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function usage() {
  console.log(`Usage:
  node --experimental-strip-types scripts/send-free-weekly.mts \\
    [--auto | --dry-run | --yes | --preview-to <email>] [--force] \\
    [--limit N] [--throttle-ms N]

The weekly free levels email to free accounts. Sends nothing to accounts
unless --yes is passed, or --auto with FREE_WEEKLY_LIVE=1.

Options:
      --auto               What the timer runs. With FREE_WEEKLY_LIVE=1 (and
                           MARKETING_POSTAL_ADDRESS set) sends to accounts;
                           otherwise ONE preview to FREE_WEEKLY_PREVIEW_TO (or the
                           operator alert address) and nothing to accounts.
      --dry-run            Print the cohort, the skip reasons and the text body.
                           No mail, no writes.
  -y, --yes                Send to accounts. Needs MARKETING_POSTAL_ADDRESS.
      --preview-to <addr>  Send ONE copy to <addr>. No writes.
      --force              Skip the weekend 10:00-21:00 ET check. Does NOT skip
                           the freshness check.
      --limit N            At most N accounts this run (default FREE_WEEKLY_LIMIT,
                           or 600).
      --throttle-ms N      Minimum gap between Resend requests (default ${DEFAULT_THROTTLE_MS}).
  -h, --help               Show this help.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.help) { usage(); process.exit(0); }
if ([args.auto, args.dryRun, args.yes, !!args.previewTo].filter(Boolean).length > 1) {
  console.error('Error: --auto, --dry-run, --yes and --preview-to are mutually exclusive.');
  process.exit(1);
}

// ── Environment ─────────────────────────────────────────────────────────────
const envLocal = parseEnvFile(path.join(process.cwd(), '.env.local'));
for (const key of [
  'ZEROGEX_API_TOKEN', 'ZEROGEX_API_KEY', 'ZEROGEX_API_BASE_URL',
  'RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_NYSE_HOLIDAYS', 'AUTH_DB_PATH', 'ZEROGEX_END_USER_TOKEN_SECRET',
  'FREE_WEEKLY_LIVE', 'FREE_WEEKLY_PREVIEW_TO', 'FREE_WEEKLY_LIMIT', 'MARKETING_POSTAL_ADDRESS',
  'CANCELLATION_ALERT_EMAIL', 'SIGNUP_ALARM_EMAIL', 'FOH_REMINDER_EMAIL',
  // The sale's keys (core/sale.ts) and the campaign coupons, which decide who a
  // sale is for (core/campaigns.ts, read through core/freeWeekly.ts).
  ...SALES.flatMap((s) => [s.env.couponId, s.env.startAt, s.env.endAt]),
  ...Object.keys(envLocal).filter((k) => /^STRIPE_CAMPAIGN_[A-Z0-9]+_(MONTHLY|QUARTERLY|ANNUAL)$/.test(k)),
]) {
  if (!process.env[key] && envLocal[key]) process.env[key] = envLocal[key];
}

const API_BASE = (process.env.ZEROGEX_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const API_TOKEN = process.env.ZEROGEX_API_TOKEN || process.env.ZEROGEX_API_KEY;
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://zerogex.io').replace(/\/+$/, '');
const POSTAL_ADDRESS = (process.env.MARKETING_POSTAL_ADDRESS ?? '').trim() || null;

// What this run does: 'accounts', 'preview' (one copy), 'dry', or 'plan' (no flag).
let mode: 'accounts' | 'preview' | 'dry' | 'plan';
let previewTo: string | null = args.previewTo;
if (args.auto) {
  const plan = resolveFreeWeeklyPlan(process.env);
  if (plan.mode === 'blocked') {
    console.error(`--auto: ${plan.reason}`);
    process.exit(1);
  }
  if (plan.mode === 'none') {
    console.log(`--auto: nothing to do. ${plan.reason}`);
    process.exit(0);
  }
  mode = plan.mode;
  if (plan.mode === 'preview') previewTo = plan.to;
  console.log(
    plan.mode === 'accounts'
      ? '--auto: FREE_WEEKLY_LIVE=1, sending to free accounts.'
      : `--auto: FREE_WEEKLY_LIVE is not 1, so ONE preview to ${plan.to} and nothing to accounts.`,
  );
} else if (args.yes) mode = 'accounts';
else if (args.previewTo) mode = 'preview';
else if (args.dryRun) mode = 'dry';
else mode = 'plan';

if (!API_TOKEN) {
  console.error('Error: ZEROGEX_API_TOKEN (or legacy ZEROGEX_API_KEY) is required to read levels.');
  process.exit(1);
}
if ((mode === 'accounts' || mode === 'preview') && (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL)) {
  console.error('Error: RESEND_API_KEY and RESEND_FROM_EMAIL must be set to send.');
  process.exit(1);
}
if (!process.env.ZEROGEX_END_USER_TOKEN_SECRET) {
  // Every copy carries a signed unsubscribe link and a signed join link.
  console.error('Error: ZEROGEX_END_USER_TOKEN_SECRET is required to sign the unsubscribe and join links.');
  process.exit(1);
}
if (mode === 'accounts' && !POSTAL_ADDRESS) {
  console.error('Error: MARKETING_POSTAL_ADDRESS must be set in frontend/.env.local to send to accounts.');
  console.error('A recurring marketing email must carry a postal address (a PO box or a mailbox service is fine).');
  process.exit(1);
}

// ── Guard 1: day and hour ───────────────────────────────────────────────────
const now = new Date();
const et = etParts(now);
const clock = `${String(et.hour).padStart(2, '0')}:${String(et.minute).padStart(2, '0')} ET`;
const tradingDay = (iso: string) => isTradingDay(iso);
const windowOk = freeWeeklyWindowOk(et, tradingDay);
console.log(`Now:              ${now.toISOString()}  (${et.date} ${clock})`);
if (!windowOk) {
  if (mode === 'accounts' && !args.force) {
    console.log(`\nABORT: ${et.date} ${clock} is not a market-closed day between 10:00 and 21:00 ET.`);
    console.log('This stops a replayed or mis-set timer mailing "the week ahead" mid-week.');
    console.log('Pass --force for a deliberate manual run.');
    process.exit(0);
  }
  console.log(`Note:             outside the weekend 10:00-21:00 ET window${mode === 'accounts' ? ' (--force)' : ''}.`);
}

// The session the email is FOR: the next one to open.
const sessionDate = nextTradingDay(et.date);
if (!sessionDate) {
  console.log('\nABORT: could not find the next trading day.');
  process.exit(1);
}
console.log(`Week ahead from:  ${sessionDate}  (levels from ${previousTradingDay(sessionDate) ?? '?'} or later)`);

// ── Levels ──────────────────────────────────────────────────────────────────
// The same reads as scripts/send-daily-levels.mts: the delayed free-tier
// summary per symbol, and the graded SPX record, best-effort.
async function fetchSummary(symbol: string): Promise<GexSummary | null> {
  try {
    const res = await fetch(
      `${API_BASE}${delayedPath(`/api/gex/summary?symbol=${encodeURIComponent(symbol)}&underlying=${encodeURIComponent(symbol)}`)}`,
      { headers: { Authorization: `Bearer ${API_TOKEN}` } },
    );
    if (!res.ok) {
      console.warn(`  ${symbol}: HTTP ${res.status}`);
      return null;
    }
    return (await res.json()) as GexSummary;
  } catch (err) {
    console.warn(`  ${symbol}: ${err instanceof Error ? err.message : 'fetch failed'}`);
    return null;
  }
}

async function fetchTrackRecord(symbol: string): Promise<HistorySummary | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/forecast/available-dates?symbol=${encodeURIComponent(symbol)}&limit=${FORECAST_HISTORY_LIMIT}`,
      { headers: { Authorization: `Bearer ${API_TOKEN}` } },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { dates?: ForecastDateEntry[] };
    if (!json?.dates?.length) return null;
    return summarizeForecastHistory(json.dates, symbol);
  } catch {
    return null;
  }
}

console.log('\nSnapshots:');
const snapshots: SymbolSnapshot[] = [];
let primaryFresh: ReturnType<typeof checkFreshness> | null = null;
for (const symbol of DIGEST_SYMBOL_ORDER) {
  const data = await fetchSummary(symbol);
  const verdict = checkFreshness({ snapshotTimestamp: data?.timestamp, sessionDate, now });
  const stamp = data?.timestamp ?? '(none)';
  if (verdict.fresh) {
    console.log(`  ${symbol.padEnd(4)} ${stamp}  →  ${verdict.basis}`);
    snapshots.push({ symbol, data });
  } else {
    console.log(`  ${symbol.padEnd(4)} ${stamp}  →  REJECTED (${verdict.reason})`);
    snapshots.push({ symbol, data: null });
  }
  if (symbol === PRIMARY_SYMBOL) primaryFresh = verdict;
}

// ── Guard 2: freshness ──────────────────────────────────────────────────────
if (!primaryFresh?.fresh) {
  console.log(`\nABORT: no usable ${PRIMARY_SYMBOL} snapshot for the week starting ${sessionDate}.`);
  process.exit(mode === 'accounts' ? 1 : 0);
}

const model = buildDigestModel({
  snapshots,
  sessionDate,
  basis: primaryFresh.basis,
  primary: PRIMARY_SYMBOL,
  history: await fetchTrackRecord(PRIMARY_SYMBOL),
});
if (!model) {
  console.log('\nABORT: the levels model came back empty.');
  process.exit(mode === 'accounts' ? 1 : 0);
}

const openSale = findOpenSale((key) => process.env[key], Date.now());
const sale: DigestSale | null = openSale
  ? {
      name: saleNames(openSale.sale.id, 'en').short,
      percentOff: openSale.sale.percentOff,
      deadline: formatSaleDeadline(openSale.window.endMs),
    }
  : null;

function render(userId: string, joinable: boolean, closing: FreeWeeklyClosing) {
  const unsubUrl = buildUnsubUrl(APP_URL, userId);
  const rendered = renderDailyLevelsEmail(model!, {
    unsubUrl,
    siteUrl: APP_URL,
    sale,
    weekly: {
      joinUrl: joinable ? buildLevelsJoinUrl(APP_URL, userId) : null,
      postalAddress: POSTAL_ADDRESS,
      closing,
    },
  });
  return { ...rendered, unsubUrl };
}

const sample = render('usr_preview', true, sale ? 'sale' : 'trial');
console.log(`\nSubject:          ${sample.subject}`);
console.log(`As of:            ${model.asOf}`);
if (sale) console.log(`Sale:             ${sale.name}, ${sale.percentOff}% off through ${sale.deadline}`);
console.log(`Postal address:   ${POSTAL_ADDRESS ?? '(not set: required before going live)'}`);

// ── Cohort ──────────────────────────────────────────────────────────────────
// Imported here, not at the top: core/db.ts opens the database at load, and a
// --help run or a guard abort above must not touch it.
const { getDb } = await import('../core/db.ts');
const db = getDb();

const accounts = db
  .prepare(
    `SELECT id, email, tier, created_at, last_seen_at, email_verified_at, deleted_at,
            marketing_unsubscribed_at, paused_until, stripe_subscription_id, subscription_status,
            paid_welcome_email_sent_at, subscription_lapsed, referred_by_code, free_weekly_sent_at
       FROM users
      WHERE tier = 'public'`,
  )
  .all() as FreeWeeklyAccount[];

// One inbox can have more than one levels row (a Gmail spelling variant). Any
// active row means they already get the daily; any opt-out means no levels mail.
const levelsByMailbox = new Map<string, LevelsInboxStatus>();
const RANK: Record<LevelsInboxStatus, number> = { none: 0, pending: 1, unsubscribed: 2, active: 3 };
for (const row of db
  .prepare('SELECT email, confirmed_at, unsubscribed_at FROM levels_subscribers')
  .all() as Array<{ email: string; confirmed_at: string | null; unsubscribed_at: string | null }>) {
  const status: LevelsInboxStatus = row.unsubscribed_at ? 'unsubscribed' : row.confirmed_at ? 'active' : 'pending';
  const key = mailboxKey(row.email);
  const prev = levelsByMailbox.get(key) ?? 'none';
  if (RANK[status] > RANK[prev]) levelsByMailbox.set(key, status);
}

const nowMs = now.getTime();
const skipped = new Map<string, number>();
const eligible: Array<{ account: FreeWeeklyAccount; activityMs: number; cadence: 'weekly' | 'monthly'; levels: LevelsInboxStatus }> = [];
for (const account of accounts) {
  const levels = levelsByMailbox.get(mailboxKey(account.email)) ?? 'none';
  const decision = freeWeeklyDecision(account, levels, nowMs);
  if (decision.send) eligible.push({ account, activityMs: decision.activityMs, cadence: decision.cadence, levels });
  else skipped.set(decision.reason, (skipped.get(decision.reason) ?? 0) + 1);
}
eligible.sort(compareFreeWeekly);

const limit = args.limit ?? freeWeeklyLimit(process.env.FREE_WEEKLY_LIMIT);
const recipients = eligible.slice(0, limit);
const weeklyCount = eligible.filter((e) => e.cadence === 'weekly').length;
const closingCounts = new Map<FreeWeeklyClosing, number>();
for (const r of recipients) {
  const c = freeWeeklyClosing(r.account, !!sale);
  closingCounts.set(c, (closingCounts.get(c) ?? 0) + 1);
}

console.log(`\nFree accounts:    ${accounts.length}`);
console.log(`Due this week:    ${eligible.length} (${weeklyCount} weekly, ${eligible.length - weeklyCount} on the monthly cadence)`);
console.log(`This run:         ${recipients.length} (limit ${limit})`);
console.log(
  `Closing line:     ${[...closingCounts.entries()].map(([k, n]) => `${k} ${n}`).join(' · ') || '(none)'}`,
);
console.log('Not due:');
for (const [reason, n] of [...skipped.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${reason.padEnd(20)} ${String(n).padStart(6)}`);
}

// ── Preview ─────────────────────────────────────────────────────────────────
if (mode === 'preview') {
  console.log(`\nSending ONE preview to ${previewTo} (no database writes)...`);
  await sendDailyLevelsEmail(previewTo!, {
    ...sample,
    subject: `[Preview] ${sample.subject}`,
  });
  console.log('Preview sent.');
  process.exit(0);
}

if (mode === 'dry' || mode === 'plan') {
  if (mode === 'dry') {
    console.log('\nFirst in line:');
    for (const r of recipients.slice(0, 25)) {
      console.log(`  ${r.account.email} (${r.cadence}${r.levels === 'pending' ? ', levels form pending' : ''})`);
    }
    if (recipients.length > 25) console.log(`  … and ${recipients.length - 25} more`);
    console.log('\n--- text body ---');
    console.log(sample.text);
    console.log('\n[dry-run] No mail sent, no rows written.');
  } else {
    console.log('\nNothing sent. Pass --dry-run for the body, --preview-to <addr> for a copy, --yes to send.');
  }
  process.exit(0);
}

if (recipients.length === 0) {
  console.log('\nNobody is due this week. Nothing to do.');
  process.exit(0);
}

// ── Send ────────────────────────────────────────────────────────────────────
console.log(`\nPace:             one Resend request per ${args.throttleMs} ms at most`);

const claim = db.prepare(
  `UPDATE users SET free_weekly_sent_at = ?
    WHERE id = ? AND tier = 'public' AND marketing_unsubscribed_at IS NULL AND deleted_at IS NULL
      AND free_weekly_sent_at IS ?`,
);
const release = db.prepare(`UPDATE users SET free_weekly_sent_at = ? WHERE id = ? AND free_weekly_sent_at = ?`);
const claimedAt = new Map<string, string>();
let lostClaim = 0;

const { sent, failed } = await deliverAll(
  recipients,
  async ({ account, levels }) => {
    if (!claimedAt.has(account.id)) {
      // Compare-and-set on the value this run read: a second run that got
      // there first, an unsubscribe or an upgrade since the cohort was read,
      // all make this a no-op, and the account is simply not mailed.
      const stamp = new Date().toISOString();
      const result = claim.run(stamp, account.id, account.free_weekly_sent_at) as { changes: number | bigint };
      if (Number(result.changes) === 0) {
        lostClaim += 1;
        return;
      }
      claimedAt.set(account.id, stamp);
    }
    const rendered = render(account.id, levels !== 'active' && levels !== 'unsubscribed', freeWeeklyClosing(account, !!sale));
    await sendDailyLevelsEmail(account.email, rendered);
  },
  {
    throttleMs: args.throttleMs,
    label: ({ account }) => account.email,
    log: (line) => console.log(line),
    mayRetryAt: (ms) => args.force || freeWeeklyWindowOk(etParts(new Date(ms)), tradingDay),
  },
);

// A send that failed for good gives its claim back, so a re-run this evening
// (or next week's run) can reach the account.
for (const { item } of failed) {
  const stamp = claimedAt.get(item.account.id);
  if (!stamp) continue;
  try {
    release.run(item.account.free_weekly_sent_at, item.account.id, stamp);
  } catch (err) {
    console.error(`  WARN ${item.account.email}: could not release the claim (${err instanceof Error ? err.message : 'unknown error'}).`);
  }
}

try {
  db.prepare(
    `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
     VALUES (?, 'free_weekly_email_sent', NULL, NULL, NULL, 'cron-script', ?, ?)`,
  ).run(
    `audit_${crypto.randomBytes(12).toString('hex')}`,
    `Weekly free levels email for the week of ${sessionDate} (as of ${model.asOf}): ` +
      `${sent.length - lostClaim} sent, ${failed.length} failed, ${eligible.length} due, limit ${limit}` +
      (lostClaim > 0 ? `, ${lostClaim} skipped (changed since the cohort was read)` : ''),
    new Date().toISOString(),
  );
} catch {
  /* audit is bookkeeping, never a reason to fail a completed send */
}

console.log(`\nDone. ${sent.length - lostClaim} sent, ${failed.length} failed${lostClaim ? `, ${lostClaim} skipped (changed since the cohort was read)` : ''}.`);
if (failed.length > 0) {
  const temporary = failed.filter((f) => isRetryable(f.error)).length;
  console.log(`\n${failed.length} account(s) did not get this week's email.`);
  if (temporary > 0) {
    console.log(`${temporary} failed for a temporary reason. To retry them, from ~/zerogex-web:`);
    console.log('  make free-weekly YES=1 FORCE=1');
    console.log('Everyone already sent this week is skipped.');
  }
}
process.exit(failed.length > 0 ? 1 : 0);
