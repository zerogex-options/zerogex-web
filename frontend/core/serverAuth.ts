import { randomBytes, scrypt, scryptSync, timingSafeEqual, createHash } from 'crypto';
import { promisify } from 'util';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, TierId, normalizeTier } from '@/core/auth';
import { classifyVerificationToken } from '@/core/emailVerificationToken';
import {
  MAX_LAYOUT_BYTES,
  MAX_LAYOUT_NAME_LENGTH,
  MAX_SAVED_LAYOUTS,
  normalizeLayoutName,
} from '@/core/savedBoards';
import {
  PALETTE_COOKIE,
  THEME_COOKIE,
  normalizePalette,
  normalizeTheme,
  type AccountAppearance,
} from '@/core/appearance';

// Appearance cookies outlive a session on purpose: they are a preference, and
// the point is that the look survives signing out and back in.
const APPEARANCE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
import { clientIpFromHeaders } from '@/core/clientIp';
import { getDb } from '@/core/db';
import { createFixedWindowLimiter, type RateLimitVerdict } from '@/core/rateLimit';
import { sendEmailVerification } from '@/core/mailer';
import { recordReferralSignup } from '@/core/referrals';
import { normalizeCampaignCode } from '@/core/campaigns';
import { sanitizeUtmSource } from '@/core/utils';
import { isAcceptedTermsVersionCurrent } from '@/core/legalTerms';
import { isUnstartedSubscriptionStatus } from '@/core/billingUser';
import { findOpenSale, saleOfferFrom, showsSaleBanner, type SaleOffer } from '@/core/sale';
import { accountOnMailbox, findAccountForSignIn, isGmailAddress, mailboxKey } from '@/core/mailboxKey';
import { DELETED_ACCOUNT_MESSAGE, isReturningOAuthSignIn, resolveOAuthAccount } from '@/core/oauthAccount';
import { normalizeEmail } from '@/core/emailAddress';

// First-party cookie that carries an inbound ?ref= code from the landing page
// through to account creation (incl. the OAuth round-trip).
export const REFERRAL_COOKIE_NAME = 'zgx_ref';
// Companion cookie carrying the first-touch acquisition source (utm_source),
// dropped by components/PageAnalytics on the landing page and read here to
// stamp users.signup_utm_source for the admin "Conversion by Source" funnel.
export const SOURCE_COOKIE_NAME = 'zgx_src';

export type AuthUser = {
  id: string;
  email: string;
  passwordHash?: string;
  tier: TierId;
  createdAt: string;
  updatedAt: string;
};

type SessionRecord = {
  id: string;
  userId: string;
  tokenHash: string;
  csrfSecret: string;
  createdAt: string;
  expiresAt: string;
  lastRotatedAt: string;
};

type SessionWithUser = {
  // Deliberately a sibling of `user` rather than a field on it: `user` is the
  // shape served to the browser by /api/auth/session, and when a member last
  // loaded a page is internal bookkeeping with no business being sent to them.
  lastSeenAt: string | null;
  user: {
    id: string;
    email: string;
    tier: TierId;
    hasActiveSubscription: boolean;
    // True when Stripe holds a customer record for this account — the actual
    // precondition for the billing portal, which outlives any one subscription.
    hasBillingAccount: boolean;
    // True when this account redeemed the founding offer (and still has the rate
    // to restore, even while lapsed). See core/foundingRestore.ts.
    foundingMember: boolean;
    // True iff this account has ever held a paid subscription (a stamped paid
    // welcome, or the lapsed flag set on churn). Checkout suppresses the 7-day
    // trial for these users, so the UI must not promise them a free trial.
    hasPriorPaid: boolean;
    // The sale that is on (which one, its percentage, when it ends), while a
    // sale is on and this member is someone it's for (core/sale.ts
    // showsSaleBanner); null otherwise. Decided here, per request, rather than
    // in the page, so a statically rendered page can't show a sale that has
    // ended. Drives the site-wide sale bar (components/SaleBar.tsx).
    sale: SaleOffer | null;
    emailVerified: boolean;
    disclaimerAcknowledgedAt: string | null;
    disclaimerVersionAcknowledged: string | null;
    foundingEligible: boolean;
    foundingLockinDismissedAt: string | null;
    // ISO timestamp the one-time "Welcome to Pro" onboarding modal was shown/
    // dismissed. NULL = the member has never seen it, so a new Pro subscriber
    // is greeted once on their first landing back from Stripe checkout.
    proWelcomeSeenAt: string | null;
    // The same for the Basic version of that welcome (core/proWelcome.ts).
    basicWelcomeSeenAt: string | null;
    // When this account first held a paid subscription
    // (users.paid_welcome_email_sent_at). NULL = never subscribed. Drives the
    // first-two-weeks onboarding defaults in core/newMember.ts.
    memberSince: string | null;
    // Affirmative acceptance of the Terms of Service and Privacy Policy.
    // Served to the browser because it is the gate ClientLayout enforces: a
    // session whose recorded version isn't the current one is shown the
    // acceptance modal before it can use the app. NULL means no acceptance
    // has ever been recorded for this account (a pre-cutover signup, or an
    // OAuth signup from before the gate existed) — absent, never falsified.
    termsAcceptedAt: string | null;
    termsVersionAccepted: string | null;
  };
  session: SessionRecord;
};

function readPositiveInt(name: string, fallback: number) {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Tier a brand-new self-signup account is created with.
 *
 * Server-side and operator-controlled via SELF_SIGNUP_DEFAULT_TIER. This is
 * NOT the old vulnerability (that let the *client* pick its own tier, incl.
 * `pro`): the value here is chosen by the deployment, not the request.
 *
 * Allowed values are `public` (default) and `basic` only. `basic` is the
 * intended setting for the pre-Stripe free-beta phase — every signup gets
 * Basic without a payment. Once Stripe is live, unset it (or set `public`)
 * and the Stripe webhook becomes the sole path to a paid tier. `pro`/`admin`
 * are deliberately NOT grantable through self-signup even by config; clamp
 * anything else to `public`.
 */
export function selfSignupTier(): TierId {
  const configured = normalizeTier(process.env.SELF_SIGNUP_DEFAULT_TIER);
  return configured === 'basic' ? 'basic' : 'public';
}

// Shown on /register when the address can never receive mail
// (core/emailAddress.ts): almost always a typo, like a dot right before the @.
const INVALID_EMAIL_MESSAGE = 'That email address is not valid. Please check it for a typo.';

// Shown on /register when the address is another spelling of a Gmail inbox
// that already has an account (see registerUser). Names neither the other
// spelling nor the account, the same as the exact-address refusal.
const SAME_INBOX_REGISTERED_MESSAGE =
  'This Gmail inbox already has an account under another spelling of the address ' +
  '(Gmail ignores dots and anything after a +). Sign in instead, or reset your password.';

const SESSION_TTL_SECONDS = readPositiveInt('AUTH_SESSION_TTL_SECONDS', 60 * 60 * 24 * 14);
const SESSION_ROTATE_AFTER_SECONDS = readPositiveInt('AUTH_SESSION_ROTATE_AFTER_SECONDS', 60 * 60 * 24);
// How stale users.last_seen_at may get before an authenticated request rewrites
// it. 15 minutes is far finer than the day-level resolution anything reads it
// at, while keeping the write off the vast majority of requests.
const LAST_SEEN_THROTTLE_SECONDS = readPositiveInt('AUTH_LAST_SEEN_THROTTLE_SECONDS', 60 * 15);
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
// Failed sign-ins per address per window. Successful ones are not counted, so
// a shared office or carrier address is never locked out by members who type
// their password right, and there is nothing a successful sign-in has to reset.
const LOGIN_MAX_ATTEMPTS = 5;
// Failed sign-ins per ACCOUNT per window, whatever address they come from. A
// guesser rotating addresses, or one who used to reset the per-address count
// by signing in to an account of their own, still gets this many tries at any
// one member's password. Higher than the per-address cap so a member who
// mistypes a few times is not the one locked out.
const LOGIN_ACCOUNT_MAX_FAILURES = 10;
const PASSWORD_RESET_TTL_SECONDS = readPositiveInt('AUTH_PASSWORD_RESET_TTL_SECONDS', 30 * 60);
const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000;
const PASSWORD_RESET_MAX_REQUESTS = 5;
const PASSWORD_MIN_LENGTH = 12;
const EMAIL_VERIFICATION_TTL_SECONDS = readPositiveInt('AUTH_EMAIL_VERIFICATION_TTL_SECONDS', 24 * 60 * 60);
const EMAIL_VERIFICATION_WINDOW_MS = 60 * 60 * 1000;
const EMAIL_VERIFICATION_MAX_REQUESTS = 3;
// Signup attempts cover BOTH /api/auth/register and the OAuth callbacks. One
// hour / 5 attempts mirrors the password-reset limiter and is permissive
// enough that a real user retrying after a typo / OAuth bounce won't hit it,
// but tight enough that a scripted spray gets stopped after the fifth row.
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const SIGNUP_MAX_ATTEMPTS = 5;
const BOOTSTRAP_ADMIN_FLAG = 'ZGEX_BOOTSTRAP_ADMIN_DONE';

// Each of these was a bare module-level Map that was never pruned: one entry
// per distinct key, accumulated for the life of the PM2 process, on endpoints
// that are public and unauthenticated. createFixedWindowLimiter keeps the same
// fixed-window semantics — a rejected attempt never extends resetAt, so a
// blocked caller always has a time at which they recover — and additionally
// prunes expired entries and evicts under a key ceiling, so the store is
// bounded no matter what arrives. See core/rateLimit.ts.
const loginLimiter = createFixedWindowLimiter({
  windowMs: LOGIN_WINDOW_MS,
  max: LOGIN_MAX_ATTEMPTS,
});
const loginAccountLimiter = createFixedWindowLimiter({
  windowMs: LOGIN_WINDOW_MS,
  max: LOGIN_ACCOUNT_MAX_FAILURES,
});
const passwordResetLimiter = createFixedWindowLimiter({
  windowMs: PASSWORD_RESET_WINDOW_MS,
  max: PASSWORD_RESET_MAX_REQUESTS,
});
// Keyed by userId, not IP: the verify-email/start endpoint is session-gated, so
// the natural unit of abuse is the account itself (3 resends/hour). An IP-keyed
// limit would let a shared NAT lock every user behind it out of resending.
const emailVerificationLimiter = createFixedWindowLimiter({
  windowMs: EMAIL_VERIFICATION_WINDOW_MS,
  max: EMAIL_VERIFICATION_MAX_REQUESTS,
});
const signupLimiter = createFixedWindowLimiter({
  windowMs: SIGNUP_WINDOW_MS,
  max: SIGNUP_MAX_ATTEMPTS,
});

/**
 * Adapt to the shape these four have always returned.
 *
 * Kept byte-identical on purpose: three route handlers outside this module
 * read `.allowed` and `.retryAfterSeconds`, and widening the type would turn
 * a contained refactor into a change across the auth surface for no gain.
 *
 * One behavioural difference, and it is a fix: the old arithmetic could yield
 * `retryAfterSeconds: 0` when now and resetAt landed on the same millisecond,
 * which a client reads as "retry immediately" and turns a rate limit into a
 * hot loop. The limiter floors it at one second.
 */
function toLegacyVerdict(verdict: RateLimitVerdict): { allowed: boolean; retryAfterSeconds: number } {
  return verdict.allowed
    ? { allowed: true, retryAfterSeconds: 0 }
    : { allowed: false, retryAfterSeconds: verdict.retryAfterSeconds };
}

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix: string) {
  return `${prefix}_${randomBytes(12).toString('hex')}`;
}

