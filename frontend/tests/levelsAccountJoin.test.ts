// The free-account side of the daily levels email: the signed one-click join
// link mailed to free accounts, and subscribeAccountToLevels underneath both it
// and the signed-in button on the levels pages.
//
// What matters here: the link proves nothing it should not (a join token is not
// a confirm or unsubscribe token, and the address never appears in it), only a
// verified, live account can be added, one inbox never becomes two rows, and an
// earlier opt-out is reversed only by the owner's own click and stays on record.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ZEROGEX_END_USER_TOKEN_SECRET =
  process.env.ZEROGEX_END_USER_TOKEN_SECRET || 'test-secret-do-not-use-in-production';
process.env.AUTH_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-levels-join-')), 'auth.db');

const { getDb } = await import('../core/db.ts');
const { buildLevelsJoinUrl, levelsToken, verifyLevelsToken, LEVELS_JOIN_PATH } = await import('../core/levelsEmail.ts');
const {
  findLevelsSubscriberForMailbox,
  levelsStatusOf,
  recordLevelsSubscription,
  subscribeAccountToLevels,
  unsubscribeLevelsSubscriber,
} = await import('../core/levelsSubscribers.ts');
const { isPublicRoute } = await import('../core/auth.ts');

const db = getDb();
const T0 = new Date('2026-12-06T22:30:00Z');

function reset() {
  db.exec('DELETE FROM levels_subscribers; DELETE FROM users; DELETE FROM audit_events;');
}

function addUser(id: string, email: string, opts: { verified?: boolean; deleted?: boolean } = {}) {
  const now = T0.toISOString();
  db.prepare(
    `INSERT INTO users (id, email, tier, created_at, updated_at, email_verified_at, deleted_at)
     VALUES (?, ?, 'public', ?, ?, ?, ?)`,
  ).run(id, email, now, now, opts.verified === false ? null : now, opts.deleted ? now : null);
}

function rows() {
  return db.prepare('SELECT * FROM levels_subscribers ORDER BY created_at').all() as Array<Record<string, unknown>>;
}

// ── The link ────────────────────────────────────────────────────────────────

test('the join link is signed over the account id and carries no address', () => {
  const url = new URL(buildLevelsJoinUrl('https://zerogex.io/', 'usr_abc', 'QQQ'));
  assert.equal(url.origin + url.pathname, `https://zerogex.io${LEVELS_JOIN_PATH}`);
  assert.equal(url.searchParams.get('u'), 'usr_abc');
  assert.equal(url.searchParams.get('sym'), 'QQQ');
  assert.equal(verifyLevelsToken('join', 'usr_abc', url.searchParams.get('t')), true);
  assert.ok(!url.toString().includes('@'));
});

test('a join token passes for nothing else, and nothing else passes for it', () => {
  const join = levelsToken('join', 'usr_abc');
  assert.equal(verifyLevelsToken('confirm', 'usr_abc', join), false);
  assert.equal(verifyLevelsToken('unsub', 'usr_abc', join), false);
  assert.equal(verifyLevelsToken('join', 'usr_abc', levelsToken('confirm', 'usr_abc')), false);
  assert.equal(verifyLevelsToken('join', 'usr_other', join), false);
  assert.equal(verifyLevelsToken('join', 'usr_abc', null), false);
});

test('the join page is reachable signed out', () => {
  assert.equal(isPublicRoute(LEVELS_JOIN_PATH), true);
});

// ── Subscribing an account ──────────────────────────────────────────────────

test('a verified account is added confirmed, with no confirmation email', () => {
  reset();
  addUser('usr_1', 'Trader@Example.com');
  const { outcome, subscriber } = subscribeAccountToLevels({
    userId: 'usr_1', symbol: 'qqq', source: 'account:email-link', ip: '203.0.113.7', now: T0,
  });
  assert.equal(outcome, 'joined');
  assert.equal(subscriber?.email, 'trader@example.com');
  assert.equal(subscriber?.symbol, 'QQQ');
  assert.equal(subscriber?.source, 'account:email-link');
  assert.equal(subscriber?.confirmed_at, T0.toISOString());
  assert.equal(subscriber?.confirm_sent_at, null);
  assert.equal(subscriber?.confirm_ip, '203.0.113.7');
  assert.equal(levelsStatusOf(subscriber ?? null), 'active');
});

