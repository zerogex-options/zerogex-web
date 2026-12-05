#!/usr/bin/env node
// Run from the frontend/ directory:
//   node --experimental-strip-types scripts/send-trial-reminders.mts \
//     [--dry-run | --yes] [--window-hours N] [--preview-to <email>]
//
// Finds every user whose free trial converts to a paid charge in roughly the
// next 48 hours and has not yet been nudged, then sends a one-shot reminder
// email so they have time to cancel cleanly if the service isn't a fit.
// Intended to be scheduled (cron or systemd timer) every few hours.
//
// Each reminder also spells out the exact post-trial charge and — when a card
// can be named — the last four digits of the card on file, both read live from
// Stripe per user (never hardcoded), so a member whose card is stale or
// expiring can fix it before the trial-end charge fails into past_due. A member
// who checked out with Link or a wallet has no nameable card, so the reminder
// still quotes the price but with neutral "payment method on file" wording. The charge is taken from Stripe's
// upcoming-invoice preview, so it reflects any discount on the subscription
// (promo, founding, referral, ...) — the real amount that will be billed, not
// the plan's list price. That enrichment is best-effort: with STRIPE_SECRET_KEY
// unset, or on any per-user Stripe error, the reminder still sends without that
// one line.
//
// When that preview comes to $0, nothing is charged when the trial ends: a
// discount covers the period after it (the refer-a-friend first month free on
// the Basic monthly trial, a 100%-off code typed with a trial) or a credit pays
// it. The reminder then says so: the period after the trial is free too, another
// email comes before the first payment (the free-period notice below), and they
// can cancel any time before that payment. It names no charge and leaves out
// the Pro offer (core/mailer.ts firstPeriodFree). The audit row says so too.
//
// Eligibility:
//   - users.subscription_status = 'trialing'
//   - users.current_period_end falls in the trailing 48h window centered on
//     "48 hours from now", widened by +/- WINDOW_HOURS/2 on each side so a
//     run that lands a few hours late still catches the cohort exactly once.
//   - users.trial_reminder_email_sent_at IS NULL (idempotency latch; the
//     Stripe webhook clears it on every fresh transition into 'trialing').
//
// The reminder also opens the two-day Pro upgrade (core/trialProUpgrade.ts):
// an engaged Basic monthly trialer who has not opted out of marketing email is
// told they can switch to Pro now and keep the rest of the trial free, with a
// link that opens the switch.
//
// Side effects on send:
//   - Resend email via core/mailer.ts sendTrialReminderEmail().
//   - Stamps users.trial_reminder_email_sent_at = now.
//   - Writes a `trial_reminder_email_sent` row into audit_events.
//
// THE SAME NOTICE AFTER A FREE PERIOD. A plan paid up front whose first period
// a discount covered (the refer-a-friend first month free, a 100%-off
// promotion code) opens `active` on a $0 invoice with no trial, so the query
// above never sees it, yet its first real charge comes the same way a trial's
// does: automatically, a period after a $0 signup. A trial whose first bill
// after it a discount covered (the refer-a-friend first month free stacked
// onto the Basic monthly trial, a 100%-off code typed at checkout with a
// trial) is the same a period later: its trial reminder went out, nothing was
// charged when the trial ended, and the first real charge comes when the free
// month does. Those members get their own email (core/mailer.ts
// buildFreePeriodReminderEmail) from this job, in this window, with the charge
// and the payment method resolved exactly as above. Who is due is
// core/freePeriodReminder.ts: a subscription with a free billing period on it
// (it opened free, or a renewal on it was settled at $0) that has taken no
// money since (the payment records say so; see readSubscriptionCharges in
// core/subscriptionPayments.ts), still going to be charged, on a plan the
// renewal reminder does not already cover (quarterly and annual get that one 7
// or 30 days ahead), not yet reminded for this subscription. Its latch is
// users.free_period_reminder_sent_for (the subscription id), its audit row
// `free_period_reminder_email_sent`. It is a billing notice like the trial
// reminder, so it sends regardless of the marketing opt-out, and it carries no
// offer. Members whose next invoice Stripe shows as $0 are skipped unmarked:
// nothing will be charged yet. A code that is 100% off for several months
// keeps a member in the group through each $0 renewal, so they are reminded
// before the period whose invoice is real. When Stripe cannot be read, that $0
// invoice looks like a real charge, so the reminder waits for the timer's next
// run while that run still reaches the charge. On the last run that does, it
// goes out without the amount and without the latch (a later free period end
// must not use up the reminder before the real charge), once per period end,
// and the run exits non-zero so someone looks at Stripe.
//
// Why here rather than a job of its own: same window, same timer, same Stripe
// lookups (the exact charge, the Link/wallet handling, the statement
// descriptor), and nothing new to install on the server. The two groups cannot
// overlap ('trialing' against 'active'), each has its own latch, and the trial
// reminders go out first, so a problem with the free-period group cannot hold
// them up.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';

import Stripe from 'stripe';
import {
  buildFreePeriodReminderEmail,
  buildTrialReminderEmail,
  sendFreePeriodReminderEmail,
  sendTrialReminderEmail,
} from '../core/mailer.ts';
import {
  FREE_PERIOD_REMINDER_SKIP_LABELS,
  awaitingFirstCharge,
  freePeriodReminderSkip,
  openedOnFreePeriod,
  severalFreePeriods,
  type FreePeriodReminderSkip,
} from '../core/freePeriodReminder.ts';
import {
  readSubscriptionCharges,
  subscriptionsSeenTrialing,
  type SubscriptionCharges,
} from '../core/subscriptionPayments.ts';
import type { BillingCadence } from '../core/billingPlans.ts';
import { formatCardBrand } from '../core/stripeCard.ts';
import { previewNextInvoice } from '../core/stripeInvoicePreview.ts';
import {
  classifyTrialEngagement,
  shouldSendDormantTrialCopy,
  type TrialEngagement,
} from '../core/trialEngagement.ts';
import {
  TRIAL_REMINDER_LEAD_HOURS,
  TRIAL_REMINDER_WINDOW_HOURS,
  isTrialProUpgradeOpen,
  proSwitchPath,
} from '../core/trialProUpgrade.ts';
import { needsCard } from '../core/noCardTrial.ts';
import { LIST_PRICE_USD, formatUsd } from '../core/billingPlans.ts';

// 48h from now is the target; a 6h window centered on it (3h each side)
// absorbs a cron landing at an arbitrary clock time without ever double- or
// zero-counting. Shared with core/trialProUpgrade.ts, whose two-day Pro
// upgrade opens at the window's far edge so this email always lands inside it.
const TARGET_HOURS = TRIAL_REMINDER_LEAD_HOURS;
const DEFAULT_WINDOW_HOURS = TRIAL_REMINDER_WINDOW_HOURS;

