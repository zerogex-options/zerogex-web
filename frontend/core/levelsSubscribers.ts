// Storage for the free daily levels email. The decision rules live next door
// in core/levelsEmail.ts (pure, unit-tested without a database); this module is
// the only thing that touches the levels_subscribers table.
//
// NO `server-only` AND NO '@/' ALIAS, deliberately — the same property
// core/dailyMetrics.ts relies on. Both the send script (a .mts run under
// --experimental-strip-types, outside Next) and the test suite import this
// directly, and either would break on a bundler-only specifier.
//
// Nothing here touches `users`, tiers, Stripe or the lifecycle-email latches. A
// levels subscriber has no account. See the table comment in core/db.ts for why
// that separation is load-bearing rather than merely tidy.

import { randomBytes } from 'crypto';

import { getDb } from './db.ts';
import { MARKET_LEVELS_SYMBOLS } from './symbols.ts';
import { isUnstartedSubscriptionStatus } from './billingUser.ts';
import { showsSaleBanner } from './sale.ts';
import { normalizeCampaignCode } from './campaigns.ts';
import { mailboxKey } from './mailboxKey.ts';
import {
  normalizeEmail,
  sentDuringSession,
  shouldSendConfirmation,
  verifyLevelsToken,
} from './levelsEmail.ts';

export type LevelsSubscriber = {
  id: string;
  email: string;
  confirmed_at: string | null;
  confirm_sent_at: string | null;
  unsubscribed_at: string | null;
  source: string | null;
  signup_ip: string | null;
  confirm_ip: string | null;
  /** Chosen ticker. Leads their digest's subject, table and paste block. */
  symbol: string;
  created_at: string;
  updated_at: string;
  last_sent_at: string | null;
};

const COLUMNS = `id, email, confirmed_at, confirm_sent_at, unsubscribed_at,
                 source, signup_ip, confirm_ip, symbol, created_at, updated_at, last_sent_at`;

/**
 * Opaque row id. Random rather than sequential because it is what the confirm
 * and unsubscribe links are signed over: a guessable id would let someone
 * enumerate subscribers by walking ids, even though the HMAC still stops them
 * forging a usable link. 16 bytes is 128 bits.
 */
function mintId(): string {
  return `lvl_${randomBytes(16).toString('hex')}`;
}

/**
 * Ticker a subscriber's digest is built around.
 *
 * Validated against the shared MARKET_LEVELS_SYMBOLS registry rather than a
 * second list: the instruments every digest carries. A stock with its own
 * levels page (NVDA) is not choosable here, because the digest does not carry
 * it. Falls back to SPX, NOT
 * to core/symbols' DEFAULT_SYMBOL (SPY): that default is "what a signed-in
 * member lands on", which is a different question from "what does an
 * anonymous reader of these SEO pages care about" — and the answer to the
 * second is overwhelmingly SPX.
 */
export const DEFAULT_LEVELS_SYMBOL = 'SPX';

export function normalizeLevelsSymbol(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return DEFAULT_LEVELS_SYMBOL;
  const upper = raw.trim().toUpperCase();
  return (MARKET_LEVELS_SYMBOLS as readonly string[]).includes(upper) ? upper : DEFAULT_LEVELS_SYMBOL;
}

/** Longest `source` we will store — a route path, not free text. */
const MAX_SOURCE_LENGTH = 64;

function cleanSource(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, MAX_SOURCE_LENGTH);
  return trimmed || null;
}

export function getLevelsSubscriberById(id: string): LevelsSubscriber | null {
  if (!id) return null;
  const row = getDb()
    .prepare(`SELECT ${COLUMNS} FROM levels_subscribers WHERE id = ?`)
    .get(id) as LevelsSubscriber | undefined;
  return row ?? null;
}

export function getLevelsSubscriberByEmail(email: string): LevelsSubscriber | null {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const row = getDb()
    .prepare(`SELECT ${COLUMNS} FROM levels_subscribers WHERE email = ?`)
    .get(normalized) as LevelsSubscriber | undefined;
  return row ?? null;
}

