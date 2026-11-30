import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// scripts/list-public-cohort.mjs (make public-cohort) against a throwaway
// database on the real schema. It sorts every tier='public' user into exactly
// one cohort, and the scheduled emails say they mirror those cohorts. Its
// verified-never-paid cohort is the ~2h trial note's audience, which skips
// anyone who opened checkout (scripts/send-verified-never-paid.mts), so those
// signups get their own abandoned-checkout cohort instead.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-public-cohort-'));
const dbPath = path.join(dir, 'auth.db');
process.env.AUTH_DB_PATH = dbPath;

// Dynamic import: core/db.ts reads AUTH_DB_PATH at module load, so the
// assignment above has to land first. A static import would be hoisted past it.
const { getDb } = await import('../core/db.ts');
const db = getDb();

let seq = 0;

function publicUser(email: string, { verified = true, lapsed = false } = {}): string {
  const id = `user_${++seq}`;
  // A minute apart, in the order written, so the report's lists come out in
  // that order too.
  const at = new Date(Date.UTC(2026, 10, 1, 0, seq)).toISOString();
  db.prepare(
    `INSERT INTO users (id, email, tier, created_at, updated_at, email_verified_at, subscription_lapsed)
     VALUES (?, ?, 'public', ?, ?, ?, ?)`,
  ).run(id, email, at, at, verified ? at : null, lapsed ? 1 : 0);
  return id;
}

// The row app/api/billing/checkout/route.ts writes each time a member opens
// Stripe Checkout.
function openedCheckout(userId: string, email: string): void {
  db.prepare(
    `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
     VALUES (?, 'billing_checkout_started', ?, NULL, ?, '127.0.0.1', 'tier=basic cadence=annual', ?)`,
  ).run(`audit_${++seq}`, userId, email, new Date().toISOString());
}

publicUser('unverified@example.com', { verified: false });
// Verified, never opened checkout.
publicUser('browsed@example.com');
// 2026-11-28: verified, opened checkout twice for the Black Friday price, left.
const buyer = publicUser('opened-checkout@example.com');
openedCheckout(buyer, 'opened-checkout@example.com');
openedCheckout(buyer, 'opened-checkout@example.com');
// Subscribed, then left. Everyone who ever subscribed opened checkout to do
// it, so a checkout row must not pull them out of churned.
const churned = publicUser('churned@example.com', { lapsed: true });
openedCheckout(churned, 'churned@example.com');

const script = fileURLToPath(new URL('../scripts/list-public-cohort.mjs', import.meta.url));

function report(args: string[] = []): string {
  const result = spawnSync(process.execPath, ['--no-warnings', script, ...args], {
    // No .env.local in the temp dir and a bare environment, so the run sees
    // only this database.
    cwd: dir,
    env: { PATH: process.env.PATH ?? '', AUTH_DB_PATH: dbPath, NODE_ENV: 'test' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

// The paste-ready list for one cohort: --emails prints a "# <label> (<n>)"
// header, then one address per line.
function emailsIn(cohort: string): string[] {
  return report(['--emails', '--cohort', cohort])
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'));
}

test('a verified signup who opened checkout is not in verified-never-paid', () => {
  assert.deepEqual(emailsIn('verified-never-paid'), ['browsed@example.com']);
});

test('they are in their own abandoned-checkout cohort', () => {
  assert.deepEqual(emailsIn('abandoned-checkout'), ['opened-checkout@example.com']);
});

test('a churned member stays churned, though they opened checkout to subscribe', () => {
  assert.deepEqual(emailsIn('churned'), ['churned@example.com']);
  assert.deepEqual(emailsIn('unverified'), ['unverified@example.com']);
});

test('the summary counts every public user exactly once', () => {
  const stdout = report(['--show-last-login']);

  assert.match(stdout, /^Total Public users: 4$/m);
  // "  <key>  <label>  <count>  (<pct>%)", one line per cohort.
  const counts = Object.fromEntries(
    [...stdout.matchAll(/^ {2}([a-z-]+) .* (\d+) {2}\(\d+%\)$/gm)].map((m) => [m[1], Number(m[2])]),
  );
  assert.deepEqual(counts, {
    unverified: 1,
    'founding-eligible': 0,
    churned: 1,
    'abandoned-checkout': 1,
    'verified-never-paid': 1,
  });
  // Nobody here has logged in since signing up.
  assert.match(stdout, /^ {6}warm: 0 {3}cold: 0 {3}never: 1$/m);
});
