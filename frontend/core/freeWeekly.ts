// Who gets the WEEKLY FREE LEVELS EMAIL, and how often.
//
// The free accounts (tier 'public') had no recurring contact at all: a 2-hour
// welcome note, a verify reminder, one reactivation nudge at three weeks, and
// then nothing, ever. This email is the standing reason to come back: once a
// week, on Sunday evening, the SPX-led levels table from the daily digest, a
// one-click link to get it every trading morning instead, and the usual line
// about the paid plans. scripts/send-free-weekly.mts sends it; this module
// decides who and how often, and is unit tested without a database
// (tests/freeWeekly.test.ts).
//
// THE CADENCE IS WHAT KEEPS THIS SAFE TO RUN. A weekly email to thousands of
// accounts, many of which never came back after signing up, is how a sender's
// reputation gets hurt, and this sender also carries the password resets,
// receipts and trial reminders. So the email follows the account's own
// activity (the later of its last visit and its signup):
//
//   active in the last 90 days   → weekly
//   90 to 365 days               → about monthly (every fourth Sunday)
//   longer than 365 days         → never; the account has gone quiet
//
// A visit (users.last_seen_at) moves an account straight back to weekly.
//
// PURE: no database, no network, no '@/' alias. Relative imports with the .ts
// extension, so the send script and the tests load it under
// --experimental-strip-types.

import { isUnstartedSubscriptionStatus } from './billingUser.ts';
import { normalizeCampaignCode } from './campaigns.ts';
import { showsSaleBanner } from './sale.ts';

const DAY_MS = 86_400_000;

/** No weekly email in an account's first days: the welcome notes have that week. */
export const FREE_WEEKLY_MIN_AGE_DAYS = 3;
/** Active within this many days → weekly. */
export const FREE_WEEKLY_ACTIVE_DAYS = 90;
/** Quiet for longer than this → no more weekly emails. */
export const FREE_WEEKLY_DORMANT_DAYS = 365;
/**
 * Minimum gap between two weekly sends. Six days, not seven: the timer fires
 * once a week with a few minutes of jitter, and a seven-day floor would skip
 * anyone whose last send landed a minute later in the evening.
 */
export const FREE_WEEKLY_WEEKLY_GAP_DAYS = 6;
/** Minimum gap for the monthly cadence: every fourth Sunday. */
export const FREE_WEEKLY_MONTHLY_GAP_DAYS = 27;
/**
 * Most sends per run unless FREE_WEEKLY_LIMIT says otherwise. A warm-up cap:
 * the first runs reach the most recently active accounts first, and the cap is
 * raised once the complaint and bounce numbers in Resend look normal.
 */
export const FREE_WEEKLY_DEFAULT_LIMIT = 600;

/** The users columns the decision reads. */
export type FreeWeeklyAccount = {
  id: string;
  email: string;
  tier: string;
  created_at: string;
  last_seen_at: string | null;
  email_verified_at: string | null;
  deleted_at: string | null;
  marketing_unsubscribed_at: string | null;
  paused_until: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  paid_welcome_email_sent_at: string | null;
  subscription_lapsed: number | null;
  referred_by_code: string | null;
  free_weekly_sent_at: string | null;
};

/** Where this account's inbox stands on the daily levels email. */
export type LevelsInboxStatus = 'active' | 'pending' | 'unsubscribed' | 'none';

export type FreeWeeklySkip =
  | 'not-free'
  | 'deleted'
  | 'unverified'
  | 'unsubscribed'
  | 'paused'
  | 'has-subscription'
  | 'too-new'
  | 'gets-daily'
  | 'opted-out-of-levels'
  | 'dormant'
  | 'sent-recently'
  | 'bad-data';

export type FreeWeeklyDecision =
  | { send: true; cadence: 'weekly' | 'monthly'; activityMs: number }
  | { send: false; reason: FreeWeeklySkip };

/** The later of the last visit and the signup, or null when neither parses. */
export function activityMs(account: Pick<FreeWeeklyAccount, 'created_at' | 'last_seen_at'>): number | null {
  const created = Date.parse(account.created_at);
  const seen = account.last_seen_at ? Date.parse(account.last_seen_at) : Number.NaN;
  const known = [created, seen].filter((ms) => Number.isFinite(ms));
  return known.length ? Math.max(...known) : null;
}

