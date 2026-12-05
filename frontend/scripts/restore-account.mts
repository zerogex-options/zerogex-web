#!/usr/bin/env node
// Run from the frontend/ directory (nvm 22):
//   node --experimental-strip-types --no-warnings scripts/restore-account.mts \
//     --email <addr> [--dry-run | --yes]
//
// Restore ONE account its member deleted, for a member who asks to come back.
// Deleting from the Account page (app/api/account/delete/route.ts) keeps the row
// and stamps users.deleted_at, which shuts the account out of every sign-in.
// Signing in or up again with that inbox then says "This account has been
// deleted. Contact support if you want it restored." This clears deleted_at, so
// the same account, history and all, signs in again with the same password or
// the same Google or Apple link.
//
// It restores the account and nothing else. What deleting removed stays gone:
// the subscription it canceled (the webhook then put the account on the free
// plan, so they subscribe again for paid access), their API keys, and their wall
// alert rules and Discord/Slack webhooks. The preview says so; that is what to
// tell them. A deleted account the database still shows on a live subscription
// is flagged: deleting should have canceled it, so check Stripe first. Deleting
// also kept them out of every member email; once restored they get those again,
// unless they unsubscribed from marketing separately.
//
// SAFETY: dry run by default; --yes applies. Takes the exact address the account
// is stored under, never a guess from another spelling (make diagnose-user finds
// the account from one and shows the address). Refuses while another live
// account is on the same inbox: sign-in matches another spelling of an inbox
// only when ONE live account is on it (core/mailboxKey.ts), so restoring would
// stop that working for both.
//
// Records an audit_events row (type account_restored) in the same transaction.
// Sends NO email; tell the member yourself.
//
// Reads AUTH_DB_PATH from env or .env.local (default data/auth.db).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { loadEnvLocal } from './env-local.mts';
import { findAccountForSignIn, findLiveAccountsOnMailbox } from '../core/mailboxKey.ts';

loadEnvLocal();

const AUDIT_TYPE = 'account_restored';
const PRICING_URL = `${(process.env.NEXT_PUBLIC_APP_URL || 'https://zerogex.io').replace(/\/+$/, '')}/pricing`;

type Args = {
  email: string | null;
  dryRun: boolean;
  yes: boolean;
  help: boolean;
};

function parseArgs(argv: string[]): Args {
  const args: Args = { email: null, dryRun: false, yes: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--email') args.email = (argv[++i] ?? '').trim().toLowerCase() || null;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Error: unknown argument "${arg}".`);
      process.exit(1);
    }
  }
  return args;
}

function usage() {
  console.log(`Usage:
  node --experimental-strip-types --no-warnings scripts/restore-account.mts \\
    --email <addr> [--dry-run | --yes]

Restores one account its member deleted from the Account page, for a member
who asks to come back: the same account and history sign in again, with the
same password or Google/Apple link. What deleting removed stays gone: the
subscription it canceled, API keys, and wall alerts.

Options:
      --email     The address the account is stored under (required). When the
                  member writes from another spelling, make diagnose-user shows it.
      --dry-run   Print the plan; no writes. (Default without --yes.)
  -y, --yes       Apply: restore the account and write an audit row.
  -h, --help      Show this help.

Refuses while another live account is on the same inbox. Sends NO email.

Reads AUTH_DB_PATH from env or .env.local (default data/auth.db).`);
}

function fail(message: string, ...detail: string[]): never {
  console.error('');
  console.error(`REFUSING: ${message}`);
  for (const line of detail) console.error(`  ${line}`);
  console.error('');
  console.error('Nothing was changed.');
  process.exit(1);
}

const show = (label: string, value: string) => console.log(`${`${label}:`.padEnd(19)}${value}`);

// ---------------------------------------------------------------------------

const cliArgs = parseArgs(process.argv.slice(2));
if (cliArgs.help) {
  usage();
  process.exit(0);
}
if (!cliArgs.email) {
  console.error('Error: --email is required. See --help.');
  process.exit(1);
}
if (cliArgs.dryRun && cliArgs.yes) {
  console.error('Error: --dry-run and --yes are mutually exclusive.');
  process.exit(1);
}

// Checked before opening: opening a path that doesn't exist would create an
// empty database there and report "no account" instead of the real problem.
const dbPath = process.env.AUTH_DB_PATH ?? path.join(process.cwd(), 'data', 'auth.db');
if (!fs.existsSync(dbPath)) {
  console.error(`Auth DB not found at: ${dbPath}`);
  console.error('Tip: set AUTH_DB_PATH in frontend/.env.local or export it in your shell.');
  process.exit(1);
}