/**
 * What the submission did. The caller MUST render the same response to the
 * visitor for every one of these — the distinctions are for the server's own
 * decision about whether to send mail, and for logs. Reporting them to the
 * browser would turn a public endpoint into an oracle for whether a given
 * address reads this site.
 */
export type SubscribeOutcome =
  /** New row written. Send the confirmation. */
  | 'created'
  /** Existing pending row, cooldown elapsed. Send the confirmation again. */
  | 'resent'
  /** Existing pending row, asked again too soon. Send nothing. */
  | 'pending-cooldown'
  /** Already opted in. Send nothing — re-mailing would make this a mailbomb. */
  | 'already-confirmed'
  /** Previously opted out. Send nothing; an opt-out is a standing instruction. */
  | 'unsubscribed';

export type SubscribeResult = {
  outcome: SubscribeOutcome;
  subscriber: LevelsSubscriber;
  /** True only for 'created' and 'resent'. */
  shouldSend: boolean;
};

export type SubscribeInput = {
  email: string;
  /** Chosen ticker; anything unrecognized falls back to SPX. */
  symbol?: string | null;
  source?: string | null;
  ip?: string | null;
  /** Injected for tests; defaults to now. */
  now?: Date;
};

/**
 * Record a subscription request and decide whether a confirmation goes out.
 *
 * Returns null when the address cannot be one — the caller still answers the
 * visitor identically, so a malformed address is not distinguishable from a
 * successful one either.
 *
 * WHY confirm_sent_at IS STAMPED BEFORE THE MAIL IS SENT. The alternative —
 * send first, stamp after — leaves the cooldown unset if the mailer throws
 * midway, and a caller retrying in a loop would deliver a volley to whatever
 * address was typed. Stamping first means a genuine delivery failure costs the
 * visitor one cooldown window; not stamping first means a stranger can be
 * mailed repeatedly. scripts/send-verified-never-paid.mts makes the same
 * choice for the same reason ("stamp the latch FIRST").
 */
export function recordLevelsSubscription(input: SubscribeInput): SubscribeResult | null {
  const email = normalizeEmail(input.email);
  if (!email) return null;

  const db = getDb();
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const source = cleanSource(input.source);
  const symbol = normalizeLevelsSymbol(input.symbol);
  const ip = input.ip ?? null;

  // Insert-or-ignore then read back, rather than SELECT-then-INSERT: two
  // submissions of the same address in the same instant would both see "no
  // row" and the second would hit the UNIQUE index. DO NOTHING makes the
  // loser a no-op and the read below returns whichever row won.
  db.prepare(
    `INSERT INTO levels_subscribers (id, email, symbol, source, signup_ip, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO NOTHING`,
  ).run(mintId(), email, symbol, source, ip, nowIso, nowIso);

  const existing = db
    .prepare(`SELECT ${COLUMNS} FROM levels_subscribers WHERE email = ?`)
    .get(email) as LevelsSubscriber;

  if (existing.confirmed_at) {
    return { outcome: 'already-confirmed', subscriber: existing, shouldSend: false };
  }
  if (existing.unsubscribed_at) {
    return { outcome: 'unsubscribed', subscriber: existing, shouldSend: false };
  }

  const wasJustCreated = existing.created_at === nowIso && existing.confirm_sent_at === null;
  const send = shouldSendConfirmation({
    confirmedAt: existing.confirmed_at,
    confirmSentAt: existing.confirm_sent_at,
    unsubscribedAt: existing.unsubscribed_at,
    nowMs: now.getTime(),
  });

  if (!send) {
    return { outcome: 'pending-cooldown', subscriber: existing, shouldSend: false };
  }

  db.prepare(
    `UPDATE levels_subscribers SET confirm_sent_at = ?, updated_at = ? WHERE id = ?`,
  ).run(nowIso, nowIso, existing.id);

  return {
    outcome: wasJustCreated ? 'created' : 'resent',
    subscriber: { ...existing, confirm_sent_at: nowIso, updated_at: nowIso },
    shouldSend: true,
  };
}

export type ConfirmOutcome = 'confirmed' | 'already-confirmed' | 'invalid' | 'unsubscribed';