/**
 * Should this account get this week's email?
 *
 * The order of the checks only decides which reason a skipped account is
 * counted under in the run's summary; any one of them is enough to skip.
 */
export function freeWeeklyDecision(
  account: FreeWeeklyAccount,
  levels: LevelsInboxStatus,
  nowMs: number,
): FreeWeeklyDecision {
  if (account.tier !== 'public') return { send: false, reason: 'not-free' };
  if (account.deleted_at) return { send: false, reason: 'deleted' };
  if (!account.email_verified_at) return { send: false, reason: 'unverified' };
  if (account.marketing_unsubscribed_at) return { send: false, reason: 'unsubscribed' };
  if (account.paused_until) {
    const until = Date.parse(account.paused_until);
    if (!Number.isFinite(until) || until > nowMs) return { send: false, reason: 'paused' };
  }
  // A free tier with a live subscription is a member mid-way through a billing
  // change or a payment problem. Their own emails cover that; this one waits.
  if (account.stripe_subscription_id && !isUnstartedSubscriptionStatus(account.subscription_status)) {
    return { send: false, reason: 'has-subscription' };
  }

  const created = Date.parse(account.created_at);
  if (!Number.isFinite(created)) return { send: false, reason: 'bad-data' };
  if (nowMs - created < FREE_WEEKLY_MIN_AGE_DAYS * DAY_MS) return { send: false, reason: 'too-new' };

  // Already gets the levels every morning: a weekly copy adds nothing.
  if (levels === 'active') return { send: false, reason: 'gets-daily' };
  // Said no to the levels email specifically. That is the same content.
  if (levels === 'unsubscribed') return { send: false, reason: 'opted-out-of-levels' };

  const activity = activityMs(account);
  if (activity == null) return { send: false, reason: 'bad-data' };
  const idleMs = nowMs - activity;
  if (idleMs > FREE_WEEKLY_DORMANT_DAYS * DAY_MS) return { send: false, reason: 'dormant' };
  const cadence = idleMs <= FREE_WEEKLY_ACTIVE_DAYS * DAY_MS ? 'weekly' : 'monthly';

  if (account.free_weekly_sent_at) {
    const last = Date.parse(account.free_weekly_sent_at);
    // An unreadable stamp is treated as "just sent", the cautious reading:
    // the next successful send rewrites it.
    if (!Number.isFinite(last)) return { send: false, reason: 'sent-recently' };
    const gapDays = cadence === 'weekly' ? FREE_WEEKLY_WEEKLY_GAP_DAYS : FREE_WEEKLY_MONTHLY_GAP_DAYS;
    if (nowMs - last < gapDays * DAY_MS) return { send: false, reason: 'sent-recently' };
  }

  return { send: true, cadence, activityMs: activity };
}

/**
 * The order a capped run works through: anyone never sent this email first,
 * then whoever has waited longest, and within each the most recently active
 * first. Under the warm-up cap, the first runs therefore reach the people most
 * likely to want it, and a backlog rotates instead of starving the same
 * accounts every week.
 */
export function compareFreeWeekly(
  a: { account: Pick<FreeWeeklyAccount, 'free_weekly_sent_at' | 'id'>; activityMs: number },
  b: { account: Pick<FreeWeeklyAccount, 'free_weekly_sent_at' | 'id'>; activityMs: number },
): number {
  const sentA = a.account.free_weekly_sent_at ? Date.parse(a.account.free_weekly_sent_at) : -Infinity;
  const sentB = b.account.free_weekly_sent_at ? Date.parse(b.account.free_weekly_sent_at) : -Infinity;
  if (sentA !== sentB) return sentA < sentB ? -1 : 1;
  if (a.activityMs !== b.activityMs) return b.activityMs - a.activityMs;
  return a.account.id < b.account.id ? -1 : a.account.id > b.account.id ? 1 : 0;
}

/**
 * The closing paragraph this account gets.
 *
 *   'sale'      a sale is on and it is for them, by the site banner's own rule
 *   'trial'     never held a plan: the 7-day trial and money-back line
 *   'returning' held a plan before. Checkout gives no second trial
 *               (core/serverAuth.ts hasPriorPaid), so the email must not offer one.
 */