type Args = {
  dryRun: boolean;
  yes: boolean;
  help: boolean;
  windowHours: number;
  previewTo: string | null;
  // Render one specific member's REAL reminder (resolved live from Stripe) to
  // files without sending or writing to the DB — a dry-run preview of the exact
  // copy that member would receive, regardless of the send window or the latch.
  render: string | null;
  // Optional output directory for --render (defaults to the OS temp dir).
  out: string | null;
  // With --preview-to: send the no-card variant (core/noCardTrial.ts) instead.
  noCard: boolean;
  // With --preview-to: send the free-period reminder instead.
  freePeriod: boolean;
  // With --preview-to: the trial reminder for a trial whose first bill after it
  // is $0 (the period after the trial is free too).
  freeAfterTrial: boolean;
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
    // Match Next.js's dotenv loader: strip a matched pair of surrounding
    // quotes so RESEND_FROM_EMAIL="ZeroGEX <hello@zerogex.com>" stays a
    // valid From header instead of arriving at Resend with literal quotes.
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
  const args: Args = {
    dryRun: false,
    yes: false,
    help: false,
    windowHours: DEFAULT_WINDOW_HOURS,
    previewTo: null,
    render: null,
    out: null,
    noCard: false,
    freePeriod: false,
    freeAfterTrial: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--window-hours') {
      const value = Number(argv[++i] ?? '');
      if (!Number.isFinite(value) || value <= 0) {
        console.error(`Error: --window-hours expects a positive number, got "${argv[i]}".`);
        process.exit(1);
      }
      args.windowHours = value;
    } else if (arg === '--preview-to') args.previewTo = argv[++i] ?? null;
    else if (arg === '--no-card') args.noCard = true;
    else if (arg === '--free-period') args.freePeriod = true;
    else if (arg === '--free-after-trial') args.freeAfterTrial = true;
    else if (arg === '--render') args.render = argv[++i] ?? null;
    else if (arg === '--out') args.out = argv[++i] ?? null;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function usage() {
  console.log(`Usage:
  node --experimental-strip-types scripts/send-trial-reminders.mts \\
    [--dry-run | --yes] [--window-hours N] [--preview-to <email>]

Finds users whose 'trialing' subscription ends in ~${TARGET_HOURS}h and sends a
one-time courtesy reminder email so they can cancel cleanly if they don't
want to be charged. Members on a free billing period (the first one, or the
first after a trial) get the same kind of notice before their first real
charge, in the same window.

Eligibility (trial):
  - subscription_status='trialing'
  - current_period_end in [now+${TARGET_HOURS}h - W/2, now+${TARGET_HOURS}h + W/2],
    where W is --window-hours (default ${DEFAULT_WINDOW_HOURS}).
  - trial_reminder_email_sent_at IS NULL (latch; cleared on each fresh
    transition into 'trialing' by the Stripe webhook).

Eligibility (free period, core/freePeriodReminder.ts):
  - active, nothing paid on the subscription yet, and a billing period on it
    was free: it opened free (users.free_first_period_subscription_id =
    stripe_subscription_id, and it never synced trialing), or a renewal was
    settled at $0 (a trial whose first month after it was free)
  - not paused, not scheduled to cancel, and not on a quarterly or annual plan
    (the renewal reminder covers those 7 or 30 days ahead)
  - current_period_end in the same window
  - free_period_reminder_sent_for is not this subscription (latch)
  - skipped, unmarked, if Stripe shows a $0 next invoice
  - if Stripe cannot be read: left for the next run while it still reaches the
    charge; on the last run, sent without the amount, unlatched (once per
    period end), and the run exits non-zero

Options:
      --dry-run             Print eligible users; no email, no DB writes.
  -y, --yes                 Send emails and stamp users.
      --window-hours N      Override the +/- N/2 hour window (default ${DEFAULT_WINDOW_HOURS}).
      --preview-to <email>  Render the email and send ONE copy to <email>
                            with a sample trial-end date. No DB writes.
      --no-card             With --preview-to: the reminder for a trial that
                            started without a card and still has none.
      --free-period         With --preview-to: the reminder before the first
                            real charge after a free period.
      --free-after-trial    With --preview-to: the trial reminder when the first
                            bill after the trial is $0 (that period is free).
      --render <email>      Render THIS member's real reminder (charge + card
                            resolved live from Stripe) to .html/.txt files and
                            print the text version. Never sends, never writes to
                            the DB, ignores the send window and the sent-latch.
                            A member in a free period gets that reminder.
      --out <dir>           Output directory for --render (default: OS temp dir).
  -h, --help                Show this help.

Reads RESEND_API_KEY, RESEND_FROM_EMAIL, NEXT_PUBLIC_APP_URL from env or
.env.local. STRIPE_SECRET_KEY (optional) enables the exact charge/card line;
without it, reminders still send minus that line. Set AUTH_DB_PATH to override
the default DB path.`);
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

// The live site writes to this same database whenever a member is active
// (session refreshes, last-seen stamps), and the sqlite3 CLI's default busy
// timeout is ZERO: a write that lands while the site holds the write lock fails
// on the spot with "database is locked (5)". Here that write is the mark made
// AFTER the reminder, so the member stayed unmarked to be emailed again on the
// next tick, and the unit failed with an alert. `.timeout` makes the CLI wait
// for the lock the way the site does (core/db.ts sets busy_timeout too). Passed
// via -cmd so it applies before the SQL and adds nothing to the -json output.
// Same fix as scripts/send-product-update.mts.
const SQLITE_BUSY_TIMEOUT_MS = 15_000;

function isLockError(message: string): boolean {
  return /database is locked|database table is locked|busy/i.test(message);
}

// Synchronous pause between retries; execSqlite is synchronous.
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runSqlite(dbPath: string, sql: string): string {
  try {
    return execFileSync('sqlite3', ['-cmd', `.timeout ${SQLITE_BUSY_TIMEOUT_MS}`, '-json', dbPath, sql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const stderr = (err as { stderr?: Buffer | string }).stderr;
    const message =
      typeof stderr === 'string'
        ? stderr
        : stderr?.toString?.() ?? (err as Error).message;
    throw new Error(message.trim() || (err as Error).message);
  }
}

function querySqlite<T = Record<string, unknown>>(dbPath: string, sql: string): T[] {
  const output = runSqlite(dbPath, sql).trim();
  if (!output) return [];
  return JSON.parse(output) as T[];
}

// Retries on top of the busy timeout: the timeout covers a write that holds the
// lock briefly, the retries a burst of writes that outlasts it. Anything that is
// not a lock error fails on the first try, since a bad statement won't fix
// itself. Safe to repeat: the CLI stops at the first failing statement and
// rolls back an open transaction when it exits, so a failed attempt wrote
// nothing.
function execSqlite(dbPath: string, sql: string, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      runSqlite(dbPath, sql);
      return;
    } catch (err) {
      if (attempt >= attempts || !isLockError((err as Error).message)) throw err;
      sleepSync(attempt * 500);
    }
  }
}

// The exact post-trial charge and the card that will be charged, resolved live
// from Stripe. Passed to the mailer so the reminder can spell out "your
// subscription will begin at $X/month using your Visa card ending in 4242" —
// the amount, brand, and last-4 are never hardcoded. The amount is the real
// discounted charge from the upcoming-invoice preview (see lookUpNextCharge),
// always this user's actual plan, discounts, and card on file.
type BillingDetails = {
  // Formatted post-trial charge, e.g. "$29.00/month" — the upcoming invoice's
  // discount-aware amount_due, paired with the plan's own billing interval.
  chargeLabel: string;
  // Display-ready brand ("Visa") or null when unknown (wallet / Link / a brand
  // code we don't map), in which case the mailer uses a neutral phrasing.
  cardBrand: string | null;
  // 'credit' | 'debit' | 'prepaid' from the card on file, or null. Debit and
  // prepaid cards need the funds present on the charge date, which is what the
  // reminder's extra sentence tells the member.
  cardFunding: string | null;
  // What the charge reads as on a statement, from the Stripe ACCOUNT rather
  // than a hardcoded string, so it cannot drift from what the bank shows.
  statementDescriptor: string | null;
  // Last four of the card that will be charged, or null when no card can be
  // named at all — a Link/wallet member has a chargeable method but no
  // brand/last4 to show. The mailer then quotes the price with neutral
  // "payment method on file" wording rather than dropping the line.
  cardLast4: string | null;
};

// Card-brand labels + formatCardBrand live in core/stripeCard.ts now, shared
// with the payment-failed dunning email so both name a card identically.

// Resolve a Stripe reference that may be either a bare id string or an expanded
// object down to its id. Mirrors the idOf helper in dedupe-payment-methods.mjs.
function idOf(ref: unknown): string | null {
  if (!ref) return null;
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'object' && typeof (ref as { id?: unknown }).id === 'string') {
    return (ref as { id: string }).id;
  }
  return null;
}

function formatMoney(
  amount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (typeof amount !== 'number' || !currency) return null;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

// The brand + last four of the card Stripe will actually charge when the trial
// converts: the subscription's own default payment method if set, else the
// customer's invoice-settings default (Stripe's fallback when the sub has none),
// else — for a subscription created through Stripe Checkout with a trial, which
// populates NEITHER default slot — the most recently attached card in the
// customer's payment-method list. Mirrors the resolution order in
// scripts/dedupe-payment-methods.mjs. Returns null when no card can be found
// (e.g. a Link/wallet method with no card object). brand is the raw Stripe code
// — the caller normalizes it.
async function resolveCard(
  stripe: Stripe,
  sub: Stripe.Subscription,
  customerId: string | null,
): Promise<{ brand: string | null; last4: string; funding: string | null } | null> {
  // default_payment_method is expanded on the subscription retrieve below, so
  // when set it arrives as a full PaymentMethod object.
  const subPm = sub.default_payment_method;
  if (subPm && typeof subPm === 'object' && 'card' in subPm && subPm.card?.last4) {
    return { brand: subPm.card.brand ?? null, last4: subPm.card.last4, funding: subPm.card.funding ?? null };
  }

  let pmId = idOf(subPm);
  if (!pmId && customerId) {
    const customer = await stripe.customers.retrieve(customerId);
    if (!('deleted' in customer && customer.deleted)) {
      pmId = idOf(customer.invoice_settings?.default_payment_method);
    }
  }

  if (pmId) {
    const pm = await stripe.paymentMethods.retrieve(pmId);
    if (pm.card?.last4) return { brand: pm.card.brand ?? null, last4: pm.card.last4, funding: pm.card.funding ?? null };
    return null;
  }

  // No default payment method on the subscription OR the customer. That is the
  // normal shape for a Checkout-created trial: Checkout attaches the collected
  // card to the customer but leaves both default slots empty, so the card lives
  // only in the customer's payment-method list. Name the most recently attached
  // card (Stripe lists newest first) — for a fresh trial that is the single card
  // the member just entered at checkout. Without this the reminder silently
  // dropped the charge/card line for essentially every Checkout trial.
  if (!customerId) return null;
  const cards = await stripe.paymentMethods.list({
    customer: customerId,
    type: 'card',
    limit: 1,
  });
  const card = cards.data[0]?.card;
  if (card?.last4) {
    return { brand: card.brand ?? null, last4: card.last4, funding: card.funding ?? null };
  }
  return null;
}

// What the charge will read as on a statement, read once per run from the
// Stripe ACCOUNT. Hardcoding it would let the email and the bank statement drift
// apart, which is worse than saying nothing: a member told to look for the wrong
// word will not recognise the right one. Cached because it is the same for every
// member, and best-effort because a failed lookup must not stop the reminder.
let cachedDescriptor: string | null | undefined;
async function resolveStatementDescriptor(stripe: Stripe): Promise<string | null> {
  if (cachedDescriptor !== undefined) return cachedDescriptor;
  try {
    const account = await stripe.accounts.retrieve();
    cachedDescriptor = account.settings?.payments?.statement_descriptor ?? null;
  } catch {
    cachedDescriptor = null;
  }
  return cachedDescriptor;
}

// The next charge on one subscription, read live from Stripe. `billing` is the
// charge and card the reminders print, null (the caller then omits the billing
// line) only when the CHARGE can't be established: the upcoming charge can't be
// previewed, or is <= 0. A missing card does not null it: when the charge
// resolves but no card can be named (a Link/wallet member), the card fields come
// back null and the mailer quotes the price with neutral wording. `amountDue`
// says whether anything will be charged at all: 0 means the period end raises a
// $0 invoice, so the free-period reminder has nothing to remind about, and the
// trial reminder says the period after the trial is free (firstPeriodFreeFor).
// `moneyBack` is whether the subscription was sold under the 7-day guarantee
// (the stamp the refund flow reads, core/moneyBackGuarantee.ts). Stripe errors
// propagate to the caller, which treats them as non-fatal and sends the
// reminder without the line.
type NextCharge = {
  billing: BillingDetails | null;
  // The upcoming invoice's amount_due in minor units, or null if Stripe gave none.
  amountDue: number | null;
  moneyBack: boolean;
};

async function lookUpNextCharge(
  stripe: Stripe,
  customerId: string | null,
  subscriptionId: string,
): Promise<NextCharge> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['items.data.price', 'default_payment_method'],
  });
  const moneyBack = (sub.metadata ?? {}).money_back === '1';

  // The AMOUNT must be what Stripe will actually charge when the trial converts,
  // NOT the plan's list price. Reading price.unit_amount (the rack rate) was the
  // bug: a member on a promo/founding/referral discount was quoted the full
  // standard rate — e.g. "$59.00/month" for someone whose real post-trial charge
  // is $29.00. The upcoming invoice is Stripe's own preview of that first real
  // invoice, so its amount_due already reflects every discount on the
  // subscription (public promo, founding intro/lifetime, win-back, campaign, and
  // stacked referee coupons) plus any account-credit balance — with no discount
  // math on our side to drift out of sync with what Stripe bills. The cadence
  // (monthly/annual) still comes from the plan's own recurring interval.
  const price = sub.items.data[0]?.price ?? null;
  const interval = price?.recurring?.interval ?? null;

  const upcoming = await previewNextInvoice(stripe, {
    subscription: subscriptionId,
    customer: customerId,
  });

  // amount_due <= 0 means the coming period is fully covered (e.g. a
  // 100%-off-first-month referee coupon, or an account credit that zeroes the
  // invoice). There is no charge to quote, so no billing line: the trial
  // reminder says the period after the trial is free instead, and the
  // free-period reminder is not sent.
  const amountDue = typeof upcoming.amount_due === 'number' ? upcoming.amount_due : null;
  if (amountDue === null || amountDue <= 0) return { billing: null, amountDue, moneyBack };
  const money = formatMoney(amountDue, upcoming.currency);
  if (!money) return { billing: null, amountDue, moneyBack };
  const chargeLabel = interval ? `${money}/${interval}` : money;

  // The card is best-effort: a resolvable charge with no nameable card (Link /
  // wallet) still yields a billing line — the price with neutral wording — so we
  // do NOT null the result here. Only a missing/zero charge (handled above) does.
  const card = await resolveCard(stripe, sub, customerId);
  return {
    billing: {
      chargeLabel,
      cardBrand: card ? formatCardBrand(card.brand) : null,
      cardLast4: card ? card.last4 : null,
      cardFunding: card?.funding ?? null,
      statementDescriptor: await resolveStatementDescriptor(stripe),
    },
    amountDue,
    moneyBack,
  };
}

