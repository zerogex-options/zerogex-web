import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// make restore-account, for a member who deleted their account from the Account
// page and asks to come back. Deleting keeps the row and stamps deleted_at, which
// shuts it out of every sign-in; restoring clears that and nothing else. Run end
// to end against a real database, the way the operator runs it.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-restore-account-'));
const dbPath = path.join(dir, 'auth.db');
process.env.AUTH_DB_PATH = dbPath;

// Dynamic imports: core/db.ts reads AUTH_DB_PATH at module load, so the
// assignment above has to land first. A static import would be hoisted past it.
const { getDb } = await import('../core/db.ts');
const { accountOnMailbox, findAccountForSignIn, mailboxKey } = await import('../core/mailboxKey.ts');

const db = getDb();
const AT = '2026-09-15T12:00:00.000Z';

function addUser(id: string, email: string, tier: string, status: string | null, deletedAt: string | null) {
  db.prepare(
    `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at, subscription_status, deleted_at,
                        mailbox_key)
     VALUES (?, ?, 'scrypt$salt$hash', ?, ?, ?, ?, ?, ?)`,
  ).run(id, email, tier, AT, AT, status, deletedAt, mailboxKey(email));
}

// Deleted from the Account page. Deleting canceled the subscription, and the
// webhook put the account back on public.
addUser('user_gone', 'gone.member@gmail.com', 'public', 'canceled', '2026-11-20T15:30:00.000Z');
db.prepare(
  `INSERT INTO user_identities (id, user_id, provider, provider_id, created_at, updated_at)
   VALUES ('ident_gone', 'user_gone', 'google', 'google-sub-gone', ?, ?)`,
).run(AT, AT);
// Deleted, then a second account opened on another spelling of the same inbox,
// before registration refused that.
addUser('user_old', 'dup.licate@gmail.com', 'public', 'canceled', '2026-10-01T09:00:00.000Z');
addUser('user_new', 'duplicate@gmail.com', 'public', null, null);
// Deleted, but the cancel never landed: still on a live subscription here.
addUser('user_billed', 'still.billed@example.com', 'basic', 'active', '2026-11-25T10:00:00.000Z');
// Never deleted.
addUser('user_live', 'still.here@example.com', 'public', null, null);

const script = fileURLToPath(new URL('../scripts/restore-account.mts', import.meta.url));

function restore(email: string, ...flags: string[]) {
  return spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, '--email', email, ...flags], {
    // No .env.local in the temp dir, so AUTH_DB_PATH is the only database it can find.
    cwd: dir,
    env: { PATH: process.env.PATH ?? '', AUTH_DB_PATH: dbPath, NODE_ENV: 'test' },
    encoding: 'utf8',
  });
}

const deletedAt = (id: string) =>
  (db.prepare('SELECT deleted_at FROM users WHERE id = ?').get(id) as { deleted_at: string | null }).deleted_at;
const restoreAudits = (id: string) =>
  (
    db.prepare(`SELECT ip, message FROM audit_events WHERE user_id = ? AND type = 'account_restored'`).all(id) as Array<{
      ip: string;
      message: string;
    }>
  ).map((row) => ({ ip: row.ip, message: row.message }));

test('the preview says what comes back and what does not, and changes nothing', () => {
  const run = restore('gone.member@gmail.com');
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Deleted: +2026-11-20T15:30:00\.000Z$/m);
  assert.match(run.stdout, /^Plan: +public, subscription canceled$/m);
  assert.match(run.stdout, /^Signs in with: +password, google$/m);
  assert.match(run.stdout, /^Stays gone: +what deleting removed: API keys, and wall alert rules and their webhooks$/m);
  assert.match(run.stdout, /^Paid access: +none until they subscribe at https:\/\/zerogex\.io\/pricing$/m);
  assert.match(run.stdout, /^Dry run: nothing changed\. Re-run with YES=1 \(make\) or --yes to restore\.$/m);
  assert.equal(deletedAt('user_gone'), '2026-11-20T15:30:00.000Z');
  assert.equal(restoreAudits('user_gone').length, 0);
  assert.equal(findAccountForSignIn(db, 'gone.member@gmail.com'), null);
});

test('another spelling of the address is refused, not guessed at', () => {
  const run = restore('gonemember@gmail.com', '--yes');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^REFUSING: no account has exactly gonemember@gmail\.com\.$/m);
  assert.match(run.stderr, /make diagnose-user EMAIL=gonemember@gmail\.com finds the account/);
  assert.equal(deletedAt('user_gone'), '2026-11-20T15:30:00.000Z');
});

test('--yes restores it: sign-in finds it again, the inbox reads live, and the audit trail says so', () => {
  const run = restore('gone.member@gmail.com', '--yes');
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Done\. gone\.member@gmail\.com is restored\.\n {2}Sign-in finds it again\.$/m);
  assert.equal(deletedAt('user_gone'), null);
  assert.equal(findAccountForSignIn(db, 'gone.member@gmail.com')?.row.id, 'user_gone');
  // Like any live account, another spelling of the inbox signs in to it too,
  // and registration now refuses the inbox as taken rather than deleted.
  assert.equal(findAccountForSignIn(db, 'gonemember@gmail.com')?.row.id, 'user_gone');
  assert.equal(accountOnMailbox(db, 'gonemember+again@gmail.com'), 'live');
  assert.deepEqual(restoreAudits('user_gone'), [
    {
      ip: 'manual-script',
      message: 'Operator restore (make restore-account): the account deleted 2026-11-20T15:30:00.000Z is live again',
    },
  ]);

  // Running it again finds nothing to do and writes nothing.
  const again = restore('gone.member@gmail.com', '--yes');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^gone\.member@gmail\.com is not deleted\. Nothing to do\.$/m);
  assert.equal(restoreAudits('user_gone').length, 1);
});

test('refuses while another live account is on the same inbox', () => {
  const run = restore('dup.licate@gmail.com', '--yes');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^REFUSING: another live account is on the same inbox as dup\.licate@gmail\.com:$/m);
  assert.match(run.stderr, /^ {2}duplicate@gmail\.com \(tier public, created 2026-09-15T12:00:00\.000Z\)$/m);
  assert.match(run.stderr, /^Nothing was changed\.$/m);
  assert.equal(deletedAt('user_old'), '2026-10-01T09:00:00.000Z');
  assert.equal(restoreAudits('user_old').length, 0);
});

test('a deleted account still on a live subscription is flagged before restoring', () => {
  const run = restore('still.billed@example.com');
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^ {2}! The subscription is still 'active' here, though deleting should have$/m);
  assert.match(run.stdout, /^ {4}make diagnose-user EMAIL=still\.billed@example\.com$/m);
  assert.doesNotMatch(run.stdout, /Paid access/);
  assert.equal(deletedAt('user_billed'), '2026-11-25T10:00:00.000Z');
});

test('an account that is not deleted, or not there at all, is left alone', () => {
  const live = restore('still.here@example.com', '--yes');
  assert.equal(live.status, 0, live.stderr);
  assert.match(live.stdout, /^still\.here@example\.com is not deleted\. Nothing to do\.$/m);
  assert.equal(restoreAudits('user_live').length, 0);

  const missing = restore('nobody@example.com', '--yes');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^REFUSING: no account has exactly nobody@example\.com\.$/m);
});