function sha256(input: string) {
  return createHash('sha256').update(input).digest('hex');
}

function hashPassword(password: string, salt = randomBytes(16).toString('hex')) {
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

const scryptAsync = promisify(scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>;

// A hash of a random password, checked when the typed address has no password
// account, so a wrong guess costs the same time whether or not the account
// exists and the response time does not say which addresses are members.
const DECOY_PASSWORD_HASH = hashPassword(randomBytes(16).toString('hex'));

// Asynchronous on purpose: scryptSync held the single Next process for ~40 ms
// per sign-in attempt, so a stream of wrong passwords stalled every page.
async function verifyPassword(password: string, encodedHash?: string): Promise<boolean> {
  if (!encodedHash) return false;
  const [algorithm, salt, hash] = encodedHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !hash) return false;
  const derived = await scryptAsync(password, salt, 64);
  const stored = Buffer.from(hash, 'hex');
  return stored.length === derived.length && timingSafeEqual(stored, derived);
}

// From X-Real-IP, which nginx sets and the visitor cannot: see core/clientIp.ts
// for why the first X-Forwarded-For entry must never be trusted.
export function getClientIp(request: NextRequest) {
  return clientIpFromHeaders(request.headers) ?? 'unknown';
}

function rowToUser(row: Record<string, unknown>): AuthUser {
  return {
    id: row.id as string,
    email: row.email as string,
    passwordHash: (row.password_hash as string | null) ?? undefined,
    tier: normalizeTier(row.tier as string),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function ensureBootstrapAdmin() {
  if (process.env[BOOTSTRAP_ADMIN_FLAG] === '1') return;

  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!email || !password) {
    process.env[BOOTSTRAP_ADMIN_FLAG] = '1';
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
  if (!existing) {
    const now = nowIso();
    db.prepare(
      `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at, mailbox_key)
       VALUES (?, ?, ?, 'admin', ?, ?, ?)`
    ).run(createId('user'), email, hashPassword(password), now, now, mailboxKey(email));
  }

  process.env[BOOTSTRAP_ADMIN_FLAG] = '1';
}

function getUserByEmail(email: string) {
  ensureBootstrapAdmin();
  const db = getDb();
  // `deleted_at IS NULL` locks soft-deleted accounts out of every path that
  // resolves a user by email — local login, password reset, OAuth email
  // adoption. A deleted account is treated as if it doesn't exist.
  const row = db
    .prepare('SELECT * FROM users WHERE email = ? AND deleted_at IS NULL')
    .get(email) as Record<string, unknown> | undefined;
  return row ? rowToUser(row) : null;
}

// The account a TYPED address signs in to, for password login and password
// reset: the account with exactly this address, else the one live account on
// another spelling of the same Gmail inbox (core/mailboxKey.ts). Neither grants
// anything on the match alone; see findAccountForSignIn. Everything else that
// resolves a user by email (registration's duplicate check, admin tier
// changes) stays exact on purpose.
function getUserForSignIn(email: string): { user: AuthUser; via: 'email' | 'mailbox' } | null {
  ensureBootstrapAdmin();
  const match = findAccountForSignIn(getDb(), email);
  return match ? { user: rowToUser(match.row), via: match.via } : null;
}

// Appended to an audit message when the account was found under another
// spelling of the address the member used, so a support lookup by either
// spelling makes sense of the row.
function otherSpellingNote(used: string, via: 'email' | 'mailbox'): string {
  return via === 'mailbox' ? ` (as ${used}, another spelling of this Gmail address)` : '';
}

// The sale that is on, if any. Env is read directly (the same keys as
// core/stripe.ts getOpenSale, through the same findOpenSale) so this module,
// which the request proxy loads, doesn't pull in the Stripe client.
function openSaleOffer(): SaleOffer | null {
  return saleOfferFrom(findOpenSale((key) => process.env[key], Date.now()));
}

// The sale, for a signed-in member the site-wide banner is for, while it is
// on; null otherwise.
function saleOfferForMember(member: Parameters<typeof showsSaleBanner>[0]): SaleOffer | null {
  return showsSaleBanner(member) ? openSaleOffer() : null;
}

// The sale, for a visitor who isn't signed in, while it is on: anyone checkout
// would sell it to once they sign up, which is everyone but a visitor who
// arrived through a campaign link (the zgx_ref cookie holds a campaign code,
// core/campaigns.ts). Signing up attaches that code to the account, and the
// campaign rate stands instead of the sale. A visitor who already has an
// account and isn't signed in sees it too; checkout, which knows the account,
// still refuses a member who has held a plan. /api/auth/session sends it.
export function saleOfferForVisitor(referralCookie: string | null | undefined): SaleOffer | null {
  if (normalizeCampaignCode(referralCookie ?? null) !== null) return null;
  return openSaleOffer();
}

function getSessionByToken(token: string): SessionWithUser | null {
  ensureBootstrapAdmin();
  const db = getDb();
  const tokenHash = sha256(token);

  const row = db
    .prepare(
      `SELECT s.id as session_id, s.user_id, s.token_hash, s.csrf_secret, s.created_at as session_created_at,
              s.expires_at, s.last_rotated_at,
              u.id as user_id2, u.email, u.tier, u.stripe_subscription_id,
              u.subscription_status, u.stripe_customer_id, u.founding_member_started_at,
              u.email_verified_at, u.paid_welcome_email_sent_at, u.subscription_lapsed,
              u.referred_by_code,
              u.disclaimer_acknowledged_at, u.disclaimer_version_acknowledged,
              u.founding_eligible, u.founding_lockin_dismissed_at, u.pro_welcome_seen_at,
              u.basic_welcome_seen_at,
              u.terms_accepted_at, u.terms_version_accepted,
              u.last_seen_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND u.deleted_at IS NULL`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    lastSeenAt: (row.last_seen_at as string | null) ?? null,
    user: {
      id: row.user_id2 as string,
      email: row.email as string,
      tier: normalizeTier(row.tier as string),
      // Source of truth for "has a paid sub right now" is the Stripe sub id —
      // not the tier alone. A grandfathered user (tier=basic|pro without a
      // Stripe sub) returns false here so the client knows to route to
      // checkout, not the portal (which would 400 on missing stripe_customer_id).
      // Nor does a subscription whose first payment never went through: it
      // sent the member to the portal, which cannot finish that payment, when
      // what they need is a fresh checkout (see isUnstartedSubscriptionStatus).
      hasActiveSubscription:
        !!row.stripe_subscription_id &&
        !isUnstartedSubscriptionStatus(row.subscription_status as string | null),
      // Whether Stripe holds a customer record for this account, which is the
      // real precondition for opening the billing portal (/api/billing/portal
      // needs only stripe_customer_id). Deliberately separate from
      // hasActiveSubscription: a member whose subscription was deleted after its
      // dunning retries ran out keeps their customer record, and gating the
      // portal on the SUBSCRIPTION hid the "update payment method" button from
      // exactly the cohort that needed it — they saw a disabled control and
      // reasonably concluded they had been locked out of their account.
      hasBillingAccount: !!row.stripe_customer_id,
      // Whether this account ever redeemed the founding offer. Survives a lapse
      // (the webhook COALESCEs the column), so the account page can reassure a
      // churned founder that their rate is preserved before they resubscribe.
      // Mirrors the server-side entitlement in core/foundingRestore.ts — the UI
      // only reflects it; checkout re-derives it and remains the authority.
      foundingMember: !!row.founding_member_started_at,
      // Ever-paid: a stamped paid welcome, or the churn flag. Drives the
      // pricing UI's "trial vs resubscribe" copy so returning members aren't
      // promised a free trial that checkout will suppress.
      hasPriorPaid:
        row.paid_welcome_email_sent_at != null ||
        (row.subscription_lapsed as number | null) === 1,
      sale: saleOfferForMember({
        tier: normalizeTier(row.tier as string),
        hasActiveSubscription:
          !!row.stripe_subscription_id &&
          !isUnstartedSubscriptionStatus(row.subscription_status as string | null),
        hasHeldSubscription:
          row.paid_welcome_email_sent_at != null || (row.subscription_lapsed as number | null) === 1,
        campaignMember: normalizeCampaignCode((row.referred_by_code as string | null) ?? null) !== null,
      }),
      // Mirrors the same shape: source of truth is the column, not the tier.
      // Gated on /api/billing/checkout so unverified users can't subscribe;
      // surfaced in the session so the pricing UI can prompt for resend.
      emailVerified: !!row.email_verified_at,
      disclaimerAcknowledgedAt: (row.disclaimer_acknowledged_at as string | null) ?? null,
      disclaimerVersionAcknowledged: (row.disclaimer_version_acknowledged as string | null) ?? null,
      termsAcceptedAt: (row.terms_accepted_at as string | null) ?? null,
      termsVersionAccepted: (row.terms_version_accepted as string | null) ?? null,
      foundingEligible: !!row.founding_eligible,
      foundingLockinDismissedAt: (row.founding_lockin_dismissed_at as string | null) ?? null,
      proWelcomeSeenAt: (row.pro_welcome_seen_at as string | null) ?? null,
      basicWelcomeSeenAt: (row.basic_welcome_seen_at as string | null) ?? null,
      memberSince: (row.paid_welcome_email_sent_at as string | null) ?? null,
    },
    session: {
      id: row.session_id as string,
      userId: row.user_id as string,
      tokenHash: row.token_hash as string,
      csrfSecret: row.csrf_secret as string,
      createdAt: row.session_created_at as string,
      expiresAt: row.expires_at as string,
      lastRotatedAt: row.last_rotated_at as string,
    },
  };
}

function createSessionForUser(user: AuthUser) {
  const db = getDb();
  const token = randomBytes(32).toString('hex');
  const csrfSecret = randomBytes(24).toString('hex');
  const now = nowIso();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  // Sessions are additive: signing in somewhere new does NOT end the sessions
  // already open elsewhere.
  //
  // This used to `DELETE FROM sessions WHERE user_id = ?` first, making one
  // live session per account across every browser, tab and device. Nothing
  // told the member, so the evicted surface just stopped being signed in the
  // next time they touched it — indistinguishable, from their side, from the
  // app randomly logging them out. Onboarding is where it bit hardest, because
  // that is when a member has the most surfaces open at once: the signup tab,
  // the Stripe return, and whatever the verification and welcome emails opened.
  // Sign in on one and the others are dead; sign in again on those and you kill
  // the first. Support reports of this read as "my login isn't preserved when I
  // move between pages", and the audit log shows the shape clearly — repeated
  // login_success with no logout between them.
  //
  // Revocation is still explicit and still total where it should be: a password
  // reset (below) and an account deletion both clear every row, which is the
  // behavior that actually matters after a credential compromise. What is gone
  // is the silent eviction on ordinary sign-in.
  //
  // Prune this user's EXPIRED rows on the way past. Without the wholesale
  // delete, rows would otherwise accumulate one per sign-in forever: the only
  // other cleanup is in getSessionFromRequest, which can only ever reach the
  // single session presenting itself, never the abandoned ones. Scoped to this
  // user and to rows already past their TTL, so it is a small, bounded write
  // that removes nothing anybody could still be using.
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').run(user.id, now);
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, csrf_secret, created_at, expires_at, last_rotated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(createId('session'), user.id, sha256(token), csrfSecret, now, expiresAt, now);

  const ackRow = db
    .prepare(
      `SELECT disclaimer_acknowledged_at, disclaimer_version_acknowledged,
              stripe_subscription_id, subscription_status, email_verified_at,
              founding_eligible, founding_lockin_dismissed_at, pro_welcome_seen_at,
              basic_welcome_seen_at, paid_welcome_email_sent_at,
              terms_accepted_at, terms_version_accepted
       FROM users WHERE id = ?`
    )
    .get(user.id) as
    | {
        disclaimer_acknowledged_at: string | null;
        disclaimer_version_acknowledged: string | null;
        stripe_subscription_id: string | null;
        subscription_status: string | null;
        email_verified_at: string | null;
        founding_eligible: number | null;
        founding_lockin_dismissed_at: string | null;
        pro_welcome_seen_at: string | null;
        basic_welcome_seen_at: string | null;
        paid_welcome_email_sent_at: string | null;
        terms_accepted_at: string | null;
        terms_version_accepted: string | null;
      }
    | undefined;

  return {
    token,
    csrfToken: csrfSecret,
    expiresAt,
    user: {
      id: user.id,
      email: user.email,
      tier: user.tier,
      hasActiveSubscription:
        !!ackRow?.stripe_subscription_id && !isUnstartedSubscriptionStatus(ackRow.subscription_status),
      emailVerified: !!ackRow?.email_verified_at,
      disclaimerAcknowledgedAt: ackRow?.disclaimer_acknowledged_at ?? null,
      disclaimerVersionAcknowledged: ackRow?.disclaimer_version_acknowledged ?? null,
      foundingEligible: !!ackRow?.founding_eligible,
      foundingLockinDismissedAt: ackRow?.founding_lockin_dismissed_at ?? null,
      proWelcomeSeenAt: ackRow?.pro_welcome_seen_at ?? null,
      basicWelcomeSeenAt: ackRow?.basic_welcome_seen_at ?? null,
      memberSince: ackRow?.paid_welcome_email_sent_at ?? null,
      termsAcceptedAt: ackRow?.terms_accepted_at ?? null,
      termsVersionAccepted: ackRow?.terms_version_accepted ?? null,
    },
  };
}

export function appendAuditEvent(input: {
  type: string;
  userId?: string;
  actorUserId?: string;
  email?: string;
  ip?: string;
  message: string;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(createId('audit'), input.type, input.userId ?? null, input.actorUserId ?? null, input.email ?? null, input.ip ?? null, input.message, nowIso());
}

export function enforceSignupRateLimit(ip: string) {
  return toLegacyVerdict(signupLimiter.check(ip));
}

// The sign-in throttle, checked before the password: refuses when either the
// address or the account has used up its failed attempts for the window.
// Neither count moves here; recordLoginFailure does that once a password turns
// out wrong. The account key folds Gmail spellings together, as sign-in does.
function loginThrottleVerdict(ip: string, typedEmail: string) {
  const byAddress = loginLimiter.peek(ip);
  if (!byAddress.allowed) return toLegacyVerdict(byAddress);
  return toLegacyVerdict(loginAccountLimiter.peek(mailboxKey(typedEmail)));
}

function recordLoginFailure(ip: string, typedEmail: string) {
  loginLimiter.check(ip);
  loginAccountLimiter.check(mailboxKey(typedEmail));
}

// A successful sign-in forgets that account's failures, so a member who
// mistyped a few times is not left near the per-account cap. The per-address
// count is deliberately left alone: clearing it on ANY success let someone
// guess four times at a member's password, sign in to an account of their own,
// and start over, without end.
function clearLoginFailuresForAccount(typedEmail: string) {
  loginAccountLimiter.clear(mailboxKey(typedEmail));
}

function issueSessionCookie(response: NextResponse, token: string, maxAgeSeconds = SESSION_TTL_SECONDS) {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export function issueCsrfCookie(response: NextResponse, token: string) {
  response.cookies.set({
    name: CSRF_COOKIE_NAME,
    value: token,
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    // The CSRF token IS the per-session csrfSecret, so its natural
    // lifetime is the session's. A fixed 1h maxAge expired the cookie
    // while the 14-day session lived on, after which validateCsrf()
    // failed and every state-changing call (checkout, billing portal,
    // role change, logout) 403'd until /api/auth/session was polled to
    // re-issue it.
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function validateCsrf(request: NextRequest) {
  const csrfCookie = request.cookies.get(CSRF_COOKIE_NAME)?.value;
  const csrfHeader = request.headers.get('x-csrf-token');
  if (!csrfCookie || !csrfHeader) return false;

  const left = Buffer.from(csrfCookie);
  const right = Buffer.from(csrfHeader);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Campaign attribution (e.g. the business-card QR's ?ref=TARGET). A campaign
// code is a marketing code, not a referrer, so recordReferralSignup drops it —
// stamp it onto referred_by_code directly for reporting. Best-effort and
// idempotent: only stamps when the row isn't already attributed, so a genuine
// referral link always wins, and a bad/absent code is a silent no-op.
function attributeCampaignSignup(userId: string, code: string | null | undefined): void {
  const campaign = normalizeCampaignCode(code);
  if (!campaign) return;
  try {
    getDb()
      .prepare(
        `UPDATE users SET referred_by_code = ?, updated_at = ?
         WHERE id = ? AND referred_by_code IS NULL`,
      )
      .run(campaign, nowIso(), userId);
  } catch (err) {
    console.error('[register] campaign attribution failed:', err);
  }
}

export async function registerUser(
  request: NextRequest,
  email: string,
  password: string,
  // The terms version the member affirmatively accepted at signup. Required:
  // no path creates an account without a recorded acceptance. Enforced here
  // rather than only in the route so a future caller can't quietly skip it —
  // an account with a NULL acceptance is indistinguishable from a pre-cutover
  // one, and that ambiguity is exactly what makes the record worthless as
  // evidence later.
  acceptedTermsVersion: string,
  tier: TierId = 'public',
  referralCode?: string | null,
  signupSource?: string | null,
) {
  if (!isAcceptedTermsVersionCurrent(acceptedTermsVersion)) {
    throw new Error('You must accept the Terms of Service and Privacy Policy to create an account.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  // An address no mail server will take ("name.@gmail.com", "name@gmailcom")
  // makes an account that can never be verified, and on Gmail the typo also
  // holds the inbox: registering again with the right spelling is refused as
  // the same inbox (core/mailboxKey.ts). Refused here instead, while the person
  // is still on the form to fix it. The browser's type="email" check lets both
  // of those through.
  if (!normalizeEmail(normalizedEmail)) throw new Error(INVALID_EMAIL_MESSAGE);
  if (getUserByEmail(normalizedEmail)) throw new Error('Email already registered');

  const db = getDb();
  // getUserByEmail hides soft-deleted rows, but the email stays UNIQUE in the
  // table — guard the "re-register into a deleted account" case with a clear
  // message instead of letting the INSERT below trip the UNIQUE constraint.
  const deletedExisting = db
    .prepare('SELECT id FROM users WHERE email = ? AND deleted_at IS NOT NULL')
    .get(normalizedEmail) as { id: string } | undefined;
  if (deletedExisting) {
    throw new Error(DELETED_ACCOUNT_MESSAGE);
  }

  // One inbox, one account. Gmail delivers first.last@, firstlast@ and
  // firstlast+tag@ to the same inbox (core/mailboxKey.ts), so a new account on
  // another spelling of an inbox that already has one would be the same person
  // twice: the next Google sign-in would find two accounts and could pick
  // neither, and a +tag would be a fresh free trial on demand. Refused the way
  // the exact address is. A deleted account on the inbox refuses too, as the
  // exact address does, or deleting an account and re-registering a spelling
  // of it would be the same trial loop. Sign-in and password reset accept the
  // other spelling (getUserForSignIn), so "sign in instead" works as written.
  // (For any other domain the key is the lower-cased address, so this only
  // catches an older row stored with capitals, which the exact check misses.)
  const sameInbox = accountOnMailbox(db, normalizedEmail);
  if (sameInbox === 'live') {
    throw new Error(isGmailAddress(normalizedEmail) ? SAME_INBOX_REGISTERED_MESSAGE : 'Email already registered');
  }
  if (sameInbox === 'deleted') throw new Error(DELETED_ACCOUNT_MESSAGE);

  // Bound here rather than read back off `user` below. AuthUser.passwordHash is
  // OPTIONAL — an OAuth account has none — so reading it back widens to
  // `string | undefined`, and node:sqlite THROWS on an undefined parameter
  // rather than binding NULL. On this path it is always a real hash; keeping the
  // local is how that stays true to the compiler as well as at runtime.
  const passwordHash = hashPassword(password);
  const user: AuthUser = {
    id: createId('user'),
    email: normalizedEmail,
    passwordHash,
    tier: normalizeTier(tier),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  // terms_accepted_at shares createdAt rather than taking its own clock read:
  // the acceptance and the account creation are the same act, and a record
  // that says so exactly is easier to stand behind than one off by a few ms.
  db.prepare(
    `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at, signup_utm_source,
                        terms_accepted_at, terms_version_accepted, mailbox_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    user.id,
    user.email,
    passwordHash,
    user.tier,
    user.createdAt,
    user.updatedAt,
    sanitizeUtmSource(signupSource),
    user.createdAt,
    acceptedTermsVersion,
    mailboxKey(user.email),
  );

  // Best-effort referral attribution — an invalid/absent code just leaves the
  // signup organic and must never block account creation.
  if (referralCode) {
    try {
      recordReferralSignup(user.id, referralCode);
    } catch (err) {
      console.error('[register] referral attribution failed:', err);
    }
    attributeCampaignSignup(user.id, referralCode);
  }

  appendAuditEvent({
    type: 'register',
    userId: user.id,
    email: user.email,
    ip: getClientIp(request),
    // Version in the message as well as the column: the audit row already
    // carries the timestamp and IP of the act, so this one line is a complete,
    // quotable answer to "what did the customer agree to, and when".
    message: `User registered; accepted Terms of Service and Privacy Policy (effective ${acceptedTermsVersion})`,
  });

  return { id: user.id, email: user.email, tier: user.tier };
}

// Register + immediately issue a session so the user is logged in without a
// second round-trip through /login. Bypasses createSessionForUserCredentials'
// login rate limit and password re-verification — we just hashed the
// password ourselves in registerUser, so re-verifying is pointless.
export async function registerAndStartSession(
  request: NextRequest,
  email: string,
  password: string,
  acceptedTermsVersion: string,
  tier: TierId = 'public',
  referralCode?: string | null,
  signupSource?: string | null,
) {
  await registerUser(request, email, password, acceptedTermsVersion, tier, referralCode, signupSource);
  const fullUser = getUserByEmail(email.trim().toLowerCase());
  if (!fullUser) throw new Error('Registration succeeded but user lookup failed');

  // Fire the verification email but don't let a mailer failure unwind the
  // signup — the account already exists and the session below auto-logs them
  // in. The pricing-page banner has a Resend button for retrying. We DO
  // surface the failure to the caller (POST /api/auth/register) so the
  // register client can warn the user instead of silently leaving them
  // wondering why no email arrived.
  let emailVerificationSent = true;
  try {
    await issueEmailVerification(request, fullUser.id, fullUser.email);
  } catch (err) {
    console.error('[register] failed to issue verification email:', err);
    emailVerificationSent = false;
  }

  const session = createSessionForUser(fullUser);
  return { ...session, emailVerificationSent };
}

export async function createSessionForUserCredentials(request: NextRequest, email: string, password: string) {
  const ip = getClientIp(request);
  const typedEmail = email.trim().toLowerCase();
  const limit = loginThrottleVerdict(ip, typedEmail);
  if (!limit.allowed) throw new Error(`Too many login attempts. Retry in ${limit.retryAfterSeconds}s.`);

  const match = getUserForSignIn(typedEmail);
  const passwordOk = match?.user.passwordHash
    ? await verifyPassword(password, match.user.passwordHash)
    : // No password account: spend the same time anyway (see DECOY_PASSWORD_HASH).
      (await verifyPassword(password, DECOY_PASSWORD_HASH)) && false;
  if (!match || !passwordOk) {
    recordLoginFailure(ip, typedEmail);
    appendAuditEvent({ type: 'login_failure', email: typedEmail, ip, message: 'Failed login attempt' });
    throw new Error('Invalid credentials');
  }

  const { user, via } = match;
  clearLoginFailuresForAccount(typedEmail);
  const session = createSessionForUser(user);
  appendAuditEvent({
    type: 'login_success',
    userId: user.id,
    email: user.email,
    ip,
    message: `Login successful${otherSpellingNote(typedEmail, via)}`,
  });
  return session;
}

function enforcePasswordResetRateLimit(ip: string) {
  return toLegacyVerdict(passwordResetLimiter.check(ip));
}

export type PasswordResetRequest =
  | { status: 'issued'; token: string; userId: string; email: string; expiresAt: string }
  | { status: 'no_local_password' }
  | { status: 'no_user' };

export async function requestPasswordReset(request: NextRequest, email: string): Promise<PasswordResetRequest> {
  const ip = getClientIp(request);
  const limit = enforcePasswordResetRateLimit(ip);
  if (!limit.allowed) {
    throw new Error(`Too many password reset requests. Retry in ${limit.retryAfterSeconds}s.`);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const match = getUserForSignIn(normalizedEmail);

  if (!match) {
    appendAuditEvent({
      type: 'password_reset_request',
      email: normalizedEmail,
      ip,
      message: 'Password reset requested for unknown email',
    });
    return { status: 'no_user' };
  }

  // The link goes to the address on the account (result.email below), not the
  // one typed. For another spelling of a Gmail address that is the same inbox.
  const { user, via } = match;
  if (!user.passwordHash) {
    appendAuditEvent({
      type: 'password_reset_request',
      userId: user.id,
      email: user.email,
      ip,
      message: `Password reset requested for OAuth-only account; no email sent${otherSpellingNote(normalizedEmail, via)}`,
    });
    return { status: 'no_local_password' };
  }

  const db = getDb();
  const token = randomBytes(32).toString('hex');
  const tokenHash = sha256(token);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_SECONDS * 1000).toISOString();

  db.prepare(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, created_at, expires_at, used_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(createId('preset'), user.id, tokenHash, now, expiresAt);

  appendAuditEvent({
    type: 'password_reset_request',
    userId: user.id,
    email: user.email,
    ip,
    message: `Password reset link issued${otherSpellingNote(normalizedEmail, via)}`,
  });

  return { status: 'issued', token, userId: user.id, email: user.email, expiresAt };
}

export async function setInitialLocalPassword(request: NextRequest, userId: string, newPassword: string) {
  if (!newPassword || newPassword.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }

  const db = getDb();
  const row = db
    .prepare('SELECT id, email, password_hash FROM users WHERE id = ?')
    .get(userId) as { id: string; email: string; password_hash: string | null } | undefined;

  if (!row) throw new Error('User not found');
  if (row.password_hash) {
    throw new Error('A password is already set on this account. Use the password reset flow to change it.');
  }

  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, nowIso(), row.id);

  appendAuditEvent({
    type: 'password_set',
    userId: row.id,
    email: row.email,
    ip: getClientIp(request),
    message: 'Local password set for OAuth-only account',
  });

  return { email: row.email };
}

export async function resetPasswordWithToken(request: NextRequest, token: string, newPassword: string) {
  if (!token || typeof token !== 'string') {
    throw new Error('Reset token is required');
  }
  if (!newPassword || newPassword.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }

  const ip = getClientIp(request);
  const db = getDb();
  const tokenHash = sha256(token);

  const row = db
    .prepare(
      `SELECT t.id as token_id, t.user_id, t.expires_at, t.used_at,
              u.id as uid, u.email, u.password_hash
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as
    | { token_id: string; user_id: string; expires_at: string; used_at: string | null; uid: string; email: string; password_hash: string | null }
    | undefined;

  if (!row) {
    appendAuditEvent({ type: 'password_reset_failure', ip, message: 'Reset attempted with unknown token' });
    throw new Error('This reset link is invalid or has expired.');
  }
  if (row.used_at) {
    appendAuditEvent({
      type: 'password_reset_failure',
      userId: row.user_id,
      email: row.email,
      ip,
      message: 'Reset attempted with already-used token',
    });
    throw new Error('This reset link has already been used.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    appendAuditEvent({
      type: 'password_reset_failure',
      userId: row.user_id,
      email: row.email,
      ip,
      message: 'Reset attempted with expired token',
    });
    throw new Error('This reset link is invalid or has expired.');
  }
  if (!row.password_hash) {
    appendAuditEvent({
      type: 'password_reset_failure',
      userId: row.user_id,
      email: row.email,
      ip,
      message: 'Reset attempted on OAuth-only account',
    });
    throw new Error('This account does not use a password.');
  }

  const newHash = hashPassword(newPassword);
  const now = nowIso();

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, row.user_id);
    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, row.token_id);
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND id != ?').run(row.user_id, row.token_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  appendAuditEvent({
    type: 'password_reset_success',
    userId: row.user_id,
    email: row.email,
    ip,
    message: 'Password reset completed; existing sessions revoked',
  });

  return { email: row.email };
}

function enforceEmailVerificationRateLimit(userId: string) {
  return toLegacyVerdict(emailVerificationLimiter.check(userId));
}

export function isEmailVerified(userId: string): boolean {
  const row = getDb()
    .prepare('SELECT email_verified_at FROM users WHERE id = ?')
    .get(userId) as { email_verified_at: string | null } | undefined;
  return !!row?.email_verified_at;
}

export async function issueEmailVerification(request: NextRequest, userId: string, email: string) {
  const limit = enforceEmailVerificationRateLimit(userId);
  if (!limit.allowed) {
    throw new Error(`Too many verification emails. Retry in ${limit.retryAfterSeconds}s.`);
  }

  const db = getDb();
  // base64url so the token survives going into a URL query param without
  // additional escaping. 32 raw bytes ≈ 43 chars after encoding.
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_SECONDS * 1000).toISOString();

  db.prepare(
    `INSERT INTO email_verifications (id, user_id, token_hash, created_at, expires_at, consumed_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(createId('emailv'), userId, tokenHash, now, expiresAt);

  appendAuditEvent({
    type: 'email_verify_request',
    userId,
    email,
    ip: getClientIp(request),
    message: 'Email verification link issued',
  });

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ?? new URL(request.url).origin;
  const verifyUrl = `${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
  await sendEmailVerification(email, verifyUrl);

  return { expiresAt };
}

export type EmailVerificationResult =
  | { status: 'ok'; userId: string; email: string }
  // A used or expired link for an account that is verified anyway (a mail
  // scanner or a double click got there first). Shown as verified, not as an error.
  | { status: 'already_verified'; userId: string; email: string }
  | { status: 'expired' }
  | { status: 'invalid' };

export async function consumeEmailVerification(
  request: NextRequest,
  token: string,
): Promise<EmailVerificationResult> {
  if (!token || typeof token !== 'string') return { status: 'invalid' };

  const ip = getClientIp(request);
  const db = getDb();
  const tokenHash = sha256(token);

  const row = db
    .prepare(
      `SELECT t.id as token_id, t.user_id, t.expires_at, t.consumed_at,
              u.email, u.email_verified_at
       FROM email_verifications t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_id: string;
        user_id: string;
        expires_at: string;
        consumed_at: string | null;
        email: string;
        email_verified_at: string | null;
      }
    | undefined;

  const outcome = classifyVerificationToken(row, Date.now());
  if (!row) {
    appendAuditEvent({ type: 'email_verify_failure', ip, message: 'Verify attempted with unknown token' });
    return { status: 'invalid' };
  }
  if (outcome === 'already_verified_used' || outcome === 'already_verified_expired') {
    appendAuditEvent({
      type: 'email_verify_repeat',
      userId: row.user_id,
      email: row.email,
      ip,
      message:
        outcome === 'already_verified_used'
          ? 'Verify link opened again on an already-verified account (token already used); shown as verified'
          : 'Verify link opened after expiry on an already-verified account; shown as verified',
    });
    return { status: 'already_verified', userId: row.user_id, email: row.email };
  }
  if (outcome === 'invalid') {
    appendAuditEvent({
      type: 'email_verify_failure',
      userId: row.user_id,
      email: row.email,
      ip,
      message: 'Verify attempted with already-consumed token',
    });
    return { status: 'invalid' };
  }
  if (outcome === 'expired') {
    appendAuditEvent({
      type: 'email_verify_failure',
      userId: row.user_id,
      email: row.email,
      ip,
      message: 'Verify attempted with expired token',
    });
    return { status: 'expired' };
  }

  const now = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      row.user_id,
    );
    db.prepare('UPDATE email_verifications SET consumed_at = ? WHERE id = ?').run(now, row.token_id);
    // Use up this user's other outstanding links too (the signup email, a
    // Resend, a reminder), so no second valid link is left in an inbox. Mark
    // them used rather than deleting them: a deleted token can't be traced
    // back to its account, so opening an older email later would show "no
    // longer valid" to a member who is verified.
    db.prepare(
      'UPDATE email_verifications SET consumed_at = ? WHERE user_id = ? AND id != ? AND consumed_at IS NULL',
    ).run(now, row.user_id, row.token_id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  appendAuditEvent({
    type: 'email_verify_success',
    userId: row.user_id,
    email: row.email,
    ip,
    message: 'Email verified',
  });

  return { status: 'ok', userId: row.user_id, email: row.email };
}

/**
 * True when the OAuth callback is about to log a returning user back in, not
 * mint a fresh account. Used by the callback routes to skip the signup rate
 * limit on returning logins — that bucket is per-IP, so a shared NAT / VPN
 * exit / mobile carrier could otherwise lock out everyone behind it after
 * five Google or Apple sign-ins in an hour. A user is "returning" if the
 * (provider, providerId) identity already exists, OR a local user with this
 * email exists, OR exactly one live account sits on another spelling of the
 * same Gmail inbox (createOrLoginOAuthUser adopts either of the last two on
 * first OAuth sign-in — also a returning login, not a new signup).
 */
export function isOAuthReturningUser(
  provider: 'google' | 'apple',
  providerId: string,
  email: string,
): boolean {
  return isReturningOAuthSignIn(getDb(), provider, providerId, email);
}

export async function createOrLoginOAuthUser(
  request: NextRequest,
  input: { provider: 'google' | 'apple'; providerId: string; email: string; emailVerified?: boolean },
) {
  const db = getDb();
  const reportedEmail = input.email.trim().toLowerCase();

  // Which account this sign-in lands in, and the identity link to it, are
  // decided in core/oauthAccount.ts (the order of the checks is documented and
  // tested there): a soft-deleted address is refused, a linked identity signs
  // in, then the account with exactly this address, then the ONE live account
  // on another spelling of the same Gmail inbox, else a new account. What a
  // new account looks like, the session and the audit trail stay here.
  const resolution = resolveOAuthAccount(db, input, (normalizedEmail) => {
    const oauthNow = nowIso();
    const id = createId('user');
    // Tier on fresh OAuth signup must mirror the local-password
    // registration default: selfSignupTier() (public unless an operator
    // has explicitly set SELF_SIGNUP_DEFAULT_TIER=basic for the
    // pre-Stripe beta phase). Hardcoding 'basic' here was a paywall
    // bypass — Google sign-ins were granted Basic for free while
    // local-password signups correctly defaulted to public.
    //
    // OAuth providers already attested this email address (Google/Apple
    // won't issue an id_token for a mailbox the user can't read), so
    // stamp email_verified_at immediately and skip the verification
    // round-trip the local-password flow goes through.
    db.prepare(
      `INSERT INTO users (id, email, password_hash, tier, created_at, updated_at, email_verified_at, signup_utm_source,
                          mailbox_key)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      normalizedEmail,
      selfSignupTier(),
      oauthNow,
      oauthNow,
      oauthNow,
      sanitizeUtmSource(request.cookies.get(SOURCE_COOKIE_NAME)?.value),
      mailboxKey(normalizedEmail),
    );

    // Attribute the OAuth signup to any inbound referral the user carried
    // through the provider round-trip in the zgx_ref cookie. Best-effort:
    // a bad/absent code leaves the signup organic.
    const refCode = request.cookies.get(REFERRAL_COOKIE_NAME)?.value;
    if (refCode) {
      try {
        recordReferralSignup(id, refCode);
      } catch (err) {
        console.error('[oauth] referral attribution failed:', err);
      }
      attributeCampaignSignup(id, refCode);
    }
    return id;
  });
  const user = rowToUser(resolution.row);

  const session = createSessionForUser(user);
  const ip = getClientIp(request);
  // Only a brand-new account is an "OAuth signup" (write `oauth_login` once
  // for provider-tagged funnel analysis, no login_success). Everything else is
  // a returning login (write `login_success`, mirroring the local-password
  // convention where /register skips the audit and /login owns it), including
  // adopting an existing account by its address or by another spelling of its
  // Gmail inbox — those accounts predate this callback.
  if (resolution.via === 'created') {
    // Signup-only audit. Kept as `oauth_login` for backward-compat with any
    // operator alerting on the type; the meaning narrows from "any OAuth
    // callback" to "OAuth signup" now that returning visits emit
    // `login_success` instead.
    appendAuditEvent({
      type: 'oauth_login',
      userId: user.id,
      email: user.email,
      ip,
      message: `${input.provider} signup successful`,
    });
    // Several live accounts already share this inbox under other spellings.
    // They are existing duplicates, so none was guessed at and this new
    // account was made, as before. Recorded so they can be merged by hand.
    const others = resolution.sameInboxAccountIds;
    if (others.length > 0) {
      console.warn(
        `[oauth] ${input.provider} sign-in matched ${others.length} live accounts on one Gmail inbox ` +
          `(${others.join(', ')}); created ${user.id} rather than pick one. See make gmail-duplicates.`,
      );
      appendAuditEvent({
        type: 'oauth_mailbox_ambiguous',
        userId: user.id,
        email: user.email,
        ip,
        message:
          `${input.provider} reported ${reportedEmail}; ${others.length} live accounts use other spellings ` +
          `of this Gmail inbox (${others.join(', ')}), so none was picked and this new account was created, ` +
          `as before. Merge by hand if they are one member (make gmail-duplicates).`,
      });
    }
  } else {
    // Returning login. Same `login_success` type the local-password /login
    // path writes (createSessionForUserCredentials above) so
    // scripts/list-auth-users.mjs and scripts/list-public-cohort.mjs see
    // OAuth returnees as active users instead of mis-bucketing them as
    // never-logged-in.
    appendAuditEvent({
      type: 'login_success',
      userId: user.id,
      email: user.email,
      ip,
      message:
        `Login successful via ${input.provider}` +
        (resolution.via === 'mailbox'
          ? `; ${input.provider} reported ${reportedEmail}, another spelling of this Gmail address, ` +
            `and is now linked to this account`
          : ''),
    });
  }
  return session;
}

export type OAuthProviderName = 'google' | 'apple';

export type UserIdentity = {
  provider: OAuthProviderName;
  providerId: string;
  createdAt: string;
};

export function listUserIdentities(userId: string): UserIdentity[] {
  const rows = getDb()
    .prepare(`SELECT provider, provider_id, created_at FROM user_identities WHERE user_id = ? ORDER BY created_at`)
    .all(userId) as Array<{ provider: string; provider_id: string; created_at: string }>;
  return rows.map((r) => ({
    provider: r.provider as OAuthProviderName,
    providerId: r.provider_id,
    createdAt: r.created_at,
  }));
}

export function userHasPassword(userId: string): boolean {
  const row = getDb()
    .prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .get(userId) as { password_hash: string | null } | undefined;
  return !!row?.password_hash;
}

export function linkUserIdentity(userId: string, provider: OAuthProviderName, providerId: string) {
  const db = getDb();
  const existing = db
    .prepare(`SELECT user_id FROM user_identities WHERE provider = ? AND provider_id = ?`)
    .get(provider, providerId) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    throw new Error('This account is already linked to a different user.');
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO user_identities (id, user_id, provider, provider_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET provider_id = excluded.provider_id, updated_at = excluded.updated_at`
  ).run(createId('ident'), userId, provider, providerId, now, now);
}

export function unlinkUserIdentity(userId: string, provider: OAuthProviderName) {
  const db = getDb();
  const hasPassword = userHasPassword(userId);
  const others = db
    .prepare(`SELECT COUNT(*) AS count FROM user_identities WHERE user_id = ? AND provider != ?`)
    .get(userId, provider) as { count: number };
  if (!hasPassword && others.count === 0) {
    throw new Error('Cannot remove your only sign-in method. Set a password or link another provider first.');
  }
  const result = db
    .prepare(`DELETE FROM user_identities WHERE user_id = ? AND provider = ?`)
    .run(userId, provider) as { changes: number | bigint };
  if (Number(result.changes) === 0) {
    throw new Error(`No ${provider} account is linked.`);
  }
}

export async function getSessionFromRequest(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const data = getSessionByToken(token);
  if (!data) return null;

  if (new Date(data.session.expiresAt).getTime() <= Date.now()) {
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(data.session.id);
    return null;
  }

  let rotatedToken: string | null = null;
  if (Date.now() - new Date(data.session.lastRotatedAt).getTime() >= SESSION_ROTATE_AFTER_SECONDS * 1000) {
    rotatedToken = randomBytes(32).toString('hex');
    const newExpires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
    getDb().prepare('UPDATE sessions SET token_hash = ?, last_rotated_at = ?, expires_at = ? WHERE id = ?').run(
      sha256(rotatedToken), nowIso(), newExpires, data.session.id
    );
    data.session.expiresAt = newExpires;
  }

  touchLastSeen(data.user.id, data.lastSeenAt);

  return {
    user: data.user,
    expiresAt: data.session.expiresAt,
    csrfToken: data.session.csrfSecret,
    rotatedToken,
  };
}

// Stamp users.last_seen_at on an authenticated request, at most once per
// AUTH_LAST_SEEN_THROTTLE_SECONDS. Every authenticated page load and API call
// lands here, so an unthrottled write would mean a row update per request for
// no added resolution — the question this feeds is "which day did they last
// use the product", not "which minute".
//
// Deliberately silent on failure. This is observability: a member must never
// see an error, and a request must never fail, because a bookkeeping write
// didn't land.
function touchLastSeen(userId: string, lastSeenAt: string | null): void {
  if (lastSeenAt && Date.now() - new Date(lastSeenAt).getTime() < LAST_SEEN_THROTTLE_SECONDS * 1000) {
    return;
  }
  try {
    getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), userId);
  } catch {
    // Non-fatal by design — see above.
  }
}

export async function clearSession(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return;

  const data = getSessionByToken(token);
  if (!data) return;

  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(data.session.id);
  appendAuditEvent({ type: 'logout', userId: data.user.id, ip: getClientIp(request), message: 'User logged out' });
}

// X (formerly Twitter) usernames are 1–15 chars, letters/digits/underscore
// only. We store the handle normalized WITHOUT the leading '@'.
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

export function getUserXHandle(userId: string): string | null {
  const row = getDb()
    .prepare('SELECT x_handle FROM users WHERE id = ?')
    .get(userId) as { x_handle: string | null } | undefined;
  return row?.x_handle ?? null;
}

/**
 * Set (or clear) the caller's X handle. Accepts an optional leading '@' and
 * surrounding whitespace and normalizes those away before validation. An empty
 * string (or one that is only '@'/whitespace) clears the handle. Returns the
 * stored value (null when cleared). Throws on an invalid handle.
 */
export function setUserXHandle(userId: string, rawHandle: string): { xHandle: string | null } {
  const normalized = rawHandle.trim().replace(/^@+/, '').trim();

  let value: string | null;
  if (normalized === '') {
    value = null;
  } else if (X_HANDLE_RE.test(normalized)) {
    value = normalized;
  } else {
    throw new Error(
      'Enter a valid X handle: 1–15 characters, letters, numbers, and underscores only.',
    );
  }

  getDb()
    .prepare('UPDATE users SET x_handle = ?, updated_at = ? WHERE id = ?')
    .run(value, nowIso(), userId);

  return { xHandle: value };
}

export async function requireSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const data = getSessionByToken(token);
  if (!data || new Date(data.session.expiresAt).getTime() <= Date.now()) return null;
  return { user: data.user, session: data.session };
}

export async function updateUserTier(actorUserId: string, targetEmail: string, tier: TierId, ip = 'unknown') {
  const normalizedEmail = targetEmail.trim().toLowerCase();
  const user = getUserByEmail(normalizedEmail);
  if (!user) throw new Error('Target user not found');

  const previousTier = user.tier;
  const nextTier = normalizeTier(tier);
  getDb().prepare('UPDATE users SET tier = ?, updated_at = ? WHERE id = ?').run(nextTier, nowIso(), user.id);

  appendAuditEvent({
    type: 'role_change',
    userId: user.id,
    actorUserId,
    email: user.email,
    ip,
    message: `Role changed from ${previousTier} to ${nextTier}`,
  });

  // If an admin dropped this user out of Pro, deprovision their personal API
  // keys at the backend. Best-effort and dynamically imported (the key client
  // is server-only; this module is imported broadly, including by the BFF
  // proxy) — a failure here must never unwind the role change.
  try {
    const { revokeApiKeysIfTierDropped } = await import('@/core/apiKeys');
    const result = await revokeApiKeysIfTierDropped(user.email, previousTier, nextTier);
    if (result.status === 'revoked' && result.revoked > 0) {
      appendAuditEvent({
        type: 'api_key_auto_revoked',
        userId: user.id,
        actorUserId,
        email: user.email,
        ip,
        message: `Revoked ${result.revoked} API key(s): tier dropped ${previousTier} → ${nextTier}`,
      });
    } else if (result.status === 'unconfigured') {
      // An admin dropped this user out of Pro and their keys could NOT be
      // deprovisioned — this deploy has no ZEROGEX_ADMIN_TOKEN. The key stays
      // live because the backend does not re-derive tier per request. Record
      // it: a silent skip here is indistinguishable from a clean revocation,
      // which is how keys survived their subscriptions before this branch
      // existed.
      appendAuditEvent({
        type: 'api_key_revoke_skipped_unconfigured',
        userId: user.id,
        actorUserId,
        email: user.email,
        ip,
        message:
          `API keys NOT revoked on tier drop ${previousTier} → ${nextTier}: key administration ` +
          `is not configured (ZEROGEX_API_TOKEN / ZEROGEX_ADMIN_TOKEN). Any key this user ` +
          `holds is still live — set both, then audit with make api-keys-list.`,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'revoke failed';
    appendAuditEvent({
      type: 'api_key_auto_revoke_error',
      userId: user.id,
      actorUserId,
      email: user.email,
      ip,
      message: `API key auto-revoke failed on tier drop ${previousTier} → ${nextTier}: ${message}`,
    });
  }

  return { email: user.email, tier: nextTier };
}

export function attachSessionCookie(response: NextResponse, token: string) {
  issueSessionCookie(response, token);
}

export function clearAuthCookies(response: NextResponse) {
  response.cookies.set({ name: SESSION_COOKIE_NAME, value: '', path: '/', maxAge: 0 });
  response.cookies.set({ name: CSRF_COOKIE_NAME, value: '', path: '/', maxAge: 0 });
}

export async function acknowledgeDisclaimerForRequest(request: NextRequest, version: string) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const db = getDb();
  const now = nowIso();
  db.prepare(
    'UPDATE users SET disclaimer_acknowledged_at = ?, disclaimer_version_acknowledged = ?, updated_at = ? WHERE id = ?'
  ).run(now, version, now, data.user.id);

  appendAuditEvent({
    type: 'disclaimer_ack',
    userId: data.user.id,
    email: data.user.email,
    ip: getClientIp(request),
    message: `User acknowledged platform disclaimer (${version})`,
  });

  return {
    acknowledgedAt: now,
    version,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

/**
 * Record an affirmative acceptance of the Terms of Service and Privacy Policy
 * for the signed-in member, from the acceptance gate in ClientLayout.
 *
 * This exists because registerUser is not the only way an account comes into
 * being. createOrLoginOAuthUser mints one from a Google or Apple callback with
 * no acceptance to record, and every account created before the signup
 * checkbox shipped has both columns NULL. Those rows cannot be repaired by
 * writing a timestamp into them: the members never saw a checkbox, so an
 * invented date would assert an act that did not happen, which is worse than
 * the honest absence in the one situation the column exists for. The only
 * remedy that yields a record worth holding is to ask, which is what this is.
 *
 * The version is re-checked here rather than trusted from the route: the value
 * arrives from a browser, and a client that posts a superseded version has by
 * definition not agreed to the text now published.
 */
export async function acceptTermsForRequest(request: NextRequest, version: string) {
  if (!isAcceptedTermsVersionCurrent(version)) return { error: 'stale_version' as const };

  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const db = getDb();
  // What this acceptance replaces, read before the write so the audit row can
  // say it. "No prior acceptance recorded" is the whole point of the exercise
  // and is worth stating explicitly in the trail, not inferring later from the
  // absence of an earlier row.
  const prior = db
    .prepare('SELECT terms_version_accepted FROM users WHERE id = ?')
    .get(data.user.id) as { terms_version_accepted: string | null } | undefined;

  const now = nowIso();
  db.prepare(
    'UPDATE users SET terms_accepted_at = ?, terms_version_accepted = ?, updated_at = ? WHERE id = ?'
  ).run(now, version, now, data.user.id);

  appendAuditEvent({
    type: 'terms_accept',
    userId: data.user.id,
    email: data.user.email,
    ip: getClientIp(request),
    // Self-contained and quotable, like the register event: the row already
    // carries the timestamp and IP of the act, so this one line answers "what
    // did the customer agree to, when, and what did it replace".
    message:
      `User accepted Terms of Service and Privacy Policy (effective ${version})` +
      (prior?.terms_version_accepted
        ? `, superseding the version effective ${prior.terms_version_accepted}`
        : '; no prior acceptance was recorded for this account'),
  });

  return {
    acceptedAt: now,
    version,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

export async function dismissFoundingLockinForRequest(request: NextRequest) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const db = getDb();
  const now = nowIso();
  db.prepare(
    'UPDATE users SET founding_lockin_dismissed_at = ?, updated_at = ? WHERE id = ?'
  ).run(now, now, data.user.id);

  appendAuditEvent({
    type: 'founding_lockin_dismiss',
    userId: data.user.id,
    email: data.user.email,
    ip: getClientIp(request),
    message: 'User dismissed founding-rate lock-in reminder permanently',
  });

  return {
    dismissedAt: now,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

// Stamp that the caller has seen the one-time "Welcome to Pro" onboarding
// modal, so it never greets them again (across devices — the flag lives on the
// user row, not just sessionStorage). Idempotent: writing the same latch twice
// is harmless; the first non-null value is what "seen" means.
// ── Saved dashboard boards ───────────────────────────────────────────────────

export type SavedLayoutRow = {
  id: string;
  name: string;
  layout: unknown;
  createdAt: string;
  updatedAt: string;
};

function rowToSavedLayout(row: {
  id: string; name: string; layout_json: string; created_at: string; updated_at: string;
}): SavedLayoutRow {
  let layout: unknown = null;
  try {
    layout = JSON.parse(row.layout_json);
  } catch {
    // A row that will not parse is returned with a null layout rather than
    // throwing the whole list away; the client sanitizes anyway and simply
    // treats it as an empty board.
    layout = null;
  }
  return { id: row.id, name: row.name, layout, createdAt: row.created_at, updatedAt: row.updated_at };
}

export function listSavedLayouts(userId: string): SavedLayoutRow[] {
  const rows = getDb()
    .prepare(
      'SELECT id, name, layout_json, created_at, updated_at FROM dashboard_layouts WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{ id: string; name: string; layout_json: string; created_at: string; updated_at: string }>;
  return rows.map(rowToSavedLayout);
}

export async function listSavedLayoutsForRequest(request: NextRequest) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;
  return { layouts: listSavedLayouts(data.user.id), rotatedToken: data.rotatedToken, csrfToken: data.csrfToken };
}

/**
 * Create or overwrite a board by name. Saving over an existing name is the
 * expected way to update a board you have just rearranged, so it replaces
 * rather than erroring — the client confirms first.
 */
export async function saveLayoutForRequest(
  request: NextRequest,
  input: { name?: unknown; layout?: unknown },
) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const name = normalizeLayoutName(input.name);
  if (!name) return { error: 'A board name is required' as const };
  if (name.length > MAX_LAYOUT_NAME_LENGTH) return { error: 'That board name is too long' as const };
  if (input.layout == null || typeof input.layout !== 'object') {
    return { error: 'A board layout is required' as const };
  }

  const layoutJson = JSON.stringify(input.layout);
  if (Buffer.byteLength(layoutJson, 'utf8') > MAX_LAYOUT_BYTES) {
    return { error: 'That board is too large to save' as const };
  }

  const db = getDb();
  const now = nowIso();
  const existing = db
    .prepare('SELECT id FROM dashboard_layouts WHERE user_id = ? AND name = ?')
    .get(data.user.id, name) as { id: string } | undefined;

  if (existing) {
    db.prepare('UPDATE dashboard_layouts SET layout_json = ?, updated_at = ? WHERE id = ?')
      .run(layoutJson, now, existing.id);
  } else {
    const count = db
      .prepare('SELECT COUNT(*) AS n FROM dashboard_layouts WHERE user_id = ?')
      .get(data.user.id) as { n: number };
    if (count.n >= MAX_SAVED_LAYOUTS) {
      return { error: `You can keep up to ${MAX_SAVED_LAYOUTS} saved boards` as const };
    }
    db.prepare(
      'INSERT INTO dashboard_layouts (id, user_id, name, layout_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(createId('board'), data.user.id, name, layoutJson, now, now);
  }

  return {
    layouts: listSavedLayouts(data.user.id),
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

/** Rename or delete one board. Scoped by user_id so an id alone is not enough. */
export async function mutateSavedLayoutForRequest(
  request: NextRequest,
  layoutId: string,
  input: { name?: unknown; deleted?: unknown },
) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const db = getDb();
  const owned = db
    .prepare('SELECT id FROM dashboard_layouts WHERE id = ? AND user_id = ?')
    .get(layoutId, data.user.id) as { id: string } | undefined;
  if (!owned) return { error: 'No such board' as const };

  if (input.deleted === true) {
    db.prepare('DELETE FROM dashboard_layouts WHERE id = ?').run(layoutId);
  } else {
    const name = normalizeLayoutName(input.name);
    if (!name) return { error: 'A board name is required' as const };
    if (name.length > MAX_LAYOUT_NAME_LENGTH) return { error: 'That board name is too long' as const };
    const clash = db
      .prepare('SELECT id FROM dashboard_layouts WHERE user_id = ? AND name = ? AND id != ?')
      .get(data.user.id, name, layoutId) as { id: string } | undefined;
    if (clash) return { error: 'You already have a board with that name' as const };
    db.prepare('UPDATE dashboard_layouts SET name = ?, updated_at = ? WHERE id = ?')
      .run(name, nowIso(), layoutId);
  }

  return {
    layouts: listSavedLayouts(data.user.id),
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

/**
 * The member's live My Dashboard board, kept on the account so it outlives the
 * browser. It used to live only in localStorage, and a browser that clears
 * site data (Brave's shields, Safari's ITP, a cleared cache) took the board
 * with it. One row per member; the named boards in dashboard_layouts are
 * separate copies the member chose to keep.
 *
 * Stored as sent, like a saved board: the client sanitizes against the current
 * widget registry on every read, so the server only bounds the size.
 */
export async function readWorkingBoardForRequest(request: NextRequest) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const row = getDb()
    .prepare('SELECT layout_json, updated_at FROM dashboard_working_boards WHERE user_id = ?')
    .get(data.user.id) as { layout_json: string; updated_at: string } | undefined;

  let layout: unknown = null;
  if (row) {
    try {
      layout = JSON.parse(row.layout_json);
    } catch {
      // Unparseable reads as "nothing saved", so the browser's copy is used
      // and saved over it, rather than the member opening a blank board.
      layout = null;
    }
  }

  return {
    layout,
    updatedAt: row?.updated_at ?? null,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

export async function saveWorkingBoardForRequest(request: NextRequest, input: { layout?: unknown }) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  if (input.layout == null || typeof input.layout !== 'object') {
    return { error: 'A board layout is required' as const };
  }
  const layoutJson = JSON.stringify(input.layout);
  if (Buffer.byteLength(layoutJson, 'utf8') > MAX_LAYOUT_BYTES) {
    return { error: 'That board is too large to save' as const };
  }

  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO dashboard_working_boards (user_id, layout_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET layout_json = excluded.layout_json, updated_at = excluded.updated_at`
    )
    .run(data.user.id, layoutJson, now);

  return { updatedAt: now, rotatedToken: data.rotatedToken, csrfToken: data.csrfToken };
}

/**
 * Appearance saved against the account. The browser cookie is still what the
 * server paints from — this is the copy that survives a new device, a cleared
 * cookie jar, or a browser that expires script-written cookies early (Safari's
 * ITP and Brave's shields both do). The root layout paints from it for every
 * signed-in request (see resolveAppearance), and login seeds the cookie from it.
 */
export function readAccountAppearance(userId: string): { theme: string | null; palette: string | null } {
  const row = getDb()
    .prepare('SELECT ui_theme, ui_palette FROM users WHERE id = ?')
    .get(userId) as { ui_theme?: string | null; ui_palette?: string | null } | undefined;
  return { theme: row?.ui_theme ?? null, palette: row?.ui_palette ?? null };
}

/**
 * The signed-in member's saved appearance, for the root layout to paint from;
 * null for a signed-out visitor. Read-only on purpose: a server component
 * cannot set cookies, so this must not rotate the session. It must also never
 * break a page, so any failure degrades to the cookie-only behaviour a
 * signed-out visitor gets.
 */
export async function readAppearanceForCurrentSession(): Promise<AccountAppearance | null> {
  try {
    const data = await requireSession();
    return data ? readAccountAppearance(data.user.id) : null;
  } catch {
    return null;
  }
}

/**
 * Persist the member's appearance. Values are normalized before they land, so
 * a retired palette id is stored as its successor and anything unrecognized
 * becomes the default rather than being written through.
 */
export async function saveAppearanceForRequest(
  request: NextRequest,
  input: { theme?: unknown; palette?: unknown },
) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const theme = normalizeTheme(typeof input.theme === 'string' ? input.theme : null);
  const palette = normalizePalette(typeof input.palette === 'string' ? input.palette : null);
  const now = nowIso();
  getDb()
    .prepare('UPDATE users SET ui_theme = ?, ui_palette = ?, updated_at = ? WHERE id = ?')
    .run(theme, palette, now, data.user.id);

  return {
    theme,
    palette,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}

/**
 * Seed the appearance cookies from the account. Called where a session is
 * established — login, register, OAuth — so a member signing in on a new
 * browser gets their own theme on the very first render rather than the site
 * default followed by a repaint. Deliberately NOT called on ordinary session
 * validation: doing so on every request would overwrite a change made in this
 * browser before it had a chance to save.
 */
export function applyAppearanceCookies(response: NextResponse, userId: string) {
  const stored = readAccountAppearance(userId);
  if (!stored.theme && !stored.palette) return;
  const common = {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: APPEARANCE_COOKIE_MAX_AGE,
  };
  if (stored.theme) {
    response.cookies.set({ name: THEME_COOKIE, value: normalizeTheme(stored.theme), ...common });
  }
  if (stored.palette) {
    response.cookies.set({ name: PALETTE_COOKIE, value: normalizePalette(stored.palette), ...common });
  }
}

// Stamps the seen flag for whichever version of the first-run welcome the
// member was shown (core/proWelcome.ts): pro_welcome_seen_at for Pro,
// basic_welcome_seen_at for everyone else. `market` is their answer to the
// welcome's "which market do you trade?" question, already validated by the
// route; it goes on the audit row only, so what new members trade can be
// counted later.
export async function markProWelcomeSeenForRequest(
  request: NextRequest,
  market: string | null = null,
) {
  const data = await getSessionFromRequest(request);
  if (!data) return null;

  const isPro = data.user.tier === 'pro';
  const column = isPro ? 'pro_welcome_seen_at' : 'basic_welcome_seen_at';
  const db = getDb();
  const now = nowIso();
  db.prepare(
    `UPDATE users SET ${column} = ?, updated_at = ? WHERE id = ? AND ${column} IS NULL`
  ).run(now, now, data.user.id);

  appendAuditEvent({
    type: isPro ? 'pro_welcome_seen' : 'basic_welcome_seen',
    userId: data.user.id,
    email: data.user.email,
    ip: getClientIp(request),
    message: `User acknowledged the ${isPro ? 'Pro' : 'Basic'} first-run welcome${market ? ` market=${market}` : ''}`,
  });

  return {
    seenAt: now,
    rotatedToken: data.rotatedToken,
    csrfToken: data.csrfToken,
  };
}