/**
 * Complete a double opt-in. Verifies the signed token here rather than trusting
 * the route to have done it, so the check cannot be lost to a refactor.
 *
 * Re-clicking a confirmation link is 'already-confirmed', not an error: mail
 * clients prefetch links, and a scanner following the link must not turn a
 * successful confirmation into a failure the second time.
 */
export function confirmLevelsSubscriber(
  id: string,
  token: string | null | undefined,
  ip?: string | null,
  now: Date = new Date(),
): { outcome: ConfirmOutcome; subscriber: LevelsSubscriber | null } {
  if (!verifyLevelsToken('confirm', id, token)) {
    return { outcome: 'invalid', subscriber: null };
  }
  const existing = getLevelsSubscriberById(id);
  if (!existing) return { outcome: 'invalid', subscriber: null };
  if (existing.unsubscribed_at) {
    // Confirming after opting out would silently restart mail. Refuse.
    return { outcome: 'unsubscribed', subscriber: existing };
  }
  if (existing.confirmed_at) {
    return { outcome: 'already-confirmed', subscriber: existing };
  }

  const nowIso = now.toISOString();
  getDb()
    .prepare(
      `UPDATE levels_subscribers
          SET confirmed_at = ?, confirm_ip = COALESCE(confirm_ip, ?), updated_at = ?
        WHERE id = ?`,
    )
    .run(nowIso, ip ?? null, nowIso, id);

  return {
    outcome: 'confirmed',
    subscriber: { ...existing, confirmed_at: nowIso, confirm_ip: existing.confirm_ip ?? ip ?? null, updated_at: nowIso },
  };
}

/**
 * The levels row for an inbox, matched the way sign-in matches accounts
 * (core/mailboxKey.ts): first.last@gmail.com and firstlast@gmail.com are one
 * inbox, so a free account must not end up with a second row, and a second
 * copy of every digest, because the levels form was filled in with the other
 * spelling. Exact match first; the scan only runs when that misses, and the
 * table is small.
 */
export function findLevelsSubscriberForMailbox(email: string): LevelsSubscriber | null {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const exact = getLevelsSubscriberByEmail(normalized);
  if (exact) return exact;
  const key = mailboxKey(normalized);
  const rows = getDb()
    .prepare(`SELECT ${COLUMNS} FROM levels_subscribers ORDER BY created_at ASC`)
    .all() as LevelsSubscriber[];
  return rows.find((row) => mailboxKey(row.email) === key) ?? null;
}

/** Where the free account's own inbox stands on the daily levels email. */
export type AccountLevelsStatus = 'active' | 'pending' | 'unsubscribed' | 'none';

export function levelsStatusOf(row: LevelsSubscriber | null): AccountLevelsStatus {
  if (!row) return 'none';
  if (row.unsubscribed_at) return 'unsubscribed';
  return row.confirmed_at ? 'active' : 'pending';
}

export type AccountJoinOutcome =
  /** New row, confirmed on the spot. */
  | 'joined'
  /** A row from the levels form was waiting on its confirmation click. */
  | 'confirmed-pending'
  /** The inbox had opted out before and has now asked again. */
  | 'resubscribed'
  /** Already getting it. Nothing written. */
  | 'already-active'
  /** No such account, deleted, or its address was never verified. */
  | 'ineligible';

export type AccountJoinInput = {
  userId: string;
  /** Chosen ticker; anything unrecognized falls back to SPX. */
  symbol?: string | null;
  /** Where the click came from, e.g. 'account:weekly-email'. */
  source?: string | null;
  ip?: string | null;
  now?: Date;
};

