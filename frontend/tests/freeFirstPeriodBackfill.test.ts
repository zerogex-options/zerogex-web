import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// The one-time fill of users.free_first_period_subscription_id for the
// subscriptions that opened on a free first period before the Stripe webhook
// recorded it, run through the REAL migration (initDb via getDb) on a database
// shaped like production's.
//
// The audit trail cannot see an invoice's subtotal, so a trial's $0 opening
// invoice and a free first period's read the same there. What separates them is
// whether the subscription ever synced `trialing`. Getting that wrong moves real
// trials around the chart, so every neighboring case is seeded beside the ones
// that should be stamped.

const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-freeperiod-')), 'auth.db');

const seedDb = new DatabaseSync(dbPath);
seedDb.exec(`
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    tier TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    subscription_status TEXT,
    stripe_subscription_id TEXT,
    payment_grace_reason TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    paused_until TEXT,
    first_payment_at TEXT
  );
  CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    user_id TEXT,
    actor_user_id TEXT,
    email TEXT,
    ip TEXT,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const AT = '2026-12-01T00:00:00.000Z';
function seedUser(id: string, status: string, sub: string, firstPaid: string | null = null): void {
  seedDb
    .prepare(
      `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at,
                          subscription_status, stripe_subscription_id, first_payment_at)
       VALUES (?, ?, 'x', 'pro', ?, ?, ?, ?, ?)`,
    )
    .run(id, `${id}@example.test`, AT, AT, status, sub, firstPaid);
}

let auditSeq = 0;
function audit(userId: string, type: string, message: string, createdAt: string): void {
  seedDb
    .prepare(
      `INSERT INTO audit_events (id, type, user_id, email, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(`audit_${auditSeq++}`, type, userId, `${userId}@example.test`, message, createdAt);
}
// The writers' own wording (app/api/webhooks/stripe/route.ts).
const synced = (userId: string, sub: string, status: string, at: string) =>
  audit(userId, 'stripe_subscription_sync', `Subscription ${sub} status=${status} tier=pro cancelAtPeriodEnd=false`, at);
const invoicePaid = (userId: string, sub: string, amount: number, reason: string, at: string) =>
  audit(
    userId,
    'stripe_invoice_paid',
    `Invoice in_${auditSeq} paid for sub ${sub} amount=${amount} billing_reason=${reason} ` +
      'period_end=1798904948 price=price_pro_monthly',
    at,
  );

// omnibutkucherva's shape: a referral month on a plan paid up front. Two
// `active` syncs, a $0 opening invoice, and nothing else.
seedUser('u_free', 'active', 'sub_free');
synced('u_free', 'sub_free', 'active', '2026-12-02 15:49:08');
synced('u_free', 'sub_free', 'active', '2026-12-02 15:49:09');
invoicePaid('u_free', 'sub_free', 0, 'subscription_create', '2026-12-02 15:49:09');

// A trial running now: its opening invoice is $0 too.
seedUser('u_trial', 'trialing', 'sub_trial');
synced('u_trial', 'sub_trial', 'trialing', '2026-11-30 10:00:00');
invoicePaid('u_trial', 'sub_trial', 0, 'subscription_create', '2026-11-30 10:00:01');

// A trial whose conversion charge is in flight: a genuine Converting member.
seedUser('u_conv', 'active', 'sub_conv');
synced('u_conv', 'sub_conv', 'trialing', '2026-11-23 09:00:00');
invoicePaid('u_conv', 'sub_conv', 0, 'subscription_create', '2026-11-23 09:00:01');
synced('u_conv', 'sub_conv', 'active', '2026-11-30 09:00:00');

// Paid up front for real.
seedUser('u_upfront', 'active', 'sub_upfront', '2026-11-20T08:00:00.000Z');
synced('u_upfront', 'sub_upfront', 'active', '2026-11-20 08:00:00');
invoicePaid('u_upfront', 'sub_upfront', 5900, 'subscription_create', '2026-11-20 08:00:01');

// Two free periods over time: the column holds the latest. (Ids here are
// shaped like Stripe's, letters and digits after the prefix: the audit parsers
// read a sub id up to the first character that is neither.)
seedUser('u_twice', 'active', 'sub_twiceNew');
synced('u_twice', 'sub_twiceOld', 'active', '2026-09-01 12:00:00');
invoicePaid('u_twice', 'sub_twiceOld', 0, 'subscription_create', '2026-09-01 12:00:01');
synced('u_twice', 'sub_twiceNew', 'active', '2026-11-25 12:00:00');
invoicePaid('u_twice', 'sub_twiceNew', 0, 'subscription_create', '2026-11-25 12:00:01');

const CHART_LINE: Record<string, string> = {
  active: 'Full Subscriber',
  converting: 'Converting',
  trialing: 'Free Trial',
  graceTrial: 'Trial Grace',
};

// The chart's own query, read out of core/monitoring.ts rather than copied, so
// this checks what production will actually draw.
function chartLines(db: DatabaseSync): Map<string, string> {
  const src = fs.readFileSync(new URL('../core/monitoring.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function currentPayingCounts'));
  const caseExpr = fn.slice(fn.indexOf('CASE'), fn.indexOf('END AS bucket') + 'END'.length);
  const where = fn.slice(fn.indexOf('WHERE tier IN'), fn.indexOf('GROUP BY bucket'));
  const rows = db.prepare(`SELECT id, ${caseExpr} AS bucket FROM users ${where}`).all() as Array<{
    id: string;
    bucket: string;
  }>;
  return new Map(rows.map((r) => [String(r.id), CHART_LINE[String(r.bucket)]]));
}

// DatabaseSync.close() exists at runtime but not in the @types/node this repo
// pins. The seed connection has to be released before initDb ALTERs the file.
(seedDb as unknown as { close(): void }).close();

// core/db.ts reads AUTH_DB_PATH at module load.
process.env.AUTH_DB_PATH = dbPath;
const { getDb, backfillFreeFirstPeriods } = await import('../core/db.ts');
const db = getDb();

const stamped = () =>
  new Map(
    (
      db
        .prepare(`SELECT id, free_first_period_subscription_id AS s FROM users`)
        .all() as Array<{ id: string; s: string | null }>
    ).map((r) => [String(r.id), r.s]),
  );

test('the migration stamps free first periods and nothing else', () => {
  assert.deepEqual(Object.fromEntries(stamped()), {
    u_free: 'sub_free',
    u_trial: null,
    u_conv: null,
    u_upfront: null,
    u_twice: 'sub_twiceNew',
  });
});

test('after the migration the free month is on Free Trial, and everyone else stays put', () => {
  assert.deepEqual(Object.fromEntries(chartLines(db)), {
    u_free: 'Free Trial',
    u_trial: 'Free Trial',
    u_conv: 'Converting',
    u_upfront: 'Full Subscriber',
    u_twice: 'Free Trial',
  });
});

test('running the fill again changes nothing', () => {
  const before = stamped();
  backfillFreeFirstPeriods(db);
  assert.deepEqual(stamped(), before);
});