export type FreeWeeklyClosing = 'sale' | 'trial' | 'returning';

export function freeWeeklyClosing(account: FreeWeeklyAccount, saleOn: boolean): FreeWeeklyClosing {
  const heldBefore = account.paid_welcome_email_sent_at != null || account.subscription_lapsed === 1;
  if (
    saleOn &&
    showsSaleBanner({
      tier: account.tier,
      hasActiveSubscription:
        !!account.stripe_subscription_id && !isUnstartedSubscriptionStatus(account.subscription_status),
      hasHeldSubscription: heldBefore,
      campaignMember: normalizeCampaignCode(account.referred_by_code) !== null,
    })
  ) {
    return 'sale';
  }
  return heldBefore ? 'returning' : 'trial';
}

// ── When the run may send ───────────────────────────────────────────────────

/** Earliest and latest ET minute of the day the email may go out. */
export const FREE_WEEKLY_WINDOW_START_MIN = 10 * 60;
export const FREE_WEEKLY_WINDOW_END_MIN = 21 * 60;

/**
 * May the weekly email send right now?
 *
 * Only on a day the market is closed (the weekend, or a holiday), between
 * 10:00 and 21:00 ET. The timer fires Sunday evening with Persistent=false; this
 * is the second lock, so a replayed or mis-set timer cannot mail "the week
 * ahead" on a Tuesday afternoon. `isTradingDay` is passed in so this module
 * stays free of the holiday calendar's environment read.
 */
export function freeWeeklyWindowOk(
  et: { date: string; minutesOfDay: number },
  isTradingDay: (isoDate: string) => boolean,
): boolean {
  if (isTradingDay(et.date)) return false;
  return et.minutesOfDay >= FREE_WEEKLY_WINDOW_START_MIN && et.minutesOfDay <= FREE_WEEKLY_WINDOW_END_MIN;
}

// ── Preview until live ──────────────────────────────────────────────────────
// The timer always runs `make free-weekly AUTO=1`. Until FREE_WEEKLY_LIVE=1 is
// set in frontend/.env.local it mails ONE preview to the operator and nothing
// to accounts, the same arrangement as Today's Read (core/preopenRead.ts).
// Going live is that one line. A live run also needs MARKETING_POSTAL_ADDRESS:
// a recurring marketing email must carry a postal address (CAN-SPAM).

export type FreeWeeklyAutoPlan =
  | { mode: 'accounts' }
  | { mode: 'preview'; to: string }
  | { mode: 'none'; reason: string }
  /** Live was asked for but cannot be done lawfully. The run fails, so the unit's failure alert says why. */
  | { mode: 'blocked'; reason: string };

export function resolveFreeWeeklyPlan(env: Record<string, string | undefined>): FreeWeeklyAutoPlan {
  if ((env.FREE_WEEKLY_LIVE ?? '').trim() === '1') {
    if ((env.MARKETING_POSTAL_ADDRESS ?? '').trim()) return { mode: 'accounts' };
    return {
      mode: 'blocked',
      reason:
        'FREE_WEEKLY_LIVE=1 but MARKETING_POSTAL_ADDRESS is not set in frontend/.env.local. A recurring marketing email must carry a postal address, so nothing was sent.',
    };
  }
  const previewTo = [env.FREE_WEEKLY_PREVIEW_TO, env.CANCELLATION_ALERT_EMAIL, env.SIGNUP_ALARM_EMAIL, env.FOH_REMINDER_EMAIL]
    .map((v) => (v ?? '').trim())
    .find((v) => v.length > 0);
  if (previewTo) return { mode: 'preview', to: previewTo };
  return {
    mode: 'none',
    reason:
      'FREE_WEEKLY_LIVE is not 1 and no preview address is set (FREE_WEEKLY_PREVIEW_TO, CANCELLATION_ALERT_EMAIL, SIGNUP_ALARM_EMAIL or FOH_REMINDER_EMAIL).',
  };
}

/** FREE_WEEKLY_LIMIT, or the default. Anything not a positive integer is ignored. */
export function freeWeeklyLimit(raw: string | undefined): number {
  const n = Number((raw ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : FREE_WEEKLY_DEFAULT_LIMIT;
}