const cliArgs = parseArgs(process.argv.slice(2));

if (cliArgs.help) {
  usage();
  process.exit(0);
}

const exclusiveFlags = [
  cliArgs.dryRun,
  cliArgs.yes,
  !!cliArgs.previewTo,
  !!cliArgs.render,
].filter(Boolean).length;
if (exclusiveFlags > 1) {
  console.error('Error: --dry-run, --yes, --preview-to, and --render are mutually exclusive.');
  process.exit(1);
}

const cwd = process.cwd();
const envLocal = parseEnvFile(path.join(cwd, '.env.local'));

const RESEND_API_KEY = process.env.RESEND_API_KEY || envLocal.RESEND_API_KEY;
const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL || envLocal.RESEND_FROM_EMAIL;
const NEXT_PUBLIC_APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || envLocal.NEXT_PUBLIC_APP_URL || '';
// Optional: used only to enrich the reminder with the exact post-trial charge
// and the card on file. Absent key => reminders still send, minus that line.
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || envLocal.STRIPE_SECRET_KEY;

if ((cliArgs.yes || cliArgs.previewTo) && (!RESEND_API_KEY || !RESEND_FROM_EMAIL)) {
  console.error('Error: RESEND_API_KEY and RESEND_FROM_EMAIL must be set to send emails.');
  process.exit(1);
}

// mailer.ts reads these lazily inside getClient()/getFromAddress(), so
// stuffing them into process.env after the static import is correct.
if (RESEND_API_KEY) process.env.RESEND_API_KEY = RESEND_API_KEY;
if (RESEND_FROM_EMAIL) process.env.RESEND_FROM_EMAIL = RESEND_FROM_EMAIL;
if (NEXT_PUBLIC_APP_URL) process.env.NEXT_PUBLIC_APP_URL = NEXT_PUBLIC_APP_URL;

// The Basic monthly price, to tell which trials the two-day Pro upgrade covers.
const BASIC_MONTHLY_PRICE_ID =
  process.env.STRIPE_PRICE_BASIC_MONTHLY || envLocal.STRIPE_PRICE_BASIC_MONTHLY || null;
// Through /login, which forwards a signed-in member straight on, to the pricing
// page with the Pro switch open (the mailer's own app-URL fallback).
const PRO_SWITCH_URL = `${process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/login?next=${encodeURIComponent(
  proSwitchPath('trial_reminder'),
)}`;
const PRO_MONTHLY_PRICE = formatUsd(LIST_PRICE_USD.pro.monthly);
// Where a no-card trialer adds a card: the account page, which opens the billing
// portal's add-a-card flow (and sends them through /login first if needed).
const ADD_CARD_URL = `${process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/account?add_card=1`;
// This reminder carries NO discount. It used to mint a signed one-click
// /convert link offering 25% off for a year — handed unprompted to a trialer
// with a card on file who was about to be charged anyway, and spending the
// once-per-account retention latch (users.retention_offer_claimed_at) that the
// cancellation save needs. The 25% is a win-back lever now; see the note on
// TrialReminderEmailOptions in core/mailer.ts.

if (cliArgs.previewTo && cliArgs.freePeriod) {
  const sample = new Date(Date.now() + TARGET_HOURS * 3600_000).toISOString();
  console.log(`Sending free-period preview to ${cliArgs.previewTo} (sample period end ${sample})...`);
  // Representative data only, like the trial preview: a Pro monthly member on a
  // referral month, sold under the guarantee. Real sends read it from Stripe.
  await sendFreePeriodReminderEmail(cliArgs.previewTo, {
    periodEndIso: sample,
    cadence: 'monthly',
    billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
    moneyBack: true,
  });
  console.log('Preview sent.');
  process.exit(0);
}

if (cliArgs.previewTo) {
  const sample = new Date(Date.now() + TARGET_HOURS * 3600_000).toISOString();
  console.log(`Sending preview to ${cliArgs.previewTo} (sample trial end ${sample})...`);
  // Sample billing so the preview renders the charge/card line. Real sends pull
  // these live from Stripe per user (see lookUpNextCharge); this is just
  // representative data for eyeballing the layout.
  await sendTrialReminderEmail(
    cliArgs.previewTo,
    cliArgs.noCard
      ? {
          // A trial that started without a card and still has none.
          trialEndIso: sample,
          billing: { chargeLabel: '$39.00/month' },
          noCard: { addCardUrl: ADD_CARD_URL },
        }
      : cliArgs.freeAfterTrial
        ? {
            // A Basic monthly trial with the refer-a-friend first month free:
            // the bill that ends the trial is $0, so no charge or Pro offer.
            trialEndIso: sample,
            firstPeriodFree: { cadence: 'monthly' },
          }
        : {
            trialEndIso: sample,
            billing: { chargeLabel: '$39.00/month', cardBrand: 'Visa', cardLast4: '4242' },
            // The engaged Basic monthly copy, which carries the two-day Pro offer.
            proUpgrade: { switchUrl: PRO_SWITCH_URL, proMonthlyPrice: PRO_MONTHLY_PRICE },
          },
  );
  console.log('Preview sent.');
  process.exit(0);
}

const dbPath =
  process.env.AUTH_DB_PATH || envLocal.AUTH_DB_PATH || path.join(cwd, 'data', 'auth.db');

if (!fs.existsSync(dbPath)) {
  console.error(`Auth DB not found at: ${dbPath}`);
  console.error('Tip: set AUTH_DB_PATH in frontend/.env.local or export it in your shell.');
  process.exit(1);
}

ensureSqlite3Cli();