/**
 * Put a free account's own inbox on the daily levels email, confirmed at once.
 *
 * WHY NO CONFIRMATION EMAIL. Double opt-in exists to prove that whoever typed
 * an address can read it. Here that is already proven twice over: the account's
 * address is verified (email_verified_at), and the request comes either from a
 * link signed over the account id and mailed to that inbox, or from the account
 * holder's own signed-in session. A confirmation email would prove nothing new
 * and lose people on the extra step.
 *
 * WHY THIS MAY RE-SUBSCRIBE AN INBOX THAT OPTED OUT. recordLevelsSubscription
 * refuses to, because anyone can type anyone's address into the public form.
 * Neither path here can be driven by a third party, so a click is fresh consent
 * from the inbox's owner. The earlier opt-out is kept in audit_events
 * ('levels_email_resubscribed') before the row is cleared. The senders still
 * leave the join link out for an inbox that opted out, so this happens only when
 * the owner deliberately asks again.
 *
 * Runs in one transaction so two clicks at once cannot write two rows.
 */
export function subscribeAccountToLevels(input: AccountJoinInput): {
  outcome: AccountJoinOutcome;
  subscriber: LevelsSubscriber | null;
} {
  const db = getDb();
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const ip = input.ip ?? null;
  const source = cleanSource(input.source) ?? 'account';

  const user = db
    .prepare('SELECT id, email, email_verified_at, deleted_at FROM users WHERE id = ?')
    .get(input.userId) as
    | { id: string; email: string; email_verified_at: string | null; deleted_at: string | null }
    | undefined;
  const email = user ? normalizeEmail(user.email) : null;
  if (!user || user.deleted_at || !user.email_verified_at || !email) {
    return { outcome: 'ineligible', subscriber: null };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = findLevelsSubscriberForMailbox(email);
    let outcome: AccountJoinOutcome;
    let id: string;

    if (!existing) {
      id = mintId();
      db.prepare(
        `INSERT INTO levels_subscribers
           (id, email, symbol, source, signup_ip, confirm_ip, confirmed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, email, normalizeLevelsSymbol(input.symbol), source, ip, ip, nowIso, nowIso, nowIso);
      outcome = 'joined';
    } else if (existing.unsubscribed_at) {
      id = existing.id;
      db.prepare(
        `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
         VALUES (?, 'levels_email_resubscribed', ?, ?, ?, ?, ?, ?)`,
      ).run(
        `audit_${randomBytes(12).toString('hex')}`,
        user.id,
        user.id,
        existing.email,
        ip,
        JSON.stringify({ subscriberId: existing.id, unsubscribedAt: existing.unsubscribed_at, source }),
        nowIso,
      );
      db.prepare(
        `UPDATE levels_subscribers
            SET unsubscribed_at = NULL, confirmed_at = ?, confirm_ip = ?, updated_at = ?
          WHERE id = ?`,
      ).run(nowIso, ip, nowIso, id);
      outcome = 'resubscribed';
    } else if (!existing.confirmed_at) {
      id = existing.id;
      db.prepare(
        `UPDATE levels_subscribers
            SET confirmed_at = ?, confirm_ip = COALESCE(confirm_ip, ?), updated_at = ?
          WHERE id = ?`,
      ).run(nowIso, ip, nowIso, id);
      outcome = 'confirmed-pending';
    } else {
      id = existing.id;
      outcome = 'already-active';
    }

    db.exec('COMMIT');
    return { outcome, subscriber: getLevelsSubscriberById(id) };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export type UnsubscribeOutcome = 'unsubscribed' | 'already-unsubscribed' | 'invalid';

/**
 * Opt out. Idempotent, and COALESCE keeps the ORIGINAL opt-out instant on a
 * repeat click — the same thing app/unsubscribe/route.ts does for account
 * marketing mail, and the honest record of when consent was actually withdrawn.
 */
export function unsubscribeLevelsSubscriber(
  id: string,
  token: string | null | undefined,
  now: Date = new Date(),
): { outcome: UnsubscribeOutcome; subscriber: LevelsSubscriber | null } {
  if (!verifyLevelsToken('unsub', id, token)) {
    return { outcome: 'invalid', subscriber: null };
  }
  const existing = getLevelsSubscriberById(id);
  if (!existing) return { outcome: 'invalid', subscriber: null };
  if (existing.unsubscribed_at) {
    return { outcome: 'already-unsubscribed', subscriber: existing };
  }

  const nowIso = now.toISOString();
  getDb()
    .prepare(
      `UPDATE levels_subscribers
          SET unsubscribed_at = COALESCE(unsubscribed_at, ?), updated_at = ?
        WHERE id = ?`,
    )
    .run(nowIso, nowIso, id);

  return {
    outcome: 'unsubscribed',
    subscriber: { ...existing, unsubscribed_at: nowIso, updated_at: nowIso },
  };
}

/**
 * Everyone the daily digest may be mailed: confirmed, and not opted out.
 *
 * Matches idx_levels_subscribers_sendable exactly. Ordered by created_at so the
 * list has a stable order. The send itself goes through
 * listLevelsDigestRecipients, which also drops anyone already mailed today.
 */
export function listSendableLevelsSubscribers(limit?: number): LevelsSubscriber[] {
  const sql = `SELECT ${COLUMNS} FROM levels_subscribers
                WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL
                ORDER BY created_at ASC${limit != null ? ' LIMIT ?' : ''}`;
  const stmt = getDb().prepare(sql);
  return (limit != null ? stmt.all(limit) : stmt.all()) as LevelsSubscriber[];
}

/**
 * Who one session's digest still has to reach: the sendable list minus anyone
 * already mailed that ET day (see sentDuringSession). Re-running the send after
 * a partial failure therefore mails only the people it missed.
 *
 * The limit applies AFTER that filter, so consecutive --limit runs walk down
 * the list instead of re-sending to the same first N. Filtered here rather than
 * in SQL because last_sent_at is a UTC instant and the session is an ET date;
 * the list is small enough that doing the time-zone math in one tested place is
 * worth more than an index.
 */
export function listLevelsDigestRecipients(
  sessionDate: string,
  limit?: number,
): { recipients: LevelsSubscriber[]; alreadySent: number } {
  const sendable = listSendableLevelsSubscribers();
  const unsent = sendable.filter((s) => !sentDuringSession(s.last_sent_at, sessionDate));
  return {
    recipients: limit != null ? unsent.slice(0, limit) : unsent,
    alreadySent: sendable.length - unsent.length,
  };
}

/**
 * Stamp a successful digest delivery.
 *
 * Also what stops a re-run that morning from mailing this subscriber twice
 * (listLevelsDigestRecipients), so the send script stamps right after each
 * delivery rather than at the end of the run.
 */
export function markLevelsDigestSent(id: string, now: Date = new Date()): void {
  const nowIso = now.toISOString();
  getDb()
    .prepare(`UPDATE levels_subscribers SET last_sent_at = ?, updated_at = ? WHERE id = ?`)
    .run(nowIso, nowIso, id);
}

export type LevelsEmailFunnel = {
  /** Rows written. See the caveat below — this is not "people who tried". */
  submitted: number;
  /** confirmed_at IS NOT NULL, whatever happened afterwards. */
  everConfirmed: number;
  /** everConfirmed / submitted, as a percentage. Null when nothing submitted. */
  confirmRatePct: number | null;
  /** Confirmation sent, not yet clicked, not opted out. */
  pending: number;
  /** Confirmed and not opted out — exactly today's send list. */
  active: number;
  unsubscribed: number;
  bySymbol: Array<{ symbol: string; count: number }>;
};

/**
 * The double opt-in funnel, for the admin readout.
 *
 * TWO DEFINITIONS WORTH STATING, since both are easy to get wrong and the
 * wrong one looks perfectly plausible on a dashboard:
 *
 *   everConfirmed counts `confirmed_at IS NOT NULL` regardless of what
 *   happened next. Somebody who confirmed and later unsubscribed DID confirm;
 *   scoring them as an opt-in failure blames the confirmation email for a
 *   decision taken weeks afterwards. `active` is the other question — who can
 *   be mailed today — and is what countLevelsSubscribers() answers.
 *
 *   `submitted` counts ROWS. A malformed address, a honeypot trip, a
 *   rate-limited attempt and a resubmission of an address already on the list
 *   all fail to create one, so confirmRatePct is an UPPER BOUND. PostHog's
 *   levels_email_submitted is the honest denominator; the gap between the two
 *   is itself the signal.
 */
export function getLevelsEmailFunnel(): LevelsEmailFunnel {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS submitted,
         SUM(CASE WHEN confirmed_at IS NOT NULL THEN 1 ELSE 0 END) AS ever_confirmed,
         SUM(CASE WHEN confirmed_at IS NULL AND unsubscribed_at IS NULL THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN confirmed_at IS NOT NULL AND unsubscribed_at IS NULL THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN unsubscribed_at IS NOT NULL THEN 1 ELSE 0 END) AS unsubscribed
       FROM levels_subscribers`,
    )
    .get() as Record<string, number | null>;

  const submitted = Number(row.submitted ?? 0);
  const everConfirmed = Number(row.ever_confirmed ?? 0);
  const bySymbol = (
    db
      .prepare(
        `SELECT symbol, COUNT(*) AS n FROM levels_subscribers
          WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL
          GROUP BY symbol ORDER BY n DESC, symbol ASC`,
      )
      .all() as Array<Record<string, unknown>>
  ).map((r) => ({ symbol: String(r.symbol), count: Number(r.n ?? 0) }));

  return {
    submitted,
    everConfirmed,
    confirmRatePct: submitted > 0 ? (everConfirmed / submitted) * 100 : null,
    pending: Number(row.pending ?? 0),
    active: Number(row.active ?? 0),
    unsubscribed: Number(row.unsubscribed ?? 0),
    bySymbol,
  };
}

export type LevelsSubscriberCounts = {
  total: number;
  confirmed: number;
  pending: number;
  unsubscribed: number;
};

/** Headline counts for the admin readout and the send script's preamble. */
/**
 * The inboxes the sale line in the daily levels email is NOT for: every live
 * account checkout wouldn't sell the sale to, by the same rule as the site's
 * sale banner (core/sale.ts showsSaleBanner): a current plan or trial, one held
 * before, a paid tier with no subscription (a comped member, a creator
 * partner), or an account that signed up through a campaign code (the business
 * card: its campaign rate stands instead of the sale). Campaign codes are read
 * from the STRIPE_CAMPAIGN_* env (core/campaigns.ts), so the send script must
 * have loaded them. Keyed by mailbox (core/mailboxKey.ts), so a Gmail spelling
 * variant on the levels list still matches its account. An address with no
 * account at all belongs to someone new, so it gets the line.
 */
export function levelsMailboxesWithoutSale(): Set<string> {
  const rows = getDb()
    .prepare(
      `SELECT email, tier, stripe_subscription_id, subscription_status,
              paid_welcome_email_sent_at, subscription_lapsed, referred_by_code
         FROM users
        WHERE deleted_at IS NULL`,
    )
    .all() as Array<{
    email: string;
    tier: string;
    stripe_subscription_id: string | null;
    subscription_status: string | null;
    paid_welcome_email_sent_at: string | null;
    subscription_lapsed: number | null;
    referred_by_code: string | null;
  }>;
  const out = new Set<string>();
  for (const row of rows) {
    const forSale = showsSaleBanner({
      tier: row.tier,
      hasActiveSubscription:
        !!row.stripe_subscription_id && !isUnstartedSubscriptionStatus(row.subscription_status),
      hasHeldSubscription: row.paid_welcome_email_sent_at != null || row.subscription_lapsed === 1,
      campaignMember: normalizeCampaignCode(row.referred_by_code) !== null,
    });
    if (!forSale) out.add(mailboxKey(row.email));
  }
  return out;
}

export function countLevelsSubscribers(): LevelsSubscriberCounts {
  const row = getDb()
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN confirmed_at IS NOT NULL AND unsubscribed_at IS NULL THEN 1 ELSE 0 END) AS confirmed,
         SUM(CASE WHEN confirmed_at IS NULL AND unsubscribed_at IS NULL THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN unsubscribed_at IS NOT NULL THEN 1 ELSE 0 END) AS unsubscribed
       FROM levels_subscribers`,
    )
    .get() as Record<string, number | null>;
  return {
    total: Number(row.total ?? 0),
    confirmed: Number(row.confirmed ?? 0),
    pending: Number(row.pending ?? 0),
    unsubscribed: Number(row.unsubscribed ?? 0),
  };
}