test('a second click changes nothing and never makes a second row', () => {
  reset();
  addUser('usr_1', 'trader@example.com');
  subscribeAccountToLevels({ userId: 'usr_1', now: T0 });
  const again = subscribeAccountToLevels({ userId: 'usr_1', symbol: 'NQ', now: new Date(T0.getTime() + 60_000) });
  assert.equal(again.outcome, 'already-active');
  assert.equal(rows().length, 1);
  assert.equal(again.subscriber?.symbol, 'SPX');
});

test('an unverified, deleted or missing account is never added', () => {
  reset();
  addUser('usr_unverified', 'a@example.com', { verified: false });
  addUser('usr_deleted', 'b@example.com', { deleted: true });
  for (const userId of ['usr_unverified', 'usr_deleted', 'usr_missing']) {
    assert.equal(subscribeAccountToLevels({ userId, now: T0 }).outcome, 'ineligible', userId);
  }
  assert.equal(rows().length, 0);
});

test('a form signup still waiting on its confirmation click is confirmed', () => {
  reset();
  addUser('usr_1', 'trader@example.com');
  recordLevelsSubscription({ email: 'trader@example.com', symbol: 'ES', now: T0 });
  const { outcome, subscriber } = subscribeAccountToLevels({ userId: 'usr_1', now: new Date(T0.getTime() + 60_000) });
  assert.equal(outcome, 'confirmed-pending');
  assert.ok(subscriber?.confirmed_at);
  assert.equal(subscriber?.symbol, 'ES', 'the ticker they picked on the form stands');
  assert.equal(rows().length, 1);
});

test('the other Gmail spelling of the same inbox reuses its row', () => {
  reset();
  addUser('usr_1', 'johndoe@gmail.com');
  recordLevelsSubscription({ email: 'john.doe+levels@gmail.com', now: T0 });
  assert.ok(findLevelsSubscriberForMailbox('johndoe@gmail.com'));
  const { outcome } = subscribeAccountToLevels({ userId: 'usr_1', now: T0 });
  assert.equal(outcome, 'confirmed-pending');
  assert.equal(rows().length, 1);
});

test('an earlier opt-out is reversed only by the owner, and stays on record', () => {
  reset();
  addUser('usr_1', 'trader@example.com');
  subscribeAccountToLevels({ userId: 'usr_1', now: T0 });
  const row = findLevelsSubscriberForMailbox('trader@example.com')!;
  unsubscribeLevelsSubscriber(row.id, levelsToken('unsub', row.id), new Date(T0.getTime() + 60_000));
  assert.equal(levelsStatusOf(findLevelsSubscriberForMailbox('trader@example.com')), 'unsubscribed');

  // The public form still cannot restart it...
  const viaForm = recordLevelsSubscription({ email: 'trader@example.com', now: new Date(T0.getTime() + 120_000) });
  assert.equal(viaForm?.shouldSend, false);
  assert.equal(levelsStatusOf(findLevelsSubscriberForMailbox('trader@example.com')), 'unsubscribed');

  // ...but the account holder's own click does, and the opt-out is kept.
  const later = new Date(T0.getTime() + 86_400_000);
  const { outcome, subscriber } = subscribeAccountToLevels({ userId: 'usr_1', ip: '198.51.100.2', now: later });
  assert.equal(outcome, 'resubscribed');
  assert.equal(subscriber?.unsubscribed_at, null);
  assert.equal(subscriber?.confirmed_at, later.toISOString());
  const audit = db
    .prepare(`SELECT user_id, message FROM audit_events WHERE type = 'levels_email_resubscribed'`)
    .all() as Array<{ user_id: string; message: string }>;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].user_id, 'usr_1');
  assert.equal(JSON.parse(audit[0].message).unsubscribedAt, new Date(T0.getTime() + 60_000).toISOString());
});

test('levelsStatusOf names each state', () => {
  assert.equal(levelsStatusOf(null), 'none');
  const base = {
    id: 'lvl_x', email: 'x@example.com', confirm_sent_at: null, source: null, signup_ip: null,
    confirm_ip: null, symbol: 'SPX', created_at: '', updated_at: '', last_sent_at: null,
  };
  assert.equal(levelsStatusOf({ ...base, confirmed_at: null, unsubscribed_at: null }), 'pending');
  assert.equal(levelsStatusOf({ ...base, confirmed_at: 'x', unsubscribed_at: null }), 'active');
  assert.equal(levelsStatusOf({ ...base, confirmed_at: 'x', unsubscribed_at: 'y' }), 'unsubscribed');
});