// The no-card trial columns (core/noCardTrial.ts) are added by the migration the
// app runs when it starts on the new code (core/db.ts). Between a merge and that
// restart they do not exist yet, and a timer firing in that gap must not fail
// the whole run: nobody can be on a no-card trial before the app knows about
// them, so read them as NULL until they appear.
const userColumns = new Set(
  querySqlite<{ name: string }>(dbPath, 'PRAGMA table_info(users);').map((c) => c.name),
);
const NO_CARD_COLUMNS =
  userColumns.has('no_card_trial_subscription_id') && userColumns.has('no_card_trial_card_added_at')
    ? 'no_card_trial_subscription_id, no_card_trial_card_added_at'
    : 'NULL AS no_card_trial_subscription_id, NULL AS no_card_trial_card_added_at';

// ---------------------------------------------------------------------------
// The free-period group (core/freePeriodReminder.ts): its columns, the plan
// behind a price, and one member's verdict.
// ---------------------------------------------------------------------------

// Its latch, users.free_period_reminder_sent_for, is added by the migration the
// app runs when it restarts on this code (core/db.ts), like the no-card columns
// above. A timer firing before then checks no one in this group and says so;
// the send window is wide enough that the next run still reaches them.
const FREE_PERIOD_COLUMNS = ['free_first_period_subscription_id', 'free_period_reminder_sent_for', 'paused_until'];
const missingFreePeriodColumns = FREE_PERIOD_COLUMNS.filter((name) => !userColumns.has(name));
const FREE_PERIOD_SELECT = `id, email, tier, subscription_status, current_period_end, cancel_at_period_end,
       paused_until, stripe_customer_id, stripe_subscription_id, stripe_price_id,
       free_first_period_subscription_id, free_period_reminder_sent_for`;
const NOT_DELETED = userColumns.has('deleted_at') ? 'AND deleted_at IS NULL' : '';

type FreePeriodRow = {
  id: string;
  email: string;
  tier: string | null;
  subscription_status: string | null;
  current_period_end: string;
  cancel_at_period_end: number | null;
  paused_until: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  free_first_period_subscription_id: string | null;
  free_period_reminder_sent_for: string | null;
};

// Whether anything on each member's subscription has taken money, and how many
// of its renewals were free, from the two records of paid invoices
// (readSubscriptionCharges in core/subscriptionPayments.ts has why not
// users.last_paid_subscription_id): the webhook's stripe_invoice_paid audit
// rows and the daily import into stripe_invoice_history. One read of each for
// the whole group. The app's migrations create stripe_invoice_history; on a
// database without it the audit rows decide alone. A failed read throws, and
// the group is not sent this run: without it a member who has been paying for
// months would look like one whose first charge is coming.
const NOTHING_CHARGED: SubscriptionCharges = { charged: false, freeRenewals: 0 };

