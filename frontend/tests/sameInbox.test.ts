import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findSameInbox } from '../core/sameInbox.ts';

// A member who writes in from another spelling of their Gmail address than the
// one they signed up with. Sign-in treats s.affav+zgx@gmail.com,
// saffav@gmail.com and saffav@googlemail.com as one inbox (core/mailboxKey.ts),
// but `make diagnose-user` compared addresses exactly and said "No user found",
// which reads like "never registered": the setup for offering a
// first-time-only promotion code to someone who has already paid. First the
// decision (core/sameInbox.ts), then the script end to end on a real database.

const accounts = [
  { id: 'user_paid', email: 'saffav@gmail.com' },
  { id: 'user_tagged', email: 'jane.doe+trading@gmail.com' },
  { id: 'user_dup_old', email: 'dup.licate@gmail.com' },
  { id: 'user_dup_new', email: 'duplicate+google@googlemail.com' },
  { id: 'user_other', email: 'first.last@example.com' },
];

test('any spelling of a Gmail inbox finds the one account on it, whichever spelling that account has', () => {
  for (const typed of ['s.affav+zgx@gmail.com', 'saffav@googlemail.com', 'S.Affav@GMail.com']) {
    assert.deepEqual(findSameInbox(typed, accounts), { kind: 'one', account: accounts[0] }, typed);
  }
  // Stored with a dot and a +tag, asked about without either.
  assert.deepEqual(findSameInbox('janedoe@googlemail.com', accounts), { kind: 'one', account: accounts[1] });
});

test('several accounts on one inbox all come back, in the order given, and none is picked', () => {
  assert.deepEqual(findSameInbox('duplicate@gmail.com', accounts), {
    kind: 'several',
    accounts: [accounts[2], accounts[3]],
  });
});

test('an inbox with no account finds nothing, and only Gmail spellings fold', () => {
  assert.deepEqual(findSameInbox('nobody@gmail.com', accounts), { kind: 'none' });
  // Other providers may treat a dot or a +tag as part of the address.
  assert.deepEqual(findSameInbox('firstlast@example.com', accounts), { kind: 'none' });
  assert.deepEqual(findSameInbox('first.last+support@example.com', accounts), { kind: 'none' });
  // A +tag with no name before it names no inbox, so it folds onto no one's.
  assert.deepEqual(findSameInbox('+saffav@gmail.com', accounts), { kind: 'none' });
});

// ---------------------------------------------------------------------------
// make diagnose-user
// ---------------------------------------------------------------------------

const hasSqliteCli = spawnSync('sqlite3', ['-version'], { stdio: 'ignore' }).status === 0;
const needsCli = hasSqliteCli ? false : 'needs the sqlite3 CLI on PATH, as the script does';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-same-inbox-'));
const dbPath = path.join(dir, 'auth.db');
process.env.AUTH_DB_PATH = dbPath;

// Dynamic import: core/db.ts reads AUTH_DB_PATH at module load, so the
// assignment above has to land first. A static import would be hoisted past it.
const { getDb } = await import('../core/db.ts');
const addUser = getDb().prepare(
  `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at,
                      subscription_status, first_payment_at, deleted_at)
   VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?)`,
);
// Has paid, under the spelling they signed up with.
addUser.run('user_paid', 'saffav@gmail.com', 'basic', '2026-09-01T12:00:00.000Z', '2026-09-01T12:00:00.000Z',
  'active', '2026-09-08T12:00:00.000Z', null);
// Two accounts on one inbox, made before sign-in matched across spellings.
addUser.run('user_dup_old', 'dup.licate@gmail.com', 'basic', '2026-08-01T12:00:00.000Z', '2026-08-01T12:00:00.000Z',
  'active', null, null);
addUser.run('user_dup_new', 'duplicate+google@googlemail.com', 'public', '2026-10-21T18:00:00.000Z',
  '2026-10-21T18:00:00.000Z', null, null, '2026-11-01T09:00:00.000Z');
addUser.run('user_other', 'first.last@example.com', 'public', '2026-10-01T12:00:00.000Z', '2026-10-01T12:00:00.000Z',
  null, null, null);
// Deleted by a member who had paid; deleting canceled the subscription.
addUser.run('user_deleted', 'gone.member@gmail.com', 'public', '2026-09-15T12:00:00.000Z', '2026-11-20T15:30:00.000Z',
  'canceled', '2026-09-22T12:00:00.000Z', '2026-11-20T15:30:00.000Z');