// Imported after loadEnvLocal: core/db.ts reads AUTH_DB_PATH at module load.
const { getDb } = await import('../core/db.ts');
const db = getDb();

type AccountRow = {
  id: string;
  email: string;
  tier: string | null;
  created_at: string | null;
  deleted_at: string | null;
  subscription_status: string | null;
  has_password: number;
};

const account = db
  .prepare(
    `SELECT id, email, tier, created_at, deleted_at, subscription_status,
            password_hash IS NOT NULL AS has_password
       FROM users WHERE lower(email) = ? LIMIT 1`,
  )
  .get(cliArgs.email) as AccountRow | undefined;

if (!account) {
  fail(
    `no account has exactly ${cliArgs.email}.`,
    `If they wrote from another spelling, make diagnose-user EMAIL=${cliArgs.email} finds the account`,
    'and shows the address it is stored under: run this with that one. An account removed with',
    'make delete-user is gone for good and cannot be restored.',
  );
}

const providers = (
  db.prepare('SELECT provider FROM user_identities WHERE user_id = ? ORDER BY provider').all(account.id) as Array<{
    provider: string;
  }>
).map((row) => row.provider);
const signIn = [...(account.has_password ? ['password'] : []), ...providers].join(', ') || 'none on file';
// Deleting cancels the subscription, and the webhook then marks it canceled.
const stillSubscribed =
  !!account.subscription_status && !['canceled', 'incomplete_expired'].includes(account.subscription_status);

show('Auth DB', dbPath);
show('Account', `${account.email} (id=${account.id}, created ${account.created_at ?? 'unknown'})`);
show('Deleted', account.deleted_at ?? 'no');
show('Plan', `${account.tier ?? 'public'}, subscription ${account.subscription_status ?? 'none'}`);
show('Signs in with', signIn);

// --- Gates -----------------------------------------------------------------
if (!account.deleted_at) {
  console.log('');
  console.log(`${account.email} is not deleted. Nothing to do.`);
  process.exit(0);
}

// Live accounts on the same inbox. This one is deleted, so it is not among them,
// and the address is UNIQUE, so each is under another spelling.
const others = findLiveAccountsOnMailbox(db, account.email);
if (others.length > 0) {
  fail(
    `another live account is on the same inbox as ${account.email}:`,
    ...others.map(
      (row) => `${String(row.email)} (tier ${String(row.tier ?? 'public')}, created ${String(row.created_at ?? 'unknown')})`,
    ),
    'Restoring would put two live accounts on one inbox. Sign-in only matches another spelling',
    'of an inbox with ONE live account, so that would stop working for both.',
    `Look at both first: make diagnose-user EMAIL=${String(others[0].email)}`,
  );
}

// --- The plan --------------------------------------------------------------
console.log('');
show('Restore', 'clears the deletion: the same account and history, signing in as before');
show('Stays gone', 'what deleting removed: API keys, and wall alert rules and their webhooks');
if (stillSubscribed) {
  console.log('');
  console.log(`  ! The subscription is still '${account.subscription_status}' here, though deleting should have`);
  console.log('    canceled it, and restoring hands that access straight back. Check Stripe first:');
  console.log(`    make diagnose-user EMAIL=${account.email}`);
} else if ((account.tier ?? 'public') === 'public') {
  show('Paid access', `none until they subscribe at ${PRICING_URL}`);
}

if (!cliArgs.yes) {
  console.log('');
  console.log('Dry run: nothing changed. Re-run with YES=1 (make) or --yes to restore.');
  process.exit(0);
}

// --- Apply -----------------------------------------------------------------
const now = new Date().toISOString();
db.exec('BEGIN');
try {
  const result = db
    .prepare('UPDATE users SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL')
    .run(now, account.id);
  if (Number(result.changes) !== 1) throw new Error('something else restored it while this ran');
  db.prepare(
    `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
     VALUES (?, ?, ?, NULL, ?, 'manual-script', ?, ?)`,
  ).run(
    `audit_${crypto.randomBytes(12).toString('hex')}`,
    AUDIT_TYPE,
    account.id,
    account.email,
    `Operator restore (make restore-account): the account deleted ${account.deleted_at} is live again`,
    now,
  );
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  fail(`the restore did not save: ${err instanceof Error ? err.message : 'unknown error'}`);
}

// The lookup password sign-in and password reset use, as a check that the
// account is live to the site again.
const signInFindsIt = findAccountForSignIn(db, account.email)?.row.id === account.id;

console.log('');
console.log(`Done. ${account.email} is restored.`);
console.log(
  signInFindsIt
    ? '  Sign-in finds it again.'
    : `  ! Sign-in still doesn't find it. Check: make diagnose-user EMAIL=${account.email}`,
);
console.log('No email was sent. Tell the member.');