function readChargesFor(rows: FreePeriodRow[]): Map<string, SubscriptionCharges> {
  const charges = new Map<string, SubscriptionCharges>();
  const ids = [...new Set(rows.map((row) => row.id))];
  if (ids.length === 0) return charges;
  const idList = ids.map((id) => `'${escapeSqlLiteral(id)}'`).join(', ');
  const auditRows = querySqlite<{ user_id: string; message: string }>(
    dbPath,
    `SELECT user_id, message FROM audit_events
      WHERE type = 'stripe_invoice_paid' AND user_id IN (${idList});`,
  );
  const hasInvoiceHistory =
    querySqlite(dbPath, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stripe_invoice_history';")
      .length > 0;
  const imported = hasInvoiceHistory
    ? querySqlite<{ user_id: string; subscription_id: string | null; status: string; amount_paid: number }>(
        dbPath,
        `SELECT user_id, subscription_id, status, amount_paid FROM stripe_invoice_history
          WHERE user_id IN (${idList}) AND status = 'paid' AND amount_paid > 0;`,
      )
    : [];
  for (const row of rows) {
    if (!row.stripe_subscription_id) continue;
    charges.set(
      row.id,
      readSubscriptionCharges(row.stripe_subscription_id, {
        invoicePaidMessages: auditRows.filter((a) => a.user_id === row.id).map((a) => a.message),
        importedInvoices: imported
          .filter((i) => i.user_id === row.id)
          .map((i) => ({ subscriptionId: i.subscription_id, status: i.status, amountPaid: Number(i.amount_paid) })),
      }),
    );
  }
  return charges;
}

// The plan behind a price id: quarterly and annual plans are left to the
// renewal reminder, and the email names the free period ("your free month").
// The same lookup the renewal reminder uses (core/stripe.ts priceIdToSku), so
// the two jobs always agree on which plans that one covers. core/stripe.ts
// builds its price table from STRIPE_PRICE_* when it is first imported, so
// those keys go into process.env first, from .env.local wherever the real
// environment does not set them: the precedence scripts/env-local.mts gives the
// renewal job. Only those keys, because this script reads everything else from
// envLocal itself. If the lookup cannot load, the free-period group is not
// sent this run (better than a second notice for every annual plan) and the run
// exits non-zero, after the trial reminders have gone out.
for (const [key, value] of Object.entries(envLocal)) {
  if (key.startsWith('STRIPE_PRICE_') && process.env[key] === undefined) process.env[key] = value;
}
let cadenceOfPrice: (priceId: string | null) => BillingCadence | null = () => null;
let priceLookupError: string | null = null;
try {
  const { priceIdToSku } = await import('../core/stripe.ts');
  cadenceOfPrice = (priceId) => (priceId ? (priceIdToSku(priceId)?.cadence ?? null) : null);
} catch (err) {
  priceLookupError = err instanceof Error ? err.message : String(err);
}

// The subscriptions in the group that began with a trial: those the sync
// stream saw `trialing` (subscriptionsSeenTrialing in
// core/subscriptionPayments.ts). The webhook marks a trial in
// free_first_period_subscription_id too once it ends into a free month, for the
// admin headcount, so that column alone no longer says a subscription opened
// free. Read wherever the charges are, for the same members, and a failed read
// throws like theirs.
let trialedSubscriptions: ReadonlySet<string> = new Set();

function readTrialedFor(rows: FreePeriodRow[]): Set<string> {
  const ids = [...new Set(rows.map((row) => row.id))];
  if (ids.length === 0) return new Set();
  const idList = ids.map((id) => `'${escapeSqlLiteral(id)}'`).join(', ');
  const syncRows = querySqlite<{ message: string }>(
    dbPath,
    `SELECT message FROM audit_events
      WHERE type = 'stripe_subscription_sync' AND user_id IN (${idList})
        AND message LIKE '%status=trialing%';`,
  );
  return subscriptionsSeenTrialing(syncRows.map((row) => row.message));
}

const trialedOf = (row: FreePeriodRow): boolean =>
  row.stripe_subscription_id != null && trialedSubscriptions.has(row.stripe_subscription_id);

// The period ends each member's subscription has had a free-period reminder
// for, from the audit rows the send loop writes (subscription= and
// current_period_end= in each). A reminder sent without Stripe confirming the
// charge sets no latch, and this keeps it to one per period end
// (remindedPeriodEnds in core/freePeriodReminder.ts). Read wherever the charges
// are, for the same members, and a failed read throws like theirs.
let remindedPeriodEnds: ReadonlyMap<string, string[]> = new Map();

function readRemindedFor(rows: FreePeriodRow[]): Map<string, string[]> {
  const reminded = new Map<string, string[]>();
  const ids = [...new Set(rows.map((row) => row.id))];
  if (ids.length === 0) return reminded;
  const idList = ids.map((id) => `'${escapeSqlLiteral(id)}'`).join(', ');
  const sentRows = querySqlite<{ user_id: string; message: string }>(
    dbPath,
    `SELECT user_id, message FROM audit_events
      WHERE type = 'free_period_reminder_email_sent' AND user_id IN (${idList});`,
  );
  for (const row of rows) {
    const periodEnds: string[] = [];
    for (const sent of sentRows) {
      if (sent.user_id !== row.id) continue;
      if (sent.message.match(/\bsubscription=([^;\s]+)/)?.[1] !== row.stripe_subscription_id) continue;
      const periodEnd = sent.message.match(/\bcurrent_period_end=([^;\s]+)/)?.[1];
      if (periodEnd) periodEnds.push(periodEnd);
    }
    reminded.set(row.id, periodEnds);
  }
  return reminded;
}

const remindedOf = (row: FreePeriodRow): string[] => remindedPeriodEnds.get(row.id) ?? [];

// Whether the member's subscription opened free (openedOnFreePeriod in
// core/freePeriodReminder.ts). Any other in this group had its free time after
// a trial: the first bill after it was $0.
function openedFree(row: FreePeriodRow): boolean {
  return openedOnFreePeriod({
    stripeSubscriptionId: row.stripe_subscription_id,
    freeFirstPeriodSubscriptionId: row.free_first_period_subscription_id,
    trialedOnSubscription: trialedOf(row),
  });
}

// The subscription's free time, as core/freePeriodReminder.ts reads it.
function freeTimeOf(row: FreePeriodRow, charges: SubscriptionCharges) {
  return {
    stripeSubscriptionId: row.stripe_subscription_id,
    freeFirstPeriodSubscriptionId: row.free_first_period_subscription_id,
    trialedOnSubscription: trialedOf(row),
    chargedOnSubscription: charges.charged,
    freeRenewalsOnSubscription: charges.freeRenewals,
  };
}

function freePeriodSkipFor(
  row: FreePeriodRow,
  charges: SubscriptionCharges,
  window: { startIso: string; endIso: string },
): FreePeriodReminderSkip | null {
  return freePeriodReminderSkip({
    ...freeTimeOf(row, charges),
    subscriptionStatus: row.subscription_status,
    tier: row.tier,
    cancelAtPeriodEnd: Number(row.cancel_at_period_end ?? 0) === 1,
    pausedUntil: row.paused_until,
    cadence: cadenceOfPrice(row.stripe_price_id),
    periodEndIso: row.current_period_end,
    sentForSubscriptionId: row.free_period_reminder_sent_for,
    remindedPeriodEnds: remindedOf(row),
    windowStartIso: window.startIso,
    windowEndIso: window.endIso,
  });
}

// Compute the inclusive [low, high] ISO bounds around now+48h. SQLite
// compares ISO strings lexicographically, which works because Stripe writes
// strict ISO-8601 with the 'Z' suffix into current_period_end.
//
// The window reaches CATCH_UP_HOURS further back than the timer's cadence.
// It used to be exactly as wide as the 6-hour cadence, but the timer's
// random delay is drawn afresh each run and a catch-up run fires at boot, so
// a trial ending between one run's lower edge and the next run's upper edge
// was charged with no reminder (about 1 in 400 from the jitter alone, and
// every trial ending during an outage). trial_reminder_email_sent_at already
// keeps it to one email, so the extra reach costs nothing; the earliest a
// late reminder can go out is 36 hours before the charge.
const CATCH_UP_HOURS = 9;
const nowMs = Date.now();
const halfWindowMs = (cliArgs.windowHours * 3600_000) / 2;
const targetMs = nowMs + TARGET_HOURS * 3600_000;
const lowIso = new Date(targetMs - halfWindowMs - CATCH_UP_HOURS * 3600_000).toISOString();
const highIso = new Date(targetMs + halfWindowMs).toISOString();

// The same two bounds as hours before the charge (51 and 36 by default).
const windowOpensHours = (Date.parse(highIso) - nowMs) / 3600_000;
const windowClosesHours = (Date.parse(lowIso) - nowMs) / 3600_000;

// When the timer runs this job next: every 6 hours (OnCalendar=00/6:15 in
// deploy/systemd/zerogex-web-trial-reminders.timer), each run held back up to 5
// minutes at random (RandomizedDelaySec), so at most 6h05m after this one; the
// rest of the margin covers a slow start. It runs with the default window, so
// it reaches a charge no closer than TIMER_WINDOW_CLOSES_HOURS (36) away.
const NEXT_TIMER_RUN_WITHIN_MS = 6 * 3600_000 + 15 * 60_000;
const TIMER_WINDOW_CLOSES_HOURS = TARGET_HOURS - DEFAULT_WINDOW_HOURS / 2 - CATCH_UP_HOURS;

// Whether the timer's next run will still find this period end inside its
// window, so a free-period reminder whose charge Stripe could not confirm now
// can wait for that run to try again.
function laterRunReaches(periodEndIso: string): boolean {
  const periodEndMs = Date.parse(periodEndIso);
  if (!Number.isFinite(periodEndMs)) return false;
  return periodEndMs >= nowMs + NEXT_TIMER_RUN_WITHIN_MS + TIMER_WINDOW_CLOSES_HOURS * 3600_000;
}

// For --render: what a timer run now would do with this member, the verdict
// the send loop reaches (this window and the latch), and when the charge is
// still further off than the window, when it comes into it. Whether Stripe has
// anything to charge is the render's "Next invoice" line.
function freePeriodTimerVerdict(row: FreePeriodRow, charges: SubscriptionCharges): string {
  const skip = freePeriodSkipFor(row, charges, { startIso: lowIso, endIso: highIso });
  if (skip === null) {
    return `yes, if it ran now (the charge is ${windowClosesHours} to ${windowOpensHours} hours away)`;
  }
  if (skip !== 'outside_window') return `no — ${FREE_PERIOD_REMINDER_SKIP_LABELS[skip]}`;
  const periodEndMs = Date.parse(row.current_period_end);
  if (!Number.isFinite(periodEndMs)) return `no — the period end (${row.current_period_end}) is not a date`;
  if (periodEndMs > Date.parse(highIso)) {
    const opensIso = new Date(periodEndMs - windowOpensHours * 3600_000).toISOString();
    return `not yet — at its first run after ${opensIso}, ${windowOpensHours} hours before the charge`;
  }
  return `no — the charge is less than ${windowClosesHours} hours away, past its window`;
}

// --render for a member inside a free period: the free-period reminder
// they would get, built and written exactly as the send loop would. The email
// ignores the window and the latch, like the trial render, so it can be
// previewed any time; the "Timer sends" line does not (freePeriodTimerVerdict).
async function renderFreePeriodReminder(row: FreePeriodRow, charges: SubscriptionCharges): Promise<never> {
  const stripeForRender: Stripe | null = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;
  if (!stripeForRender) {
    console.warn('Warning: STRIPE_SECRET_KEY not set — rendering WITHOUT the charge/card line.');
  }
  let next: NextCharge | null = null;
  if (stripeForRender && row.stripe_subscription_id) {
    try {
      next = await lookUpNextCharge(stripeForRender, row.stripe_customer_id, row.stripe_subscription_id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      console.warn(`Could not resolve Stripe billing details (${message}); rendering without the charge/card line.`);
    }
  }
  const cadence = cadenceOfPrice(row.stripe_price_id);
  const { subject, html, text } = buildFreePeriodReminderEmail({
    periodEndIso: row.current_period_end,
    cadence,
    billing: next?.billing ?? null,
    moneyBack: next?.moneyBack ?? false,
    severalPeriods: severalFreePeriods(freeTimeOf(row, charges)),
  });
  const outDir = cliArgs.out ?? os.tmpdir();
  const safeName = row.email.replace(/[^a-zA-Z0-9._-]/g, '_');
  const htmlPath = path.join(outDir, `zerogex-free-period-reminder-${safeName}.html`);
  const textPath = path.join(outDir, `zerogex-free-period-reminder-${safeName}.txt`);
  fs.writeFileSync(htmlPath, html);
  fs.writeFileSync(textPath, text);

  console.log(`Rendered free-period reminder for ${row.email} — NOT sent, no DB writes.`);
  console.log(`Free period ends: ${row.current_period_end} (the first real charge)`);
  console.log(`Plan:          ${cadence ?? 'price not recognized'} (${row.stripe_price_id ?? 'no price id'})`);
  const afterTrial = openedFree(row) ? '' : ' after the trial';
  console.log(
    `Free so far:   ${
      severalFreePeriods(freeTimeOf(row, charges))
        ? `more than one billing period${afterTrial} ($0 renewals), so the email says "free period"`
        : `the first billing period${afterTrial}`
    }`,
  );
  console.log(`Timer sends:   ${freePeriodTimerVerdict(row, charges)}`);
  const remindedThisPeriodEnd = remindedOf(row).some((iso) => Date.parse(iso) === Date.parse(row.current_period_end));
  console.log(
    `Already sent:  ${
      row.free_period_reminder_sent_for === row.stripe_subscription_id
        ? 'yes, for this subscription'
        : remindedThisPeriodEnd
          ? 'yes, before this period end, without the amount (Stripe could not confirm the charge)'
          : 'no'
    }`,
  );
  console.log(
    `Next invoice:  ${
      next?.amountDue == null
        ? 'not read'
        : next.amountDue <= 0
          ? '$0: nothing to charge yet, so the timer skips this member'
          : 'a real charge'
    }`,
  );
  console.log(`Money-back:    ${next?.moneyBack ? 'stated (sold under the 7-day guarantee)' : 'not mentioned'}`);
  console.log(`Subject:       ${subject}`);
  console.log(
    `Billing line:  ${
      next?.billing
        ? next.billing.cardLast4
          ? `${next.billing.chargeLabel} on ${next.billing.cardBrand ?? 'card'} ending ${next.billing.cardLast4}`
          : `${next.billing.chargeLabel}, neutral method (no nameable card on file)`
        : "no amount (plan's current rate, payment method on file)"
    }`,
  );
  console.log(`HTML file:     ${htmlPath}`);
  console.log(`Text file:     ${textPath}`);
  console.log('\n----- text version -----\n');
  console.log(text);
  process.exit(0);
}

// --render <email>: dry-run preview of one member's REAL reminder. Resolves the
// same live-from-Stripe charge + card the send loop would, builds the exact wire
// copy via buildTrialReminderEmail, and writes it to files — no send, no DB
// writes, and it ignores both the send window and the sent-latch so any member
// (already-nudged or not) can be previewed on demand.
if (cliArgs.render) {
  const email = cliArgs.render;
  if (missingFreePeriodColumns.length === 0) {
    const freeRow = querySqlite<FreePeriodRow>(
      dbPath,
      `SELECT ${FREE_PERIOD_SELECT} FROM users WHERE email = '${escapeSqlLiteral(email)}' LIMIT 1;`,
    )[0];
    if (freeRow?.current_period_end && freeRow.subscription_status === 'active') {
      const charges = readChargesFor([freeRow]).get(freeRow.id) ?? NOTHING_CHARGED;
      trialedSubscriptions = readTrialedFor([freeRow]);
      remindedPeriodEnds = readRemindedFor([freeRow]);
      if (awaitingFirstCharge(freeTimeOf(freeRow, charges))) await renderFreePeriodReminder(freeRow, charges);
    }
  }
  const rows = querySqlite<UserRow>(
    dbPath,
    `SELECT id, email, current_period_end, stripe_customer_id, stripe_subscription_id,
            created_at, last_seen_at, stripe_price_id, marketing_unsubscribed_at,
            subscription_status, ${NO_CARD_COLUMNS}
     FROM users
     WHERE email = '${escapeSqlLiteral(email)}'
     LIMIT 1;`,
  );
  const user = rows[0];
  if (!user) {
    console.error(`No user found with email ${email}.`);
    process.exit(1);
  }
  if (!user.current_period_end) {
    console.error(
      `User ${email} has no current_period_end (not on a trial/subscription); nothing to render.`,
    );
    process.exit(1);
  }

  // Best-effort Stripe enrichment, identical to the send loop: no key or a
  // per-user Stripe error just drops the charge/card line from the preview.
  const stripeForRender: Stripe | null = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;
  if (!stripeForRender) {
    console.warn('Warning: STRIPE_SECRET_KEY not set — rendering WITHOUT the charge/card line.');
  }
  let next: NextCharge | null = null;
  if (stripeForRender && user.stripe_subscription_id) {
    try {
      next = await lookUpNextCharge(stripeForRender, user.stripe_customer_id, user.stripe_subscription_id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      console.warn(
        `Could not resolve Stripe billing details (${message}); rendering without the charge/card line.`,
      );
    }
  }
  const billing = next?.billing ?? null;

  const renderEngagement = engagementFor(user);
  // As of when this reminder sends: now, or for a render ahead of the send
  // window, the moment it would go out.
  const renderSendMs = Math.max(
    Date.now(),
    Date.parse(user.current_period_end) - TARGET_HOURS * 3600_000,
  );
  const renderNoCard = noCardFor(user, billing);
  const renderFirstPeriodFree = renderNoCard ? null : firstPeriodFreeFor(user, next);
  const renderProUpgrade = renderNoCard || renderFirstPeriodFree ? null : proUpgradeFor(user, renderSendMs);
  const { subject, html, text } = buildTrialReminderEmail({
    trialEndIso: user.current_period_end,
    billing,
    dormant: shouldSendDormantTrialCopy(renderEngagement),
    proUpgrade: renderProUpgrade,
    noCard: renderNoCard,
    firstPeriodFree: renderFirstPeriodFree,
  });

  const outDir = cliArgs.out ?? os.tmpdir();
  const safeName = email.replace(/[^a-zA-Z0-9._-]/g, '_');
  const htmlPath = path.join(outDir, `zerogex-trial-reminder-${safeName}.html`);
  const textPath = path.join(outDir, `zerogex-trial-reminder-${safeName}.txt`);
  fs.writeFileSync(htmlPath, html);
  fs.writeFileSync(textPath, text);

  console.log(`Rendered trial reminder for ${email} — NOT sent, no DB writes.`);
  console.log(`Trial end:     ${user.current_period_end}`);
  console.log(`Engagement:    ${renderEngagement}${
    renderEngagement === 'dormant'
      ? ' — dormant copy: charge-first, no annual lock-in offer'
      : renderEngagement === 'unknown'
        ? ' — no last_seen_at on this account; ordinary copy'
        : ' — ordinary copy'
  }`);
  console.log(`Last seen:     ${user.last_seen_at ?? '— (never recorded)'}`);
  console.log(`No card:       ${renderNoCard ? 'yes — no-card copy: nothing charged, add a card to keep it' : 'no'}`);
  console.log(
    `First bill:    ${
      next?.amountDue == null
        ? 'not read'
        : next.amountDue <= 0
          ? `$0 — ${renderNoCard ? 'the no-card copy still applies' : 'free-period copy: nothing charged when the trial ends, the period after it is free'}`
          : 'a real charge'
    }`,
  );
  console.log(
    `Pro offer:     ${
      renderProUpgrade
        ? 'included (two-day Pro upgrade)'
        : renderFirstPeriodFree
          ? 'omitted (the first bill after the trial is $0)'
          : 'omitted (not an engaged, opted-in Basic monthly trial)'
    }`,
  );
  console.log(`Subject:       ${subject}`);
  console.log(
    `Billing line:  ${
      billing
        ? billing.cardLast4
          ? `included — ${billing.chargeLabel} on ${billing.cardBrand ?? 'card'} ending ${billing.cardLast4}`
          : `included — ${billing.chargeLabel}, neutral method (no nameable card on file)`
        : 'omitted (no resolvable upcoming charge)'
    }`,
  );
  console.log(`HTML file:     ${htmlPath}`);
  console.log(`Text file:     ${textPath}`);
  console.log('\n----- text version -----\n');
  console.log(text);
  process.exit(0);
}

type UserRow = {
  id: string;
  email: string;
  current_period_end: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  created_at: string | null;
  last_seen_at: string | null;
  stripe_price_id: string | null;
  marketing_unsubscribed_at: string | null;
  // The trial without a card (core/noCardTrial.ts): which subscription started
  // as one, when a card was added to it, and the status needsCard reads.
  subscription_status: string | null;
  no_card_trial_subscription_id: string | null;
  no_card_trial_card_added_at: string | null;
};

// One place that turns a row into its engagement, so the dry-run listing, the
// send loop and --render can never disagree about which copy a member gets.
function engagementFor(user: { created_at: string | null; last_seen_at: string | null }): TrialEngagement {
  return classifyTrialEngagement({
    trialStartIso: user.created_at,
    lastSeenAtIso: user.last_seen_at,
  });
}

// The two-day Pro upgrade offer, or null: only for an engaged Basic monthly
// trialer who has not opted out of marketing email, while the window is open
// at `atMs` (core/trialProUpgrade.ts). The send window above sits inside it;
// the check is for a run with a wider --window-hours.
function proUpgradeFor(user: UserRow, atMs: number): { switchUrl: string; proMonthlyPrice: string } | null {
  if (user.marketing_unsubscribed_at) return null;
  if (shouldSendDormantTrialCopy(engagementFor(user))) return null;
  if (!BASIC_MONTHLY_PRICE_ID || user.stripe_price_id !== BASIC_MONTHLY_PRICE_ID) return null;
  const open = isTrialProUpgradeOpen({
    status: 'trialing',
    current: { tier: 'basic', cadence: 'monthly' },
    trialEndMs: Date.parse(user.current_period_end),
    nowMs: atMs,
  });
  return open ? { switchUrl: PRO_SWITCH_URL, proMonthlyPrice: PRO_MONTHLY_PRICE } : null;
}

// The no-card reminder (core/noCardTrial.ts): the trial started without a card
// and none has been added, so it will end instead of converting. The row records
// a card added through the add-a-card flow (setup_intent.succeeded); a card the
// Stripe lookup finds anyway counts as added too, and gets the ordinary
// reminder, which names it.
function noCardFor(
  user: UserRow,
  billing: BillingDetails | null,
): { addCardUrl: string } | null {
  if (!needsCard(user)) return null;
  if (billing?.cardLast4) return null;
  return { addCardUrl: ADD_CARD_URL };
}

// The free period after the trial (firstPeriodFree in core/mailer.ts): Stripe's
// preview of the invoice that ends the trial comes to $0, because a discount
// covers the period after it (the refer-a-friend first month free on the Basic
// monthly trial, a 100%-off code typed with a trial) or a credit pays it. The
// reminder then says nothing is charged when the trial ends, and leaves out the
// Pro offer. The period is named from the plan's price, like the free-period
// reminder's; with no price table it is named generically. Null for a real
// charge, or when Stripe gave no amount. The no-card email still wins.
function firstPeriodFreeFor(
  user: UserRow,
  next: NextCharge | null,
): { cadence: BillingCadence | null } | null {
  if (next?.amountDue == null || next.amountDue > 0) return null;
  return { cadence: cadenceOfPrice(user.stripe_price_id) };
}

const eligible = querySqlite<UserRow>(
  dbPath,
  `SELECT id, email, current_period_end, stripe_customer_id, stripe_subscription_id,
          created_at, last_seen_at, stripe_price_id, marketing_unsubscribed_at,
          subscription_status, ${NO_CARD_COLUMNS}
   FROM users
   WHERE subscription_status = 'trialing'
     AND trial_reminder_email_sent_at IS NULL
     -- Never remind a member who already clicked Cancel: their trial won't
     -- convert (no upcoming invoice — the billing lookup can't even resolve),
     -- so a "you'll be charged in 2 days" note is wrong and confusing.
     AND COALESCE(cancel_at_period_end, 0) = 0
     AND current_period_end IS NOT NULL
     AND current_period_end >= '${escapeSqlLiteral(lowIso)}'
     AND current_period_end <= '${escapeSqlLiteral(highIso)}'
   ORDER BY current_period_end ASC;`,
);

// The free-period group, in the same window. Read after the trial group and
// inside a try: whatever goes wrong here, the trial reminders still go out.
let freePeriodRows: FreePeriodRow[] = [];
let freePeriodCharges = new Map<string, SubscriptionCharges>();
// Why this group was not checked this run, if it was not.
let freePeriodNotChecked: string | null = null;
// Whether that needs someone to look: the run then exits non-zero (after the
// trial reminders have gone out), unlike the expected gap before the app
// restarts on this code and adds the latch column.
let freePeriodBroken = false;
if (priceLookupError) {
  freePeriodNotChecked = `the plan price table did not load (${priceLookupError})`;
  freePeriodBroken = true;
} else if (missingFreePeriodColumns.length > 0) {
  freePeriodNotChecked = `users has no ${missingFreePeriodColumns.join(', ')} column yet (the app adds it when it restarts on this code; a later run in the window reaches these members)`;
} else {
  try {
    // Every active subscription ending in the window. Which of them are in a
    // free period is decided below from the payment records, not the
    // free-first-period column: a trial whose free month began before the
    // webhook marked one is on no column, and the column cannot say how many
    // periods were free.
    freePeriodRows = querySqlite<FreePeriodRow>(
      dbPath,
      `SELECT ${FREE_PERIOD_SELECT}
       FROM users
       WHERE subscription_status = 'active'
         AND stripe_subscription_id IS NOT NULL
         AND current_period_end IS NOT NULL
         AND current_period_end >= '${escapeSqlLiteral(lowIso)}'
         AND current_period_end <= '${escapeSqlLiteral(highIso)}'
         ${NOT_DELETED}
       ORDER BY current_period_end ASC;`,
    );
  } catch (err) {
    freePeriodNotChecked = `the query failed (${err instanceof Error ? err.message : 'unknown error'})`;
    freePeriodBroken = true;
  }
  if (!freePeriodBroken) {
    try {
      freePeriodCharges = readChargesFor(freePeriodRows);
      trialedSubscriptions = readTrialedFor(freePeriodRows);
      // The group: every subscription that opened free, charged since or not
      // (the listing says why one that was is not sent), and any other still
      // awaiting its first charge after a $0 renewal: a trial's free month.
      // Everyone else ending in the window is an ordinary paying member.
      freePeriodRows = freePeriodRows.filter(
        (row) =>
          openedFree(row) || awaitingFirstCharge(freeTimeOf(row, freePeriodCharges.get(row.id) ?? NOTHING_CHARGED)),
      );
      remindedPeriodEnds = readRemindedFor(freePeriodRows);
    } catch (err) {
      freePeriodRows = [];
      freePeriodNotChecked = `the payment or reminder records could not be read (${err instanceof Error ? err.message : 'unknown error'})`;
      freePeriodBroken = true;
    }
  }
}
const chargesOf = (row: FreePeriodRow) => freePeriodCharges.get(row.id) ?? NOTHING_CHARGED;
const sendWindow = { startIso: lowIso, endIso: highIso };
const freePeriodVerdicts = freePeriodRows.map((row) => ({
  row,
  skip: freePeriodSkipFor(row, chargesOf(row), sendWindow),
}));
const freeDue = freePeriodVerdicts.filter((v) => v.skip === null).map((v) => v.row);

console.log(`Auth DB:          ${dbPath}`);
console.log(`Window:           ${lowIso}  →  ${highIso}`);
console.log(`Eligible users:   ${eligible.length}`);

if (eligible.length > 0) {
  const dormantCount = eligible.filter((u) => shouldSendDormantTrialCopy(engagementFor(u))).length;
  const unknownCount = eligible.filter((u) => engagementFor(u) === 'unknown').length;
  console.log(
    `Engagement:       ${eligible.length - dormantCount - unknownCount} engaged, ${dormantCount} dormant, ${unknownCount} unknown`,
  );
  if (dormantCount > 0) {
    console.log(
      '                  (dormant = no authenticated request since signup; they get the',
    );
    console.log(
      '                   charge-first reminder with no annual lock-in offer)',
    );
  }
  if (unknownCount > 0) {
    console.log(
      '                  (unknown = account predates last_seen_at; treated as engaged)',
    );
  }

  const noCardCount = eligible.filter((u) => needsCard(u)).length;
  if (noCardCount > 0) {
    console.log(
      `No card:          ${noCardCount} started without a card and have not added one; they get the`,
    );
    console.log('                   "add a card to keep it" reminder unless Stripe finds a card');
  }

  const sample = eligible.slice(0, 10);
  for (const u of sample) {
    const pro = needsCard(u) ? ', no card' : proUpgradeFor(u, nowMs) ? ', Pro offer' : '';
    console.log(`  - ${u.email}: trial ends ${u.current_period_end}  [${engagementFor(u)}${pro}]`);
  }
  if (eligible.length > sample.length) {
    console.log(`  ... and ${eligible.length - sample.length} more`);
  }
  // The bill that ends each trial is read from Stripe only when sending (and by
  // --render), so the listing cannot say yet which of these comes to $0.
  console.log('                  (a member whose first bill after the trial is $0 is told the');
  console.log('                   period after it is free too, with no Pro offer; --render shows it)');
}

if (freePeriodNotChecked) {
  console.log(`Free period:      not checked: ${freePeriodNotChecked}`);
} else {
  console.log(`Free period:      ${freeDue.length} due (first real charge after a free period)`);
  for (const row of freeDue.slice(0, 10)) {
    const tags = [
      cadenceOfPrice(row.stripe_price_id) ?? 'plan not recognized',
      openedFree(row) ? null : 'free after the trial',
      severalFreePeriods(freeTimeOf(row, chargesOf(row))) ? 'several periods free' : null,
    ];
    console.log(`  - ${row.email}: free period ends ${row.current_period_end}  [${tags.filter(Boolean).join(', ')}]`);
  }
  if (freeDue.length > 10) console.log(`  ... and ${freeDue.length - 10} more`);
  const notSent = new Map<FreePeriodReminderSkip, number>();
  for (const { skip } of freePeriodVerdicts) if (skip) notSent.set(skip, (notSent.get(skip) ?? 0) + 1);
  for (const [skip, n] of notSent) console.log(`  (${n} not sent: ${FREE_PERIOD_REMINDER_SKIP_LABELS[skip]})`);
}

if (eligible.length === 0 && freeDue.length === 0) {
  console.log('\nNothing to do.');
  process.exit(freePeriodBroken ? 1 : 0);
}

if (cliArgs.dryRun) {
  console.log('\n[dry-run] No emails sent, no audit rows written.');
  process.exit(freePeriodBroken ? 1 : 0);
}

if (!cliArgs.yes) {
  console.log(
    '\nRefusing to send without --yes. Re-run with --yes to deliver, or --dry-run to preview.',
  );
  process.exit(1);
}

// Best-effort Stripe enrichment for the charge/card line. Stripe is optional
// plumbing here: when the key is unset we warn once and send every trial
// reminder without that line rather than blocking the whole run — the
// cancel-in-time nudge matters more than the line. A per-user lookup failure is
// handled the same way inside the trial loop. The free-period loop needs Stripe
// to know a charge is coming at all, so it waits for a run that can read it
// (see there).
const stripe: Stripe | null = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;
if (!stripe) {
  console.warn(
    '\nWarning: STRIPE_SECRET_KEY is not set — trial reminders will send WITHOUT the exact charge/card line, and free-period reminders wait for a run that can read Stripe.',
  );
}

let successCount = 0;
let failCount = 0;
// Delivered, but still not marked as sent after waiting out the lock and
// retrying. Unmarked means the next tick reminds them again, so they are named
// at the end with the command that marks them by hand.
const unrecorded: Array<{ id: string; email: string; sentAt: string }> = [];

for (const user of eligible) {
  let proUpgrade: ReturnType<typeof proUpgradeFor> = null;
  let noCard: ReturnType<typeof noCardFor> = null;
  let firstPeriodFree: ReturnType<typeof firstPeriodFreeFor> = null;
  try {
    // Resolve the exact charge + card on file, and whether the bill that ends
    // the trial comes to $0. Non-fatal: a Stripe hiccup for one user drops just
    // that user's billing line, never their reminder.
    let billing: BillingDetails | null = null;
    if (stripe && user.stripe_subscription_id) {
      try {
        const next = await lookUpNextCharge(stripe, user.stripe_customer_id, user.stripe_subscription_id);
        billing = next.billing;
        firstPeriodFree = firstPeriodFreeFor(user, next);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'unknown error';
        console.warn(
          `  WARN ${user.email}: could not resolve Stripe billing details (${message}); sending without the charge/card line.`,
        );
      }
    }

    noCard = noCardFor(user, billing);
    if (noCard) firstPeriodFree = null;
    proUpgrade = noCard || firstPeriodFree ? null : proUpgradeFor(user, Date.now());
    await sendTrialReminderEmail(user.email, {
      trialEndIso: user.current_period_end,
      billing,
      dormant: shouldSendDormantTrialCopy(engagementFor(user)),
      proUpgrade,
      noCard,
      firstPeriodFree,
    });
  } catch (err) {
    // Not delivered: nothing to record, and the next tick tries them again.
    failCount++;
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error(`  FAIL ${user.email}: ${message}`);
    continue;
  }

  // Delivered. The latch (users.trial_reminder_email_sent_at, what keeps the
  // next tick from reminding them again) and the audit row go in one
  // transaction: one lock to wait for instead of two, and never one without
  // the other.
  const nowIso = new Date().toISOString();
  const auditId = `audit_${crypto.randomBytes(12).toString('hex')}`;
  try {
    execSqlite(
      dbPath,
      `BEGIN IMMEDIATE;
       UPDATE users
       SET trial_reminder_email_sent_at = '${escapeSqlLiteral(nowIso)}',
           updated_at = '${escapeSqlLiteral(nowIso)}'
       WHERE id = '${escapeSqlLiteral(user.id)}';
       INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
       VALUES (
         '${escapeSqlLiteral(auditId)}',
         'trial_reminder_email_sent',
         '${escapeSqlLiteral(user.id)}',
         NULL,
         '${escapeSqlLiteral(user.email)}',
         'cron-script',
         '${escapeSqlLiteral(`Trial-end reminder sent; current_period_end=${user.current_period_end}${proUpgrade ? '; with two-day Pro offer' : ''}${noCard ? '; no card on file' : ''}${firstPeriodFree ? '; first bill after the trial is $0, so told the period after it is free' : ''}`)}',
         '${escapeSqlLiteral(nowIso)}'
       );
       COMMIT;`,
    );
    successCount++;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error(`  UNRECORDED ${user.email}: delivered, but not marked as sent: ${message}`);
    unrecorded.push({ id: user.id, email: user.email, sentAt: nowIso });
  }
}

// The free-period group: same Stripe client, same lookups, one reminder per
// subscription. Runs after the trial group, so nothing here can hold up a
// trial reminder.
let freeSent = 0;
let freeFailed = 0;
// The next invoice is $0 (an account credit, or a code 100% off for more than
// one period): no charge is coming at this period end, so no notice and no
// latch. The member stays in the group, and a later run reminds them before
// the period whose invoice is real.
let freeNothingDue = 0;
// Stripe could not say what this period end charges, and the timer's next run
// still reaches it: nothing sent, nothing marked, and that run tries again.
let freeWaiting = 0;
// Sent on the last run before the charge without Stripe confirming it: no
// amount, no latch. Named at the end, and the run exits non-zero.
const freeUnconfirmed: string[] = [];
const freeUnrecorded: Array<{ id: string; email: string; subscriptionId: string }> = [];

for (const row of freeDue) {
  // Never null here: freePeriodReminderSkip rules out a member without one.
  const subscriptionId = row.stripe_subscription_id ?? '';
  try {
    // The amount, the payment method and whether the guarantee applies, read
    // live. `unread` says why Stripe could not tell what this period end
    // charges, or is null once it has.
    let next: NextCharge | null = null;
    let unread: string | null = stripe ? null : 'STRIPE_SECRET_KEY is not set';
    if (stripe) {
      try {
        next = await lookUpNextCharge(stripe, row.stripe_customer_id, subscriptionId);
        if (next.amountDue === null) unread = 'the next-invoice preview gave no amount';
      } catch (err) {
        unread = err instanceof Error ? err.message : 'unknown error';
      }
    }
    if (next && next.amountDue !== null && next.amountDue <= 0) {
      freeNothingDue++;
      console.log(`  SKIP ${row.email}: the next invoice is $0, so nothing is charged when this period ends`);
      continue;
    }

    // Without Stripe, a $0 next invoice (a code 100% off for several months)
    // looks like the first real charge. Sent then, the reminder would announce
    // a charge a period early, and its latch would hold back the one before
    // the real charge. So it waits while the timer's next run still reaches
    // this period end and can ask Stripe again. On the last run that does, it
    // goes out without the amount, so the charge never comes unannounced, but
    // sets no latch: if this period end turns out free, the reminder before the
    // real charge still goes out. Its audit row keeps it to one per period end.
    if (unread !== null) {
      if (laterRunReaches(row.current_period_end)) {
        freeWaiting++;
        console.warn(
          `  WAIT ${row.email}: could not read the next charge from Stripe (${unread}); the next run tries again before the charge.`,
        );
        continue;
      }
      console.warn(
        `  WARN ${row.email}: could not read the next charge from Stripe (${unread}); no later run reaches this charge, so sending without the charge/card line, unlatched.`,
      );
    }
    const latch = unread === null;

    const severalPeriods = severalFreePeriods(freeTimeOf(row, chargesOf(row)));
    await sendFreePeriodReminderEmail(row.email, {
      periodEndIso: row.current_period_end,
      cadence: cadenceOfPrice(row.stripe_price_id),
      billing: next?.billing ?? null,
      moneyBack: next?.moneyBack ?? false,
      severalPeriods,
    });

    // Delivered. The latch (users.free_period_reminder_sent_for, the
    // subscription it went out for) and the audit row go in one transaction,
    // as for the trial reminder; sent without the charge, the audit row alone.
    if (!latch) freeUnconfirmed.push(row.email);
    const nowIso = new Date().toISOString();
    const auditId = `audit_${crypto.randomBytes(12).toString('hex')}`;
    const note = [
      'Free-period reminder sent',
      `subscription=${subscriptionId}`,
      `current_period_end=${row.current_period_end}`,
      next?.billing ? `charge=${next.billing.chargeLabel}` : 'charge not read',
      openedFree(row) ? null : 'free after the trial',
      severalPeriods ? 'several periods free' : null,
      next?.moneyBack ? 'money-back guarantee stated' : null,
      latch ? null : 'not latched: Stripe could not confirm the charge',
    ]
      .filter(Boolean)
      .join('; ');
    const setLatch = `UPDATE users
         SET free_period_reminder_sent_for = '${escapeSqlLiteral(subscriptionId)}',
             updated_at = '${escapeSqlLiteral(nowIso)}'
         WHERE id = '${escapeSqlLiteral(row.id)}';`;
    try {
      execSqlite(
        dbPath,
        `BEGIN IMMEDIATE;
         ${latch ? setLatch : ''}
         INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
         VALUES (
           '${escapeSqlLiteral(auditId)}',
           'free_period_reminder_email_sent',
           '${escapeSqlLiteral(row.id)}',
           NULL,
           '${escapeSqlLiteral(row.email)}',
           'cron-script',
           '${escapeSqlLiteral(note)}',
           '${escapeSqlLiteral(nowIso)}'
         );
         COMMIT;`,
      );
      freeSent++;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      if (latch) {
        console.error(`  UNRECORDED ${row.email}: delivered, but not marked as sent: ${message}`);
        freeUnrecorded.push({ id: row.id, email: row.email, subscriptionId });
      } else {
        // No latch to set by hand: it is left unset on purpose. Without the
        // audit row, a run before this charge may send it once more.
        console.error(`  UNRECORDED ${row.email}: delivered without the charge, but its audit row was not written: ${message}`);
        freeSent++;
      }
    }
  } catch (err) {
    // Not delivered: nothing to record, and the next tick tries them again.
    freeFailed++;
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error(`  FAIL ${row.email}: ${message}`);
  }
}

const trialSent = successCount + unrecorded.length;
const freePeriodSent = freeSent + freeUnrecorded.length;
console.log(`\nDone. ${trialSent + freePeriodSent} sent, ${failCount + freeFailed} failed.`);
if (freeDue.length > 0) {
  console.log(`  Trial reminders:        ${trialSent} sent, ${failCount} failed`);
  const freeNotSent = [
    freeNothingDue > 0 ? `${freeNothingDue} not sent ($0 next invoice)` : null,
    freeWaiting > 0 ? `${freeWaiting} waiting (Stripe could not be read; the next run tries again)` : null,
  ].filter(Boolean);
  console.log(
    `  Free-period reminders:  ${freePeriodSent} sent, ${freeFailed} failed${freeNotSent.map((n) => `, ${n}`).join('')}`,
  );
}
if (freeUnconfirmed.length > 0) {
  console.error(
    `\n${freeUnconfirmed.length} free-period reminder(s) went out WITHOUT the charge, because Stripe could not be read on the last run before it: ${freeUnconfirmed.join(', ')}.` +
      ' Not latched, so if that period end turns out free, the reminder before the real charge still goes out.' +
      ' Check STRIPE_SECRET_KEY and that this server can reach Stripe.',
  );
}
if (unrecorded.length + freeUnrecorded.length > 0) {
  console.error(
    `\n${unrecorded.length + freeUnrecorded.length} email(s) were DELIVERED but not marked as sent, so the next run would email them again. Mark them now:`,
  );
  for (const u of unrecorded) {
    console.error(
      `  sqlite3 -cmd ".timeout ${SQLITE_BUSY_TIMEOUT_MS}" '${dbPath}' "UPDATE users SET trial_reminder_email_sent_at = '${u.sentAt}' WHERE id = '${escapeSqlLiteral(u.id)}' AND trial_reminder_email_sent_at IS NULL;"`,
    );
  }
  for (const u of freeUnrecorded) {
    console.error(
      `  sqlite3 -cmd ".timeout ${SQLITE_BUSY_TIMEOUT_MS}" '${dbPath}' "UPDATE users SET free_period_reminder_sent_for = '${escapeSqlLiteral(u.subscriptionId)}' WHERE id = '${escapeSqlLiteral(u.id)}';"`,
    );
  }
}
if (freePeriodBroken) {
  console.error(`\nThe free-period group was not checked: ${freePeriodNotChecked}`);
}
process.exit(
  failCount > 0 ||
    unrecorded.length > 0 ||
    freeFailed > 0 ||
    freeUnrecorded.length > 0 ||
    freeUnconfirmed.length > 0 ||
    freePeriodBroken
    ? 1
    : 0,
);
