import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { deriveMailboxKeys } from './mailboxKey.ts';
import { freeFirstPeriodsFromAudit } from './subscriptionPayments.ts';

const DB_PATH = process.env.AUTH_DB_PATH ?? path.join(process.cwd(), 'data', 'auth.db');

// Lazy init so that importing this module (e.g. during `next build`'s page-data
// collection, which spawns multiple worker processes) does NOT open the DB or
// run any migrations. Build workers race each other on ALTER TABLE if migrations
// run at module load. With lazy init, the DB is only opened on the first
// runtime getDb() call inside a single PM2 process — single writer, no race.
let cachedDb: DatabaseSync | null = null;

function initDb(): DatabaseSync {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  // Defensive: if another process ever does open the same file and writes
  // concurrently, wait up to 5s for the lock instead of failing immediately.
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      tier TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      csrf_secret TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_rotated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  // Every read of this table goes by token_hash, which the UNIQUE above already
  // indexes. The by-user_id access — expired-row pruning on sign-in, and the
  // full revoke on password reset and account deletion — used to be rare enough
  // to leave as a scan, because a user only ever had one row. Sessions are
  // additive now (see createSessionForUser), so a long-lived account
  // accumulates one row per sign-in and those scans grow with it.
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);');

  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_events (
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

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_identities (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(provider, provider_id),
      UNIQUE(user_id, provider),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Named boards a member has saved on My Dashboard. One row per saved board;
  // the live working board is kept separately, in dashboard_working_boards
  // below. `layout_json` holds the same serialized DashboardLayout that
  // sanitizeLayout() already validates on read, so a row written by an older
  // release — or, later, by another member — is checked against the current
  // widget registry before anything is rendered.
  //
  // Shaped with sharing in mind: a published board is this row plus a
  // visibility flag and an author, so that becomes an added column rather than
  // a second table.
  db.exec(`
    CREATE TABLE IF NOT EXISTS dashboard_layouts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      layout_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      -- Two boards with the same name under one account are indistinguishable
      -- in the switcher, so the database refuses them rather than the UI.
      UNIQUE(user_id, name),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_dashboard_layouts_user_id ON dashboard_layouts(user_id);');

  // The live working board on My Dashboard, one row per member. It used to
  // live only in localStorage, so a browser that clears site data took the
  // board with it. The browser keeps a copy for instant loads; this row is the
  // one that survives. Same serialized DashboardLayout as dashboard_layouts,
  // sanitized by the client on every read.
  db.exec(`
    CREATE TABLE IF NOT EXISTS dashboard_working_boards (
      user_id TEXT PRIMARY KEY,
      layout_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);');

  db.exec(`
    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_email_verifications_user_id ON email_verifications(user_id);');

  // Stripe webhook idempotency + event ordering. `id` is Stripe's event.id
  // (globally unique) so a redelivered/retried event is a no-op. `created`
  // is the Stripe event.created unix timestamp, used to reject a stale
  // (out-of-order) subscription event that would otherwise re-promote a
  // canceled user.
  db.exec(`
    CREATE TABLE IF NOT EXISTS stripe_webhook_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      subscription_id TEXT,
      created INTEGER NOT NULL,
      processed_at TEXT NOT NULL
    );
  `);
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_sub ON stripe_webhook_events(subscription_id, created);'
  );

  (function migrateLegacyProviderColumns() {
    const cols = (db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>).map((c) => c.name);
    const hasLegacyProvider = cols.includes('provider');
    const hasLegacyProviderId = cols.includes('provider_id');
    if (!hasLegacyProvider && !hasLegacyProviderId) return;

    if (hasLegacyProvider && hasLegacyProviderId) {
      const legacyRows = db
        .prepare(
          `SELECT id, provider, provider_id FROM users
           WHERE provider IN ('google','apple') AND provider_id IS NOT NULL AND provider_id != ''`
        )
        .all() as Array<{ id: string; provider: string; provider_id: string }>;
      if (legacyRows.length > 0) {
        const insert = db.prepare(
          `INSERT OR IGNORE INTO user_identities (id, user_id, provider, provider_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        const now = new Date().toISOString();
        for (const r of legacyRows) {
          insert.run(`ident_${r.id}_${r.provider}`, r.id, r.provider, r.provider_id, now, now);
        }
      }
    }

    if (hasLegacyProviderId) db.exec(`ALTER TABLE users DROP COLUMN provider_id`);
    if (hasLegacyProvider) db.exec(`ALTER TABLE users DROP COLUMN provider`);
  })();

  function ensureColumn(table: string, column: string, definition: string): boolean {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (existing.some((row) => row.name === column)) return false;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }

  ensureColumn('users', 'stripe_customer_id', 'TEXT');
  ensureColumn('users', 'stripe_subscription_id', 'TEXT');
  ensureColumn('users', 'stripe_price_id', 'TEXT');
  ensureColumn('users', 'subscription_status', 'TEXT');
  ensureColumn('users', 'current_period_end', 'TEXT');
  ensureColumn('users', 'cancel_at_period_end', 'INTEGER NOT NULL DEFAULT 0');
  // Re-armable latch for the proactive card-expiry reminder cron
  // (scripts/send-card-expiry-reminders.mts): the "YYYY-MM" of the card expiry we
  // last warned this member about. When the member swaps in a card with a
  // different expiry the value differs → the reminder re-arms; equal → already
  // warned, so we don't re-nag every run.
  ensureColumn('users', 'card_expiry_notified_ym', 'TEXT');
  // ISO auto-resume instant when the subscription is PAUSED (Stripe
  // pause_collection set, e.g. via the pause-instead-of-cancel retention flow),
  // or NULL when not paused. Synced by the Stripe webhook so the account page can
  // show "paused until X" and offer resume without a live Stripe call. A paused
  // sub grants no access but is NOT churn (its subscription id is retained and
  // subscription_lapsed stays 0), so it auto-resumes cleanly.
  ensureColumn('users', 'paused_until', 'TEXT');
  ensureColumn('users', 'disclaimer_acknowledged_at', 'TEXT');
  ensureColumn('users', 'disclaimer_version_acknowledged', 'TEXT');

  // Affirmative acceptance of the Terms of Service and Privacy Policy, captured
  // at registration (the checkbox on /register; the API refuses a signup
  // without it). Version is the terms' effective date — see core/legalTerms —
  // so a row identifies WHICH text was agreed to, not merely that something
  // was. Accounts created before this shipped have both columns NULL: absent,
  // not falsified. Read them as "no recorded acceptance" and fall back to the
  // footer-linked published terms.
  ensureColumn('users', 'terms_accepted_at', 'TEXT');
  // Appearance, stored against the account so it follows the member to a new
  // browser or device instead of living only in that browser's cookie. Null
  // means "never chosen" — the site default applies.
  ensureColumn('users', 'ui_theme', 'TEXT');
  ensureColumn('users', 'ui_palette', 'TEXT');
  ensureColumn('users', 'terms_version_accepted', 'TEXT');

  // Last authenticated request, throttled to one write per
  // AUTH_LAST_SEEN_THROTTLE_SECONDS (see serverAuth.getSessionFromRequest).
  // sessions.last_rotated_at was the only prior proxy for "did this member come
  // back", and it advances at most once per 24h, which is too coarse to tell a
  // member who returned daily from one who never came back at all.
  //
  // That distinction is what core/trialEngagement reads to decide whether a
  // trial is about to convert on a member who never used the product — the
  // cohort that produces chargebacks. NULL means the account predates this
  // column, which is unknown engagement, NOT dormancy; nothing may infer
  // dormancy from its absence.
  ensureColumn('users', 'last_seen_at', 'TEXT');

  // Founding-member program. `founding_eligible` is a one-time grant set via
  // scripts/seed-founders.mjs for the launch cohort; new signups default to 0
  // and cannot redeem the founding code. `founding_member_started_at` is set
  // when the user actually subscribes with the founding code, and the webhook
  // uses (now - started_at >= 12 months) to apply the lifetime 25%-off coupon
  // once. `founding_lifetime_applied_at` is the latch that prevents re-apply
  // on subsequent renewal events.
  ensureColumn('users', 'founding_eligible', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'founding_member_started_at', 'TEXT');
  ensureColumn('users', 'founding_lifetime_applied_at', 'TEXT');
  // ISO timestamp the user clicked "do not show again" on the founding-rate
  // lock-in reminder. NULL = still eligible to see the reminder once per fresh
  // login. Cleared implicitly by hasActiveSubscription becoming true (the
  // reminder is gated on the user not yet paying).
  ensureColumn('users', 'founding_lockin_dismissed_at', 'TEXT');
  // Idempotency latch for the final-call email (scripts/send-founding-final-
  // call.mts), which fires once per founding-eligible non-redeemer in the
  // last ~36h window before FOUNDING_LOCKIN_DEADLINE_ISO. NULL = never sent.
  // Deliberately a permanent one-shot — the deadline only crosses once.
  ensureColumn('users', 'founding_final_call_email_sent_at', 'TEXT');

  // Double-sided referral program.
  //   `referral_code`         - this user's own shareable code (lazily minted
  //                             on first view of the account referral card).
  //                             UNIQUE so an inbound ?ref= resolves to exactly
  //                             one referrer.
  //   `referred_by_code`      - the code this account signed up under, captured
  //                             from the zgx_ref cookie / register body at
  //                             account creation (NULL for organic signups).
  //   `referral_credit_months`- free months OWED to this user as a referrer but
  //                             not yet cashable because they had no active
  //                             subscription at reward time. Redeemed as a
  //                             Stripe balance credit the next time they
  //                             subscribe, then reset to 0.
  ensureColumn('users', 'referral_code', 'TEXT');
  ensureColumn('users', 'referred_by_code', 'TEXT');
  ensureColumn('users', 'referral_credit_months', 'INTEGER NOT NULL DEFAULT 0');

  // Referral ledger: one row per (referrer -> referee) relationship. A user can
  // only ever be referred once (UNIQUE referee_user_id), which is the primary
  // anti-abuse latch. `status` walks pending -> rewarded; the referrer is only
  // rewarded when the referee's first invoice is actually paid (subscription
  // goes active), never at signup, so unpaid signups earn nothing.
  db.exec(`
    CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY,
      referrer_user_id TEXT NOT NULL,
      referee_user_id TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      converted_at TEXT,
      rewarded_at TEXT,
      FOREIGN KEY(referrer_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(referee_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_user_id);');
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL'
  );

  // Creator Partner Program. Layered ON TOP of the referral plumbing above —
  // every partner is still a user with a `referral_code`, and a referee whose
  // `referred_by_code` resolves to a creator gets the partner-audience coupon
  // (higher-value, repeating) instead of the standard one-shot referee coupon.
  // The differences from a standard referrer:
  //   - `partner_tier='creator'` flips the routing in resolveDiscount() and
  //     gates partner-only behaviors (commissions, dashboard, etc.).
  //   - Commissions are CASH payouts (% of the referee's invoices for the
  //     first 12 months), not Stripe account credits — accrued by the webhook
  //     into the partner_commissions ledger below.
  //   - The partner themselves gets a comped Pro grant: tier='pro' with no
  //     subscription, expiring at `partner_pro_grant_expires_at`. The expiry
  //     cron downgrades them back to 'public' if they haven't subscribed.
  //   - Optional `partner_audience_coupon_id` overrides the global
  //     STRIPE_COUPON_PARTNER_AUDIENCE for this partner specifically (e.g.
  //     a custom higher-value coupon negotiated with a top creator).
  //   - `partner_disclosure_url` records where they post the FTC affiliate
  //     disclosure (audit trail only; not enforced at checkout).
  ensureColumn('users', 'partner_tier', 'TEXT');
  ensureColumn('users', 'partner_commission_bps', 'INTEGER NOT NULL DEFAULT 3000');
  ensureColumn('users', 'partner_commission_window_months', 'INTEGER NOT NULL DEFAULT 12');
  ensureColumn('users', 'partner_audience_coupon_id', 'TEXT');
  // Human-readable audience promo code (e.g. SPYLEVELS25). Distinct from the
  // 8-char auto-minted `referral_code` and from the underlying Stripe coupon
  // id. Same string is registered with Stripe as a `promotion_code` attached
  // to `partner_audience_coupon_id` (or the global env coupon) so the
  // audience can ALSO type it in Stripe's checkout promo field. Either
  // entry path attributes back to the partner — `?ref=` matches via
  // referral_code OR this column (recordReferralSignup falls through), and
  // the webhook back-attributes promo-code-only checkouts by reading
  // promotion_code.metadata.partner_user_id.
  ensureColumn('users', 'partner_audience_promo_code', 'TEXT');
  ensureColumn('users', 'partner_disclosure_url', 'TEXT');
  ensureColumn('users', 'partner_activated_at', 'TEXT');
  ensureColumn('users', 'partner_pro_grant_expires_at', 'TEXT');

  // Partner commission ledger: one row per (creator, referee_invoice) where
  // the creator earns cash. UNIQUE(stripe_invoice_id) makes the webhook
  // accrual idempotent against redeliveries. Status walks
  // accrued -> paid (operator marks after out-of-band payout) or
  // accrued -> reversed (e.g. invoice refunded/disputed).
  db.exec(`
    CREATE TABLE IF NOT EXISTS partner_commissions (
      id TEXT PRIMARY KEY,
      partner_user_id TEXT NOT NULL,
      referee_user_id TEXT NOT NULL,
      stripe_invoice_id TEXT NOT NULL UNIQUE,
      billed_amount INTEGER NOT NULL,
      commission_amount INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'accrued',
      created_at TEXT NOT NULL,
      paid_at TEXT,
      payout_reference TEXT,
      FOREIGN KEY(partner_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(referee_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_partner_commissions_partner ON partner_commissions(partner_user_id, status);'
  );
  // Unique index on the customer-facing promo code so two partners can't
  // claim the same string. Partial index (WHERE NOT NULL) keeps it cheap
  // for the dominant cohort of standard users without a code.
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_partner_audience_promo_code ON users(partner_audience_promo_code) WHERE partner_audience_promo_code IS NOT NULL'
  );

  // One-time stamp marking that the "first paid subscription" welcome email
  // was delivered. After it is set, subsequent paid checkouts (re-subscribes
  // after a cancel) trigger a "welcome back" email instead, and pure upgrades
  // (basic → premium with no intervening cancel) trigger nothing.
  ensureColumn('users', 'paid_welcome_email_sent_at', 'TEXT');

  // One-time in-app "Welcome to Pro" onboarding modal (points a new member at
  // the Signal Dashboard to start; API keys are mentioned second). NULL = not
  // yet shown; set to the ISO timestamp the
  // first time the member sees/dismisses it, so it greets a new Pro subscriber
  // exactly once — on their first landing back after the Stripe checkout
  // redirect. Backfilled to "already seen" for everyone who ALREADY holds a
  // subscription the boot this column is born, so the popup only reaches
  // members who subscribe to Pro *after* this ships, never the existing paid
  // base on their next visit. Gated on ensureColumn's "just added" return so
  // the backfill runs exactly once (same pattern as email_verified_at above).
  if (ensureColumn('users', 'pro_welcome_seen_at', 'TEXT')) {
    db.prepare(
      `UPDATE users SET pro_welcome_seen_at = ? WHERE stripe_subscription_id IS NOT NULL`,
    ).run(new Date().toISOString());
  }

  // The same first-run welcome for a new BASIC member (core/proWelcome.ts
  // isWelcomeEligible). Its own stamp rather than pro_welcome_seen_at so a
  // member who saw the Basic version still gets the Pro one, with its API-key
  // announcement, when they upgrade. Deliberately NOT backfilled: eligibility
  // also requires a first subscription inside core/newMember's two-week
  // window, which is what keeps it off the established Basic base.
  ensureColumn('users', 'basic_welcome_seen_at', 'TEXT');

  // Idempotency latch for the ~48h-before-trial-end reminder nudge sent by
  // scripts/send-trial-reminders.mts. NULL = eligible, set to the ISO
  // timestamp of the send once delivered. Cleared back to NULL the next
  // time the user enters a fresh 'trialing' window (i.e. signs up for a
  // second trial after a cancellation) so the nudge fires once per trial.
  ensureColumn('users', 'trial_reminder_email_sent_at', 'TEXT');

  // Idempotency latch for the mid-trial VALUE nudge (scripts/send-trial-value-
  // nudge.mts) — a day-~2 activation email sent EARLIER than the 48h reminder
  // above, to reach trialing members before the mid-trial cancel wave (most
  // trial cancels land at 3–7 days' tenure, before the 48h reminder ever fires).
  // Unlike that reminder this is an engagement email, so its sender honors
  // marketing_unsubscribed_at and skips already-canceled trials. NULL =
  // eligible; set to the ISO timestamp on send. Cleared back to NULL on each
  // fresh 'trialing' transition (same re-arm as the reminder latch) so a second
  // trial gets one fresh nudge.
  ensureColumn('users', 'trial_midpoint_email_sent_at', 'TEXT');

  // Idempotency stamp for the trial-CONVERSION confirmation email — the receipt
  // sent when a trial's first real charge clears (core/mailer
  // sendTrialConvertedEmail). NULL = eligible; CAS-set to ISO in the Stripe
  // webhook's invoice.paid handler, so a redelivered or replayed invoice event
  // can't bill the member's inbox twice for one conversion.
  //
  // Deliberately NOT backfilled for the existing paid base, unlike
  // pro_welcome_seen_at above. The send is gated on the invoice actually BEING
  // the trial-conversion charge (isTrialConversionInvoice: a cycle invoice
  // created at trial_end), and an already-converted member only ever produces
  // renewal invoices, which are a full billing cycle outside that window. The
  // predicate — not this stamp — is what keeps the email off the existing base,
  // so backfilling would buy nothing and would silence any member still mid-
  // trial on the boot this column is born.
  //
  // Never cleared: a second trial can't happen for a member who has already
  // paid (checkout suppresses the trial for hasPriorPaid accounts), so there is
  // no re-arm case the way there is for the reminder latches above.
  ensureColumn('users', 'trial_converted_email_sent_at', 'TEXT');

  // One-shot latch for the abandoned-checkout recovery email sent by
  // scripts/send-checkout-recovery.mts. NULL = eligible, set to the ISO
  // timestamp of the send once delivered. Deliberately never cleared: a
  // user who bails a second time after declining the first nudge does not
  // get nagged again. The recovery cron's eligibility query treats this
  // column as a permanent dedupe key for the lifetime of the account.
  ensureColumn('users', 'checkout_recovery_email_sent_at', 'TEXT');

  // One-shot latch for the founder-voice nudge sent ~2h after signup to
  // users who verified their email but never opened checkout (see
  // scripts/send-verified-never-paid.mts). NULL = eligible, set to the ISO
  // timestamp on send. Never cleared: this is the "hey, try the free trial"
  // welcome-mat email, and re-firing after any state churn would spam.
  ensureColumn('users', 'verified_never_paid_email_sent_at', 'TEXT');

  // One-shot latch for the SECOND-touch reactivation email sent ~3 weeks after
  // the verified-never-paid nudge above, to the same "signed up, never paid"
  // cohort who ignored that first nudge (see scripts/send-reactivation.mts).
  // This is the inactive-signup analog of the churned win-back: the first
  // touch pitched the standard 7-day trial and didn't land, so this one changes
  // the offer — an EXTENDED free trial (REACTIVATION_TRIAL_DAYS, granted
  // server-side at app/api/billing/checkout/route.ts for a ?reactivate=1
  // arrival). NULL = eligible; set to the ISO timestamp on send. Never cleared:
  // one extra founder touch is deliberate — a third would be nagging, and this
  // send honors marketing_unsubscribed_at (below) so opt-outs are excluded.
  ensureColumn('users', 'reactivation_email_sent_at', 'TEXT');

  // One-shot latch for the "finish verifying to unlock your free trial" nudge
  // sent ~2h after signup to users who registered but never clicked the
  // verification link (see scripts/send-verify-reminders.mts). NULL =
  // eligible, set to the ISO timestamp on send. Never cleared: a single
  // reminder is deliberate — these addresses never confirmed, so nagging a
  // second time risks bouncing into a cold/typo'd mailbox and hurting the
  // sending domain's reputation. The one-shot verified-never-paid nudge takes
  // over once (if) they verify.
  ensureColumn('users', 'verify_reminder_email_sent_at', 'TEXT');

  // Marketing-email opt-out. NULL = opted in; set to the ISO timestamp when the
  // user unsubscribes via app/unsubscribe/route.ts (the footer link / one-click
  // header on product-update emails). Honored by scripts/send-product-update.mts,
  // which excludes any user with a non-NULL value. Does not affect essential
  // account/billing/transactional email.
  ensureColumn('users', 'marketing_unsubscribed_at', 'TEXT');

  // Today's Read by email before the open (scripts/send-preopen-read.mts).
  // preopen_read_opt_out_at: NULL = getting it; the ISO time the member clicked
  //   "Stop these morning emails" (app/preopen-read/stop). Its own column, not
  //   marketing_unsubscribed_at: the read is part of the product, and stopping
  //   it must not unsubscribe anyone from anything else, or the reverse.
  // preopen_read_last_sent_on: the ET session date of the last one sent. It is
  //   the per-day latch that makes a re-run skip anyone already mailed, and
  //   NULL means they have never had one, which is when the email says what it
  //   is and how to stop it.
  ensureColumn('users', 'preopen_read_opt_out_at', 'TEXT');
  ensureColumn('users', 'preopen_read_last_sent_on', 'TEXT');

  // Welcome-back vs upgrade discriminator for the Stripe webhook's welcome
  // email path. Flipped to 1 by clearSubscriptionFromUser on subscription
  // deletion, atomically cleared back to 0 by maybeSendPaidWelcomeEmail when
  // it fires the welcome-back. This lets the welcome handler tell apart
  // "customer canceled then came back" (welcome-back) from "customer is
  // upgrading in place" (silent) via two race-safe CAS claims (on the stamp
  // and on this flag), with no dependence on any column mutated by
  // concurrent customer.subscription.* events for the same signup flow —
  // which is what caused the original race where the welcome was skipped.
  //
  // Backfill on first add: a user who's been welcomed but no longer has a
  // subscription id likely canceled before this column existed. Mark them
  // so their next checkout fires welcome-back instead of falling through to
  // the silent-upgrade branch.
  if (ensureColumn('users', 'subscription_lapsed', 'INTEGER NOT NULL DEFAULT 0')) {
    db.exec(
      `UPDATE users SET subscription_lapsed = 1
       WHERE paid_welcome_email_sent_at IS NOT NULL
         AND stripe_subscription_id IS NULL`,
    );
  }

  // Idempotency stamp for the cancellation acknowledgment email fired when
  // Stripe flips cancel_at_period_end false → true (the "clicked Cancel"
  // moment). NULL = eligible; set to ISO on send via CAS in the webhook so
  // redeliveries can't double-fire. Cleared back to NULL on the reverse
  // transition (reactivation) so a future re-cancel can re-fire, and when the
  // subscription ends (core/billingUser.ts markSubscriptionEnded) so a member
  // who lapses and later resubscribes is acknowledged when they cancel again.
  // The whole lifecycle is in core/cancelAck.ts.
  ensureColumn('users', 'cancel_ack_email_sent_at', 'TEXT');

  // Idempotency latch for the ~1-month-after-churn win-back email sent by
  // scripts/send-winback.mts (the "here's what you've missed, come back at a
  // discount" pitch to the churned cohort). NULL = eligible; set to the ISO
  // timestamp on send. Distinct from cancel_ack above: that fires the instant
  // a customer clicks Cancel (still has access); this fires ~30 days after the
  // subscription actually lapsed. Cleared back to NULL on the welcome-back
  // transition (subscription_lapsed 1 → 0) in the Stripe webhook so a customer
  // who returns and later churns a second time can receive a fresh win-back.
  ensureColumn('users', 'winback_email_sent_at', 'TEXT');

  // COOLDOWN anchor — deliberately NOT a latch — for the return-intent email
  // sent by scripts/send-return-intent.mts: the reply to a churned member who
  // logged back in on their own. Stores the ISO timestamp of the last such send.
  //
  // Every other nudge column in this file is a one-shot that is never cleared,
  // which is right for a milestone (you only abandon your first checkout once)
  // and wrong for a recurring signal. A member can come back, decide not to
  // resubscribe, and come back again eight months later; latching would spend
  // the entire churned book on one sweep and leave nothing for any future
  // churn. core/returnIntent.ts therefore reads this as "how long since we last
  // answered them" and additionally requires the visit to be NEWER than this
  // timestamp, so an expiring cooldown can never re-fire on a stale login.
  ensureColumn('users', 'return_intent_email_sent_at', 'TEXT');

  // One-shot latch for the self-serve retention SAVE (app/save/route.ts): the
  // automated "keep my access + claim the discount" one-click flow linked from
  // the cancellation email. NULL = never claimed; set to the ISO timestamp when
  // the member claims (a win-back coupon is stacked on their subscription and
  // cancel_at_period_end is cleared, all self-serve — no operator, no reply).
  // Deliberately PERMANENT and never re-armed: one automated save per account so
  // the signed link can't be replayed to farm discounts; a repeat retention
  // still has the manual `make honor-winback-discount` path.
  ensureColumn('users', 'retention_offer_claimed_at', 'TEXT');

  // Re-armable latch for the payment-recovered confirmation email — the bookend
  // to the payment-failed nudge. 0 = nothing pending; the Stripe webhook sets it
  // to 1 when a subscription enters `past_due` (a real renewal failure that drops
  // the member to 'public'), and CAS-consumes it back to 0 (firing the email) on
  // the next sync that lands back on `active`. Because the flag is the memory of
  // "a failure happened," the email fires only on an actual recovery, never on an
  // ordinary active→active renewal, and it re-arms for a future failure. Also
  // cleared on customer.subscription.deleted so an exhausted-then-resubscribed
  // account gets welcome-back, not a spurious recovery note.
  ensureColumn('users', 'payment_recovery_pending', 'INTEGER NOT NULL DEFAULT 0');

  // ISO timestamp anchoring a bounded payment-recovery grace window. Set by the
  // Stripe webhook when a subscription first enters `past_due`: an ESTABLISHED
  // (previously `active`) subscription on a failed renewal, and — when
  // BILLING_TRIAL_GRACE_ENABLED is on (the default) — a trial-conversion failure
  // whose trial had ALREADY been granted access (its SetupIntent succeeded; see
  // the payment-setup gate in the webhook). While set and within
  // BILLING_PAYMENT_GRACE_DAYS the member keeps their paid tier instead of being
  // dropped to 'public' on that first failure, so a recoverable decline
  // (insufficient funds that day, a bank fraud hold, a card the member re-enters
  // in the portal) doesn't instantly revoke access while Stripe's Smart Retries
  // attempt the charge. Cleared the moment the subscription leaves `past_due`
  // (recovery to `active`, or terminal cancel/delete). NULL = no window open. A
  // trial we WITHHELD (unvalidated card — setup never succeeded, so tier stayed
  // `public`) is excluded by decidePaymentGrace's previousTierGranted guard: an
  // unvalidated card never gets grace.
  ensureColumn('users', 'payment_grace_started_at', 'TEXT');

  // Which failure opened the grace window anchored above: 'renewal' (an
  // established paying subscription's renewal charge declined) or 'trial' (a free
  // trial lapsed and the FIRST conversion charge declined, so the member has
  // never completed a payment). Written and cleared in lockstep with
  // payment_grace_started_at by decidePaymentGrace, so a non-NULL reason always
  // accompanies an open window. NULL also on windows opened before this column
  // existed — those are left unattributed rather than guessed, and admin
  // monitoring counts them with the established payers, exactly as it did before
  // the split. Read by core/monitoring.ts to break the trial-conversion cohort
  // out of the Total Subscribers chart.
  ensureColumn('users', 'payment_grace_reason', 'TEXT');

  // Once-per-window latch for the grace-expiry warning (the ~24h-before-close
  // second dunning touch; core/graceExpiryWarning.ts, sent by
  // scripts/send-grace-expiry-warnings.mts). Stores the
  // `payment_grace_started_at` anchor the member was last warned about — NOT a
  // timestamp of the send and NOT a boolean. Keying it to the window is what
  // makes it self-invalidating: decidePaymentGrace stamps a fresh anchor
  // whenever a window opens, so a member who recovers and later fails again no
  // longer matches and is warned about the new window, while every repeat sweep
  // inside one window matches and sends nothing. Nothing in the Stripe webhook
  // clears it, which is the point — there is no reset path on which a stale
  // latch could silently suppress a member's next warning. Same idempotency
  // discipline as the cancellation alert's `alert_for=<audit id>`. NULL = never
  // warned.
  ensureColumn('users', 'payment_grace_warning_sent_for', 'TEXT');

  // ISO instant this member's FIRST subscription invoice was actually PAID, or
  // NULL if no payment of theirs has ever cleared. Stamped once (COALESCE, so
  // renewals and webhook redeliveries never move it) from the invoice.paid
  // webhook branch, which is the only place we learn that money moved.
  //
  // It exists because `subscription_status` cannot answer "is this a paying
  // customer". Stripe flips a subscription from `trialing` to `active` when the
  // post-trial invoice is CREATED — roughly an hour before it attempts the
  // charge — so an `active` subscription is evidence of an invoice, not of a
  // payment. Counting that `active` as a Full Subscriber made the admin
  // headcount tick up at trial end and back down an hour later whenever the card
  // declined. core/subscriberBucket.ts routes an `active` with no stamp to the
  // Converting line instead, and promotes it here when the charge clears.
  //
  // Backfill for rows that predate the column, gated on ensureColumn's "just
  // added" return so it runs EXACTLY ONCE (same pattern as pro_welcome_seen_at
  // and email_verified_at above). The gate is load-bearing, not tidiness: an
  // unguarded re-run would stamp whoever happens to be mid-conversion at that
  // moment as having paid, so every deploy and every process restart would
  // quietly promote a member whose card had not been charged yet — the exact
  // bug this column exists to prevent.
  //
  // Everyone on a live `active` subscription at that instant has been through at
  // least one successful charge — a trial still at its first charge is
  // `trialing`, and one whose charge was declined is `past_due` — so leaving
  // them NULL would park the entire existing subscriber base on the Converting
  // line. updated_at is the closest instant we still hold for them; it is only
  // ever read as "not null", never as a date.
  //
  // Deliberately NOT restricted to paid tiers: an `active` row sitting at tier
  // 'public' is a PAUSED established payer, and skipping them would drop them
  // onto Converting when their pause ends. Stamping a row the headcount doesn't
  // select is inert either way — every one of its lines requires a paid tier.
  //
  // The one row this can misjudge is a member inside the trial-conversion hour
  // at migration time; they are stamped as paid a few minutes early. That is a
  // single account, once, and it self-corrects on their next real invoice.
  if (ensureColumn('users', 'first_payment_at', 'TEXT')) {
    db.prepare(
      `UPDATE users
          SET first_payment_at = updated_at
        WHERE first_payment_at IS NULL
          AND subscription_status = 'active'`,
    ).run();
  }

  // The SAME question as first_payment_at, asked about the SUBSCRIPTION rather
  // than the account: has an invoice been paid on the subscription this member
  // is on RIGHT NOW? first_payment_at cannot answer it. It is stamped at most
  // once per account, so a member who paid on an earlier subscription carries a
  // non-null value into every subsequent one — and the Total Subscribers chart,
  // reading it, counted a returning member as a Full Subscriber for the hour
  // between Stripe raising their post-trial invoice and actually charging it.
  // That is exactly the sawtooth the Converting line exists to prevent; it just
  // never protected anyone on their second subscription.
  //
  // Stored as a POINTER (which subscription) plus a date, rather than a single
  // "paid on the current sub" stamp that would have to be cleared whenever the
  // subscription changes. Clearing is what makes it fragile: `invoice.paid` and
  // `customer.subscription.created` have no delivery order, so a clear-on-change
  // scheme drops the stamp whenever the payment lands first — which is routine
  // for a no-trial signup. Comparing two columns is order-independent: whichever
  // event arrives first, the pair reads correctly once both have.
  //
  // Read ONLY as "does this name the current subscription" (see
  // subscriptionPaidAt in core/subscriberBucket.ts); the date is for humans
  // reading `make diagnose-user`.
  const addedPaidSubId = ensureColumn('users', 'last_paid_subscription_id', 'TEXT');
  ensureColumn('users', 'last_paid_invoice_at', 'TEXT');
  // Backfill, gated on the "column was just added" return so it runs EXACTLY
  // ONCE — same load-bearing reason as first_payment_at above.
  //
  // This is written to preserve the chart's census EXACTLY, row for row, rather
  // than to be maximally accurate. Only the `active` branch of the classifier
  // reads these columns, so the census is unchanged if and only if every active
  // row ends up stamped precisely when first_payment_at was non-null — which is
  // the first arm below. An active row that was ALREADY on Converting (no
  // payment on record) is deliberately left NULL so it stays there.
  //
  //   • past_due is stamped too, though no bucket reads it there: an established
  //     payer in renewal dunning whose retry succeeds returns to `active`, and
  //     an unstamped row would land on Converting instead of the Full Subscriber
  //     line it never left. The old rule treats reaching a renewal as proof of
  //     payment, so this carries that forward.
  //   • past_due inside TRIAL grace is the one past_due deliberately excluded:
  //     that member has never completed a payment on this subscription, so the
  //     real stamp must come from their retry actually clearing.
  //   • `trialing` is excluded for the same reason — their conversion charge has
  //     not been attempted yet. This is what puts the 33 trials now running onto
  //     Converting for the hour after their trial ends, which is the point.
  //
  // Verify before deploying with `make verify-bucket-migration`, which reports
  // any row whose bucket would move. It should report none.
  if (addedPaidSubId) {
    db.prepare(
      `UPDATE users
          SET last_paid_subscription_id = stripe_subscription_id,
              last_paid_invoice_at = COALESCE(first_payment_at, updated_at)
        WHERE last_paid_subscription_id IS NULL
          AND stripe_subscription_id IS NOT NULL
          AND (
                (subscription_status = 'active' AND first_payment_at IS NOT NULL)
             OR (subscription_status = 'past_due'
                 AND (payment_grace_reason IS NULL OR payment_grace_reason <> 'trial'))
          )`,
    ).run();
  }

  // The subscription whose FIRST billing period was free, because a discount
  // covered the whole period: it opened on a $0 invoice with no trial (the
  // refer-a-friend first month free on a plan paid up front, or a 100%-off
  // promotion code), or a trial ended into it (the same first month free on the
  // trial plan). A POINTER, like last_paid_subscription_id, compared with
  // stripe_subscription_id at read time. The Stripe webhook stamps it when that
  // invoice is paid (maybeStampFirstPayment); nothing clears it, and it only
  // speaks while no invoice has cleared on the subscription it names
  // (inUnpaidFreeFirstPeriod in core/subscriberBucket.ts).
  //
  // The admin headcount counts such a member on Free Trial until a real charge
  // clears, instead of on Converting (a charge in flight) for the whole free
  // period, and the free-period reminder gives them notice before that charge
  // (core/freePeriodReminder.ts). Nothing in billing or access reads it.
  //
  // Backfilled ONCE from the audit trail, gated on the column having just been
  // added like the pointer backfills above. Guarded rather than allowed to
  // throw, because getDb() runs this at boot: a failure must cost a dashboard
  // line, not the site. A member it misses stays on Converting until their
  // first real charge, which is where they were before.
  if (ensureColumn('users', 'free_first_period_subscription_id', 'TEXT')) {
    try {
      backfillFreeFirstPeriods(db);
    } catch (err) {
      console.error('[db] free_first_period_subscription_id backfill failed:', err);
    }
  }

  // Soft-delete marker for self-service account deletion (see
  // app/api/account/delete/route.ts + the /account danger zone). NULL = active;
  // set to the ISO timestamp when the member deletes their account. We keep the
  // row (not a hard DELETE) so churn/records stay intact, but a non-NULL value
  // makes the account invisible to every auth path — getUserByEmail and the
  // session JOIN in core/serverAuth.ts filter it out, so the member can no
  // longer log in (local or OAuth) and all live sessions are severed. Also
  // excluded from the win-back cohort and any other outbound email.
  ensureColumn('users', 'deleted_at', 'TEXT');

  // The inbox an address delivers to, used only to match an address to an
  // account: Gmail spellings that differ by dots, a +tag or googlemail.com
  // share one key, and any other address is just its lower-cased self. Rules
  // and reasons in core/mailboxKey.ts. users.email stays as entered; nothing
  // sends to this column, it is only compared against.
  //
  // Indexed for the sign-in lookups, and deliberately NOT unique: accounts
  // that already share an inbox exist, and nothing merges them (`make
  // gmail-duplicates` lists them). Every INSERT in core/serverAuth.ts writes
  // it. deriveMailboxKeys fills it in for existing rows the boot it is added
  // and, on every boot after, repairs any row written without it. It runs
  // every boot rather than behind ensureColumn's "just added" return because
  // re-deriving a column computed from users.email can only correct it.
  ensureColumn('users', 'mailbox_key', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_mailbox_key ON users(mailbox_key);');
  deriveMailboxKeys(db);

  // Email verification gate. NULL = not yet verified; set to the ISO timestamp
  // at which the user proved ownership (either by clicking a verification
  // link or by completing OAuth, where the provider already attested it).
  //
  // The backfill is gated on ensureColumn's "I just added this" return so it
  // runs exactly once, the same boot the column is born. Subsequent boots
  // see the column already present and skip the block — that's what keeps a
  // genuinely-unverified row from being silently re-stamped on restart.
  // The cohort being grandfathered here is the 119 founding members + admin
  // that predate the requirement; locking them out would be a regression.
  if (ensureColumn('users', 'email_verified_at', 'TEXT')) {
    db.prepare(
      `UPDATE users SET email_verified_at = ? WHERE email_verified_at IS NULL`,
    ).run(new Date().toISOString());
  }

  // Users who acked before versioning existed implicitly acked v1.
  db.exec(
    `UPDATE users
     SET disclaimer_version_acknowledged = 'v1'
     WHERE disclaimer_acknowledged_at IS NOT NULL
       AND disclaimer_version_acknowledged IS NULL`
  );

  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_stripe_customer_id ON users(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL'
  );

  // First-party per-page engagement analytics. One row per page *visit*,
  // written by the client beacon (components/PageAnalytics.tsx) via
  // /api/analytics/page-view and aggregated for the admin dashboard by
  // core/pageAnalytics.ts. This is deliberately raw (one row per visit) rather
  // than pre-bucketed so the admin view can compute exact COUNT(DISTINCT
  // user_id) "unique logged-in users" over any window; core/pageAnalytics.ts
  // prunes rows past the retention horizon to bound growth.
  //
  //   visit_id    client-generated per visit. UNIQUE so the two-phase beacon
  //               (enter INSERT, exit UPDATE) correlates, and so a retried/
  //               duplicated beacon is idempotent.
  //   path        the normalized Next.js route TEMPLATE (e.g.
  //               /scorecard/[symbol]/[date]), not the concrete URL — see
  //               core/pageAnalyticsPaths.ts.
  //   user_id     the logged-in user, or NULL for an anonymous visit. Plain
  //               TEXT with no FK (mirrors audit_events) so an analytics row
  //               never blocks on referential integrity and survives as
  //               history; "unique users logged in" counts non-NULL ids.
  //   tier        the user's tier at visit time, denormalized for cheap
  //               segment breakdowns without a users join.
  //   duration_ms visible/active time on the page, filled in by the exit
  //               beacon (0 until then).
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_view_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visit_id TEXT NOT NULL UNIQUE,
      path TEXT NOT NULL,
      user_id TEXT,
      tier TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_page_view_events_path_created ON page_view_events(path, created_at);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_page_view_events_created ON page_view_events(created_at);'
  );

  // Acquisition source (utm_source) captured on the LANDING page view, so the
  // admin "Conversion by Source" view can divide registrations-by-source by
  // landing-visits-by-source. NULL for organic/direct arrivals. Added via
  // ensureColumn so existing installs pick it up on the next boot. The partial
  // index keeps the source aggregation cheap without bloating the dominant
  // NULL (organic) cohort.
  ensureColumn('page_view_events', 'utm_source', 'TEXT');
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_page_view_events_utm_source ON page_view_events(utm_source, created_at) WHERE utm_source IS NOT NULL;'
  );

  // Optional, user-supplied X (formerly Twitter) handle, surfaced as a
  // contact/social field in Account settings. Deliberately NOT collected at
  // signup — a user opts in later from the Social Media section. Stored
  // normalized WITHOUT the leading '@' (see setUserXHandle in core/serverAuth),
  // NULL when unset. Unverified — treat as a display/contact hint, never as an
  // identity or auth signal.
  ensureColumn('users', 'x_handle', 'TEXT');

  // First-touch acquisition source (utm_source) captured at signup from the
  // zgx_src cookie dropped on the landing page (see components/PageAnalytics).
  // Powers the admin "Conversion by Source" funnel — registrations grouped by
  // the campaign that first brought the user. NULL for organic/direct signups
  // and for accounts created before this shipped.
  ensureColumn('users', 'signup_utm_source', 'TEXT');

  // ── Daily metrics rollup ──────────────────────────────────────────────────
  // One row per ET calendar day, materialized by core/dailyMetrics.ts from the
  // append-only sources this DB already holds (audit_events, users,
  // page_view_events). It is a CACHE for every column but one, and can be
  // rebuilt from scratch at any time — `make backfill-daily-metrics`.
  //
  // The one column it is NOT a cache for is the page-view pair. page_view_events
  // is pruned at RETENTION_DAYS (180), so a day that ages past the horizon can
  // never be recomputed; the rollup is where that history survives, and the
  // upsert in core/dailyMetrics.ts refuses to overwrite a captured count with
  // the 0 a post-prune recompute would produce (see `pageviews_authoritative`).
  //
  // NULL vs 0 is load-bearing throughout: NULL is "not measured" (a day before
  // the beacon shipped, a metric never imported), 0 is "measured, and it was
  // zero". The correlation code drops NULL pairs, so conflating the two would
  // manufacture relationships out of missing data.
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_metrics (
      day TEXT PRIMARY KEY,
      trial_starts INTEGER NOT NULL DEFAULT 0,
      paid_starts INTEGER NOT NULL DEFAULT 0,
      cancels INTEGER NOT NULL DEFAULT 0,
      payment_failures INTEGER NOT NULL DEFAULT 0,
      registrations INTEGER NOT NULL DEFAULT 0,
      unique_users INTEGER,
      pageviews INTEGER,
      pageviews_authoritative INTEGER NOT NULL DEFAULT 0,
      computed_at TEXT NOT NULL
    );
  `);

  // Off-platform daily numbers that cannot be derived from anything this app
  // stores: X (Twitter) analytics and Google Search Console. Kept in their OWN
  // table rather than as columns on daily_metrics so a rollup rebuild — which
  // truncates and recomputes every derived column — can never clobber hand-
  // imported history. Written only by the CSV importer.
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_external_metrics (
      day TEXT PRIMARY KEY,
      x_impressions INTEGER,
      x_profile_visits INTEGER,
      google_clicks INTEGER,
      google_impressions INTEGER,
      updated_at TEXT NOT NULL
    );
  `);

  // Successful Stripe invoices, imported from the Stripe API by
  // scripts/backfill-stripe-invoices.mts. ANALYTICS ONLY: nothing in the billing
  // path reads this table, and the importer never writes to Stripe.
  //
  // It exists because a renewal cannot be inferred — it has to be seen — and the
  // `stripe_invoice_paid` audit event only started being written when that event
  // type shipped. Every renewal that fell due before then is invisible in
  // audit_events, so a renewal rate computed from audit rows alone reports the
  // product's entire early history as "did not renew". This table carries the
  // real invoices back to the first customer.
  //
  // `billing_reason` is the column that matters: only `subscription_create` and
  // `subscription_cycle` are billing periods. A `subscription_update` proration
  // is real money and is NOT a renewal.
  db.exec(`
    CREATE TABLE IF NOT EXISTS stripe_invoice_history (
      invoice_id TEXT PRIMARY KEY,
      user_id TEXT,
      customer_id TEXT,
      subscription_id TEXT,
      price_id TEXT,
      status TEXT NOT NULL,
      billing_reason TEXT,
      amount_paid INTEGER NOT NULL,
      currency TEXT,
      paid_at TEXT NOT NULL,
      period_start TEXT,
      period_end TEXT,
      imported_at TEXT NOT NULL
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_stripe_invoice_history_user ON stripe_invoice_history(user_id, paid_at);');

  // Every DECLINED subscription payment attempt, with the reason the issuer
  // gave and what eventually happened to the money.
  //
  // Why a table rather than another audit_events type: `stripe_payment_failed`
  // records THAT a charge failed and nothing about WHY, so the only way to ask
  // "how much revenue am I losing to insufficient funds versus to issuer blocks,
  // and how much of it comes back" was to open Stripe invoice by invoice. The
  // decline codes exist for about as long as the webhook handler's stack frame
  // — Stripe does not hand them to you again later, and the charge they hang off
  // can only be re-read one API call at a time — so they have to be captured at
  // failure time or not at all.
  //
  // The row is APPEND-ONLY except for its outcome columns. One row per
  // (invoice, attempt): Stripe's Smart Retries fire invoice.payment_failed again
  // with attempt_count 2, 3, … for the SAME invoice, and each of those is a
  // separate decline with its own (possibly different) reason — a card that was
  // short on Monday can be blocked by the issuer on Thursday. Counting attempts
  // and counting invoices are therefore different questions, and both are asked:
  // UNIQUE(invoice_id, attempt_count) keeps a redelivered webhook from inflating
  // either.
  //
  // `kind` is the question the money view turns on: a declined FIRST charge at
  // the end of a free trial is a conversion that did not happen, a declined
  // renewal is a customer walking out. They are recorded separately because they
  // are different failures with different remedies.
  //
  // `outcome` walks open → recovered | lost and is the only mutable part:
  //   open       the invoice is still live — Stripe has retries left, or the
  //              member is inside the payment-recovery grace window.
  //   recovered  the same invoice was later PAID (any route: an automatic retry,
  //              a new card, the hosted invoice link).
  //   lost       the subscription was canceled, or the invoice was voided /
  //              marked uncollectible, with this attempt still unpaid.
  //
  // `source` records how the row got here, because it decides what may be read
  // off it: 'webhook' rows carry real decline codes; 'audit_backfill' rows are
  // reconstructed from the pre-existing `stripe_payment_failed` audit history and
  // have NO codes at all (category 'unknown'). Mixing them silently would report
  // the product's early history as a wall of unexplained declines; the report
  // states the split instead.
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_declines (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      attempt_count INTEGER NOT NULL,
      charge_id TEXT,
      user_id TEXT,
      email TEXT,
      customer_id TEXT,
      subscription_id TEXT,
      price_id TEXT,
      tier TEXT,
      cadence TEXT,
      kind TEXT NOT NULL,
      billing_reason TEXT,
      amount_due INTEGER NOT NULL DEFAULT 0,
      currency TEXT,
      failure_code TEXT,
      decline_code TEXT,
      network_decline_code TEXT,
      failure_message TEXT,
      seller_message TEXT,
      category TEXT NOT NULL,
      card_brand TEXT,
      card_last4 TEXT,
      card_funding TEXT,
      card_country TEXT,
      next_attempt_at TEXT,
      grace_until TEXT,
      failed_at TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'open',
      resolved_at TEXT,
      recovered_amount INTEGER,
      recovery_route TEXT,
      lost_reason TEXT,
      source TEXT NOT NULL DEFAULT 'webhook',
      recorded_at TEXT NOT NULL,
      UNIQUE(invoice_id, attempt_count)
    );
  `);
  // The report reads by window (failed_at), resolves by invoice, and closes out
  // by subscription when one is canceled. One index each; the UNIQUE above
  // already covers the invoice lookup's leading column.
  // Answering "is Stripe still going to try" needs the invoice's own state, not
  // the absence of a payment. `collection_method` says whether Stripe is
  // collecting at all (`send_invoice` means it never will), and `invoice_status`
  // distinguishes an open invoice from one already voided or written off. Both
  // are NULL on rows captured before this column existed, which reads as "retry
  // state unknown" — deliberately NOT as "retries still running".
  // What the payment method IS — card, link, cashapp. A live audit of the
  // trial-to-paid step put a card-entry decline rate of 59% against Link's 30%
  // on comparable volume, which no other field on the charge came close to
  // separating. It was not being stored at all, so the strongest predictor of a
  // failed conversion was invisible to every report.
  ensureColumn('payment_declines', 'method_type', 'TEXT');
  ensureColumn('payment_declines', 'collection_method', 'TEXT');
  ensureColumn('payment_declines', 'invoice_status', 'TEXT');
  // WHERE the payment died, read off the PaymentIntent and its latest charge by
  // core/paymentFailureDiagnostics.ts. A generic "The payment failed." says
  // nothing about whether the issuer ever saw the charge; `network_status`
  // does (declined_by_network vs not_sent_to_network), and `outcome_type`
  // separates a Radar block from an issuer decline. Observability only: none of
  // these feeds the category, the dunning copy or any billing decision. All
  // NULL on rows captured before they existed, which the report states as "not
  // captured" rather than reading as "no data in Stripe".
  ensureColumn('payment_declines', 'payment_intent_id', 'TEXT');
  ensureColumn('payment_declines', 'payment_intent_status', 'TEXT');
  // last_payment_error, kept apart from failure_code/decline_code above, which
  // prefer the CHARGE's values — the two can disagree, and which one said
  // `payment_intent_generic_payment_failed` is part of the diagnosis.
  ensureColumn('payment_declines', 'pi_error_type', 'TEXT');
  ensureColumn('payment_declines', 'pi_error_code', 'TEXT');
  ensureColumn('payment_declines', 'pi_error_decline_code', 'TEXT');
  ensureColumn('payment_declines', 'pi_error_message', 'TEXT');
  // The intent's value where it has one, else the charge outcome's.
  ensureColumn('payment_declines', 'advice_code', 'TEXT');
  ensureColumn('payment_declines', 'network_advice_code', 'TEXT');
  // charge.outcome
  ensureColumn('payment_declines', 'network_status', 'TEXT');
  ensureColumn('payment_declines', 'outcome_type', 'TEXT');
  ensureColumn('payment_declines', 'outcome_reason', 'TEXT');
  ensureColumn('payment_declines', 'risk_level', 'TEXT');
  ensureColumn('payment_declines', 'risk_score', 'INTEGER');
  ensureColumn('payment_declines', 'outcome_rule', 'TEXT');
  // charge.payment_method_details.card — never the number or the CVC itself.
  ensureColumn('payment_declines', 'card_network', 'TEXT');
  ensureColumn('payment_declines', 'card_cvc_check', 'TEXT');
  ensureColumn('payment_declines', 'card_postal_check', 'TEXT');
  ensureColumn('payment_declines', 'card_3ds_result', 'TEXT');
  ensureColumn('payment_declines', 'card_3ds_result_reason', 'TEXT');
  // What went wrong reading the above from Stripe, when something did. The
  // same text is written to the audit log as payment_decline_diagnostic_error.
  ensureColumn('payment_declines', 'diagnostic_error', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_declines_failed_at ON payment_declines(failed_at);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_declines_sub ON payment_declines(subscription_id, outcome);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_declines_user ON payment_declines(user_id, failed_at);');

  // The joined one-row-per-day shape, for ad-hoc `sqlite3` querying outside the
  // app (the admin page reads the same join through core/dailyMetrics.ts). A
  // day that exists in either table appears exactly once. Dropped and recreated
  // on every boot rather than CREATE VIEW IF NOT EXISTS: a view holds no data,
  // and IF NOT EXISTS would leave a stale definition behind after this file
  // changes shape.
  db.exec('DROP VIEW IF EXISTS daily_metrics_view;');
  db.exec(`
    CREATE VIEW daily_metrics_view AS
    SELECT
      d.day                         AS day,
      d.trial_starts                AS trial_starts,
      d.paid_starts                 AS paid_starts,
      d.cancels                     AS cancels,
      d.payment_failures            AS payment_failures,
      d.registrations               AS registrations,
      d.unique_users                AS unique_users,
      d.pageviews                   AS pageviews,
      x.x_impressions               AS x_impressions,
      x.x_profile_visits            AS x_profile_visits,
      x.google_clicks               AS google_clicks,
      x.google_impressions          AS google_impressions
    FROM daily_metrics d
    LEFT JOIN daily_external_metrics x ON x.day = d.day
    UNION ALL
    SELECT
      x.day, 0, 0, 0, 0, 0, NULL, NULL,
      x.x_impressions, x.x_profile_visits, x.google_clicks, x.google_impressions
    FROM daily_external_metrics x
    WHERE NOT EXISTS (SELECT 1 FROM daily_metrics d WHERE d.day = x.day)
    ORDER BY day;
  `);

  // The billing period (its current_period_end) a quarterly/annual renewal
  // reminder was last sent for — scripts/send-renewal-reminders.mts. Keyed on the
  // period rather than a timestamp so the latch re-arms by itself when the next
  // period starts, and a late or repeated run never sends twice for one renewal.
  ensureColumn('users', 'renewal_reminder_sent_for', 'TEXT');

  // The first-month plan offer (core/planOffer.ts, scripts/send-plan-offers.mts)
  // latch: the subscription id it went out for, so it is sent once per
  // subscription and a member back on a new one is eligible again.
  ensureColumn('users', 'plan_offer_email_sent_for', 'TEXT');

  // The free-period reminder latch (core/freePeriodReminder.ts, sent by
  // scripts/send-trial-reminders.mts): the subscription id it went out for. A
  // subscription has only one first period, so this is once per free period,
  // and a member back later on a new subscription that opens free is reminded
  // again.
  ensureColumn('users', 'free_period_reminder_sent_for', 'TEXT');

  // The Pro interest email (core/proInterest.ts, scripts/send-pro-interest-email.mts)
  // latch: when it went out. Once per member, ever.
  ensureColumn('users', 'pro_interest_email_sent_at', 'TEXT');

  // The free trial without a card (core/noCardTrial.ts). The webhook stamps the
  // subscription id when a subscription carrying the no_card_trial metadata
  // syncs, and the time a card was added to it (a SetupIntent succeeding while
  // that trial runs). Together they answer, without a Stripe call, whether a
  // trialing member still needs to add a card to keep their plan: the account
  // page, the dashboard banner and the trial-end reminder all read them.
  ensureColumn('users', 'no_card_trial_subscription_id', 'TEXT');
  ensureColumn('users', 'no_card_trial_card_added_at', 'TEXT');

  // The weekly free levels email to free accounts (core/freeWeekly.ts,
  // scripts/send-free-weekly.mts): when this account was last sent it. Not a
  // one-shot latch: it spaces the sends (weekly, or about monthly for a quiet
  // account), and the script stamps it just before each send.
  ensureColumn('users', 'free_weekly_sent_at', 'TEXT');

  // ── 7-day money-back guarantee ledger ─────────────────────────────────────
  // One row per guarantee refund request, keyed by the subscription it
  // refunds. Two jobs:
  //
  //   1. The ONE-REFUND-PER-CUSTOMER limit. A new request is refused when any
  //      pending or completed row for a different subscription matches this
  //      account, this canonical email (core/moneyBackGuarantee.canonicalEmail)
  //      or the card that paid (Stripe's per-account card fingerprint). A
  //      'failed' row moved no money and never counts.
  //   2. Crash-safe resumption. The row is claimed ('pending') BEFORE any money
  //      moves, so a double click or a retry after a Stripe hiccup resumes the
  //      same request — Stripe idempotency keys stop a second refund — rather
  //      than starting a new one.
  //
  // DELIBERATELY NOT A FOREIGN KEY, and never deleted with the account: the
  // limit has to survive "delete the account, sign up again with the same card"
  // to mean anything. It is a record kept about a payment to prevent abuse and
  // resolve disputes — the purposes the privacy policy's use (§3) and retention
  // (§6) sections already name. `card_fingerprint` is Stripe's opaque per-card
  // token, not card data.
  db.exec(`
    CREATE TABLE IF NOT EXISTS money_back_refunds (
      id TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      email_canonical TEXT NOT NULL,
      customer_id TEXT,
      card_fingerprint TEXT,
      price_id TEXT,
      tier TEXT,
      cadence TEXT,
      first_invoice_id TEXT,
      first_paid_at TEXT,
      amount_refunded INTEGER NOT NULL DEFAULT 0,
      currency TEXT,
      refund_ids TEXT,
      status TEXT NOT NULL,
      source TEXT NOT NULL,
      feedback TEXT,
      comment TEXT,
      error TEXT,
      requested_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_money_back_refunds_user ON money_back_refunds(user_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_money_back_refunds_email ON money_back_refunds(email_canonical);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_money_back_refunds_card ON money_back_refunds(card_fingerprint);');
  // The updated_at a stalled-request alert was sent for
  // (core/moneyBackServer.ts sweepStalledMoneyBackRequests): one alert per
  // stall, re-armed whenever the request moves again.
  ensureColumn('money_back_refunds', 'stale_alert_for', 'TEXT');

  // ── Courtesy refunds ──────────────────────────────────────────────────────
  // The customer's one refund when it was given outside the guarantee: a full
  // refund marked "Requested by customer" in the Stripe Dashboard (a trial that
  // converted, or a renewal, refunded once as a courtesy). hasPriorMoneyBackRefund
  // reads this beside money_back_refunds, so the one-refund limit sees both.
  // One row per refunded charge; what counts is decided in
  // core/courtesyRefunds.ts. Written by the charge.refunded webhook and by
  // scripts/backfill-courtesy-refunds.mts. Not a foreign key and never deleted
  // with the account, for the same reason as money_back_refunds above.
  db.exec(`
    CREATE TABLE IF NOT EXISTS courtesy_refunds (
      charge_id TEXT PRIMARY KEY,
      refund_ids TEXT NOT NULL,
      customer_id TEXT,
      user_id TEXT,
      email TEXT,
      email_canonical TEXT,
      card_fingerprint TEXT,
      invoice_id TEXT,
      amount_refunded INTEGER NOT NULL,
      currency TEXT,
      refunded_at TEXT NOT NULL,
      source TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_courtesy_refunds_user ON courtesy_refunds(user_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_courtesy_refunds_email ON courtesy_refunds(email_canonical);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_courtesy_refunds_card ON courtesy_refunds(card_fingerprint);');

  // ── Free daily levels email ───────────────────────────────────────────────
  // Subscribers to the pre-open levels digest, captured from the public
  // /<ticker>-gamma-levels pages.
  //
  // DELIBERATELY NOT A `users` ROW, AND NO FOREIGN KEY. A levels subscriber has
  // no account, no password and no tier. About twenty sites across billing and
  // lifecycle email treat the literal string tier='public' as "not a paying
  // customer", five of them cohort queries that would silently stop matching if
  // signups landed anywhere else. And a `users` row created by this form would
  // fall straight into the verify-reminder, verified-never-paid and
  // reactivation cohorts — so somebody who asked for a levels email would begin
  // receiving "finish verifying your account" and "try the trial". They never
  // asked for an account. A separate table means this feature cannot reach that
  // machinery by construction, and can be dropped without touching any of it.
  //
  // `id` is opaque and is what the confirm / unsubscribe links are signed over
  // (core/levelsEmail.ts), so the address never travels in a URL and therefore
  // never lands in an access log, browser history or Referer header.
  //
  // CONSENT RECORD. confirmed_at plus the two IP columns are the proof that a
  // double opt-in actually happened, which is the evidence a complaint or an
  // audit asks for. Both IPs are personal data and belong in the privacy
  // policy's disclosure alongside the rest of what this app records.
  db.exec(`
    CREATE TABLE IF NOT EXISTS levels_subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      confirmed_at TEXT,
      confirm_sent_at TEXT,
      unsubscribed_at TEXT,
      source TEXT,
      signup_ip TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_sent_at TEXT
    );
  `);

  // Convergence, not decoration. CREATE TABLE IF NOT EXISTS silently accepts a
  // table that already exists in ANY shape — including one created by hand at a
  // sqlite3 prompt, which is how this one first reached production. Without the
  // calls below such a table would simply be left as it was found and the
  // divergence would surface later as a runtime error on a column that exists
  // everywhere except the one database that matters. Each ensureColumn is a
  // no-op on a table this file created.
  ensureColumn('levels_subscribers', 'confirmed_at', 'TEXT');
  ensureColumn('levels_subscribers', 'confirm_sent_at', 'TEXT');
  ensureColumn('levels_subscribers', 'unsubscribed_at', 'TEXT');
  ensureColumn('levels_subscribers', 'source', 'TEXT');
  ensureColumn('levels_subscribers', 'signup_ip', 'TEXT');
  ensureColumn('levels_subscribers', 'last_sent_at', 'TEXT');
  // Second half of the consent record: where the confirmation click came from.
  // Added after the table shipped, which is exactly the case ensureColumn is
  // for — and the reason a hand-created table has to be reconciled rather than
  // trusted.
  ensureColumn('levels_subscribers', 'confirm_ip', 'TEXT');
  // The subscriber's chosen ticker: it leads their digest's subject, table and
  // TradingView paste block. NOT NULL with a default because SQLite requires a
  // default to add a NOT NULL column to a table that already has rows, and
  // because a subscriber without a symbol has no sensible digest — SPX is the
  // ticker the search demand behind these pages is about, so it is the safe
  // value for a row that predates this column.
  ensureColumn('levels_subscribers', 'symbol', "TEXT NOT NULL DEFAULT 'SPX'");

  // The daily send reads exactly one predicate: confirmed and not opted out.
  // Partial index so it covers only the rows the send can actually mail, and
  // stays small as unsubscribes accumulate.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_levels_subscribers_sendable
      ON levels_subscribers(confirmed_at)
      WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
  `);

  // A member's Discord or Slack incoming webhook for wall alerts: one per
  // member, used by every rule with the "Discord / Slack" channel on. The
  // address is a secret (anyone holding it can post to that channel), so only
  // the member's own route (app/api/account/alert-webhook) and the delivery
  // worker (scripts/wall-alerts-webhooks.mts) read it, and no response ever
  // carries it back to a browser. failed_at / last_error: the provider said
  // the webhook is gone; the worker sets them and stops posting there, and a
  // new save or a passing test clears them.
  db.exec(`
    CREATE TABLE IF NOT EXISTS wall_alert_webhooks (
      user_id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      provider TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_ok_at TEXT,
      failed_at TEXT,
      last_error TEXT
    );
  `);

  return db;
}

// The one-time backfill for users.free_first_period_subscription_id (see the
// column's note in initDb): every subscription that opened on a $0 invoice and
// never trialed, read off the audit trail. Two scans of audit_events, once.
// Exported for tests/freeFirstPeriodBackfill.test.ts.
export function backfillFreeFirstPeriods(db: DatabaseSync): number {
  const trialed = new Set<string>();
  const syncRows = db
    .prepare(
      `SELECT message FROM audit_events
        WHERE type = 'stripe_subscription_sync' AND message LIKE '%status=trialing%'`,
    )
    .all() as Array<{ message: string }>;
  for (const row of syncRows) {
    const subId = row.message.match(/sub_[A-Za-z0-9]+/)?.[0];
    if (subId) trialed.add(subId);
  }
  const invoiceRows = db
    .prepare(
      `SELECT user_id AS userId, type, message FROM audit_events
        WHERE type = 'stripe_invoice_paid' AND message LIKE '%billing_reason=subscription_create%'
        ORDER BY created_at ASC`,
    )
    .all() as Array<{ userId: string | null; type: string; message: string }>;
  const stamp = db.prepare(`UPDATE users SET free_first_period_subscription_id = ? WHERE id = ?`);
  let stamped = 0;
  for (const { userId, subId } of freeFirstPeriodsFromAudit(invoiceRows, trialed)) {
    stamped += Number((stamp.run(subId, userId) as { changes: number | bigint }).changes);
  }
  return stamped;
}

export function getDb(): DatabaseSync {
  if (cachedDb) return cachedDb;
  cachedDb = initDb();
  return cachedDb;
}