// Deleted, but the cancel never landed: the database still says active.
addUser.run('user_deleted_billing', 'still.billed@example.com', 'basic', '2026-10-05T12:00:00.000Z',
  '2026-11-25T10:00:00.000Z', 'active', '2026-10-12T12:00:00.000Z', '2026-11-25T10:00:00.000Z');

const script = fileURLToPath(new URL('../scripts/diagnose-user.mts', import.meta.url));

function diagnose(email: string) {
  return spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, '--email', email], {
    // No .env.local in the temp dir and no Stripe key in the environment, so the
    // report ends with the database and never calls Stripe.
    cwd: dir,
    env: { PATH: process.env.PATH ?? '', AUTH_DB_PATH: dbPath, NODE_ENV: 'test' },
    encoding: 'utf8',
  });
}

test('an exact address is diagnosed as before, even with another account on the same inbox', { skip: needsCli }, () => {
  const run = diagnose('dup.licate@gmail.com');
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.startsWith('\n=== User: dup.licate@gmail.com ===\n'), run.stdout);
  assert.match(run.stdout, /^ {2}ID +user_dup_old$/m);
  assert.doesNotMatch(run.stdout + run.stderr, /same inbox/);
});

test('another spelling of a Gmail inbox finds the account on it and names the address it found', { skip: needsCli }, () => {
  for (const typed of ['s.affav+zgx@gmail.com', 'saffav@googlemail.com']) {
    const run = diagnose(typed);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(
      run.stdout.startsWith(
        `NOTE: no account has exactly ${typed}; found saffav@gmail.com, a different spelling of the same inbox.\n` +
          '\n=== User: saffav@gmail.com ===\n',
      ),
      run.stdout,
    );
    assert.match(run.stdout, /^ {2}ID +user_paid$/m);
    // What "No user found" hid: this member has paid before.
    assert.match(run.stdout, /^ {2}MONEY EVER COLLECTED +YES/m);
  }
});

test('several accounts on the inbox are listed, oldest first, and none is diagnosed', { skip: needsCli }, () => {
  const run = diagnose('duplicate@gmail.com');
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(
    run.stderr,
    [
      'No account has exactly duplicate@gmail.com, but 2 accounts are on the same inbox under other spellings:',
      '  dup.licate@gmail.com — basic, active, created 2026-08-01',
      '  duplicate+google@googlemail.com — public, no subscription, created 2026-10-21, DELETED 2026-11-01',
      'Pick one and run it again: make diagnose-user EMAIL=<address>',
      '',
    ].join('\n'),
  );
});

test('an inbox with no account is still "No user found", and other domains do not fold', { skip: needsCli }, () => {
  for (const typed of ['nobody@gmail.com', 'firstlast@example.com']) {
    const run = diagnose(typed);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, `No user found with email ${typed}\n`);
  }
});

test('a deleted account says so under its creation date, whichever spelling found it', { skip: needsCli }, () => {
  for (const typed of ['gone.member@gmail.com', 'gonemember+again@gmail.com']) {
    const run = diagnose(typed);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^=== User: gone\.member@gmail\.com ===$/m);
    assert.match(
      run.stdout,
      new RegExp(
        '^ {2}Account created +2026-09-15T12:00:00\\.000Z\\n' +
          ' {2}Account deleted +YES — 2026-11-20T15:30:00\\.000Z: cannot sign in, and signing up again with this inbox ' +
          'is refused\\. make restore-account brings it back\\n' +
          ' {2}Email verified ',
        'm',
      ),
    );
  }
  assert.match(diagnose('saffav@gmail.com').stdout, /^ {2}Account deleted +no$/m);
});

test('a deleted account the database still calls active says to check that billing stopped', { skip: needsCli }, () => {
  const run = diagnose('still.billed@example.com');
  assert.equal(run.status, 0, run.stderr);
  assert.match(
    run.stdout,
    new RegExp(
      "^ {2}Account deleted +YES — 2026-11-25T10:00:00\\.000Z: .*\\n {31}BUT subscription_status is still 'active': " +
        'deleting cancels the subscription, so check in Stripe that billing stopped$',
      'm',
    ),
  );
});
