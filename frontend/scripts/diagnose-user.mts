#!/usr/bin/env node
// Run from the frontend/ directory:
//   node --experimental-strip-types scripts/diagnose-user.mts --email <email>
//
// Prints everything we know about a single user in one place: DB row, recent
// audit_events, the live Stripe customer/subscription/invoice state, and a
// short interpretation that flags the most common subscription-state bugs
// (no-trial founder, stale stripe_customer_id, drifted webhook state, etc.).
//
// Also prints where the account came from (first-touch signup source) and the
// lifecycle-email latches with the offer entitlements they imply — the answer
// to "the email promised an extended trial / a discount, why doesn't checkout
// give it?", which is otherwise only visible by hand-querying the users table.
//
// Looks the account up by its exact address first. When there is none, it also
// finds the account on another spelling of the same Gmail inbox (dots, a +tag,
// googlemail.com), the way sign-in does, and says so above the report. Several
// accounts on that inbox are listed instead of diagnosed. core/sameInbox.ts.
//
// Read-only — no DB or Stripe mutations.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

import Stripe from 'stripe';
import { formatCardBrand } from '../core/stripeCard.ts';
import { canonicalEmail } from '../core/moneyBackGuarantee.ts';
import { buildPayUrl } from '../core/payLink.ts';
import { findSameInbox } from '../core/sameInbox.ts';
import { classifyTrialEngagement, daysSinceLastSeen } from '../core/trialEngagement.ts';
import { classifySubscriberBucket, subscriptionPaidAt } from '../core/subscriberBucket.ts';
import { previewNextInvoice, isNoUpcomingInvoiceError } from '../core/stripeInvoicePreview.ts';
import {
  classifyDecline,
  declineGuidance,
  describeDecline,
  readChargeDecline,
  type ChargeDecline,
} from '../core/declineReason.ts';

// Exit quietly when the reader downstream closes the pipe. `| head`, `| grep -m1`
// and quitting a pager all close the read end early, and Node surfaces that as
// an unhandled 'error' event on the stream — which crashes the process with a
// stack trace and a non-zero exit code. On a read-only diagnostic that noise
// prints immediately after the line the reader actually asked for, so a
// successful lookup reads like a failure and `make diagnose-user` reports an
// error. Nothing is left half-done: the reader stopped listening, which is its
// right.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err) => {
    if ((err as { code?: string }).code === 'EPIPE') process.exit(0);
    throw err;
  });
}

// The July-1 founding deferral landed in commit 06b7128. founders whose
// subscription started before this got charged immediately; founders after it
// should have a trial_end of July 1, 09:30 ET.
const FOUNDING_DEFERRAL_DEPLOY_ISO = '2026-06-10T14:33:00.000Z';
const FOUNDING_DEADLINE_ISO = '2026-07-01T13:30:00.000Z';

// Mirrors TRIAL_PERIOD_DAYS / REACTIVATION_TRIAL_DAYS_DEFAULT in
// app/api/billing/checkout/route.ts. Copied rather than imported: that module
// is a Next.js route handler and pulling it into a CLI script would drag the
// whole server runtime in. Keep the two in sync — this script exists to say
// what checkout WOULD do, so a drifted copy is worse than no line at all.
const TRIAL_PERIOD_DAYS = 7;
const REACTIVATION_TRIAL_DAYS_DEFAULT = 30;

type Args = {
  email: string | null;
  help: boolean;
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
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { email: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--email' || arg === '-e') args.email = argv[++i] ?? null;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (!arg.startsWith('--') && !args.email) args.email = arg;
  }
  return args;
}

function usage() {
  console.log(`Usage:
  node --experimental-strip-types scripts/diagnose-user.mts --email <email>

Prints the DB row, last 20 audit_events (with the originating IP), and live
Stripe state (customer, subscription, last 5 invoices) for one user. Read-only.

A failed invoice also prints WHY the card was declined and what that implies
for the follow-up — an issuer block and an empty account need opposite advice.
An open invoice also prints its signed /pay link, the one to use in an email.

An address with no account of its own still finds the account on another
spelling of the same Gmail inbox (dots, a +tag, googlemail.com), as sign-in
does, and says so at the top. If several accounts share that inbox, it lists
them and stops.

Options:
  -e, --email <email>   Target user. Required.
  -h, --help            Show this help.

Reads STRIPE_SECRET_KEY and AUTH_DB_PATH from env or .env.local. Stripe data
is skipped (with a note) if STRIPE_SECRET_KEY is not set. The pay link also
needs NEXT_PUBLIC_APP_URL and ZEROGEX_END_USER_TOKEN_SECRET.`);
}

function ensureSqlite3Cli() {
  const probe = spawnSync('sqlite3', ['-version'], { stdio: 'ignore' });
  if (probe.error || probe.status !== 0) {
    console.error('Error: sqlite3 CLI not found on PATH.');
    console.error('Install it with: sudo apt-get install sqlite3');
    process.exit(1);
  }
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

// The live site holds this database open and writes to it whenever a member
// is active. A read never waits on those writes, but the sqlite3 CLI's default
// busy timeout is ZERO, so in the moment the database is locked outright (while
// the site restarts, say) a read fails on the spot with "database is locked
// (5)". `.timeout` makes the CLI wait instead, the way the site does
// (core/db.ts sets busy_timeout too). Passed via -cmd so it applies before the
// SQL and adds nothing to the -json output. Same fix as the scheduled jobs.
const SQLITE_BUSY_TIMEOUT_MS = 15_000;

function querySqlite<T = Record<string, unknown>>(dbPath: string, sql: string): T[] {
  try {
    const out = execFileSync('sqlite3', ['-cmd', `.timeout ${SQLITE_BUSY_TIMEOUT_MS}`, '-json', dbPath, sql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The same-inbox lookup below reads every address in the database, and
      // the 1 MiB default would cut that off somewhere past ten thousand accounts.
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
    if (!out) return [];
    return JSON.parse(out) as T[];
  } catch (err) {
    const stderr = (err as { stderr?: Buffer | string }).stderr;
    const message =
      typeof stderr === 'string' ? stderr : stderr?.toString?.() ?? (err as Error).message;
    throw new Error(message.trim() || (err as Error).message);
  }
}

const cliArgs = parseArgs(process.argv.slice(2));
if (cliArgs.help) {
  usage();
  process.exit(0);
}
if (!cliArgs.email) {
  usage();
  process.exit(1);
}

const cwd = process.cwd();
const envLocal = parseEnvFile(path.join(cwd, '.env.local'));
function envOrLocal(key: string): string | undefined {
  return process.env[key] || envLocal[key] || undefined;
}

// The link to put in a hand-written email about an unpaid invoice: ours,
// signed, one click to that invoice's current Stripe page (core/payLink.ts).
// The hosted_invoice_url printed above it is minted per fetch, and it is the
// invoice.stripe.com link the dunning emails stopped carrying.
function payLinkFor(invoiceId: string): string {
  const appUrl = envOrLocal('NEXT_PUBLIC_APP_URL');
  const secret = envOrLocal('ZEROGEX_END_USER_TOKEN_SECRET');
  if (!appUrl || !secret) {
    return '(unavailable: set NEXT_PUBLIC_APP_URL and ZEROGEX_END_USER_TOKEN_SECRET in .env.local)';
  }
  // payLink.ts reads the secret from process.env, and this script reads
  // .env.local without loading it there.
  if (!process.env.ZEROGEX_END_USER_TOKEN_SECRET) process.env.ZEROGEX_END_USER_TOKEN_SECRET = secret;
  return buildPayUrl(appUrl, invoiceId);
}

const dbPath =
  process.env.AUTH_DB_PATH || envLocal.AUTH_DB_PATH || path.join(cwd, 'data', 'auth.db');
if (!fs.existsSync(dbPath)) {
  console.error(`Auth DB not found at: ${dbPath}`);
  console.error('Tip: set AUTH_DB_PATH in frontend/.env.local or export it in your shell.');
  process.exit(1);
}

ensureSqlite3Cli();

type UserRow = {
  id: string;
  email: string;
  tier: string | null;
  created_at: string | null;
  email_verified_at: string | null;
  terms_accepted_at: string | null;
  terms_version_accepted: string | null;
  last_seen_at: string | null;
  founding_eligible: number | null;
  founding_member_started_at: string | null;
  founding_lifetime_applied_at: string | null;
  paid_welcome_email_sent_at: string | null;
  subscription_lapsed: number | null;
  subscription_status: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  current_period_end: string | null;
  cancel_at_period_end: number | null;
  // When a pause ends (the webhook mirrors pause_collection.resumes_at), or
  // NULL when not paused. A paused member has no access.
  paused_until: string | null;
  // When the member deleted the account, or NULL for a live one. Deleting keeps
  // the row (app/api/account/delete/route.ts).
  deleted_at: string | null;
  payment_grace_started_at: string | null;
  payment_grace_reason: string | null;
  first_payment_at: string | null;
  last_paid_subscription_id: string | null;
  last_paid_invoice_at: string | null;
  // The subscription that opened on a free first period (a referral month or a
  // 100%-off code on a plan paid up front), if any. See core/subscriberBucket.ts.
  free_first_period_subscription_id: string | null;
  // The subscription the reminder before that first real charge went out for
  // (core/freePeriodReminder.ts).
  free_period_reminder_sent_for: string | null;
  trial_reminder_email_sent_at: string | null;
  referred_by_code: string | null;
  referral_credit_months: number | null;
  // First-touch acquisition source (users.signup_utm_source, from the zgx_src
  // cookie dropped on the landing page). NULL = organic/direct, or an account
  // that predates the column.
  signup_utm_source: string | null;
  // Lifecycle-email latches. Each one is BOTH "did this campaign reach them"
  // and, for the two offer emails, the server-side entitlement the checkout
  // route re-derives from — so "why did this user see the standard trial /
  // no discount?" is answerable here instead of by hand-querying the DB.
  marketing_unsubscribed_at: string | null;
  verified_never_paid_email_sent_at: string | null;
  reactivation_email_sent_at: string | null;
  winback_email_sent_at: string | null;
};

// The lifecycle columns above are added by the app's lazy migration in
// core/db.ts, which only runs once the Next.js app boots and calls getDb(). On
// a DB that predates one of them, SELECTing it dies with a raw "no such
// column". Select what exists and hand back NULL for the rest, so a diagnostic
// still prints on an unmigrated database instead of erroring out.
const userCols = new Set(
  querySqlite<{ name: string }>(dbPath, `PRAGMA table_info(users);`).map((c) => c.name),
);
const col = (name: string) => (userCols.has(name) ? name : `NULL AS ${name}`);

const userColumns = `id, email, tier, created_at, email_verified_at,
          terms_accepted_at, terms_version_accepted, last_seen_at,
          founding_eligible, founding_member_started_at, founding_lifetime_applied_at,
          paid_welcome_email_sent_at, subscription_lapsed, subscription_status,
          stripe_customer_id, stripe_subscription_id, stripe_price_id,
          current_period_end, cancel_at_period_end,
          payment_grace_started_at, payment_grace_reason, first_payment_at,
          trial_reminder_email_sent_at,
          referred_by_code, referral_credit_months,
          ${col('last_paid_subscription_id')},
          ${col('last_paid_invoice_at')},
          ${col('free_first_period_subscription_id')},
          ${col('free_period_reminder_sent_for')},
          ${col('signup_utm_source')},
          ${col('marketing_unsubscribed_at')},
          ${col('verified_never_paid_email_sent_at')},
          ${col('reactivation_email_sent_at')},
          ${col('winback_email_sent_at')},
          ${col('paused_until')},
          ${col('deleted_at')}`;

const rows = querySqlite<UserRow>(
  dbPath,
  `SELECT ${userColumns}
   FROM users
   WHERE LOWER(email) = '${escapeSqlLiteral(cliArgs.email.toLowerCase())}'
   LIMIT 1;`,
);

// No account has exactly the address asked about. Sign-in would still find one
// on another spelling of the same Gmail inbox (core/mailboxKey.ts), so look
// there before saying there is none: "No user found" reads like "never
// registered", and a member who writes in from another spelling than the one
// they signed up with may well have paid. Every address is compared with
// mailboxKey itself (core/sameInbox.ts), read from users.email as `make
// gmail-duplicates` does, so the answer does not depend on users.mailbox_key
// being present or current. Soft-deleted accounts count, as they do above.
function userOnSameInbox(typed: string): UserRow {
  const sameInbox = findSameInbox(
    typed,
    querySqlite<{ id: string; email: string }>(dbPath, 'SELECT id, email FROM users;'),
  );
  if (sameInbox.kind === 'none') {
    console.error(`No user found with email ${typed}`);
    process.exit(1);
  }
  if (sameInbox.kind === 'several') {
    const ids = sameInbox.accounts.map((account) => `'${escapeSqlLiteral(account.id)}'`).join(', ');
    const listed = querySqlite<{
      email: string;
      tier: string | null;
      subscription_status: string | null;
      created_at: string | null;
      deleted_at: string | null;
    }>(
      dbPath,
      `SELECT email, tier, subscription_status, created_at, ${col('deleted_at')}
         FROM users WHERE id IN (${ids}) ORDER BY created_at, id;`,
    );
    console.error(
      `No account has exactly ${typed}, but ${listed.length} accounts are on the same inbox under other spellings:`,
    );
    for (const account of listed) {
      const facts = [
        account.tier ?? 'public',
        account.subscription_status ?? 'no subscription',
        `created ${(account.created_at ?? '-').slice(0, 10)}`,
      ];
      if (account.deleted_at) facts.push(`DELETED ${account.deleted_at.slice(0, 10)}`);
      console.error(`  ${account.email} — ${facts.join(', ')}`);
    }
    console.error('Pick one and run it again: make diagnose-user EMAIL=<address>');
    process.exit(1);
  }
  const [row] = querySqlite<UserRow>(
    dbPath,
    `SELECT ${userColumns} FROM users WHERE id = '${escapeSqlLiteral(sameInbox.account.id)}';`,
  );
  console.log(`NOTE: no account has exactly ${typed}; found ${row.email}, a different spelling of the same inbox.`);
  return row;
}

const user = rows.length > 0 ? rows[0] : userOnSameInbox(cliArgs.email);

type AuditRow = {
  type: string;
  message: string | null;
  ip: string | null;
  created_at: string;
};
const audit = querySqlite<AuditRow>(
  dbPath,
  `SELECT type, message, ip, created_at FROM audit_events
   WHERE user_id = '${escapeSqlLiteral(user.id)}'
   ORDER BY created_at DESC
   LIMIT 20;`,
);

const yesNo = (v: number | null | undefined) => (Number(v) === 1 ? 'yes' : 'no');
const orDash = (v: string | null | undefined) => (v ? v : '—');

function header(title: string) {
  console.log(`\n=== ${title} ===`);
}
function kv(label: string, value: string) {
  console.log(`  ${label.padEnd(28)} ${value}`);
}

header(`User: ${user.email}`);
kv('ID', user.id);
kv('Tier', user.tier ?? 'public');
kv('Account created', orDash(user.created_at));
// Deleting an account keeps the row, so it still turns up here, and nothing
// else in the report looks any different. A deleted member cannot sign in, and
// signing up again with any spelling of the inbox is refused with "contact
// support". make restore-account brings the account back. Deleting also cancels
// the subscription, so one the database still calls live means that cancel never
// landed.
kv(
  'Account deleted',
  user.deleted_at
    ? `YES — ${user.deleted_at}: cannot sign in, and signing up again with this inbox is refused. ` +
        'make restore-account brings it back'
    : 'no',
);
if (user.deleted_at && user.subscription_status && !['canceled', 'incomplete_expired'].includes(user.subscription_status)) {
  console.log(
    `                               BUT subscription_status is still '${user.subscription_status}': deleting cancels ` +
      'the subscription, so check in Stripe that billing stopped',
  );
}
kv('Email verified', orDash(user.email_verified_at));
// Printed as one line because that is how it gets used: a chargeback asks what
// the member agreed to and when, and this answers both. A dash means the
// account predates the signup checkbox — say "no recorded acceptance", never
// imply one happened.
kv(
  'Terms accepted',
  user.terms_accepted_at
    ? `${user.terms_accepted_at} (effective ${orDash(user.terms_version_accepted)})`
    : '—',
);
// Engagement, not just recency: "used it once on signup day and never came
// back" is the shape that precedes a chargeback, and a bare timestamp buries
// it. A dash means the account predates last_seen_at — unknown, not dormant.
{
  const engagement = classifyTrialEngagement({
    trialStartIso: user.created_at,
    lastSeenAtIso: user.last_seen_at,
  });
  const idle = daysSinceLastSeen(user.last_seen_at, new Date().toISOString());
  kv(
    'Last seen',
    user.last_seen_at
      ? `${user.last_seen_at}${idle === null ? '' : ` (${idle}d ago)`} — ${
          engagement === 'dormant'
            ? 'DORMANT: no return visit after signup'
            : engagement === 'engaged'
              ? 'returned after signup'
              : 'engagement unknown'
        }`
      : '— (predates last_seen_at)',
  );
}
kv('Founding eligible', yesNo(user.founding_eligible));
// Where the account came from. Distinct from `Referred by code` below: that is
// the in-product referral program, this is the first-touch marketing source.
kv('Signup source', user.signup_utm_source ? user.signup_utm_source : '— (organic/direct)');
kv('Referred by code', orDash(user.referred_by_code));
kv('Referral credit months', String(user.referral_credit_months ?? 0));

header('Founding state');
kv('Founding started at', orDash(user.founding_member_started_at));
kv('Founding lifetime applied', orDash(user.founding_lifetime_applied_at));

header('Subscription state (DB)');
kv('Status', orDash(user.subscription_status));
kv('Stripe customer id', orDash(user.stripe_customer_id));
kv('Stripe subscription id', orDash(user.stripe_subscription_id));
kv('Stripe price id', orDash(user.stripe_price_id));
kv('Current period end', orDash(user.current_period_end));
kv('Cancel at period end', yesNo(user.cancel_at_period_end));
kv(
  'Paused until',
  user.paused_until
    ? `${user.paused_until} — no access until then${
        Number(user.cancel_at_period_end) === 1
          ? '. ALSO CANCELING: no access before the cancel either. make resume-subscription gives it back'
          : ''
      }`
    : '—',
);
kv('Payment grace started', orDash(user.payment_grace_started_at));
kv('Payment grace reason', orDash(user.payment_grace_reason));
kv('First payment cleared', orDash(user.first_payment_at));
{
  // The bottom line on money, stated before any flag that could be mistaken for
  // it. `first_payment_at` is the webhook's real-time stamp;
  // stripe_invoice_history is Stripe's own record, refreshed on a timer. Either
  // one is enough — see core/paidHistory.ts for why neither may veto the other.
  const cleared = querySqlite<{ c: number; total: number | null }>(
    dbPath,
    `SELECT COUNT(*) AS c, SUM(amount_paid) AS total FROM stripe_invoice_history
      WHERE user_id = '${escapeSqlLiteral(user.id)}' AND status = 'paid' AND amount_paid > 0;`,
  )[0] ?? { c: 0, total: 0 };
  const everPaid = user.first_payment_at != null || Number(cleared.c) > 0;
  kv(
    'MONEY EVER COLLECTED',
    everPaid
      ? `YES — ${cleared.c} cleared invoice(s)${cleared.total ? `, ${formatMoney(Number(cleared.total), 'usd')} total` : ''}`
      : 'NO — nothing has ever cleared on this account',
  );
  if (!everPaid) {
    console.log('                               (a $0.00 invoice opening a trial or a free first');
    console.log('                               month is not a payment, and an open invoice is a');
    console.log('                               bill, not money)');
  }
}
const paidOnCurrentSub = subscriptionPaidAt({
  stripeSubscriptionId: user.stripe_subscription_id,
  lastPaidSubscriptionId: user.last_paid_subscription_id,
  lastPaidInvoiceAt: user.last_paid_invoice_at,
});
// Per-SUBSCRIPTION, and the line that answers "why is this person on Converting
// / Full Subscriber" outright. `first_payment_at` above is account-scoped, so
// for anyone on their second subscription the two disagree by design.
kv('Paid on THIS subscription', paidOnCurrentSub === null ? '— (no invoice cleared on this sub yet)' : paidOnCurrentSub);
if (user.last_paid_subscription_id && user.last_paid_subscription_id !== user.stripe_subscription_id) {
  kv('  last paid sub', `${user.last_paid_subscription_id} (a PREVIOUS subscription)`);
}
// Why an `active` member with nothing paid is on Free Trial rather than
// Converting: a discount covered the subscription's first billing period, from
// signup or after a trial.
kv(
  'Free first period',
  !user.free_first_period_subscription_id
    ? '—'
    : user.free_first_period_subscription_id === user.stripe_subscription_id
      ? 'yes — a discount covered this subscription\'s first period (a referral month or a 100%-off ' +
        'code, from signup or after a trial); the first real charge is the first renewal invoice above $0'
      : `${user.free_first_period_subscription_id} (a PREVIOUS subscription)`,
);
kv('Paid welcome sent', orDash(user.paid_welcome_email_sent_at));
kv('Subscription lapsed', yesNo(user.subscription_lapsed));
kv('Trial reminder sent', orDash(user.trial_reminder_email_sent_at));
if (user.free_first_period_subscription_id) {
  kv(
    'Free-period reminder',
    !user.free_period_reminder_sent_for
      ? '— (not sent)'
      : user.free_period_reminder_sent_for === user.stripe_subscription_id
        ? 'sent for this subscription'
        : `sent for ${user.free_period_reminder_sent_for} (a PREVIOUS subscription)`,
  );
}

// Lifecycle-email latches and, more usefully, what they ENTITLE the account to.
// Both re-engagement offers are server-authoritative: the ?winback=1 and
// ?reactivate=1 links only signal intent, and app/api/billing/checkout/route.ts
// re-derives the actual grant from these columns. So a member reporting "the
// email promised X but checkout offered Y" is answered here — the rules below
// are the same ones the checkout route applies.
header('Lifecycle emails & offer entitlements');
kv('Marketing unsubscribed', orDash(user.marketing_unsubscribed_at));
kv('Onboarding nudge sent', orDash(user.verified_never_paid_email_sent_at));
kv('Reactivation email sent', orDash(user.reactivation_email_sent_at));
kv('Win-back email sent', orDash(user.winback_email_sent_at));
{
  // Mirrors hasHeldSubscriptionBefore in app/api/billing/checkout/route.ts.
  // NOT a statement about money: both stamps land on a trial that never
  // converted. See core/paidHistory.ts.
  const hasHeldSubscriptionBefore =
    user.paid_welcome_email_sent_at != null || Number(user.subscription_lapsed) === 1;
  // Mirrors getReactivationTrialDays() in the same file, clamp included, so the
  // number printed is the number checkout would actually grant.
  const rawReactivationDays = Number(envOrLocal('REACTIVATION_TRIAL_DAYS'));
  const reactivationDays = Number.isFinite(rawReactivationDays)
    ? Math.max(TRIAL_PERIOD_DAYS, Math.min(90, Math.floor(rawReactivationDays)))
    : REACTIVATION_TRIAL_DAYS_DEFAULT;
  kv(
    'Trial checkout would grant',
    hasHeldSubscriptionBefore
      ? 'none — this account has already held a subscription (trial or paid)'
      : user.reactivation_email_sent_at != null
        ? `${reactivationDays}d via /pricing?trial=1&reactivate=1 (${TRIAL_PERIOD_DAYS}d without it)`
        : `${TRIAL_PERIOD_DAYS}d — NOT entitled to the extended trial ` +
          '(reactivation_email_sent_at is unset)',
  );
  kv(
    'Win-back discount',
    Number(user.subscription_lapsed) === 1 && user.winback_email_sent_at != null
      ? 'attachable via /pricing?winback=1'
      : 'no — needs subscription_lapsed=1 AND winback_email_sent_at set',
  );
}
{
  // The one-refund limit as hasPriorMoneyBackRefund (core/moneyBackServer.ts)
  // reads it: a money-back guarantee refund, or a courtesy refund given outside
  // it (core/courtesyRefunds.ts), on this account or its email. A card shared
  // with another account counts too, but only checkout can see the card.
  // docs/refund-requests.md: "yes" here means no courtesy refund either.
  const idKey = escapeSqlLiteral(user.id);
  const emailKey = escapeSqlLiteral(canonicalEmail(user.email));
  let oneRefund: string;
  try {
    const used: string[] = [];
    for (const row of querySqlite<{ status: string; subscription_id: string; at: string }>(
      dbPath,
      `SELECT status, subscription_id, COALESCE(completed_at, requested_at) AS at FROM money_back_refunds
        WHERE status IN ('pending', 'completed') AND (user_id = '${idKey}' OR email_canonical = '${emailKey}')
        ORDER BY at;`,
    )) {
      used.push(`money-back refund ${row.status} ${row.at} (sub ${row.subscription_id})`);
    }
    for (const row of querySqlite<{ refunded_at: string; charge_id: string }>(
      dbPath,
      `SELECT refunded_at, charge_id FROM courtesy_refunds
        WHERE user_id = '${idKey}' OR email_canonical = '${emailKey}'
        ORDER BY refunded_at;`,
    )) {
      used.push(`courtesy refund ${row.refunded_at} (charge ${row.charge_id})`);
    }
    oneRefund = used.length > 0 ? `yes — ${used.join('; ')}` : 'no';
  } catch {
    oneRefund = 'unknown — no courtesy_refunds table yet (it arrives with the deploy that adds it)';
  }
  kv('One refund used', oneRefund);
}

// Which line of the admin Total Subscribers chart this member is on RIGHT NOW,
// and why. Uses the same classifier the chart's buckets are tested against
// (core/subscriberBucket), so "why isn't this person in Trial Grace?" is
// answerable here instead of by reading monitoring SQL by hand.
header('Admin monitoring bucket');
{
  const verdict = classifySubscriberBucket({
    subscriptionStatus: user.subscription_status,
    tier: user.tier,
    paymentGraceReason: user.payment_grace_reason,
    cancelAtPeriodEnd: Number(user.cancel_at_period_end) === 1,
    stripeSubscriptionId: user.stripe_subscription_id,
    lastPaidSubscriptionId: user.last_paid_subscription_id,
    lastPaidInvoiceAt: user.last_paid_invoice_at,
    freeFirstPeriodSubscriptionId: user.free_first_period_subscription_id,
  });
  kv('Counted as', verdict.label);
  kv('Because', verdict.why);
}

// Deferral analysis — what the checkout route would have computed at the
// time of subscription. Surfaces the exact reason a founder might NOT have
// gotten the July-1 deferral.
header('Deferral analysis');
// Same expression as the checkout route's trial gate. It is true of a trial
// that lapsed without ever paying, which is why it is no longer named for
// money — see core/paidHistory.ts and the MONEY EVER COLLECTED line above.
const heldSubscriptionBefore =
  !!user.paid_welcome_email_sent_at || Number(user.subscription_lapsed) === 1;
kv('hasHeldSubscriptionBefore', yesNo(heldSubscriptionBefore ? 1 : 0));
kv('Founding deadline', FOUNDING_DEADLINE_ISO);
kv('Deferral deployed at', FOUNDING_DEFERRAL_DEPLOY_ISO);

const startedAt = user.founding_member_started_at
  ? Date.parse(user.founding_member_started_at)
  : null;
const deployedAt = Date.parse(FOUNDING_DEFERRAL_DEPLOY_ISO);
const deadlineAt = Date.parse(FOUNDING_DEADLINE_ISO);

console.log('');
if (startedAt == null) {
  console.log('  NOTE: user never completed a founding subscription redemption.');
} else if (startedAt < deployedAt) {
  console.log(
    '  NOTE: founding redemption happened BEFORE the July-1 deferral was deployed.',
  );
  console.log('        The immediate charge was expected at the time of redemption.');
  console.log(
    '        scripts/credit-founders-july1-delay.mts is the remediation for this cohort.',
  );
} else if (startedAt >= deployedAt) {
  console.log('  NOTE: founding redemption happened AFTER the July-1 deferral was deployed.');
  if (user.subscription_status === 'trialing') {
    console.log('        Status is trialing — deferral most likely applied correctly.');
  } else if (user.subscription_status === 'active') {
    if (heldSubscriptionBefore) {
      console.log(
        '        Status is active and hasHeldSubscriptionBefore is true → deferral was',
      );
      console.log(
        '        intentionally skipped (the route grants no trial to an account that',
      );
      console.log('        has already held a subscription).');
      console.log(
        '        Check the billing_checkout_started audit row below: trial=0 confirms this.',
      );
    } else {
      console.log(
        '        BUG SUSPECTED: status is active and no prior subscription, yet not trialing.',
      );
      console.log(
        '        Check the billing_checkout_started audit row below for the trial= value:',
      );
      console.log('          trial=founding_july1 → checkout sent it; investigate Stripe side');
      console.log('          trial=7d            → fell through to 7-day; foundingApplied was false');
      console.log('          trial=0             → no trial; both conditions failed at checkout');
    }
  } else {
    console.log(`        Status is '${user.subscription_status ?? 'null'}'.`);
  }
}
if (deadlineAt - Date.now() < 48 * 60 * 60 * 1000) {
  console.log(
    '  NOTE: founding deadline is within 48h (or past). New founders subscribing now',
  );
  console.log('        will fall back to the 7-day trial — that is by design.');
}

if (audit.length > 0) {
  header('Recent audit events (last 20)');
  // The IP was always selected and never printed, which made the most common
  // support question unanswerable from this tool: "was this one person on two
  // devices, or one device losing its session?" Logging in anywhere ends every
  // other session for that user (createSessionForUser deletes the user's rows
  // before inserting), so repeated login_success with no logout between them
  // reads as a bug until you can see that the addresses alternate — at which
  // point it reads as a phone and a laptop taking turns evicting each other.
  // Own column rather than appended, so the addresses line up and a change is
  // visible by scanning rather than by reading each row.
  for (const row of audit) {
    const msg = row.message ? ` — ${row.message}` : '';
    console.log(`  ${row.created_at}  ${row.type.padEnd(36)}${(row.ip ?? '—').padEnd(17)}${msg}`);
  }
}

// --- Stripe side -----------------------------------------------------------

const STRIPE_SECRET_KEY = envOrLocal('STRIPE_SECRET_KEY');
if (!STRIPE_SECRET_KEY) {
  header('Stripe');
  console.log('  STRIPE_SECRET_KEY not set; skipping Stripe lookup.');
  process.exit(0);
}
if (!user.stripe_customer_id) {
  header('Stripe');
  console.log('  User has no stripe_customer_id; nothing to fetch.');
  process.exit(0);
}

const stripe = new Stripe(STRIPE_SECRET_KEY);

type StripeError = Error & { code?: string; statusCode?: number };

function isoFromUnix(unix: number | null | undefined): string {
  if (unix == null) return '—';
  return new Date(unix * 1000).toISOString();
}

// One discount on a subscription, as much of it as Stripe chose to send. Every
// field is optional because the shape varies with what was expanded and with the
// API version the caller ran on.
type DiscountShape = {
  id?: string;
  coupon?: {
    id?: string;
    name?: string | null;
    percent_off?: number | null;
    amount_off?: number | null;
    currency?: string | null;
    duration?: string | null;
    duration_in_months?: number | null;
  } | null;
  promotion_code?: string | { id?: string } | null;
};

// Render a discount as something an operator can act on. The old version printed
// a bare '?' whenever the coupon wasn't expanded onto the discount, which is the
// one case where you most need the detail: you are looking at this line BECAUSE
// you are asking what discount a member has. So: full terms when the coupon is
// there ("cNfEtdq0 — $30.00 off for 6 months"), else the promotion code, else the
// discount id, and as a last resort the keys we did get, which at least says what
// to go and expand.
function describeDiscount(discount: DiscountShape | string): string {
  if (typeof discount === 'string') return discount;

  const coupon = discount.coupon;
  if (coupon) {
    const label = coupon.id ?? coupon.name ?? 'coupon';
    const terms: string[] = [];
    if (typeof coupon.amount_off === 'number') {
      terms.push(`${formatMoney(coupon.amount_off, coupon.currency)} off`);
    } else if (typeof coupon.percent_off === 'number') {
      terms.push(`${coupon.percent_off}% off`);
    }
    if (coupon.duration === 'repeating' && typeof coupon.duration_in_months === 'number') {
      terms.push(`for ${coupon.duration_in_months} months`);
    } else if (coupon.duration === 'once') {
      terms.push('once');
    } else if (coupon.duration === 'forever') {
      terms.push('forever');
    }
    return terms.length ? `${label} — ${terms.join(' ')}` : label;
  }

  const promo =
    typeof discount.promotion_code === 'string'
      ? discount.promotion_code
      : discount.promotion_code?.id;
  if (promo) return `promotion code ${promo}`;
  if (discount.id) return discount.id;

  const keys = Object.keys(discount);
  return keys.length ? `unrecognized discount (keys: ${keys.join(', ')})` : 'unrecognized discount';
}

function formatMoney(amount: number | null | undefined, currency: string | null | undefined): string {
  if (amount == null || currency == null) return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

// Resolve a Stripe reference that may be a bare id string or an expanded object
// down to its id.
function idOf(ref: unknown): string | null {
  if (!ref) return null;
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'object' && typeof (ref as { id?: unknown }).id === 'string') {
    return (ref as { id: string }).id;
  }
  return null;
}

// The card the ~48h trial reminder will name at conversion, resolved the same
// way resolveCard does in send-trial-reminders.mts — subscription default, then
// customer invoice-settings default, then (for a Checkout-created trial that
// leaves both slots empty) the most recently attached card in the customer's
// PM list — plus which slot it came from. Read-only; mirrors the reminder so a
// blank charge/card line in the email is explained right here.
async function resolveCardOnFile(
  sub: Stripe.Subscription,
  customerId: string,
): Promise<{ brand: string | null; last4: string; source: string } | null> {
  const subPm = sub.default_payment_method;
  if (subPm && typeof subPm === 'object' && 'card' in subPm && subPm.card?.last4) {
    return { brand: subPm.card.brand ?? null, last4: subPm.card.last4, source: 'subscription default' };
  }

  let pmId = idOf(subPm);
  let source = 'subscription default';
  if (!pmId) {
    const customer = await stripe.customers.retrieve(customerId);
    if (!('deleted' in customer && customer.deleted)) {
      pmId = idOf(customer.invoice_settings?.default_payment_method);
      source = 'customer invoice-settings default';
    }
  }

  if (pmId) {
    const pm = await stripe.paymentMethods.retrieve(pmId);
    if (pm.card?.last4) return { brand: pm.card.brand ?? null, last4: pm.card.last4, source };
    return null;
  }

  const cards = await stripe.paymentMethods.list({ customer: customerId, type: 'card', limit: 1 });
  const card = cards.data[0]?.card;
  if (card?.last4) {
    return { brand: card.brand ?? null, last4: card.last4, source: 'customer card list (no default set)' };
  }
  return null;
}

try {
  const customer = await stripe.customers.retrieve(user.stripe_customer_id);
  header('Stripe customer');
  if (customer.deleted) {
    kv('ID', user.stripe_customer_id);
    kv('Status', 'DELETED on Stripe (resource_missing)');
  } else {
    kv('ID', customer.id);
    kv('Created', isoFromUnix(customer.created));
    kv('Email', customer.email ?? '—');
    const balance = customer.balance;
    if (typeof balance === 'number' && balance !== 0) {
      kv(
        'Balance',
        `${formatMoney(balance, customer.currency ?? 'usd')} (negative = credit applied to next invoice)`,
      );
    }
  }
} catch (err) {
  const e = err as StripeError;
  header('Stripe customer');
  kv('ID', user.stripe_customer_id);
  kv('Lookup error', e.code === 'resource_missing' ? 'resource_missing' : e.message);
}

// Every payment method attached to the customer, across all types. This makes a
// "Card on file: none resolvable" above self-explanatory: the member may have
// checked out with Link or a wallet (a non-card PM, so no brand/last4 to name),
// or have no PM at all (a real conversion risk — the trial-end charge will fail).
try {
  const pms = await stripe.paymentMethods.list({ customer: user.stripe_customer_id, limit: 20 });
  header('Stripe payment methods (all types)');
  if (pms.data.length === 0) {
    console.log('  (none attached — trial-end charge has nothing to bill)');
  } else {
    for (const pm of pms.data) {
      const detail = pm.card
        ? `${formatCardBrand(pm.card.brand) ?? pm.card.brand ?? 'card'} ····${pm.card.last4} exp ${pm.card.exp_month}/${pm.card.exp_year}`
        : '(no card object — wallet/bank/Link)';
      kv(pm.type, `${pm.id} — ${detail}`);
    }
  }
} catch (err) {
  const e = err as StripeError;
  header('Stripe payment methods (all types)');
  kv('Lookup error', e.message);
}

if (user.stripe_subscription_id) {
  try {
    const sub = await stripe.subscriptions.retrieve(user.stripe_subscription_id, {
      expand: ['items.data.price', 'discounts', 'default_payment_method'],
    });
    header('Stripe subscription');
    kv('ID', sub.id);
    kv('Status', sub.status);
    kv('Trial start', isoFromUnix(sub.trial_start));
    kv('Trial end', isoFromUnix(sub.trial_end));
    const item0 = sub.items.data[0];
    if (item0?.price) {
      kv(
        'Item 0 price',
        `${item0.price.id} — ${formatMoney(item0.price.unit_amount, item0.price.currency)} / ${item0.price.recurring?.interval ?? '?'}`,
      );
    }
    const itemPeriodEnd = (item0 as unknown as { current_period_end?: number } | undefined)
      ?.current_period_end;
    const subPeriodEnd = (sub as unknown as { current_period_end?: number }).current_period_end;
    kv('Current period end', isoFromUnix(itemPeriodEnd ?? subPeriodEnd ?? null));
    kv('Cancel at period end', sub.cancel_at_period_end ? 'yes' : 'no');
    kv(
      'Pause collection',
      sub.pause_collection?.behavior
        ? `${sub.pause_collection.behavior}, resumes ${isoFromUnix(sub.pause_collection.resumes_at ?? null)}`
        : 'none',
    );
    const discounts = (sub as unknown as { discounts?: Array<DiscountShape | string> }).discounts;
    if (discounts && discounts.length > 0) {
      kv('Discounts', discounts.map(describeDiscount).join(', '));
    } else {
      kv('Discounts', 'none');
    }
    // The exact amount Stripe will charge on the next cycle, AFTER every applied
    // discount — i.e. what the ~48h trial reminder now quotes (both read it from
    // the upcoming-invoice preview). Shown right under the list price + discounts
    // so a discounted member's real charge is obvious at a glance ($59 list, a
    // coupon, $29 upcoming). Best-effort: a sub with nothing upcoming (set to
    // cancel at period end, etc.) has no preview, so we say so rather than crash.
    try {
      const upcoming = await previewNextInvoice(stripe, {
        customer: user.stripe_customer_id,
        subscription: sub.id,
      });
      kv(
        'Upcoming invoice',
        `${formatMoney(upcoming.amount_due, upcoming.currency)} (next charge, after all discounts)`,
      );
    } catch (e) {
      const upErr = e as StripeError;
      kv(
        'Upcoming invoice',
        isNoUpcomingInvoiceError(upErr)
          ? 'none scheduled (e.g. cancels at period end)'
          : `unavailable (${upErr.message})`,
      );
    }

    // The payment-method slots Stripe consults to auto-charge when the trial
    // converts: the subscription's own default first, then the customer's
    // invoice-settings default. This is the ground truth for "will the renewal
    // actually charge?" — distinct from the "Card on file" line below, which for
    // a Checkout trial falls back to the newest card in the PM list for DISPLAY
    // even when neither default is wired. sub.default_payment_method is expanded
    // on the retrieve above, so when it's set we decode its card inline.
    const subDefaultPm = sub.default_payment_method;
    const subDefaultId = idOf(subDefaultPm);
    const subDefaultDesc =
      subDefaultPm && typeof subDefaultPm === 'object'
        ? subDefaultPm.card
          ? `${subDefaultPm.id} — ${formatCardBrand(subDefaultPm.card.brand) ?? subDefaultPm.card.brand ?? 'card'} ····${subDefaultPm.card.last4}`
          : `${subDefaultPm.id} — (no card object — wallet/bank/Link)`
        : subDefaultId ?? 'not set';
    kv('Sub default PM', subDefaultDesc);

    let customerDefaultPmId: string | null = null;
    try {
      const cust = await stripe.customers.retrieve(user.stripe_customer_id);
      if (!('deleted' in cust && cust.deleted)) {
        customerDefaultPmId = idOf(cust.invoice_settings?.default_payment_method);
      }
    } catch {
      // Non-fatal: the sub slot still prints; only the customer fallback is unknown.
    }
    kv('Customer default PM', customerDefaultPmId ?? 'not set');
    if (!subDefaultId && !customerDefaultPmId) {
      console.log(
        '      note: neither default set — Stripe has no wired PM for the auto-charge;',
      );
      console.log(
        '            conversion relies on Stripe finding a usable method at invoice time.',
      );
    }

    // The card the ~48h reminder will name (or why it can't) — same resolution
    // the reminder uses. When this says "none resolvable", the reminder still
    // quotes the price but with neutral "payment method on file" wording rather
    // than naming a card. "no default set" means the card lives only in the
    // customer's PM list (typical for a Checkout trial); the reminder falls back
    // to it too for display.
    try {
      const cardOnFile = await resolveCardOnFile(sub, user.stripe_customer_id);
      kv(
        'Card on file',
        cardOnFile
          ? `${formatCardBrand(cardOnFile.brand) ?? cardOnFile.brand ?? 'card'} ending in ${cardOnFile.last4} — ${cardOnFile.source}`
          : 'none resolvable — reminder shows the price with neutral wording, no card named',
      );
    } catch (e) {
      kv('Card on file', `unavailable (${(e as StripeError).message})`);
    }

    const metaPairs = Object.entries(sub.metadata ?? {});
    if (metaPairs.length > 0) {
      kv('Metadata', metaPairs.map(([k, v]) => `${k}=${v}`).join(', '));
    }
  } catch (err) {
    const e = err as StripeError;
    header('Stripe subscription');
    kv('ID', user.stripe_subscription_id);
    kv('Lookup error', e.code === 'resource_missing' ? 'resource_missing' : e.message);
  }
}

// Why each failed invoice failed, keyed by invoice id. Read from CHARGES rather
// than expanding the invoice's payment_intent: charges carry failure_code and
// outcome.seller_message in a shape that has been stable across the API versions
// this repo spans, whereas the invoice→PaymentIntent link moved in Stripe's
// 2025-03-31.basil release (see core/stripeInvoice.ts) and this script does not
// pin a version at all. Best-effort — a lookup failure just omits the line.
async function loadDeclinesByInvoice(customerId: string): Promise<Map<string, ChargeDecline>> {
  const byInvoice = new Map<string, ChargeDecline>();
  const charges = await stripe.charges.list({ customer: customerId, limit: 20 });
  // Stripe lists newest first, so the FIRST failure seen for an invoice is its
  // most recent attempt — which is the one that explains where things stand.
  for (const charge of charges.data) {
    const invoiceId =
      typeof charge.invoice === 'string' ? charge.invoice : (charge.invoice?.id ?? null);
    if (!invoiceId || byInvoice.has(invoiceId)) continue;
    const decline = readChargeDecline(charge);
    if (decline) byInvoice.set(invoiceId, decline);
  }
  return byInvoice;
}

try {
  const invoices = await stripe.invoices.list({
    customer: user.stripe_customer_id,
    limit: 5,
  });
  let declines = new Map<string, ChargeDecline>();
  try {
    declines = await loadDeclinesByInvoice(user.stripe_customer_id);
  } catch (err) {
    const e = err as StripeError;
    console.log(`  (decline lookup failed: ${e.message})`);
  }
  header('Stripe invoices (last 5)');
  if (invoices.data.length === 0) {
    console.log('  (none)');
  }
  for (const inv of invoices.data) {
    const amount = formatMoney(inv.amount_due, inv.currency);
    const paidAt = inv.status === 'paid' ? isoFromUnix(inv.status_transitions?.paid_at ?? null) : '';
    console.log(
      `  ${inv.id}  ${amount}  status=${inv.status}  attempt=${inv.attempt_count}  created=${isoFromUnix(inv.created)}${paidAt ? `  paid=${paidAt}` : ''}`,
    );
    if (inv.hosted_invoice_url) {
      console.log(`    hosted_invoice_url: ${inv.hosted_invoice_url}`);
    }
    if (inv.status === 'open' && inv.id) {
      console.log(`    pay link (for emails): ${payLinkFor(inv.id)}`);
    }
    // The decline reason, and what it means for the follow-up. This is the
    // difference between "ask them to approve it with their bank" and "wait for
    // the retry / offer a cheaper plan" — opposite advice, and until this landed
    // the only way to tell them apart was opening the Stripe dashboard.
    const decline = inv.id ? declines.get(inv.id) : undefined;
    if (decline) {
      console.log(`    decline: ${describeDecline(decline)}`);
      console.log(`    → ${declineGuidance(classifyDecline(decline))}`);
    }
  }
} catch (err) {
  const e = err as StripeError;
  header('Stripe invoices (last 5)');
  kv('Lookup error', e.message);
}

console.log('');
