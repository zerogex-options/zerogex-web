.PHONY: integration-assets bookmap-addon help install dev build rebuild start stop restart logs status users x-handles referrals attribute-referral send-403-notice migrate migrate-tiers all-to-pro delete-user restore-account seed-founders grant-founding grant-founding-on-existing-sub apply-founding-lifetime founding-demote founding-cohort-revoke-backfill unit-failure-alert activate-late-founder extend-trial gift-month quarterly-receipt foh-revenue foh-donation-reminder signup-alarm set-cancellation pause-subscription resume-subscription cancel-subscription reactivate-member honor-winback-discount recover-orphan-payment unwind-orphan-recovery reinstate-paid-period backfill-recovery-pointers scan-orphan-payments orphan-payment-alerts clear-zombie-customers backfill-daily-metrics backfill-payment-declines audit-trial-conversions decline-by-source decline-timing decline-diagnostics normalize-utm-sources open-invoice-recovery resend-payment-failed send-founder-notes payment-failure-roundup sync-search-console search-console-report indexnow webhook-health cancellation-alerts trial-reminders trial-engagement renewal-engagement trial-value-nudge payment-failed-preview verified-never-paid verify-reminders daily-levels preopen-read free-weekly levels-subscribers winback return-intent cancel-reason-followup reactivation backfill-reactivation-entitlement checkout-recovery founding-final-call public-cohort cancellations churn-breakdown scan-late-discount-reconcile scan-trial-activation backfill-refund-audit backfill-courtesy-refunds enable-portal-cancel-reasons save-url reset-save-latch gex-rank-backtest forecast-range-width diagnose-user subscriber-headcount verify-bucket-migration reset-user-for-testing dedupe-payment-methods grant-partner-pro revoke-partner move-partner-promo partner-grant-expiry partner-grant-revoke-backfill partners partner-commissions repair-refund-commissions backup-monitoring import-traffic-history backup-auth auth-backups-prune janitor janitor-noconfirm email-audit clean deploy logo og-check verify-gate blog-images ninjatrader-package trace-payment-claim void-stale-invoices duplicate-accounts renewal-reminders plan-offers pro-interest-email money-back-refund setup-pricing setup-sale setup-holiday-sale setup-black-friday setup-billing-portal money-back-sweep enforce-payment-grace no-card-trials
help:
	@echo "ZeroGEX Web - Available Commands:"
	@echo ""
	@echo "  make install    - Install dependencies"
	@echo "  make dev        - Run development server"
	@echo "  make build      - Build for production"
	@echo "  make rebuild    - Build beside the live site, swap it in, restart PM2 (a failed build leaves the site up)"
	@echo "  make rollback   - Put the previous build back live (run again to undo)"
	@echo "  make start      - Start PM2 process"
	@echo "  make stop       - Stop PM2 process"
	@echo "  make restart    - Restart PM2 process"
	@echo "  make logs       - View PM2 logs (live)"
	@echo "  make status     - Check PM2 status"
	@echo "  make users      - Print auth users + entitlements (TIER=Admin|Pro|Basic, AUTH=L|G|A, PAID=yes, TRIAL=yes, X_ONLY=yes, EMAIL_ONLY=yes)"
	@echo "                    Founder column: E=eligible, R=redeemed (intro 12mo), L=lifetime 25% off"
	@echo "  make x-handles  - List only users who registered an X/Twitter handle (email + @handle). EMAIL_ONLY=yes for just emails"
	@echo "  make referrals  - Print the referral ledger + per-referrer summary (signups, rewards, banked months)"
	@echo "  make attribute-referral EMAIL=<referee> REF=<code-or-email> - Manually tie an organic signup to a referrer (back-attribution). REWARD=1 also grants the referrer's free month if the referee already converted to paid (the webhook won't). DRY_RUN=1 to preview, YES=1 to apply"
	@echo "  make send-403-notice                     - One-off: notify the 10 API users hit by the 2026-08-31 scope-enforcement 403s (excludes Jim, answered personally). DRY_RUN=1 to preview, ONLY=<addr> to test one, YES=1 to send"
	@echo "  make migrate    - Force the auth DB's lazy migration to run now (use after --start-from <step> deploys that add new columns)"
	@echo "  make migrate-tiers - Migrate legacy starter/elite users to basic/pro (DRY_RUN=1 to preview)"
	@echo "  make backfill-daily-metrics - Rebuild the one-row-per-day metrics table behind Admin->Monitoring->Growth, and print the relationship tests. DAYS=<n> to limit the window, X_CSV=<path> / GOOGLE_CSV=<path> / COMBINED_CSV=<path> to import an X or Search Console export, REPORT=0 to skip the readout"
	@echo "  make audit-customers   - Trace a sample of real customers through the growth dashboard's classification (read-only). EMAIL=<addr> for one customer, EVENTS=0 for a summary"
	@echo "  make backfill-stripe-invoices - Import real Stripe invoice history into stripe_invoice_history so the renewal metrics on Admin->Monitoring->Growth can see renewals that predate the invoice audit trail. Read-only against Stripe. SINCE=<YYYY-MM-DD> / LIMIT=<n> / DRY_RUN=1"
	@echo "  make backfill-payment-declines - Rebuild the decline history behind Admin->Monitoring->Stripe->Payment Declines: reconstruct every past failed charge from the audit log, settle each against the invoice ledger, then re-read Stripe for the issuer's actual decline code. Read-only against Stripe. SKIP_STRIPE=1 for pass 1 only, LIMIT=<n>, RECHECK=1 to re-read invoices an earlier run already fetched, DRY_RUN=1"
	@echo "  make audit-trial-conversions - READ-ONLY forensic audit of why trial conversions fail: payment-method type, SetupIntent completion, attempts actually made, first decline reason off the FAILED charge, and whether each unpaid invoice still has a retry scheduled. Writes nothing anywhere. DAYS=<n>, LIMIT=<n>, JSON=<path>"
	@echo "  make decline-by-source - READ-ONLY. Decline rate by the acquisition channel that acquired each member, with a real denominator on both sides and a 95% interval on every rate. Answers whether a slice of the lost conversions was ever a billing problem at all. Writes nothing. DAYS=<n> (0 = all time), SCOPE=first|all, JSON=<path>"
	@echo "  make orphan-payment-alerts - Daily sweep (systemd timer) for members who PAID and were left with nothing, emailing the operator about anything new. Detection only — every command it prints is a dry run. DRY_RUN=1 to print the email instead of sending, PREVIEW_TO=<addr> to check the layout, TO=<addr> to redirect, DAYS=<n> lookback"
	@echo "  make decline-diagnostics - READ-ONLY. Where each recent payment failure died: issuer decline vs Stripe Radar block vs never sent to the network (outcome.network_status), with Radar risk, decline/network/advice codes, CVC/postal/3DS checks and any Stripe read that failed at capture. Runs two read-only sqlite3 queries against the auth DB, writes nothing. DAYS=<n> (default 30), AUTH_DB_PATH=<path>"
	@echo "  make decline-timing - READ-ONLY. Tests whether insufficient-funds declines persist because the retries land before payday: how long Stripe actually kept trying, and whether invoices whose window crossed the 1st or 15th recovered any better. Designed to be able to come back negative. Writes nothing. DAYS=<n> (0 = all time, the default), CATEGORY=<name|all>"
	@echo "  make normalize-utm-sources - Rewrite stored acquisition sources (users.signup_utm_source, page_view_events.utm_source) to match what sanitizeUtmSource produces today, so one channel tagged two ways stops reading as two channels. DRY RUN by default; YES=1 to apply. Re-run whenever UTM_SOURCE_ALIASES changes"
	@echo "  make open-invoice-recovery - Find revenue that is STILL COLLECTIBLE: invoices Stripe stopped retrying but never voided, whose hosted payment pages are still live, on accounts that have lapsed. DRY RUN by default (prints the money, sends nothing); YES=1 to send one email each, PREVIEW_TO=<addr> to see the email, SKIP=<emails or invoice ids> to leave people alone (e.g. ones you wrote to yourself; repeat it on the YES=1 run), DAYS=<n>, LIMIT=<n>"
	@echo "  make resend-payment-failed - Re-send the payment-failed email, as it reads today (signed /pay link, no Stripe URL), to members sent it in the last DAYS days (default 7) whose invoice is still unpaid and whose subscription Stripe is still retrying. For the copies that carried the Stripe link and may have gone to spam. One resend per invoice. DRY RUN by default; YES=1 to send, PREVIEW_TO=<addr> to get one real one first, SKIP=<emails or invoice ids> to leave people alone (e.g. ones you wrote to yourself; repeat it on the YES=1 run), BEFORE=<iso> to skip anyone emailed after a cutoff, LIMIT=<n>"
	@echo "  make send-founder-notes FILE=<doc> - Send the hand-written founder notes in an outreach doc (its fenced 'note' blocks; format in frontend/core/founderNotes.ts) through Resend, from Michael with his signature (photo, title, tagline) and Reply-To and Bcc to Michael@zerogex.io, instead of pasting each draft into a mail client. Notes end at the sign-off (\"Best,\"); the signature is added. Every note is re-checked at send time: the invoice is still open and belongs to that member, the subscription is not canceled or set to cancel, the member's access matches what the note says about it (access: on is skipped once access has ended; access: off waits until it has), and its send-after has passed. One note per invoice, ever. DRY RUN by default (prints every email in full); PREVIEW_TO=<addr> to get them all yourself first, YES=1 to send, SKIP=<emails or invoice ids> to leave people alone (repeat it on the YES=1 run), FOUNDER_NOTE_FROM=<sender> to change the From"
	@echo "  make payment-failure-roundup [DAYS=7] - READ-ONLY. Everyone with a failed payment in the last DAYS days, in one file to hand over for a follow-up round: whether the grace timers run, every failed invoice and how it stands, each member's billing emails and access changes, and diagnose-user for everyone still unpaid. Writes ~/payment-failures-<UTC time>.txt (OUT=<path> to change)"
	@echo "  make sync-search-console - Pull daily clicks+impressions from Google Search Console into the daily metrics rollup (runs on a timer; see deploy/steps/099.search-console). DAYS=<n> for the window (default 14, use 480 for a full ~16-month backfill), END=<YYYY-MM-DD> to end elsewhere, DRY_RUN=1 to fetch and print without writing"
	@echo "  make search-console-report - Read-only: one page's search queries before vs after, from Google Search Console. PAGE=<path> (default /spx-gamma-levels), QUERY=<text>, BY=query|page, DAYS=<n> (default 28), SPLIT=<YYYY-MM-DD> to compare around a change"
	@echo "  make indexnow   - Tell Bing and the other IndexNow engines which pages changed since the last run (the weekday 17:43 ET timer runs this). DRY_RUN=1 to print only, ALL=1 to send every sitemap page (once, after setup), URLS=\"<url> <url>\" for specific pages"
	@echo "  make all-to-pro - Promote every non-admin user to pro (DRY_RUN=1 to preview)"
	@echo "  make delete-user EMAIL=<email> - Delete a user (DRY_RUN=1 to preview, YES=1 to skip prompt)"
	@echo "  make restore-account EMAIL=<email> - Restore an account its member deleted from the Account page, when they ask to come back: the same account and history sign in again with the same password or Google/Apple link. The subscription deleting canceled, API keys and wall alerts stay gone. Needs the exact stored address (diagnose-user shows it); refuses while another live account is on the same inbox. Sends no email. Dry run by default, YES=1 to apply"
	@echo "  make seed-founders - Flag current users as founding_eligible (DRY_RUN=1 to preview, YES=1 to apply, BEFORE=<iso> for cutoff)"
	@echo "  make grant-founding EMAIL=<email> [GRANT_FOUNDING_TIER=pro] - Manual founding comp: set tier + founding_eligible=1 in one shot (DRY_RUN=1 to preview)"
	@echo "  make activate-late-founder EMAIL=<email> [TIER=basic|pro] [CADENCE=monthly|annual] [TRIAL_DAYS=N|TRIAL_END=<iso>] - Mint a founding-rate Stripe Checkout link for a member who missed the July-1 deadline (DRY_RUN=1 to preview, YES=1 to mint)"
	@echo "  make grant-founding-on-existing-sub EMAIL=<email> [TIER=pro] [CADENCE=annual] [PRORATION=always_invoice|create_prorations|none] - Convert an EXISTING paying member's live subscription to the founding rate in place (swap plan + founding coupon + metadata.founding=1, so the webhook grants founding + schedules the lifetime 25%-off). The has-a-sub twin of activate-late-founder. DRY_RUN=1 to preview, YES=1 to apply"
	@echo "  make apply-founding-lifetime - One-time batch: apply the founding lifetime 25%-off coupon to founders past month 11 that the event-driven webhook misses (annual founders emit no mid-year events). Idempotent; run once the cohort's intro year ends (~mid-2027). EMAIL=<addr> for one member, FORCE=1 to ignore the 11-month gate, DRY_RUN=1 to preview, YES=1 to apply"
	@echo "  make founding-demote [DRY_RUN=1|YES=1] - Founding-cohort demotion sweep: comped founding-eligible users who never redeemed the rate revert to tier=public AND their API keys are revoked. Driven by the founding-cohort-demotion systemd timer. Needs ZEROGEX_API_TOKEN + ZEROGEX_ADMIN_TOKEN for the revocation leg; exits non-zero if keys could not be revoked"
	@echo "  make founding-cohort-revoke-backfill [DRY_RUN=1|YES=1] - Revoke API keys for accounts the demotion sweep already downgraded but never deprovisioned (the 2026-07-01 batch), and retry any revocation that failed mid-sweep. Skips anyone who has since returned to Pro"
	@echo "  make unit-failure-alert UNIT=<unit> [DRY_RUN=1] - Email the operator that a scheduled unit failed. Wired into units via OnFailure=zerogex-web-alert@%n.service; you should not need to run it by hand except to test that the recipient resolves"
	@echo "  make extend-trial EMAIL=<email> (EXTEND_DAYS=N | TRIAL_END=<iso>) - Manually lengthen one customer's free trial by pushing out Stripe trial_end; re-arms the ~48h reminder so the reminder + trial->paid cutover still run automatically (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make gift-month EMAIL=<email> [MONTHS=1-3] [NOTE=<text>] - Goodwill free month(s) for a PAYING member: credits N months of their plan to their Stripe balance, so the next renewal costs nothing and billing resumes after; status, plan and billing date unchanged. One per member per day. Sends no email (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make reactivate-member EMAIL=<email> [DAYS=21] [TIER=basic|pro] [CADENCE=monthly|quarterly|annual] [PRICE=price_...] [PAYMENT_METHOD=pm_...] - Bring a CHURNED member back on a goodwill trial with NOTHING for them to do: re-creates their subscription in Stripe on the card already on file, with an absolute trial_end. The webhook grants the tier and sends the welcome-back email. Use extend-trial instead while they still HAVE a trialing sub. DRY_RUN=1 to preview, YES=1 to apply"
	@echo "  make quarterly-receipt - Interactive end-to-end quarterly FOH receipt: prompts for amount/quarter/date, updates content/giving/totals.json, commits, pushes, and rebuilds. Never posts to X — prints the tweet for you to paste. Optional flags: AMOUNT=<usd> QUARTER=<label> DATE=<YYYY-MM-DD> EMAIL=<addr> NO_PUSH=1 NO_REBUILD=1 YES=1 DRY_RUN=1"
	@echo "  make foh-revenue [QUARTER=<label>] - Print a quarter's gross subscription revenue and the Folds of Honor donation it owes, straight from Stripe's invoice API (no Sigma needed). Defaults to the quarter that most recently closed. Read-only"
	@echo "  make foh-donation-reminder - Send the quarterly FOH reminder email to the admin (fully self-contained instructions inside). Meant for cron on the 5th of Jan/Apr/Jul/Oct; TO=<addr> overrides the FOH_REMINDER_EMAIL env; QUARTER=<label> overrides the auto-detected closing quarter; DRY_RUN=1 to preview"
	@echo "  make set-cancellation EMAIL=<email> (OFF=1 | ON=1) - Flip one customer's cancel_at_period_end: OFF=1 stops a scheduled cancel (renews, or converts a trial to paid); ON=1 schedules a cancel at period end, and on a paused plan ends the pause too, as the Account page's Cancel does (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make pause-subscription EMAIL=<email> MONTHS=1-3 - Pause one member's monthly subscription on their behalf, exactly as the Account page's Pause instead of canceling does: no access and no charge for MONTHS, then it resumes on its own. The preview lists the bills it skips and the next charge date, which is what to tell them; on a Pro plan it also says their API key is revoked for good and where to make a new one. Refuses past-due, non-monthly and already-paused subs; FORCE=1 also clears a scheduled cancel. Sends no email. Dry run by default, YES=1 to apply"
	@echo "  make resume-subscription EMAIL=<email> - End one member's pause now, on their behalf, exactly as the Account page's Resume now does: access comes back and billing carries on at the usual monthly date. A scheduled cancel stays, so a member who paused and then canceled gets back the access their cancel email promised and the plan still ends at period end with nothing charged. Flags a period whose bill the pause already voided. Sends no email. Dry run by default, YES=1 to apply"
	@echo "  make honor-winback-discount EMAIL=<email> - Honor the manual 'reply discount' win-back offer: apply a percent-off-for-one-year coupon alongside any existing discounts and (default) stop a scheduled cancel so the sub converts/renews on the card on file. Defaults to the standing STRIPE_COUPON_WINBACK_* coupon for the member's plan, i.e. the rate WINBACK_DISCOUNT_LABEL advertises. COUPON=<id> pins an exact coupon; PERCENT=N makes that rate BINDING (refuses rather than granting a different one); CREATE_COUPON=1 mints/reuses a coupon at PERCENT and is picked over the standing one; an EARLIER win-back coupon on the sub is superseded rather than stacked (STACK=1 keeps it, other discount families are always preserved); KEEP_CANCELLATION=1 leaves the cancel intact. Refuses a paused plan (end the pause first with resume-subscription). DRY_RUN=1 to preview, YES=1 to apply"
	@echo "  make scan-orphan-payments [SINCE_DAYS=120] [VERBOSE=1] - Sweep every paid Stripe invoice for members who paid in full and are still on a free tier (the ones who never wrote in). Read-only; prints the recover-orphan-payment command for each hit"
	@echo "  make trace-payment-claim [EMAIL=<email>] [AMOUNT=29.50] [DATE=2026-09-13] [LAST4=3392] - Answer 'you charged me' with evidence. Sweeps the WHOLE Stripe account by CARD FINGERPRINT, not by customer, so a charge on a second customer, a guest charge with no customer, or an incomplete PaymentIntent cannot hide. Read-only. Run this BEFORE telling anyone they were not charged"
	@echo "  make void-stale-invoices [SINCE_DAYS=365] [EMAIL=<email>] [VERBOSE=1] - Void open invoices that can no longer buy the access they bill for (subscription gone, period already elapsed) — paying one takes money and grants nothing. Dry-run by default, YES=1 to apply; voiding is final"
	@echo "  make duplicate-accounts [MAX_PER_IP=20] [SHAPE=trial_recycled] [EXCLUDE_IP=<ip>] [SINCE_DAYS=N] [VERBOSE=1] - Find members holding more than one account, grouped by shared IP from the audit log. Ranks clusters by what they would cost if real (two paying accounts first, then a recycled trial) and prints the HANDOFF: how long after one account went quiet the next was created. Read-only; a shared address is a pointer, not proof"
	@echo "  make gmail-duplicates - List Gmail inboxes that hold more than one account (spellings that differ only by dots, a +tag or googlemail.com), with tier, subscription status, last seen and how each signs in. For deciding by hand what to merge; merges nothing. Read-only"
	@echo "  make clear-zombie-customers - NULL stripe_customer_id on rows with no subscription (APPLY=1 to write, dry-run by default)"
	@echo "  make webhook-health - Stripe webhook health summary (errors/orphans/failed payments, last 24h + 7d)"
	@echo "  make signup-alarm  - Check the trailing registration rate and email the operator if signups have flatlined. Runs hourly via systemd (step 096); FORCE=1 bypasses the active-hours/cooldown gates, DRY_RUN=1 previews without sending, WINDOW=<h>/MIN=<n> override thresholds"
	@echo "  make trial-engagement - Review trials by whether the member has used the product since signup (read-only, DORMANT_ONLY=1 to filter)"
	@echo "  make renewal-engagement - Review ACTIVE subscribers by whether they have used the product before their renewal (read-only, DORMANT_ONLY=1 to filter)"
	@echo "  make trial-reminders - Send ~48h-before-trial-end reminder emails, and the same notice before the first real charge after a free first month (DRY_RUN=1 to preview, YES=1 to send, PREVIEW_TO=<email> for a sample, add FREE_PERIOD=1 for the free-month one or FREE_AFTER_TRIAL=1 for the trial reminder when the month after the trial is free, RENDER=<email> to dry-run one member's real copy to files without sending)"
	@echo "  make renewal-reminders - Email members whose QUARTERLY plan renews within 7 days or ANNUAL plan within 30 days (auto-renewal notice; once per renewal via users.renewal_reminder_sent_for). Daily systemd timer (step 099). DRY_RUN=1 lists who is due (the default), YES=1 sends, PREVIEW_TO=<email> sends one sample (add FREE_PERIOD=1 for the wording a free first quarter or year gets)"
	@echo "  make plan-offers - Email monthly members a few days before their FIRST renewal with the longer plans on their tier (annual, quarterly) and what each costs per month; honors the marketing opt-out; once per subscription via users.plan_offer_email_sent_for. Daily systemd timer (step 099). DRY_RUN=1 lists who is due (the default), YES=1 sends, PREVIEW_TO=<email> sends one sample"
	@echo "  make pro-interest-email - Email Basic members who tried to open a Pro page in the last DAYS days (default 14): what Pro adds and what switching means for each of them today. Sent by hand, once per member (users.pro_interest_email_sent_at); honors the marketing opt-out; skips past-due, canceling and paused members. Dry run by default (who gets which version, who is left out and why), YES=1 sends, PREVIEW_TO=<email> sends one sample of each version, EXCLUDE=a@x.com,b@y.com leaves people out"
	@echo "  make money-back-refund EMAIL=<email> - Honor a 7-day money-back guarantee request that came in by email, or finish one the Account page could not: the SAME path as the self-serve button (full refund, immediate cancel, access + API keys removed, confirmation email, counts as their one refund). Dry run by default; YES=1 applies; REASON=<stripe feedback> COMMENT=\"...\" optional; FORCE=1 honors it outside the window / past the one-refund limit (goodwill)"
	@echo "  make setup-pricing - Create the quarterly Stripe prices (Basic 75 USD / Pro 115 USD every 3 months, on the existing products) and the 10-USD-off-monthly-for-12-months promo coupon, and print the .env.local lines. Dry run by default; YES=1 creates. VERIFY=1 instead checks every configured price and coupon against what the pricing page shows and fails loudly on any mismatch — run it before and after changing billing env"
	@echo "  make setup-holiday-sale - Create the 2026 holiday sale coupon (40% off every payment in a first-time member's first 12 months, any plan, paid today, through Thursday, December 31) and print the .env.local lines (STRIPE_COUPON_HOLIDAY_SALE, HOLIDAY_SALE_START_AT, HOLIDAY_SALE_END_AT). Dry run by default; YES=1 creates. VERIFY=1 checks the live coupon and window instead. See docs/holiday-sale-2026-runbook.md"
	@echo "  make setup-sale SALE=<id> - The same for any sale in frontend/core/sale.ts (holiday_2026, black_friday_2026). Same flags: YES=1, VERIFY=1, START_AT=, END_AT=, COUPON_ID="
	@echo "  make setup-black-friday - The Black Friday 2026 sale (50% off, ended December 1): make setup-sale SALE=black_friday_2026. VERIFY=1 still checks its coupon. See docs/black-friday-2026-runbook.md"
	@echo "  make money-back-sweep - List money-back refund requests that stopped part-way (still pending 30+ minutes after their last activity), e.g. the app restarted between the refund and the cancel. Dry run by default; YES=1 emails the operator once per stall. Hourly systemd timer (step 099)"
	@echo "  make setup-billing-portal - Point the Stripe billing portal at every configured plan (monthly, quarterly, annual; both tiers) and make a plan switch during the free trial end the trial. Dry run by default; YES=1 applies. Run it AFTER make restart when prices change: the webhook maps prices to tiers through the same env"
	@echo "  make trial-value-nudge - Send the mid-trial (~day 2) value/activation nudge to current trialers, ahead of the day 3-7 cancel wave (DRY_RUN=1 to preview, YES=1 to send, PREVIEW_TO=<email> for a sample, add PREVIEW_VARIANT=comeback for the version sent to trialers who have not been back, WINDOW_HOURS=N to tune the window)"
	@echo "  make card-expiry-reminders - Email active subscribers whose card on file expires within ~45 days so they update it before a renewal fails (DRY_RUN=1 to preview, YES=1 to send, PREVIEW_TO=<email> for a sample, THRESHOLD_DAYS=N / LIMIT=N to tune)"
	@echo "  make payment-failed-preview - Send yourself a sample of the payment-failed dunning email (PREVIEW_TO=<email>; FINAL=1 for the retries-exhausted variant, NO_CARD=1 for the neutral fallback)"
	@echo "  make verified-never-paid - Send the founder-voice trial-nudge to users who signed up + verified but never opened checkout. Skips anyone unsubscribed from marketing (counted every run, named on DRY_RUN=1); each email carries a one-click unsubscribe (DRY_RUN=1 to preview, YES=1 to send, PREVIEW_TO=<email> for a sample, add PREVIEW_ASSISTANT=ChatGPT to preview the edition for sign-ups who arrived from an AI assistant, LAG_HOURS=<n> to override the 2h default)"
	@echo "  make daily-levels        - Send the free pre-open levels digest to confirmed levels-email subscribers. Sends nothing without YES=1. DRY_RUN=1 prints the per-symbol freshness verdict + the rendered body, PREVIEW_TO=<email> mails one sample, FORCE=1 skips the 08:30-09:25 ET window (not the trading-day or freshness guards), LIMIT=<n> / THROTTLE_MS=<n> (default 250 ms between Resend calls) bound a run. Safe to re-run: anyone already sent that day's digest is skipped, so after a partial failure YES=1 FORCE=1 mails only the people it missed"
	@echo "  make preopen-read      - Today's Read by email before the open, to every member with paid access (tier basic/pro, not stopped): the dashboard's read for SPX, the key levels and all six symbols. Sends nothing to members without YES=1. AUTO=1 is what the weekday timer runs: ONE preview to you until PREOPEN_READ_LIVE=1 is in frontend/.env.local, then the real send. DRY_RUN=1 prints the freshness verdicts, the email and who would get it; PREVIEW_TO=<email> mails one copy; FORCE=1 skips the 08:30-09:25 ET window (not the trading-day or freshness guards); LIMIT=<n> / THROTTLE_MS=<n> bound a run. Safe to re-run: anyone already sent that day's read is skipped"
	@echo "  make free-weekly       - The weekly free levels email to free accounts (Sunday evening): the SPX-led levels table, a one-click link to get it every trading morning, and the plans line. Weekly for accounts active in the last 90 days, about monthly up to a year, then never; skips anyone on the daily email or opted out. AUTO=1 is what the Sunday timer runs: ONE preview to you until FREE_WEEKLY_LIVE=1 (and MARKETING_POSTAL_ADDRESS) are in frontend/.env.local, then the real send, at most FREE_WEEKLY_LIMIT (default 600) a run. DRY_RUN=1 prints who is due and why the rest are not; PREVIEW_TO=<email> mails one copy; YES=1 sends; FORCE=1 skips the weekend 10:00-21:00 ET window; LIMIT=<n> / THROTTLE_MS=<n> bound a run"
	@echo "  make levels-subscribers  - Read-only readout of the free levels email list: the double opt-in rate, the funnel, and the split by preferred symbol and signup page. JSON=1 for machine-readable output"
	@echo "  make verify-reminders - Send the founder-voice 'finish verifying to unlock the trial' nudge to users who signed up but never confirmed their email (mints a fresh 24h verify link; DRY_RUN=1 to preview, YES=1 to send, PREVIEW_TO=<email> for a sample, LAG_HOURS=<n> to override the 2h default)"
	@echo "  make winback - Send the ~1-month-after-churn win-back email to lapsed subscribers (what's new + a discount, no pressure). Skips anyone unsubscribed from marketing and names them; each email carries a one-click unsubscribe. DIGEST=1 [DIGEST_TO=<email>] emails you the recipient list + draft and sends nothing (weekly review); YES=1 delivers; DRY_RUN=1 previews; PREVIEW_TO=<email> sends one sample; PREVIEW_MODE=auto|promo|none forces a variant; LAG_DAYS/LOOKBACK_DAYS override the window"
	@echo "  make cancel-reason-followup - One email to members who canceled in the last DAYS (default 7) saying \"Too expensive\" (50% off for 12 months: a one-click save if they still have access, a come-back link if it has ended) or \"Too complex\" (My Dashboard + the Education hub). Once per member, ever. DRY_RUN=1 lists who gets which email and why others were skipped; PREVIEW_TO=<email> sends you all four versions; YES=1 sends; LIMIT=N caps a run"
	@echo "  make return-intent - Answer churned members who logged back in on their own (no discount, no trial claim; per-reason copy from their cancel survey). DIGEST=1 [DIGEST_TO=<email>] emails you the list + draft and sends nothing; YES=1 delivers (the daily timer's mode); DRY_RUN=1 previews with a per-member skip tally; PREVIEW_TO=<email> sends one sample; COOLDOWN_DAYS/QUIET_HOURS/MAX_LOGIN_AGE_DAYS tune the windows; LIMIT caps a run"
	@echo "  make reactivation - Send the second-touch reactivation email (extended free trial) to cold verified-never-paid signups who signed up >=21d ago. DIGEST=1 [DIGEST_TO=<email>] emails you the recipient list + draft and sends nothing (review); YES=1 delivers; DRY_RUN=1 previews; PREVIEW_TO=<email> sends one sample; LAG_DAYS/LOOKBACK_DAYS override the 21d/3650d window; LIMIT=<n> caps the drip (default 50; 0=unlimited)"
	@echo "  make backfill-reactivation-entitlement - Grant the extended-trial entitlement (users.reactivation_email_sent_at) to accounts a campaign email already promised it to but never stamped, so checkout honors it. CAMPAIGN=<audit key> selects the send (default product_update_2026_08); EMAIL=<addr> does one account; DRY_RUN=1 lists, YES=1 applies"
	@echo "  make checkout-recovery - Send the one-shot abandoned-checkout recovery nudge to users who started Stripe Checkout but never subscribed (promo copy quotes the live Basic/Pro rates from Stripe). Skips anyone unsubscribed from marketing (counted every run, named on DRY_RUN=1); each email carries a one-click unsubscribe. Fired by the checkout-recovery systemd timer. DRY_RUN=1 previews, YES=1 sends, PREVIEW_TO=<email> for a sample, PREVIEW_FOUNDING=1 for the founding variant, LAG_HOURS/LOOKBACK_HOURS override the window"
	@echo "  make founding-final-call - Send the one-shot founding final-call urgency email to founding-eligible non-redeemers before the lock-in deadline (quotes live founding rates from Stripe; no-op once the deadline passes). DRY_RUN=1 previews, YES=1 sends, PREVIEW_TO=<email> for a sample"
	@echo "  make grant-partner-pro EMAIL=<email> [DAYS=90] [COMMISSION_BPS=3000] [WINDOW_MONTHS=12] [PROMO_CODE=...] [COUPON_ID=...] [DISCLOSURE_URL=...] [X_HANDLE=...] - Activate a Creator Partner: flips partner_tier='creator', stamps Pro grant, registers the Stripe promotion_code, optionally sets the X handle (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make revoke-partner EMAIL=<email> [KEEP_STRIPE_PROMO=1] - Wind down a Creator Partner: clears partner_* state, deactivates the Stripe promo code, downgrades tier if no paying sub AND revokes their API keys when it does. Keeps referral_code + accrued commission ledger. Needs ZEROGEX_API_TOKEN + ZEROGEX_ADMIN_TOKEN for the keys; exits non-zero if they could not be revoked (retry: make partner-grant-revoke-backfill YES=1). (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make move-partner-promo PROMO_CODE=<code> [COUPON_ID=...] - Move a Creator Partner's typed code (e.g. PCB25) onto the current audience coupon, keeping the code: switches off the old Stripe promotion code, creates the same code on the new coupon with the partner metadata. Use after STRIPE_COUPON_PARTNER_AUDIENCE changes. Leaves the Pro grant and commission terms alone. EMAIL= instead of PROMO_CODE= also works (DRY_RUN=1 to preview, YES=1 to apply)"
	@echo "  make partner-grant-revoke-backfill [DRY_RUN=1|YES=1] - Revoke API keys for partners taken off the program (Pro grant expired, or make revoke-partner) whose keys were never deprovisioned, and retry any revocation either one failed to make. Skips partners who are on Pro now (paying for it)"
	@echo "  make partner-grant-expiry - Sweep expired Creator Partner Pro grants and downgrade to public (DRY_RUN=1 to preview, YES=1 to apply). Driven daily by systemd timer; this target is the same thing the timer fires."
	@echo "  make partners [EMAIL=<partner>] [SIGNUPS=1] - Roster of every Creator Partner: X handle, referral + promo codes, signups and how many pay, commission rate/window, Pro-grant expiry, activation date, disclosure URL. SIGNUPS=1 (or EMAIL=) lists each partner's signups: who, when, where they stand now, what they've paid and the commission on it. The 'who are my partners' view."
	@echo "  make partner-commissions [EMAIL=<partner>] [FULL=1] [STATUS=accrued|paid|reversed] - Print the Creator Partner commission ledger: per-partner totals and (with --full) full row-by-row view. Use at month-end to figure out payouts."
	@echo "  make repair-refund-commissions [YES=1] - Find refunds whose Creator Partner commission was never reversed because the refund webhook could not see the charge's invoice (logged as '(no invoice — one-off charge)'). Re-reads each invoice from Stripe. Dry run by default; YES=1 reverses still-accrued commissions and appends audit rows naming the invoice. Already-paid commissions are listed for a manual clawback. Run before month-end payouts"
	@echo "  make public-cohort - Break the tier='public' cohort into reactivation segments (EMAILS=1 for paste-ready lists, COHORT=<key> to filter, SHOW_LAST_LOGIN=1 to split warm/cold/never, WARM_DAYS=<n> to tune, SINCE=<YYYY-MM-DD> to filter to signups on/after a date)"
	@echo "  make cancellations - List customers who canceled and when (pending = clicked Cancel, still has access; lapsed = subscription ended). STATUS=pending|lapsed to filter, EMAILS=1 for a recipient list, CSV=1 to export, SINCE=<YYYY-MM-DD> for cancellations on/after a date"
	@echo "  make cancellation-alerts - Email yourself one alert per cancellation that SAID WHY, at the moment the member clicks Cancel and answers the survey. Churn carrying no reason at all is skipped, and so is the terminal 'lapsed' row (it repeats the same survey answer weeks later, after the save window has closed). Sweeps the audit log (so a failed send retries instead of vanishing) and latches each event once. Driven every 15m by the cancellation-alerts systemd timer. DRY_RUN=1 to preview, SINCE=<YYYY-MM-DD|iso> to backfill history, PREVIEW_TO=<email> for a sample, MARK_ONLY=1 to silence a backlog without emailing (ignores LIMIT — it takes the whole backlog), KIND=pending|lapsed|both (default pending), INCLUDE_SILENT=1 to also see churn that captured no reason, LIMIT=<n>/LOOKBACK=<hours>/THROTTLE_MS=<ms> to tune, TO=<email> to override the recipient"
	@echo "  make churn-breakdown - Diagnose a cancellation spike: split recent cancels into trial-abandon vs paid-cancel vs lapsed (and lapses into payment-failed vs voluntary/expired), by tier, tenure (trial-cliff detector), signup source, daily timeline, and captured cancel reasons. WINDOW=<days> (default 14) or SINCE=<YYYY-MM-DD> to set the window, CSV=1 for per-user rows"
	@echo "  make backfill-courtesy-refunds [SINCE=<YYYY-MM-DD>] - Record past courtesy refunds (full, \"Requested by customer\", outside the money-back guarantee) so each counts as that customer's one refund. Dry run unless YES=1"
	@echo "  make backfill-refund-audit - Write the refund_issued audit rows for refunds issued before the webhook recorded them (idempotent, rows carry the refund's own timestamp). DRY_RUN=1 to preview, YES=1 to write, SINCE=<YYYY-MM-DD>, LIMIT=<n>"
	@echo "  make enable-portal-cancel-reasons - Turn on the Stripe billing-portal cancellation survey (feedback + free-text) so future cancels record a WHY. DRY_RUN=1 to preview, YES=1 to apply. CHANGES THE LIVE CUSTOMER PORTAL"
	@echo "  make gex-rank-backtest [SYMBOL=NQ] [SESSIONS=120] - Measure whether GEX rank actually predicts where price reacts, against a shuffled-label null and a random-strike control, bucketed by distance from the open. Needs ~80 sessions minimum to detect anything. SELF_TEST=1 runs it against synthetic data with a planted answer."
	@echo "  make forecast-range-width [SYMBOL=SPX] [SESSIONS=120] [TARGET=0.8] [MODEL=heuristic_v1_5] [SINCE=YYYY-MM-DD] - Read-only: by how much is the morning projected range wider than it needs to be? Finds the smallest per-side scale factor that would still have contained each graded session, and reports the percentile of those that hits the coverage target. History spans several range-model generations and a pooled factor describes a blend that no longer runs, so MODEL=<name> restricts it to the live one -- and SINCE=<date> is needed where the model changed WITHOUT the string being bumped (the persistence anchor shipped 2026-08-05 under the old heuristic_v1_4 label). In-sample — a starting estimate to watch forward, not a tuned constant. JSON=1 for machine-readable output"
	@echo "  make diagnose-user EMAIL=<email> - Read-only dump of one user: DB row, last 20 audit events, live Stripe customer/subscription/invoices, and notes on whether the July-1 founding deferral applied"
	@echo "  make subscriber-headcount [NAMES=1] - Decompose the admin Total Subscribers chart (Full Subscriber / Converting / Free Trial / Trial Grace) and account for every subscription-carrying account it does not count — paused, setup-withheld, lapsed. Answers 'why did the headcount move' (read-only)"
	@echo "  make recover-orphan-payment EMAIL=<email> - Restore a member who PAID an invoice after Stripe had already canceled their subscription for nonpayment (money collected, still on Public). Re-creates the plan with billing anchored at the end of the period they paid for, so they are never charged twice. DRY by default, YES=1 to apply, INVOICE=in_... to pick the invoice"
	@echo "  make unwind-orphan-recovery EMAIL=<email> - Reverse an orphan recovery that granted a period the member had been REFUNDED for: cancels the recovery subscription (nothing was ever charged on it), returns the row to public, audits it. Refuses unless the recovered invoice was refunded IN FULL and no money has cleared on that subscription. DRY by default, YES=1 to apply, FORCE=1 to skip only the refund check"
	@echo "  make reinstate-paid-period EMAIL=<email> - Hand a member back the rest of a period they already PAID for, as a comp that never bills: re-creates the canceled plan with cancel_at_period_end set so Stripe drops it at period end without invoicing. For when you refunded someone but want them to keep the access they bought. No coupons carried, no email. DRY by default, YES=1 to apply, UNTIL=<ISO> to override the period end"
	@echo "  make backfill-recovery-pointers - One-shot: stamp users.last_paid_subscription_id for members whose orphan recovery predates that stamp being written at recovery time (they otherwise sit on the admin Converting line until their first renewal). Read-only by default, APPLY=1 to write"
	@echo "  make save-url EMAIL=<email> - Print the signed one-click self-serve SAVE url (app/save) for a member + their eligibility, to test the retention flow without a real cancellation email (read-only)"
	@echo "  make reset-save-latch EMAIL=<email> - TESTING: clear a member's one-shot save latch (retention_offer_claimed_at) so the /save flow can be claimed again"
	@echo "  make reset-user-for-testing EMAIL=<email> - TESTING: reset one account to a clean pre-signup state (tier=public, subscription/trial latches cleared) so you can re-run signup + plan switching. DRY by default, APPLY=1 to write, KEEP_FOUNDING=1 / KEEP_CUSTOMER=1 to preserve those"
	@echo "  make dedupe-payment-methods (EMAIL=<email> | CUSTOMER=cus_... | ALL=1) - Detach duplicate same-card/same-Link payment methods from Stripe customers, keeping the default/subscription method (INSPECT=1 to just list, DRY by default, APPLY=1 to detach)"
	@echo "  make scan-payment-method-drift [VERBOSE=1] - Sweep every billable subscription for one pinned to a payment method the member has since replaced (the renewal that fails again next month after they rescued the last invoice with a new card). Read-only"
	@echo "  make verify-bucket-migration - Read-only dry-run: does the per-subscription Total Subscribers migration move anyone between chart lines? Must read zero before deploying (NAMES=1 to list)"
	@echo "  make backup-monitoring - Backup Admin->Monitoring JSON data (S3_BUCKET=s3://... optional)"
	@echo "  make import-traffic-history - Load the older days of the Daily traffic charts (Admin->Monitoring->Frontend) from the monitoring backups, local and S3 (S3_BUCKET is read from deploy/systemd/monitoring-backup.env). Safe while the site is up; re-runnable. DRY_RUN=1 to only report"
	@echo "  make backup-auth - Online backup of the SQLite auth DB (S3_BUCKET=, BACKUP_GPG_RECIPIENT= optional)"
	@echo "  make auth-backups-prune - Prune old auth-DB backups: delete auth-*.db.gz* older than AUTH_BACKUP_RETENTION_DAYS (default 30) but ALWAYS keep the newest AUTH_BACKUP_KEEP (default 48; 0 = raw mtime-only). Shared by backup-auth + janitor"
	@echo "  make janitor     - Nightly cleanup (interactive): prune auth backups (keep-newest floor) + drop frontend/.next/cache + npm cache clean. Prints the plan and asks before acting"
	@echo "  make janitor-noconfirm - Same as janitor but no prompt (what the zerogex-web-janitor systemd timer runs nightly)"
	@echo "  make email-audit [OUT=dir] - Render EVERY automated email as the recipient sees it, with its exact trigger + schedule, into one PDF (docs/automated-email-audit.pdf). DEV MACHINE ONLY - needs a Chromium to print; the prod box has none and does not need one. Re-run after any email copy change"
	@echo "  make clean      - Remove build artifacts"
	@echo "  make deploy     - Full deployment (pull, install, rebuild)"
	@echo "  make logo       - Copy logos from assets to public"
	@echo "  make og-check   - Check the DEPLOYED site serves the social card this checkout expects, and name the cause when it does not (stale deploy / missing PNG / wrong twitter:card / Cloudflare blocking X's fetcher / X's own card cache). Read-only; PAGE=<path> to check the exact URL you post (e.g. /?v=2), ORIGIN=<url> to point elsewhere"
	@echo "  make blog-images - Copy blog post images from assets/blog to frontend/public/blog"
	@echo ""

# Install dependencies
install:
	@echo "Installing dependencies..."
	cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && npm install'

# Run development server
dev:
	@echo "Starting development server..."
	cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && npm run dev'

# Build for production.
#
# Depends on ninjatrader-package because the NinjaTrader download URL is
# content-addressed: core/ninjaTraderManifest.ts is COMMITTED (so a plain build
# resolves) but the hashed file it names is GITIGNORED and written only by that
# step. Build without it on a box that has never run it and the page ships a
# download button pointing at a file that is not on disk -- a 404 for the
# customer, from a build that reported success. `make deploy` always ran this
# step; `make build` and `make rebuild` did not, so a routine rebuild between
# deploys silently reintroduced the bug. Cheap and idempotent, so it just
# becomes a prerequisite rather than something to remember.
#
# This builds straight into frontend/.next, the folder the live site serves,
# and `next build` empties it first. On the server, use make rebuild or make
# deploy, which build beside the live site.
build: ninjatrader-package integration-assets
	@echo "Building for production..."
	cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && npm run build'

# Build and restart. Same prerequisite, and for a second reason: Next reads
# public/ once at boot, so a file that appears there while the server is
# running keeps 404ing until a restart. Generating before the PM2 restart below
# means one command leaves the box consistent; generating after would not.
#
# deploy/build-and-swap.sh builds into frontend/.next-staging while the live
# site keeps serving frontend/.next, and swaps the new build in only once it
# has finished. A failed build leaves the site exactly as it was. Before this,
# the build went straight into .next, and on Nov 19, 2026 a build that stopped
# at "Failed to type check" left the site returning 502 until the next morning.
# After the restart it waits for /terms to answer, and if the new build
# doesn't, puts the previous one back (see make rollback).
rebuild: ninjatrader-package integration-assets
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && bash deploy/build-and-swap.sh'
	@echo "Rebuild complete!"

# Put the build before the live one back (frontend/.next-previous) and restart
# PM2. Run it again to undo. It swaps builds only, not code: the next deploy
# builds the checked-out code again, so fix that first.
.PHONY: rollback
rollback:
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && bash deploy/build-and-swap.sh rollback'

# Start PM2 process
start:
	@echo "Starting PM2 process..."
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 start ecosystem.config.js'

# Stop PM2 process
stop:
	@echo "Stopping PM2 process..."
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 stop zerogex-web'

# Restart PM2 process
restart:
	@echo "Restarting PM2 process..."
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 restart zerogex-web'

# View logs
logs:
	@echo "Viewing PM2 logs (Ctrl+C to exit)..."
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 logs zerogex-web'

# Check PM2 status
status:
	@echo "PM2 process status:"
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 status zerogex-web'
	@echo ""
	@echo "Detailed info:"
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 describe zerogex-web'

# Print auth users and entitlements from SQLite. Optional filters:
#   TIER=Admin|Pro|Basic    Filter to one tier
#   AUTH=L|G|A              Filter to users with that auth method (L=local, G=Google, A=Apple)
#   PAID=yes                Filter to paying users (subscription_status='active' — excludes trialing)
#   TRIAL=yes               Filter to users currently on a free trial (subscription_status='trialing')
#   X_ONLY=yes              Filter to users who registered an X/Twitter handle
#   EMAIL_ONLY=yes          Print only email addresses, one per line
users:
	@cd frontend && TIER='$(TIER)' AUTH='$(AUTH)' PAID='$(PAID)' TRIAL='$(TRIAL)' X_ONLY='$(X_ONLY)' EMAIL_ONLY='$(EMAIL_ONLY)' bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-auth-users.mjs'

# Print only the users who have registered an X/Twitter handle, alongside their
# email + the handle. Thin wrapper over `make users` with X_ONLY=yes (same auth
# DB, same X Handle column). EMAIL_ONLY=yes trims it to bare emails.
x-handles:
	@cd frontend && X_ONLY=yes EMAIL_ONLY='$(EMAIL_ONLY)' bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-auth-users.mjs'

# Print the referral ledger from SQLite: every referrer->referee relationship
# with its status (pending/rewarded) and dates, a per-referrer summary, and
# banked free-month totals.
referrals:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-referrals.mjs'

# Manually attribute an organic signup to a referrer (back-attribution) — for
# when someone was really referred but signed up without the ?ref= link or the
# code at checkout. The script mirrors core/referrals.ts (backAttributeReferral +
# rewardReferrerForConvertedReferee) statement-for-statement — it can't import
# them because they resolve deps via the Next "@/" alias, which the standalone
# node runner doesn't understand — so idempotency, the creator-partner carve-out,
# and credit-vs-bank behave identically. Keep the two in sync by hand if that
# core logic changes. Refuses self-referral and already-attributed referees.
#
# Timing: the referrer's free month is granted on the referee's paid conversion
# (subscription active), so attributing a still-trialing / not-yet-subscribed
# referee lets the reward fire automatically later. For a referee who is ALREADY
# on a paid subscription, that webhook has already passed — add REWARD=1 to grant
# the referrer's month now (credit if they have an active sub, else banked).
#
# Usage:
#   make attribute-referral EMAIL=friend@example.com REF=ABCD2345 DRY_RUN=1
#   make attribute-referral EMAIL=friend@example.com REF=referrer@example.com YES=1
#   make attribute-referral EMAIL=friend@example.com REF=ABCD2345 REWARD=1 YES=1
attribute-referral:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (the referee; e.g. make attribute-referral EMAIL=friend@example.com REF=ABCD2345)"; exit 1; fi
	@if [ -z "$(REF)" ]; then echo "Error: REF is required (the referrer's 8-char code or their email)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/attribute-referral.mts --referee $(EMAIL) --referrer "$(REF)" $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(REWARD),--reward,)'

# One-off incident notice for the 2026-08-31 API scope-enforcement 403s.
# Each recipient gets their OWN failure count and endpoint list (taken from the
# audit log and baked into the script), so the mail says what actually happened
# on their account rather than apologizing in the abstract. One message per
# person — never a shared To/CC, which would leak every customer's address.
# jimmyturk@gmail.com is excluded on purpose: he reported it and was answered
# personally. Preview everything, then send yourself first, then send for real:
#   make send-403-notice DRY_RUN=1
#   make send-403-notice ONLY=you@zerogex.io YES=1
#   make send-403-notice YES=1
send-403-notice:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-api-403-incident-notice.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(ONLY),--only $(ONLY),)'

# Force the auth DB's lazy migration to run now. Used after a deploy that
# adds new columns but skipped the app rebuild + PM2 restart (most often
# `./deploy.sh --start-from <step>` flows): without this nudge the new
# columns don't land until the first user request hits the live app, and
# any operator script that touches them in the meantime fails with a
# cryptic "no such column" SQL error.
migrate:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/migrate.mts'

# Rebuild the per-day rollup behind Admin -> Monitoring -> Growth, then
# print the four relationship tests it exists to answer.
#
# Everything except the X / Google columns is DERIVED from the append-only
# audit_events + users + page_view_events tables, so this is a real backfill:
# the first run reconstructs the product's whole history rather than starting a
# fresh collection, and re-running is idempotent. Run it after a deploy that
# ships this table for the first time, after importing a console export, or any
# time the numbers look stale.
#
#   DAYS=<n>             limit how far back to rebuild (default: all history)
#   X_CSV=<path>         import an X analytics daily export first
#   GOOGLE_CSV=<path>    import a Search Console "Dates" export first
#   COMBINED_CSV=<path>  import the CSV the admin page itself downloads
#   REPORT=0             rebuild only, skip the correlation readout
backfill-daily-metrics:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-daily-metrics.mts'

# Import the real successful-invoice history from Stripe into
# stripe_invoice_history, which is what the renewal metrics on
# Admin -> Monitoring -> Growth read.
#
# A renewal is money moving a second time and has to be SEEN, not inferred from
# access having lasted about a month. The app only began writing
# stripe_invoice_paid audit rows when that event type shipped, so every renewal
# due before then is invisible without this import and is reported as
# "unobservable" rather than as churn. This fills in the history Stripe already
# has.
#
# READ-ONLY against Stripe: it lists invoices and writes one analytics table.
# It touches no user, subscription, tier or access state. Idempotent.
#
#   SINCE=<YYYY-MM-DD>   only import invoices created on or after this date
#   LIMIT=<n>            stop after n invoices (smoke test)
#   DRY_RUN=1            fetch and report, write nothing
backfill-stripe-invoices:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-stripe-invoices.mts'

# Rebuild the payment-decline history behind
# Admin -> Monitoring -> Stripe -> Payment Declines.
#
# A decline reason exists for about as long as the webhook's stack frame: Stripe
# puts it on the charge and never hands it to you again. Anything that failed
# before that capture shipped left only a `stripe_payment_failed` audit row
# saying THAT it failed. Pass 1 turns those rows back into declines and settles
# each one against the invoice ledger (paid later = recovered, nothing after
# thirty days = unresolved); pass 2 walks back to each charge in Stripe and
# stamps on the reason that was never written down.
#
# READ-ONLY against Stripe: it reads invoices and charges and writes one
# analytics table. It touches no user, subscription, tier, access or email
# state, and never overwrites a reason the webhook already captured. Idempotent.
#
#   SKIP_STRIPE=1        pass 1 only (no Stripe key needed)
#   LIMIT=<n>            cap how many invoices pass 2 re-reads (default 500)
#   RECHECK=1            also re-read invoices a previous run already fetched,
#                        for when this reader keeps more than the one before it
#   DRY_RUN=1            report what pass 2 would stamp, write nothing
backfill-payment-declines:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-payment-declines.mts'

# READ-ONLY forensic audit of the trial-to-paid step, for investigating WHY
# conversions decline rather than counting that they did.
#
# Answers what the local decline table cannot, because it lives in Stripe: which
# payment method was actually set up and whether its SetupIntent completed, how
# many attempts each invoice really received, the first decline reason read off
# the FAILED charge (still visible on invoices that were later paid), and for
# every still-unpaid invoice whether Stripe has another attempt queued or has
# stopped.
#
# WRITES NOTHING, anywhere. Every Stripe call is a list or a retrieve; the local
# database is not touched. Safe to run on production as often as you like.
#
#   DAYS=<n>             window back from now (default 90)
#   LIMIT=<n>            cap subscriptions examined (default 400)
#   JSON=<path>          also dump the per-subscription detail
audit-trial-conversions:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/audit-trial-conversions.mts'

# Decline rate by acquisition channel. The one cut in the decline report with a
# real denominator on both sides: a successful charge leaves no card behind, but
# it does leave a member, and a member carries a first-touch utm_source.
#
# READ-ONLY, like the audit above — no Stripe call, no email, no write. It exists
# so the question "did this campaign send people who were never going to pay"
# can be asked on production without deploying anything.
decline-by-source:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/decline-by-source.mts'

# Fold stored acquisition sources onto the spellings the sanitizer produces now.
# A channel split across two keys ('x' and 'twitter') is worse than an untagged
# one: it halves the volume on both rows, and volume is the only thing that makes
# a per-source decline rate readable. DRY RUN unless YES=1.
# Does the retry SCHEDULE explain the insufficient-funds losses? Read-only, and
# built to be able to answer no: if invoices whose retry window crossed a payday
# recover no better than the ones that missed, retry policy is not the lever.
# Where recent payment failures died, one row per declined attempt plus a count
# by stage. "The payment failed." does not say whether the issuer ever saw the
# charge; the network_status, Radar and advice-code columns the webhook writes
# (core/paymentFailureDiagnostics.ts) do. The query lives in
# frontend/scripts/decline-diagnostics.sql, which explains every stage.
#
# READ-ONLY: sqlite3 opens the database with -readonly. No Stripe call, no write.
# Rows recorded before the diagnostic columns shipped read as "not_captured".
#
#   DAYS=<n>             window in days (default 30)
#   AUTH_DB_PATH=<path>  else AUTH_DB_PATH from frontend/.env.local, else
#                        frontend/data/auth.db
decline-diagnostics:
	@command -v sqlite3 >/dev/null 2>&1 || { echo "ERROR: sqlite3 CLI not found. Install it: sudo apt-get install -y sqlite3"; exit 1; }; \
	db="$(AUTH_DB_PATH)"; \
	if [ -z "$$db" ] && [ -f frontend/.env.local ]; then \
		db=$$(grep -E '^AUTH_DB_PATH=' frontend/.env.local | head -1 | cut -d= -f2- | tr -d '"'); \
	fi; \
	if [ -z "$$db" ]; then db="frontend/data/auth.db"; fi; \
	if [ ! -f "$$db" ]; then echo "Auth DB not found at '$$db' (set AUTH_DB_PATH)."; exit 1; fi; \
	days="$(or $(DAYS),30)"; \
	case "$$days" in ''|*[!0-9]*) echo "DAYS must be a whole number of days, got '$$days'"; exit 1;; esac; \
	echo "Payment failures in the last $$days day(s) — $$db (read-only)"; \
	echo; \
	sed "s/__DAYS__/$$days/g" frontend/scripts/decline-diagnostics.sql | sqlite3 -readonly -cmd ".timeout 15000" -header -column "$$db"

decline-timing:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/decline-timing.mts'

normalize-utm-sources:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/normalize-utm-sources.mts'

# Revenue that is still collectible and nobody knows about.
#
# When a payment fails, Stripe retries on its Smart Retry schedule and then
# stops. What it does NOT do is void the invoice: it stays `open` on a hosted
# payment page that stays live indefinitely. So a member whose card was short
# months ago has, today, an invoice they could still settle in two clicks — and
# almost certainly does not know their subscription lapsed at all.
#
# DRY RUN BY DEFAULT: with no flags it sends nothing and prints what is sitting
# there — how many invoices, how much money, and who. Deliberately narrow about
# who it will ever email: never an invoice Stripe is still retrying, never an
# account that has not actually lost access, never the same invoice twice, and
# not members who opted out of marketing.
#
# It never charges anything, never creates or voids an invoice, and never
# changes a subscription or anyone's access.
#
#   YES=1                actually send (default sends nothing)
#   PREVIEW_TO=<addr>    render one real email to that address and stop
#   SKIP=<list>          emails or invoice ids to leave alone, comma-separated (repeat on every run)
#   DAYS=<n>             how far back to look (default 180)
#   LIMIT=<n>            cap sends in one run (default 50)
open-invoice-recovery:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-open-invoice-recovery.mts $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),)'

# Re-send the payment-failed email to members whose earlier copy may have gone
# to spam. Until the dunning emails moved to our own signed /pay link they
# buttoned straight to Stripe's hosted invoice page, and a tokenized
# invoice.stripe.com payment link in a "payment failed" email is the shape
# spam filters look for in phishing.
#
# DRY RUN BY DEFAULT. Only members who were actually sent the email in the
# window, whose invoice is still open, and whose subscription Stripe is still
# retrying; never the same invoice twice. Everything in the email is re-read
# from Stripe at send time. It never charges, retries or changes anything.
#
#   YES=1                actually send (default sends nothing)
#   PREVIEW_TO=<addr>    send the first eligible member's real email to <addr> and stop
#   SKIP=<list>          emails or invoice ids to leave alone, comma-separated (repeat on every run)
#   DAYS=<n>             how far back to look (default 7)
#   BEFORE=<iso>         only emails sent before this instant (e.g. the /pay deploy)
#   LIMIT=<n>            cap sends in one run (default 50)
resend-payment-failed:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/resend-payment-failed.mts $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),)'

# Everyone with a failed payment in the last DAYS days, in one file, for a round
# of founder follow-ups: whether the grace timers run, every invoice with a
# failed attempt and how it stands, each member's billing emails and access
# changes over 30 days, and `make diagnose-user` for everyone still unpaid.
# frontend/scripts/payment-failure-roundup.sh explains each section. Hand the
# file over, and the notes come back as a doc for `make send-founder-notes`.
#
# READ-ONLY: sqlite3 opens the database with -readonly, and diagnose-user only
# reads Stripe. Writes one file in your home directory and prints its path.
#
#   DAYS=<n>             window in days (default 7)
#   OUT=<path>           where to write (default ~/payment-failures-<UTC time>.txt)
#   AUTH_DB_PATH=<path>  else AUTH_DB_PATH from frontend/.env.local, else
#                        frontend/data/auth.db
payment-failure-roundup:
	@bash frontend/scripts/payment-failure-roundup.sh

# Send the hand-written founder notes in an outreach doc through Resend, from
# Michael with his signature card under each, instead of copying each draft
# into a mail client. A note ends at its sign-off; the signature is added. Each note is a
# fenced `note` block naming the member, the unpaid invoice and the subject;
# its {{pay_link}} becomes that invoice's signed /pay link. The format is in
# frontend/core/founderNotes.ts.
#
# DRY RUN BY DEFAULT: prints what happens to each note and every email in full.
# A mistake anywhere in the doc stops it before anything is looked up. Every
# note is re-checked at send time: the invoice is still open and belongs to
# that member's Stripe customer, the subscription is not canceled or set to
# cancel, and its send-after has passed. A note marked `access: on` (it says
# their account is still on) is skipped once access has ended; one marked
# `access: off` (it says access has ended) waits while they still hold a paid
# tier and goes out on a later run, after the grace cutoff. One note per
# invoice, ever. It never charges, retries, voids or changes anything in Stripe.
#
#   FILE=<path>                the doc with the notes (required)
#   YES=1                      actually send (default sends nothing)
#   PREVIEW_TO=<addr>          send every note to <addr> instead, marked as a preview
#   SKIP=<list>                emails or invoice ids to leave alone, comma-separated (repeat on every run)
#   FOUNDER_NOTE_FROM=<from>   the sender (default "Michael from ZeroGEX <Michael@zerogex.io>")
send-founder-notes:
	@if [ -z "$(FILE)" ]; then echo "Error: FILE is required (e.g. make send-founder-notes FILE=docs/outreach/2026-10-17-founder-notes.md)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-founder-notes.mts --file "$(abspath $(FILE))" $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),)'

# Print, for a sample of real customers, every event the growth dashboard reads
# and every conclusion it draws — so a human can check the classification against
# Stripe rather than trusting it. Read-only; writes nothing anywhere.
#
#   EMAIL=<addr>   trace one customer instead of the sample
#   LIMIT=<n>      how many customers per shape (default 1)
#   EVENTS=0       summary only, no event timeline
audit-customers:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/audit-customer-classification.mts'

# Pull daily clicks + impressions from Google Search Console into the
# google_clicks / google_impressions columns of the daily metrics rollup, then
# rebuild the derived half so the whole table is current.
#
# Runs on a daily timer in production (deploy/steps/099.search-console). Run it
# by hand for the initial backfill — Search Console retains ~16 months:
#
#   make sync-search-console DAYS=480
#
# Setup lives in docs/daily-metrics.md: a Google service account added as a user
# on the Search Console property, with GSC_SITE_URL and
# GSC_SERVICE_ACCOUNT_KEY_FILE in frontend/.env.local. Until those are set the
# script exits 0 with a "skipped: not configured" line.
#
#   DAYS=<n>          trailing window (default 14; max ~490, Google's retention)
#   END=<YYYY-MM-DD>  end the window somewhere other than today
#   DRY_RUN=1         fetch and print, write nothing
sync-search-console:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/sync-search-console.mts'

# Read-only: how one page's search queries moved between two windows (clicks,
# impressions, CTR, average position), straight from Search Console. Writes
# nothing. Same credentials as sync-search-console. Examples:
#
#   make search-console-report PAGE=/spx-gamma-levels QUERY="net gex" SPLIT=2026-10-11
#   make search-console-report PAGE= BY=page QUERY="gamma wall"
#
#   PAGE=<path>         page to report on (default /spx-gamma-levels; empty = whole site)
#   QUERY=<text>        only queries containing this text
#   BY=query|page       break down by query (default) or by page
#   DAYS=<n>            length of each window (default 28)
#   SPLIT=<YYYY-MM-DD>  compare the DAYS before this day with the DAYS from it
#   END=<YYYY-MM-DD>    newest day to include (default three days ago)
search-console-report:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/search-console-report.mts'

# IndexNow: tell Bing, and every engine that shares IndexNow submissions, which
# pages changed. The weekday timer (deploy/systemd/zerogex-web-indexnow.timer)
# runs this after the close with no arguments and sends only what changed since
# its last run: the daily pages once per session, permalinks it has not sent,
# and pages whose sitemap lastmod moved. It remembers what it sent in
# /var/lib/zerogex-web-indexnow. See frontend/core/indexNow.ts. By hand:
#
#   make indexnow DRY_RUN=1                                      print, send nothing
#   make indexnow ALL=1                                          every page in both sitemaps (once, after setup)
#   make indexnow URLS="https://zerogex.io/education/<slug>"     one page, e.g. a new article
indexnow:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/indexnow-ping.mts'

# Promote every non-admin user to the pro tier. Walks each known non-admin
# source tier (basic, public, and the legacy starter/elite ids) so any user
# regardless of current tier ends up on pro. Admins are intentionally left
# alone. Pass DRY_RUN=1 to preview without writing.
all-to-pro:
	@echo "Promoting basic -> pro ..."
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/update-user-tier.mjs --all-from basic --tier pro $(if $(DRY_RUN),--dry-run,)'

# Delete a user (and cascade sessions/identities, clean audit_events).
# Usage: make delete-user EMAIL=foo@example.com [DRY_RUN=1] [YES=1]
delete-user:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make delete-user EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/delete-user.mjs --email $(EMAIL) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Restore ONE account its member deleted from the Account page, for a member
# who asks to come back (signing in or up tells them "Contact support if you
# want it restored"). Clears users.deleted_at, so the same account and history
# sign in again with the same password or Google/Apple link. What deleting
# removed stays gone: the subscription it canceled (they are on the free plan
# and subscribe again), API keys, and wall alerts. Takes the exact stored
# address (make diagnose-user shows it); refuses while another live account is
# on the same inbox. Writes an account_restored audit row. Sends NO email.
# Examples:
#   make restore-account EMAIL=foo@example.com
#   make restore-account EMAIL=foo@example.com YES=1
restore-account:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make restore-account EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/restore-account.mts --email $(EMAIL) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# One-shot grant of founding_eligible=1 to existing users so they can redeem
# the founding code at checkout. Run once at cutover. Pass DRY_RUN=1 first to
# preview, then YES=1 to apply. Pass BEFORE=<iso> to freeze the cohort at a
# specific cutoff instead of "now".
seed-founders:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/seed-founders.mjs $(if $(BEFORE),--before $(BEFORE),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Manual founding-member comp for a single user: set tier (default pro) AND
# flip founding_eligible=1 in one shot. Used when granting the founding rate
# to someone outside the seed-founders cohort. Pass DRY_RUN=1 to preview.
# Usage: make grant-founding EMAIL=foo@example.com [GRANT_FOUNDING_TIER=pro|basic] [DRY_RUN=1]
#
# Note: the tier var is intentionally named GRANT_FOUNDING_TIER, not TIER, so
# it doesn't collide with the TIER filter used by `make users`.
GRANT_FOUNDING_TIER ?= pro
grant-founding:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make grant-founding EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/update-user-tier.mjs --email $(EMAIL) --tier $(GRANT_FOUNDING_TIER) --founding-eligible $(if $(DRY_RUN),--dry-run,)'

# Honor a founding member who missed the July-1 lock-in deadline: mint a
# founding-rate Stripe Checkout link (the member enters their own card). The
# subscription carries metadata.founding=1, so the webhook grants the tier,
# sends the founding welcome email, and schedules the lifetime 25%-off coupon —
# i.e. the actual founding RATE, not a free comp (that's `grant-founding`).
# Omit TIER/CADENCE to emit one link per configured plan and let the member
# pick by clicking. TRIAL_DAYS/TRIAL_END defer the first charge (card is still
# collected up front). Run `make diagnose-user EMAIL=...` first to confirm the
# member has no active subscription.
# Usage:
#   make activate-late-founder EMAIL=foo@example.com DRY_RUN=1
#   make activate-late-founder EMAIL=foo@example.com TIER=pro CADENCE=monthly YES=1
#   make activate-late-founder EMAIL=foo@example.com TRIAL_END=2026-08-01T13:30:00Z YES=1
activate-late-founder:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make activate-late-founder EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/activate-late-founder.mts --email $(EMAIL) $(if $(TIER),--tier $(TIER),) $(if $(CADENCE),--cadence $(CADENCE),) $(if $(TRIAL_DAYS),--trial-days $(TRIAL_DAYS),) $(if $(TRIAL_END),--trial-end $(TRIAL_END),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Comp an EXISTING paying member into founding — the has-a-sub counterpart to
# activate-late-founder (which refuses anyone who already has a subscription).
# Converts the member's live subscription IN PLACE: swaps to the target founding
# plan (default pro/annual), attaches the founding intro coupon, and stamps
# metadata.founding=1 so the webhook grants founding status and schedules the
# lifetime 25%-off coupon. Unlike a hand-applied custom coupon, founding is
# exclusive in the webhook's reconciler, so the discount survives the plan switch
# even mid-promo. PRORATION=always_invoice (default) bills the prorated founding
# rate now; create_prorations defers it to the next invoice; none makes the change
# with no immediate charge. Run `make diagnose-user EMAIL=...` first to confirm the
# member has an active subscription (if they have none, use activate-late-founder).
# Usage:
#   make grant-founding-on-existing-sub EMAIL=foo@example.com DRY_RUN=1
#   make grant-founding-on-existing-sub EMAIL=foo@example.com TIER=pro CADENCE=annual YES=1
grant-founding-on-existing-sub:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make grant-founding-on-existing-sub EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/grant-founding-on-existing-sub.mts --email $(EMAIL) $(if $(TIER),--tier $(TIER),) $(if $(CADENCE),--cadence $(CADENCE),) $(if $(PRORATION),--proration $(PRORATION),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Apply the founding LIFETIME 25%-off coupon to founders who are due for it — the
# on-demand twin of the webhook's maybeApplyFoundingLifetime. The webhook reaches
# MONTHLY founders (a monthly invoice event hits the month-11 window) but NOT
# ANNUAL founders (an annual sub emits no events between signup and renewal), so
# their renewal would bill full rack rate before the 25% ever lands. Run this once
# the founding cohort's intro year is ending (~May/June 2027 for a June-2026
# go-live) so every founder gets the coupon before renewal. Idempotent
# (founding_lifetime_applied_at guards re-runs), so re-run it for late stragglers.
# FORCE=1 ignores the 11-month gate (annual stragglers only — never a monthly
# founder still inside their 12-invoice intro); EMAIL=<addr> limits to one member.
# Usage:
#   make apply-founding-lifetime DRY_RUN=1
#   make apply-founding-lifetime YES=1
#   make apply-founding-lifetime EMAIL=foo@example.com FORCE=1 YES=1
apply-founding-lifetime:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/apply-founding-lifetime.mts $(if $(EMAIL),--email $(EMAIL),) $(if $(FORCE),--force,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Run the founding-cohort demotion sweep: founding-eligible users comped onto
# pro/basic who never redeemed the founding rate (and hold no active/trialing
# sub) revert to tier='public', AND their API keys are revoked — a key minted
# while the comp was live keeps authenticating after it ends, because the
# backend does not re-derive tier per request.
#
# deploy/systemd/zerogex-web-founding-cohort-demotion.service has invoked this
# target name since it was written; the target itself was never committed, so
# the unit's ExecStart pointed at nothing. Runs under --experimental-strip-types
# because the script imports core/apiKeyAdmin.ts for the revocation.
#
# Revocation needs ZEROGEX_API_TOKEN + ZEROGEX_ADMIN_TOKEN (env or
# frontend/.env.local). Without them the sweep still downgrades, reports that no
# keys were revoked, and exits non-zero so the timer records a failure.
# Usage:
#   make founding-demote DRY_RUN=1
#   make founding-demote YES=1
founding-demote:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/expire-founding-cohort.mjs $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Email the operator that a scheduled unit failed. Invoked by systemd via
# OnFailure=zerogex-web-alert@%n.service, not by hand and not on a timer —
# UNIT is the failed unit's name. Every sweep in deploy/systemd/ exits non-zero
# on a real failure, and before this that exit reached journald and nothing
# else; the sweeps exist so nobody has to remember to check, so a failure
# nobody is told about defeats the point. DRY_RUN=1 prints the mail instead of
# sending (use it to check the recipient resolves).
#
# Recipient: UNIT_ALERT_EMAIL, else SIGNUP_ALARM_EMAIL, else FOH_REMINDER_EMAIL.
# Usage:
#   make unit-failure-alert UNIT=zerogex-web-founding-lifetime.service DRY_RUN=1
unit-failure-alert:
	@if [ -z "$(UNIT)" ]; then echo "Error: UNIT is required (e.g. make unit-failure-alert UNIT=zerogex-web-founding-lifetime.service DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-unit-failure-alert.mts --unit $(UNIT) $(if $(TO),--to $(TO),) $(if $(LINES),--lines $(LINES),) $(if $(DRY_RUN),--dry-run,)'

# Revoke API keys for accounts the demotion sweep ALREADY downgraded but whose
# keys were never deprovisioned — the sweep did not revoke anything before the
# revocation wiring landed, so every account it demoted (the 2026-07-01 batch)
# kept a working key. Also the retry path when the key service was unreachable
# during a sweep: those accounts no longer match the downgrade query, so a plain
# re-run of founding-demote will not pick them up.
#
# Selects users with a founding_cohort_expired audit row whose CURRENT tier is
# still not API-key-eligible, so anyone who later subscribed to Pro is left
# alone. Exits non-zero if any revocation fails, so re-running is safe and
# visible.
# Usage:
#   make founding-cohort-revoke-backfill DRY_RUN=1
#   make founding-cohort-revoke-backfill YES=1
founding-cohort-revoke-backfill:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/expire-founding-cohort.mjs --backfill-revocations $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Clear stripe_customer_id on rows that never produced a subscription —
# pre-cutover beta artifacts that would cause "No such customer" 400s the
# next time those users click Subscribe. Dry-run by default; pass APPLY=1
# to actually NULL them. Never touches rows with an active subscription.
clear-zombie-customers:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/clear-zombie-customers.mjs $(if $(APPLY),--apply,)'

# Stripe webhook health snapshot — counts of stripe_webhook_error /
# orphan / stale_skipped / payment_failed audit rows over the last 24h
# and 7d, plus all-time founding redemption + lifetime-coupon-applied
# counters. Exits non-zero if errors > 0 in the last 24h so it can be
# wired into cron with the standard "mail on non-zero exit" convention.
webhook-health:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/webhook-health.mjs'

# Drain queued TradeWorkz email notifications through Resend. Reads rows
# from tw_notifications_log via /api/tradeworkz/internal/queued-notifications,
# resolves each end_user -> email via the auth SQLite DB, sends the email,
# and marks the row 'sent' / 'failed'. Scheduled every minute by
# zerogex-web-tradeworkz-notify.timer. Pass DRY_RUN=1 to preview,
# LIMIT=N to bound the batch size, PREVIEW_TO=<email> for a sample send.
tradeworkz-notify:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/tradeworkz-notify-deliver.mts $(if $(DRY_RUN),--dry-run,) $(if $(LIMIT),--limit $(LIMIT),) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),)'

# Drain queued wall-alert emails (Call/Put Wall hit / broke / held) from the
# zerogex-oa outbox and send one email per member through Resend. Driven every
# 20 seconds by zerogex-web-wall-alerts-notify.timer (deploy/steps/091.wall-alerts-notify).
# Needs ZEROGEX_ADMIN_TOKEN as well as ZEROGEX_API_TOKEN: the outbox holds every
# member's alerts, so the backend admin-gates it. DRY_RUN=1 shows what each
# queued row would get; PREVIEW_TO=<email> sends one sample (no DB); VERBOSE=1
# also reports an empty queue.
wall-alerts-notify:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/wall-alerts-deliver.mts $(if $(DRY_RUN),--dry-run,) $(if $(LIMIT),--limit $(LIMIT),) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(VERBOSE),--verbose,)'

# Post queued wall alerts to members' own Discord and Slack webhooks (saved on
# /account/alerts). The email target's twin, driven every 20 seconds by
# zerogex-web-wall-alerts-webhooks.timer (deploy/steps/091.wall-alerts-webhooks).
# Same credentials. DRY_RUN=1 shows what each queued row would get;
# PREVIEW_TO='<webhook url>' posts one sample (no DB; quote the address);
# VERBOSE=1 also reports an empty queue.
wall-alerts-webhooks:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/wall-alerts-webhooks.mts $(if $(DRY_RUN),--dry-run,) $(if $(LIMIT),--limit $(LIMIT),) $(if $(PREVIEW_TO),--preview-to "$(PREVIEW_TO)",) $(if $(VERBOSE),--verbose,)'

# Send the ~48h-before-trial-end reminder email to every currently-trialing
# user whose first charge lands in the next ~48h (windowed +/- 3h so a
# multi-hour cron cadence still catches the cohort exactly once). Idempotent
# via users.trial_reminder_email_sent_at. Pass DRY_RUN=1 to preview eligible
# users, YES=1 to actually send. Pass PREVIEW_TO=<email> to render the email
# and send a single sample copy to that address (no DB writes). Pass
# RENDER=<email> to write THAT member's real reminder (charge + card resolved
# live from Stripe) to files without sending — a dry-run of the exact copy they
# would receive; OUT=<dir> overrides the output directory.
# The same run sends the same kind of notice to monthly members whose first
# period was free (refer-a-friend month, 100%-off promo code) before their
# first real charge, once per subscription via users.free_period_reminder_sent_for
# (core/freePeriodReminder.ts). PREVIEW_TO=<email> FREE_PERIOD=1 sends a sample
# of that one; RENDER=<email> renders it for a member in a free first period.
# A trial whose first bill after it is $0 (the refer-a-friend month on the
# Basic monthly trial) is told that month is free instead of that it will be
# charged; PREVIEW_TO=<email> FREE_AFTER_TRIAL=1 sends a sample of that wording.
# How the trial without a card is doing (core/noCardTrial.ts), beside the
# card-first trial: checkouts opened, trials started, still running (and
# whether a card was added), paid, and ended. Read-only. With the flag on,
# every first-time trial is a no-card one, so the comparison that decides it is
# against the card-first trials from BEFORE the switch: a SINCE date ahead of
# the first no-card checkout brings them in (the default run prints the command).
#   make no-card-trials
#   make no-card-trials SINCE=2026-10-08
no-card-trials:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/no-card-trials.mts $(if $(SINCE),--since $(SINCE),)'

trial-reminders:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-trial-reminders.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(NO_CARD),--no-card,) $(if $(FREE_PERIOD),--free-period,) $(if $(FREE_AFTER_TRIAL),--free-after-trial,) $(if $(RENDER),--render $(RENDER),) $(if $(OUT),--out $(OUT),)'

# Advance notice before a quarterly/annual plan renews (core/renewalReminder.ts:
# 7 days for quarterly, 30 for annual). Idempotent per billing period. Driven
# daily by the zerogex-web-renewal-reminders timer (deploy/steps/099.renewal-reminders).
# A plan whose first quarter or year was free gets it worded as its first
# payment, not a renewal; PREVIEW_TO=<email> FREE_PERIOD=1 sends a sample of that.
renewal-reminders:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-renewal-reminders.mts $(if $(YES),--yes,$(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),--dry-run)) $(if $(FREE_PERIOD),--free-period,)'

# First-month plan offer (core/planOffer.ts): a few days before a monthly
# member's first renewal, the longer plans on their tier and what each costs per
# month. Dry run by default; YES=1 sends; PREVIEW_TO=<email> sends one sample
# copy there (no DB writes). Driven daily by the
# zerogex-web-plan-offers timer (deploy/steps/099.plan-offers).
plan-offers:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-plan-offers.mts $(if $(YES),--yes,$(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),--dry-run))'

# Email Basic members who tried to open a Pro page in the last DAYS days (14 by
# default): what Pro adds and what switching means for each of them today
# (core/proInterest.ts). Sent by hand, never on a timer, once per member. Dry
# run unless YES=1; PREVIEW_TO=<email> sends one sample of each version;
# EXCLUDE=a@x.com,b@y.com leaves people out.
pro-interest-email:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-pro-interest-email.mts $(if $(YES),--yes,$(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),--dry-run)) $(if $(DAYS),--days $(DAYS),) $(if $(EXCLUDE),--exclude $(EXCLUDE),)'

# Honor a 7-day money-back guarantee request by hand (the same code path as the
# Account page button — core/moneyBackServer.ts). Dry run unless YES=1.
money-back-refund:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make money-back-refund EMAIL=foo@example.com YES=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/money-back-refund.mts --email $(EMAIL) $(if $(REASON),--reason $(REASON),) $(if $(COMMENT),--comment "$(COMMENT)",) $(if $(FORCE),--force,) $(if $(YES),--yes,--dry-run)'

# Provision (or verify) the Stripe side of the October 2026 pricing: quarterly
# prices and the $10-off-monthly promo coupon. Dry run unless YES=1; VERIFY=1
# checks the live configuration against the pricing page instead.
setup-pricing:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/setup-pricing.mts $(if $(VERIFY),--verify,$(if $(YES),--yes,--dry-run))'

# Provision (or verify) a sale: one Stripe coupon, the sale's percent off for 12
# months, and the window it runs in (frontend/core/sale.ts has the sales and
# their rules; each sale's runbook in docs/ the steps). SALE= names the sale
# (default holiday_2026). Dry run unless YES=1; VERIFY=1 checks the live coupon
# and window, and that no other sale's window overlaps it. START_AT=/END_AT=
# override the window (START_AT=none opens it at the next restart).
SALE ?= holiday_2026
setup-sale:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/setup-sale.mts --sale $(SALE) $(if $(VERIFY),--verify,$(if $(YES),--yes,--dry-run)) $(if $(START_AT),--start-at $(START_AT),) $(if $(END_AT),--end-at $(END_AT),) $(if $(COUPON_ID),--coupon-id $(COUPON_ID),)'

# The 2026 holiday sale (40% off, through Thursday, December 31):
# docs/holiday-sale-2026-runbook.md.
setup-holiday-sale:
	@$(MAKE) --no-print-directory setup-sale SALE=holiday_2026

# The Black Friday 2026 sale (50% off, ended December 1). Kept so VERIFY=1 can
# still check its coupon, which stays in .env.local for good.
setup-black-friday:
	@$(MAKE) --no-print-directory setup-sale SALE=black_friday_2026

# Create/update the Stripe billing portal configuration (scripts/setup-billing-portal.mts
# has the details). Dry run unless YES=1. After a price change, run it only once the
# app has restarted with the new STRIPE_PRICE_* env.
# Report money-back refund requests that stopped part-way (core/moneyBackServer.ts
# sweepStalledMoneyBackRequests). Dry run unless YES=1. Driven hourly by the
# zerogex-web-money-back-sweep timer (deploy/steps/099.money-back-sweep).
money-back-sweep:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/money-back-sweep.mts $(if $(YES),--yes,--dry-run)'

setup-billing-portal:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/setup-billing-portal.mts $(if $(YES),--yes,--dry-run)'

# Send the mid-trial value/activation nudge (~day 2 of a 7-day trial) to
# currently-trialing members, BEFORE the day 3-7 cancel wave and well before the
# 48h billing reminder above. Idempotent via users.trial_midpoint_email_sent_at;
# honors marketing opt-out and skips already-canceled trials. DRY_RUN=1
# previews, YES=1 sends, PREVIEW_TO=<email> sends one sample, WINDOW_HOURS=N
# tunes the +/- window.
# Read-only review of every member currently on a free trial and whether they
# have actually used the product since signing up (users.last_seen_at vs the
# account's created_at — see core/trialEngagement). A trial converting on a
# member who never came back is the cohort that produced dispute
# du_1U6cn34AOiqteMYYYCr2OaKn; the 48h reminder already mails them different
# copy, and this is the surface for looking at them directly beforehand.
# Never writes, never calls Stripe.
#   make trial-engagement
#   make trial-engagement DORMANT_ONLY=1
trial-engagement:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-trial-engagement.mts $(if $(DORMANT_ONLY),--dormant-only,)'

# Same question as trial-engagement, asked of the PAID book instead: has an
# active subscriber used the product in the period they are about to be
# re-billed for? core/trialEngagement stops at the trial boundary, so nothing
# currently looks at renewal N — see docs/renewal-dormancy-reminder-scope.md.
# This is step 0 of that scope and sends nothing: the cohort size is what
# decides whether the send path is worth building at all.
# Never writes, never calls Stripe.
#   make renewal-engagement
#   make renewal-engagement DORMANT_ONLY=1
#   make renewal-engagement DORMANCY_DAYS=14 LEAD_HOURS=120
renewal-engagement:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-renewal-engagement.mts $(if $(DORMANT_ONLY),--dormant-only,) $(if $(DORMANCY_DAYS),--dormancy-days $(DORMANCY_DAYS),) $(if $(LEAD_HOURS),--lead-hours $(LEAD_HOURS),)'

trial-value-nudge:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-trial-value-nudge.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(PREVIEW_VARIANT),--preview-variant $(PREVIEW_VARIANT),) $(if $(WINDOW_HOURS),--window-hours $(WINDOW_HOURS),)'

# Proactive card-expiry reminder: emails active subscribers whose card on file
# expires within ~45 days so they update it before a renewal fails. DRY_RUN=1
# previews (no send/writes), YES=1 sends, PREVIEW_TO=<email> sends one sample,
# THRESHOLD_DAYS=N tunes the window, LIMIT=N caps Stripe lookups per run.
card-expiry-reminders:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-card-expiry-reminders.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(THRESHOLD_DAYS),--threshold-days $(THRESHOLD_DAYS),) $(if $(LIMIT),--limit $(LIMIT),)'

# Preview-only sender for the payment-failed dunning email (core/mailer.ts
# sendPaymentFailedEmail), which is otherwise webhook-only (fired from
# invoice.payment_failed, attempt 1). Pass PREVIEW_TO=<email> to send one sample.
# CATEGORY=<reason> picks the bank's reason the wording follows
# (insufficient_funds, issuer_block, card_problem, authentication_required,
# try_again, blocked_by_risk; unset = no usable reason); TRIAL=1 sends the
# trial-ended framing. FINAL=1 previews the retries-exhausted variant; NO_CARD=1
# names no card; NO_AMOUNT=1 drops the dollar amount.
payment-failed-preview:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-payment-failed-preview.mts $(if $(PREVIEW_TO),--to $(PREVIEW_TO),) $(if $(CATEGORY),--category $(CATEGORY),) $(if $(TRIAL),--trial,) $(if $(FINAL),--final,) $(if $(NO_CARD),--no-card,) $(if $(NO_AMOUNT),--no-amount,)'

# Grace-expiry warning: the SECOND dunning touch. Warns members whose
# payment-recovery grace window closes within ~24h and whose card still hasn't
# cleared, so the deadline is actionable before access drops to Public. Fills the
# gap where the webhook's single first-attempt email (gated on attempt_count==1)
# was the ONLY contact and the window then expired silently. Latched once per
# window via users.payment_grace_warning_sent_for, so re-runs are safe.
# DRY_RUN=1 previews who is due (and why others are skipped), YES=1 sends,
# PREVIEW_TO=<email> sends one sample. LEAD_HOURS=N / MIN_OPEN_HOURS=N tune the
# timing, REASON=trial|renewal narrows the cohort, GRACE_DAYS=N overrides the
# window length. Driven every 4h by zerogex-web-grace-expiry-warnings.timer.
#   make grace-expiry-warnings DRY_RUN=1
#   make grace-expiry-warnings YES=1
grace-expiry-warnings:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-grace-expiry-warnings.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(LEAD_HOURS),--lead-hours $(LEAD_HOURS),) $(if $(MIN_OPEN_HOURS),--min-open-hours $(MIN_OPEN_HOURS),) $(if $(REASON),--reason $(REASON),) $(if $(GRACE_DAYS),--grace-days $(GRACE_DAYS),)'

# Grace cutoff: ends access for members whose payment-recovery grace window has
# run out but who still hold a paid tier. The webhook only enforces the window
# when Stripe sends a subscription event, and Stripe's retries send none, so
# without this a failing member keeps access for as long as Stripe retries.
# Never writes the tier: it stamps metadata on the past_due Stripe subscription,
# Stripe sends customer.subscription.updated, and the webhook's own sync drops
# the tier (API keys revoked, billing_payment_grace_ended logged). A payment
# that clears later restores access as usual. No email. DB opened read-only.
# DRY RUN unless YES=1. BILLING_GRACE_ENFORCEMENT_SKIP in .env.local (emails,
# comma-separated) exempts members whose lapse is our fault. Driven hourly by
# zerogex-web-payment-grace-enforcement.timer.
#   make enforce-payment-grace                      # who is due (dry run)
#   make enforce-payment-grace YES=1
#   make enforce-payment-grace EMAIL=a@b.com YES=1  # one member
#   make enforce-payment-grace SKIP=a@b.com,c@d.com # leave these alone this run
enforce-payment-grace:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/enforce-payment-grace.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(EMAIL),--email $(EMAIL),) $(if $(SKIP),--skip $(SKIP),) $(if $(LIMIT),--limit $(LIMIT),) $(if $(GRACE_DAYS),--grace-days $(GRACE_DAYS),)'

# Send the founder-voice trial-pitch nudge to every user in the verified-
# never-paid cohort (public tier, verified email, never opened checkout, no
# subscription, NOT founding-eligible-not-redeemed, NOT churned) whose account
# is at least LAG_HOURS old (default 2h). Idempotent via
# users.verified_never_paid_email_sent_at — every account gets this at most
# once for its lifetime. Pass DRY_RUN=1 to preview eligible users, YES=1 to
# actually send. Pass PREVIEW_TO=<email> to render the email and send a
# single sample copy to that address (no DB writes). Pass LAG_HOURS=<n>
# to override the "wait N hours after signup" gate; LOOKBACK_HOURS=<n> to
# override the "no older than N hours" upper bound. Skips anyone who opened
# checkout (a billing_checkout_started audit row; left to checkout-recovery)
# or unsubscribed from marketing (users.marketing_unsubscribed_at): every run
# counts them, DRY_RUN=1 names them, and they never take a LIMIT slot. Each
# email carries a signed one-click unsubscribe (footer link + List-Unsubscribe
# header).
verified-never-paid:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-verified-never-paid.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(PREVIEW_ASSISTANT),--preview-assistant $(PREVIEW_ASSISTANT),) $(if $(LAG_HOURS),--lag-hours $(LAG_HOURS),) $(if $(LOOKBACK_HOURS),--lookback-hours $(LOOKBACK_HOURS),) $(if $(LIMIT),--limit $(LIMIT),) $(if $(THROTTLE_MS),--throttle-ms $(THROTTLE_MS),)'

# The free pre-open levels digest. --no-warnings suppresses the
# MODULE_TYPELESS_PACKAGE_JSON notice the .mts loader prints, which otherwise
# lands in the middle of the per-symbol freshness readout and makes a journal
# entry harder to read than it needs to be.
levels-subscribers:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/levels-subscribers.mts $(if $(JSON),--json,)'

daily-levels:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-daily-levels.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(FORCE),--force,) $(if $(SESSION_DATE),--session-date $(SESSION_DATE),) $(if $(LIMIT),--limit $(LIMIT),) $(if $(THROTTLE_MS),--throttle-ms $(THROTTLE_MS),)'

# Today's Read by email before the open (scripts/send-preopen-read.mts). The
# weekday timer runs AUTO=1, which mails ONE preview to the operator until
# PREOPEN_READ_LIVE=1 is set in frontend/.env.local, then sends to members.
preopen-read:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-preopen-read.mts $(if $(AUTO),--auto,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(FORCE),--force,) $(if $(SESSION_DATE),--session-date $(SESSION_DATE),) $(if $(LIMIT),--limit $(LIMIT),) $(if $(THROTTLE_MS),--throttle-ms $(THROTTLE_MS),)'

# The weekly free levels email to free accounts (scripts/send-free-weekly.mts,
# docs/free-weekly-email.md). The Sunday timer runs AUTO=1, which mails ONE
# preview to the operator until FREE_WEEKLY_LIVE=1 is set in
# frontend/.env.local, then sends to accounts.
free-weekly:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-free-weekly.mts $(if $(AUTO),--auto,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(FORCE),--force,) $(if $(LIMIT),--limit $(LIMIT),) $(if $(THROTTLE_MS),--throttle-ms $(THROTTLE_MS),)'

# Send the founder-voice "finish verifying to unlock the free trial" nudge to
# every user who registered but never confirmed their email (public tier,
# email_verified_at NULL, no subscription) whose account is at least LAG_HOURS
# old (default 2h). Mints a fresh 24h single-use verification link per user.
# Idempotent via users.verify_reminder_email_sent_at — one reminder per account
# for its lifetime. Pass DRY_RUN=1 to preview eligible users, YES=1 to actually
# send. Pass PREVIEW_TO=<email> to render the email with a sample link and send
# a single copy (no token minted, no DB writes). Pass LAG_HOURS=<n> to override
# the "wait N hours after signup" gate; LOOKBACK_HOURS=<n> for the upper bound.
verify-reminders:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-verify-reminders.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(LAG_HOURS),--lag-hours $(LAG_HOURS),) $(if $(LOOKBACK_HOURS),--lookback-hours $(LOOKBACK_HOURS),)'

# Send the ~1-month-after-churn win-back email to every lapsed subscriber
# (subscription_lapsed=1, verified, no active sub) whose most-recent departure
# landed inside the [now-LOOKBACK_DAYS, now-LAG_DAYS] window (defaults
# 3650d/30d). The copy leads with what's new since they left, then makes a
# discount offer only when one applies itself at checkout: the
# STRIPE_COUPON_WINBACK_* coupon, else the live public promo (PROMO_END_AT),
# else none. Idempotent via
# users.winback_email_sent_at (the Stripe webhook clears it on re-subscribe so a
# future re-churn re-qualifies). Never mails the admin, a creator partner or a
# comped member (core/excludedAccounts.ts), or anyone who unsubscribed from
# marketing (users.marketing_unsubscribed_at); every run, and the DIGEST=1
# review email, lists the ones it skipped. Each email carries a signed one-click
# unsubscribe (footer link + List-Unsubscribe header).
# Pass DRY_RUN=1 to preview eligible users, YES=1 to actually send.
# PREVIEW_TO=<email> renders one sample (PREVIEW_PROMO=1 for
# a forced variant via PREVIEW_MODE=auto|promo|none; no DB writes).
# LAG_DAYS=<n>/LOOKBACK_DAYS=<n> override the window.
winback:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-winback.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(DIGEST),--digest $(DIGEST_TO),) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(PREVIEW_MODE),--preview-mode $(PREVIEW_MODE),) $(if $(LAG_DAYS),--lag-days $(LAG_DAYS),) $(if $(LOOKBACK_DAYS),--lookback-days $(LOOKBACK_DAYS),)'

# Answer a churned member who came back to the site on their own — the one
# churn touch that fires on BEHAVIOUR rather than a calendar. Targets lapsed
# members with a login_success AFTER their most recent subscription deletion,
# at least QUIET_HOURS old (default 24, so they get the session to convert by
# themselves) and at most MAX_LOGIN_AGE_DAYS old (default 14). Throttled by a
# COOLDOWN (users.return_intent_email_sent_at, default 90d) rather than a
# permanent latch, and the visit must also postdate the last send — so this
# re-arms for every future return instead of spending the cohort in one run.
# No discount and no trial claim; where the member left a cancellation reason
# the email answers that specific objection. Honors marketing_unsubscribed_at
# and carries a one-click List-Unsubscribe. Never mails the admin, a creator
# partner or a comped member (core/excludedAccounts.ts). DRY_RUN=1 also prints
# why every skipped member was skipped, and names those three by email.
#   make return-intent DRY_RUN=1
#   make return-intent DIGEST=1 DIGEST_TO=you@example.com
#   make return-intent YES=1 LIMIT=25
return-intent:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-return-intent.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(DIGEST),--digest $(DIGEST_TO),) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(COOLDOWN_DAYS),--cooldown-days $(COOLDOWN_DAYS),) $(if $(QUIET_HOURS),--quiet-hours $(QUIET_HOURS),) $(if $(MAX_LOGIN_AGE_DAYS),--max-login-age-days $(MAX_LOGIN_AGE_DAYS),) $(if $(LIMIT),--limit $(LIMIT),)'

# One-off follow-up to recent cancels that said "Too expensive" or "Too complex /
# hard to use", answered the way the in-app cancel modal now answers them.
# Dedupes on a cancel_reason_followup_sent audit row, so a re-run never sends a
# member a second one. See scripts/send-cancel-reason-followup.mts.
#   make cancel-reason-followup DRY_RUN=1
#   make cancel-reason-followup PREVIEW_TO=you@example.com
#   make cancel-reason-followup YES=1
cancel-reason-followup:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-cancel-reason-followup.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(DAYS),--days $(DAYS),) $(if $(LIMIT),--limit $(LIMIT),)'

# Send the second-touch reactivation email to cold verified-never-paid signups —
# the inactive-signup analog of the win-back above. Targets public-tier,
# verified, no-sub, not-churned, not-unsubscribed users who signed up inside the
# [now-LOOKBACK_DAYS, now-LAG_DAYS] window (defaults 3650d/21d — the wide
# lookback deliberately sweeps the aged backlog). Pitches an EXTENDED free trial
# (REACTIVATION_TRIAL_DAYS, default 30) granted server-side for the ?reactivate=1
# link. Idempotent via users.reactivation_email_sent_at; honors
# marketing_unsubscribed_at and carries a one-click List-Unsubscribe. Capped at
# LIMIT recipients per run (default 50) so the daily timer drips the backlog;
# LIMIT=0 lifts the cap. DRY_RUN=1 previews, YES=1 sends, PREVIEW_TO=<email>
# renders one sample (no DB writes). DIGEST=1 [DIGEST_TO=<email>] emails you the
# recipient list + the rendered draft for review (respecting LIMIT) and sends
# nothing to users — the "show me the batch before it goes" step.
reactivation:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-reactivation.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(DIGEST),--digest $(DIGEST_TO),) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(LAG_DAYS),--lag-days $(LAG_DAYS),) $(if $(LOOKBACK_DAYS),--lookback-days $(LOOKBACK_DAYS),) $(if $(LIMIT),--limit $(LIMIT),)'

# Repair for a campaign email that PROMISED the extended trial but did not claim
# users.reactivation_email_sent_at — the column app/api/billing/checkout reads
# before granting REACTIVATION_TRIAL_DAYS. Without the stamp /pricing shows the
# longer trial (it reads the number off ?reactivate=1) while Stripe still
# charges after the standard 7 days. Selects by the campaign's own audit rows
# (CAMPAIGN=<key>, default product_update_2026_08) or one account (EMAIL=<addr>),
# skips anyone with prior paid history (they get no trial either way) and anyone
# already stamped. Stamps with the time the offer was made, not now. Sending
# does this by itself as of send-product-update.mts's grantsExtendedTrial flag;
# this exists for the batch that went out before that. DRY_RUN=1 lists, YES=1
# applies.
backfill-reactivation-entitlement:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-reactivation-entitlement.mts $(if $(CAMPAIGN),--campaign $(CAMPAIGN),) $(if $(EMAIL),--email $(EMAIL),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Send the one-shot abandoned-checkout recovery nudge to every user who started
# Stripe Checkout (billing_checkout_started audit event) and has no
# stripe_subscription_id, inside the [now-LOOKBACK_HOURS, now-LAG_HOURS] window
# (defaults 168h/24h). Skips anyone whose checkout did go through after the
# start and who has since lost the subscription, e.g. to a money-back refund;
# DRY_RUN=1 lists them under "Checked out". Founding-eligible users (while the lock-in deadline is
# open) get founding-deadline copy; otherwise, if the public promo is live,
# promo copy whose Basic/Pro rates are resolved LIVE from Stripe (never
# hardcoded); otherwise a generic "pick up where you left off". Idempotent via
# users.checkout_recovery_email_sent_at. Skips anyone who unsubscribed from
# marketing (users.marketing_unsubscribed_at); DRY_RUN=1 lists them under
# "Unsubscribed". Each email carries a signed one-click unsubscribe (footer link
# + List-Unsubscribe header). This is the target the
# zerogex-web-checkout-recovery.timer fires (make checkout-recovery YES=1).
# DRY_RUN=1 previews eligible users, YES=1 sends, PREVIEW_TO=<email> renders one
# sample (PREVIEW_FOUNDING=1 forces the founding variant); LAG_HOURS/LOOKBACK_HOURS
# override the window.
checkout-recovery:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-checkout-recovery.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),) $(if $(PREVIEW_FOUNDING),--preview-founding,) $(if $(LAG_HOURS),--lag-hours $(LAG_HOURS),) $(if $(LOOKBACK_HOURS),--lookback-hours $(LOOKBACK_HOURS),)'

# Send the one-shot founding final-call urgency email to every founding-eligible
# user who hasn't yet redeemed, in the final hours before
# FOUNDING_LOCKIN_DEADLINE_ISO (the script refuses to send once the deadline has
# passed — the email points at /founding, which 404s after the cutoff). The
# offer's first-year/standard rates and lifetime % are resolved LIVE from Stripe.
# Idempotent via users.founding_final_call_email_sent_at. DRY_RUN=1 previews
# eligible users, YES=1 sends, PREVIEW_TO=<email> renders one sample.
founding-final-call:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-founding-final-call.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(PREVIEW_TO),--preview-to $(PREVIEW_TO),)'

# Read-only deep dump of one user — DB row, last 20 audit events, live Stripe
# customer/subscription/invoice state, and a short interpretation that flags
# why the July-1 founding deferral might or might not have applied. Use when
# a founder reports an unexpected immediate charge or status mismatch.
# Usage: make diagnose-user EMAIL=foo@example.com
diagnose-user:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make diagnose-user EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/diagnose-user.mts --email $(EMAIL)'

# Decompose the admin Total Subscribers chart and account for every
# subscription-carrying account it does NOT count, so a headcount move is
# explainable without re-reading the monitoring SQL. The aggregate sibling of
# `make diagnose-user`: that one answers "why is THIS person not counted", this
# one answers "why did the number move". Read-only.
# Usage: make subscriber-headcount [NAMES=1]
subscriber-headcount:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/subscriber-headcount.mts $(if $(NAMES),--names,)'

# Dry-run for the per-subscription Total Subscribers migration: compares the
# chart census before and after against the REAL database and names any member
# whose line would change. Run it BEFORE deploying the change and again after —
# it must read zero both times. STRICTLY READ-ONLY (opens the DB readOnly), so
# it is safe to run against production at any time.
# Usage: make verify-bucket-migration [NAMES=1]
verify-bucket-migration:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/verify-bucket-migration.mts $(if $(NAMES),--names,)'

# Restore a member whose payment was ORPHANED: Stripe exhausted its retries on a
# failed charge and canceled the subscription (dropping them to public), and the
# member then paid the still-open invoice from one of Stripe's dunning emails.
# Stripe does not resurrect a canceled subscription when its final invoice is
# paid out of band, so only invoice.paid fires — money in, no tier. The webhook
# now catches this live (maybeRecoverOrphanPayment); this is the manual twin for
# payments orphaned before that shipped, whose invoice.paid is already recorded
# in stripe_webhook_events and so cannot be replayed from the Dashboard.
#
# Re-creates the SAME plan with billing_cycle_anchor at the END of the period the
# invoice paid for and proration_behavior=none, so the member gets exactly the
# access they bought and is NOT charged again for it. Refuses to act if the
# customer already has a live subscription or if the invoice was already
# recovered. Dry-run by default.
# Usage:
#   make recover-orphan-payment EMAIL=foo@example.com
#   make recover-orphan-payment EMAIL=foo@example.com YES=1
#   make recover-orphan-payment EMAIL=foo@example.com INVOICE=in_123 YES=1
# Sweep the whole customer base for orphaned payments — read-only.
#   make scan-orphan-payments
#   make scan-orphan-payments SINCE_DAYS=365 VERBOSE=1
scan-orphan-payments:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-orphan-payments.mts $(if $(SINCE_DAYS),--since-days $(SINCE_DAYS),) $(if $(VERBOSE),--verbose,)'

# Answer a member's "you charged me" with evidence, across the WHOLE Stripe
# account rather than the one customer their email resolves to.
#
# The Dashboard's email search answers "did this CUSTOMER RECORD pay us", which
# is a narrower question than the one being asked. It cannot see a charge on a
# second customer, a guest charge with no customer at all, or an incomplete
# PaymentIntent (hidden from the Payments list by default) that still left a
# real authorization on their statement. In each of those the search says "no
# payments" while we are holding their money.
#
# So this sweeps on the card fingerprint — the same physical card under any
# customer, any email — plus the amount and date off their statement. Run it
# BEFORE telling anyone they were never charged.
#
# Read-only: creates nothing, writes nothing, sends nothing.
# Examples:
#   make trace-payment-claim EMAIL=foo@example.com AMOUNT=29.50 DATE=2026-09-13
#   make trace-payment-claim AMOUNT=29.50 DATE=2026-09-13 LAST4=3392
trace-payment-claim:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/trace-payment-claim.mts $(if $(EMAIL),--email $(EMAIL),) $(if $(AMOUNT),--amount $(AMOUNT),) $(if $(DATE),--date $(DATE),) $(if $(LAST4),--last4 $(LAST4),) $(if $(LEAD_DAYS),--lead-days $(LEAD_DAYS),) $(if $(LAG_DAYS),--lag-days $(LAG_DAYS),) $(if $(VERBOSE),--verbose,)'

# Find the people who hold more than one account.
#
# Grew out of a member who wrote in certain we had charged him while his account
# said we had collected nothing. Both were true: he had bounced off a
# full-price, no-trial checkout and opened a second account under a second email
# three hours later, which took a trial, a campaign code, and has been paying
# since. Different email, different Stripe customer, and a Link payment method
# with no card fingerprint — so nothing in Stripe could join them. Our own audit
# log could: both accounts were driven from the same IP.
#
# Clusters are grouped transitively (home IP and phone IP joined through a
# shared account), ranked by what they would cost if real, and each one prints
# the HANDOFF — how long after one account last did anything the next was
# created. That number, not the gap between signups, is what says "one person
# going around a wall".
#
# An address with more than MAX_PER_IP accounts behind it is infrastructure, not
# a person, and is dropped rather than reported. Use EXCLUDE_IP for your own
# office. Read-only.
#   make duplicate-accounts
#   make duplicate-accounts SHAPE=trial_recycled
#   make duplicate-accounts EXCLUDE_IP=203.0.113.7 VERBOSE=1
duplicate-accounts:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-duplicate-accounts.mts $(if $(MAX_PER_IP),--max-per-ip $(MAX_PER_IP),) $(if $(MIN_ACCOUNTS),--min-accounts $(MIN_ACCOUNTS),) $(if $(SHAPE),--shape $(SHAPE),) $(if $(EXCLUDE_IP),--exclude-ip $(EXCLUDE_IP),) $(if $(SINCE_DAYS),--since-days $(SINCE_DAYS),) $(if $(VERBOSE),--verbose,)'

# Gmail inboxes that hold more than one account.
#
# Gmail ignores dots and anything after a "+", so first.last@gmail.com and
# firstlast@gmail.com are one inbox. Sign-in used to match addresses exactly,
# which let one member end up with a paid account under one spelling and a free
# one that Google sign-in created under the other. Sign-in now matches across
# spellings (frontend/core/mailboxKey.ts), but only onto the one live account
# on an inbox, so pairs made before the fix stay as they are. This lists them,
# paid accounts' inboxes first, with tier, subscription status, last seen and
# how each account signs in. Merges nothing. STRICTLY READ-ONLY (opens the DB
# readOnly), safe to run against production at any time.
# Usage: make gmail-duplicates
.PHONY: gmail-duplicates
gmail-duplicates:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/gmail-duplicates.mts'

# Void the open invoices that can no longer buy the access they bill for.
#
# Stripe leaves the final invoice of a nonpayment-cancelled subscription OPEN
# and payable forever. Inside the period it covers that is right: paying it buys
# back real access and the orphan-payment path grants it. Past that period it
# inverts — Stripe rejects a billing anchor in the past, so the money lands with
# no entitlement and waits for a human to notice and refund it, while the
# payment link sits in the member's inbox in every dunning email Stripe sent.
#
# The webhook voids one already stale at cancellation; this catches the common
# case, which goes stale weeks later with nothing watching.
#
# Dry-run by default. Voiding is FINAL.
#   make void-stale-invoices                       # report only
#   make void-stale-invoices VERBOSE=1             # + why each was left alone
#   make void-stale-invoices EMAIL=foo@example.com # one member
#   make void-stale-invoices YES=1                 # apply
void-stale-invoices:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/void-stale-invoices.mts $(if $(SINCE_DAYS),--since-days $(SINCE_DAYS),) $(if $(EMAIL),--email $(EMAIL),) $(if $(YES),--yes,) $(if $(DRY_RUN),--dry-run,) $(if $(VERBOSE),--verbose,)'

# The scheduled half of scan-orphan-payments: same sweep, but it emails the
# operator about anything NEW instead of printing to a terminal nobody watches.
# Idempotent — each invoice is latched by an audit row and alerted once.
orphan-payment-alerts:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-orphan-payments.mts --alert $(if $(DAYS),--since-days $(DAYS),) $(if $(TO),--to $(TO),) $(if $(PREVIEW_TO),--preview $(PREVIEW_TO),) $(if $(DRY_RUN),--dry-run,)'

recover-orphan-payment:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make recover-orphan-payment EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/recover-orphan-payment.mts --email $(EMAIL) $(if $(INVOICE),--invoice $(INVOICE),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Reverse an orphan recovery that granted a period the member had been REFUNDED
# for — the inverse of the target above. Refuses unless the recovered invoice was
# refunded in full and no money has since cleared on the recovery subscription.
unwind-orphan-recovery:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make unwind-orphan-recovery EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/unwind-orphan-recovery.mts --email $(EMAIL) $(if $(FORCE),--force,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Hand a member back the REST OF A PERIOD THEY ALREADY PAID FOR, as a comp that
# ends on its own and never bills: re-creates the canceled plan with
# cancel_at_period_end set. For when you refunded someone but want them to keep
# the access they had bought. Carries no coupons and sends no email.
reinstate-paid-period:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make reinstate-paid-period EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/reinstate-paid-period.mts --email $(EMAIL) $(if $(UNTIL),--until $(UNTIL),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# One-shot: stamp the paid-subscription pointer for members whose orphan recovery
# ran BEFORE the recovery paths started doing it themselves, which left them on
# the admin Converting line for their whole honored period. Read-only by default.
backfill-recovery-pointers:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-recovery-pointers.mts $(if $(APPLY),--yes,)'

# Print the signed one-click self-serve SAVE url (app/save/route.ts) for a member
# plus their current eligibility, so you can test the retention flow in a browser
# without waiting for a real cancellation email. Read-only.
#   make save-url EMAIL=foo@example.com
save-url:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make save-url EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/print-save-url.mjs --email $(EMAIL)'

# TESTING: clear a member's one-shot self-serve SAVE latch
# (users.retention_offer_claimed_at) so the /save one-click flow can be claimed
# again. Local DB write only; never touches Stripe. Pair with set-cancellation
# ON=1 to re-arm the full flow.
#   make reset-save-latch EMAIL=foo@example.com
reset-save-latch:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make reset-save-latch EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/reset-save-latch.mjs --email $(EMAIL)'

# Reset ONE account to a clean pre-signup state (tier=public, subscription mirror
# and trial/lifecycle latches cleared) so you can re-run signup + plan switching.
# TESTING TOOL — wipes local subscription history; never calls Stripe. Dry-run by
# default; APPLY=1 to write. KEEP_FOUNDING=1 / KEEP_CUSTOMER=1 preserve those.
# Usage: make reset-user-for-testing EMAIL=foo@example.com [APPLY=1]
reset-user-for-testing:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make reset-user-for-testing EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/reset-user-for-testing.mjs --email $(EMAIL) $(if $(APPLY),--apply,) $(if $(KEEP_FOUNDING),--keep-founding,) $(if $(KEEP_CUSTOMER),--keep-customer,)'

# Detach duplicate (same card fingerprint or same Link email) payment methods
# from Stripe customers, always keeping the default / subscription method.
# Dry-run by default; APPLY=1 to detach; INSPECT=1 to just list what a customer
# has (type, fingerprint, Link email, which are protected). Target one customer
# with EMAIL=... or CUSTOMER=cus_... (works on orphaned customers), or ALL=1.
# Usage: make dedupe-payment-methods CUSTOMER=cus_... INSPECT=1
#        make dedupe-payment-methods EMAIL=foo@example.com APPLY=1   (or ALL=1)
dedupe-payment-methods:
	@if [ -z "$(EMAIL)" ] && [ -z "$(CUSTOMER)" ] && [ -z "$(ALL)" ]; then echo "Error: provide EMAIL=<addr>, CUSTOMER=cus_..., or ALL=1"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/dedupe-payment-methods.mjs $(if $(CUSTOMER),--customer $(CUSTOMER),$(if $(EMAIL),--email $(EMAIL),--all)) $(if $(INSPECT),--inspect,) $(if $(APPLY),--apply,)'

# Sweep every billable subscription for a PINNED payment method the member has
# effectively replaced. Stripe charges a subscription's own
# default_payment_method when one is set and only falls back to the customer
# default when it is not — so a member who rescues a failed invoice with a new
# card gets that card marked as the CUSTOMER default while the subscription
# keeps billing the old one. The invoice clears, the recovered email goes out,
# and the same dead method fails again next month. `make diagnose-user` shows it
# per-member as two disagreeing lines (Sub default PM vs Customer default PM);
# this finds the disagreement across the whole base.
# Read-only — creates nothing, changes no Stripe object, sends no email.
#   make scan-payment-method-drift
#   make scan-payment-method-drift VERBOSE=1
scan-payment-method-drift:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-payment-method-drift.mts $(if $(VERBOSE),--verbose,)'

# Manually lengthen ONE customer's free trial (e.g. to thank a helpful early
# user) by pushing out the Stripe subscription's trial_end. Everything else
# stays automatic: Stripe re-schedules the trial->paid cutover to the new date,
# the webhook re-mirrors current_period_end, and the ~48h reminder email is
# re-armed so it fires before the new charge date — exactly as for any trial.
# Only touches subscriptions Stripe reports as 'trialing'. Run
# `make diagnose-user EMAIL=...` first to confirm she's actually on a trial.
# Examples:
#   make extend-trial EMAIL=foo@example.com EXTEND_DAYS=14 DRY_RUN=1
#   make extend-trial EMAIL=foo@example.com EXTEND_DAYS=14 YES=1
#   make extend-trial EMAIL=foo@example.com TRIAL_END=2026-08-01T13:30:00Z YES=1
extend-trial:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make extend-trial EMAIL=foo@example.com EXTEND_DAYS=14 DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/extend-trial.mts --email $(EMAIL) $(if $(EXTEND_DAYS),--extend-days $(EXTEND_DAYS),) $(if $(TRIAL_END),--trial-end $(TRIAL_END),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Give ONE paying member free months as goodwill. Credits MONTHS (default 1, at
# most 3) months of their own plan to their Stripe balance; Stripe applies it
# to the next invoice, so that renewal costs nothing and billing resumes after.
# Status, plan and billing date are untouched -- the referral reward's
# mechanism. For a member still in a trial use extend-trial instead. One gift
# per member per New York day (a repeat finds the first and stops). NOTE shows
# on the Stripe credit; no apostrophes. Sends NO email -- tell them yourself.
# Run `make diagnose-user EMAIL=...` after: Balance shows the credit and
# Upcoming invoice the reduced charge.
# Usage:
#   make gift-month EMAIL=foo@example.com NOTE="chart lag" DRY_RUN=1
#   make gift-month EMAIL=foo@example.com NOTE="chart lag" YES=1
#   make gift-month EMAIL=foo@example.com MONTHS=2 YES=1
gift-month:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make gift-month EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/gift-month.mts --email $(EMAIL) $(if $(MONTHS),--months $(MONTHS),) $(if $(NOTE),--note "$(NOTE)",) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Bring a CHURNED member back on a goodwill free trial with NOTHING for them to
# do -- no second checkout, no re-entering a card. Re-creates the subscription in
# Stripe on the customer + payment method already on file, with an absolute
# trial_end, and lets the webhook grant the tier from the price.
#
# This is the target that fills the gap after a cancellation lands. extend-trial
# only pushes out trial_end on a sub Stripe still reports as 'trialing'; once
# customer.subscription.deleted has fired there is nothing left to extend, and
# set-cancellation / honor-winback-discount / the one-click /save link all need a
# live sub too. Sending them back through checkout works but the once-per-account
# trial gate (hasPriorPaidSubscription) gives a returning member NO trial -- they
# are charged on the spot -- unless you first rewrite their history with
# reset-user-for-testing, and it is still a step for THEM.
#
# Writes nothing to the users row: the webhook owns it (tier is recomputed from
# the PRICE on every sync, so a hand-written one would not survive a renewal),
# and this waits for that webhook and reports what it wrote. The only local write
# is an audit_events row. Sends no email of its own -- the webhook's welcome-back
# email does go out, and both trial nudges are re-armed for the new window.
#
# Plan and card default to whatever the member last had; override either when
# they are coming back on something different. Refuses a member who still has a
# live or pending subscription, one with no Stripe customer, and one with no
# usable card (a trial with no card just cancels itself at trial end).
# Run `make diagnose-user EMAIL=...` first.
# Usage:
#   make reactivate-member EMAIL=foo@example.com DRY_RUN=1
#   make reactivate-member EMAIL=foo@example.com DAYS=21 YES=1
#   make reactivate-member EMAIL=foo@example.com TIER=pro CADENCE=annual YES=1
reactivate-member:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make reactivate-member EMAIL=foo@example.com DAYS=21 DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/reactivate-member.mts --email $(EMAIL) $(if $(DAYS),--days $(DAYS),) $(if $(TRIAL_END),--trial-end $(TRIAL_END),) $(if $(TIER),--tier $(TIER),) $(if $(CADENCE),--cadence $(CADENCE),) $(if $(PRICE),--price $(PRICE),) $(if $(PAYMENT_METHOD),--payment-method $(PAYMENT_METHOD),) $(if $(WAIT_SECONDS),--wait-seconds $(WAIT_SECONDS),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Interactive end-to-end quarterly Folds of Honor receipt workflow.
# Prompts for amount/quarter/date, updates content/giving/totals.json,
# commits, pushes to release, and rebuilds. Never posts to X — prints
# the tweet copy for you to paste. See docs/quarterly-receipt-workflow.md
# for the full loop.
#
# Examples:
#   make quarterly-receipt                                                 # fully interactive
#   make quarterly-receipt DRY_RUN=1                                       # preview, no changes
#   make quarterly-receipt AMOUNT=1247.50 QUARTER="Q3 2026" DATE=2026-09-30 YES=1  # non-interactive
#   make quarterly-receipt EMAIL=founder@zerogex.io                        # + email the tweet draft
#   make quarterly-receipt NO_REBUILD=1                                    # commit+push, skip rebuild
quarterly-receipt:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/quarterly-receipt.mts $(if $(AMOUNT),--amount $(AMOUNT),) $(if $(QUARTER),--quarter "$(QUARTER)",) $(if $(DATE),--date $(DATE),) $(if $(EMAIL),--email $(EMAIL),) $(if $(NO_PUSH),--no-push,) $(if $(NO_REBUILD),--no-rebuild,) $(if $(YES),--yes,) $(if $(DRY_RUN),--dry-run,)'

# Print a quarter's gross subscription revenue and the FOH donation it owes
# (Step 1 of the quarterly donation). Lists paid invoices over Stripe's normal
# API, so it needs no Sigma subscription. Read-only. Defaults to the quarter
# that most recently closed. The reminder email below runs the same
# computation and puts the figure in Step 1; this is the by-hand re-check.
#
# Examples:
#   make foh-revenue                       # the just-closed quarter
#   make foh-revenue QUARTER="Q3 2026"     # a specific quarter
foh-revenue:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/foh-revenue.mts $(if $(QUARTER),--quarter "$(QUARTER)",)'

# Send the "time to make the FOH donation" reminder email to the admin.
# Auto-detects the just-closed calendar quarter. Ships the actual four-step
# instructions inside the email so the admin never has to look them up. Runs
# four times a year via the systemd timer installed by deploy step 095 (see
# deploy/systemd/zerogex-web-foh-donation-reminder.timer). Also runnable by
# hand for testing or a manual re-send.
#
# Env: RESEND_API_KEY, RESEND_FROM_EMAIL required. Recipient comes from
# --to flag OR the FOH_REMINDER_EMAIL env var (set in frontend/.env.local).
#
# Examples:
#   make foh-donation-reminder DRY_RUN=1                         # preview text of the email
#   make foh-donation-reminder TO=founder@zerogex.io             # send to a specific address
#   make foh-donation-reminder QUARTER="Q3 2026"                 # override auto-detected quarter
foh-donation-reminder:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-foh-donation-reminder.mts $(if $(TO),--to $(TO),) $(if $(QUARTER),--quarter "$(QUARTER)",) $(if $(DRY_RUN),--dry-run,)'

# Signup-rate alarm: emails the operator if NEW registrations flatline (fewer
# than SIGNUP_ALARM_MIN accounts created in the trailing SIGNUP_ALARM_WINDOW_HOURS).
# Reads the auth DB only. Runs hourly via the systemd timer installed by deploy
# step 096 (deploy/systemd/zerogex-web-signup-alarm.timer); the active-hours
# gate + cooldown latch are in the script, so an off-hours tick is a cheap
# no-op. Also runnable by hand for testing.
#
# Env: RESEND_API_KEY, RESEND_FROM_EMAIL required. Recipient comes from --to,
# then SIGNUP_ALARM_EMAIL, then FOH_REMINDER_EMAIL (frontend/.env.local).
# Tunables (all optional, .env.local): SIGNUP_ALARM_WINDOW_HOURS (5),
# SIGNUP_ALARM_MIN (1), SIGNUP_ALARM_ACTIVE_START_ET (10),
# SIGNUP_ALARM_ACTIVE_END_ET (22), SIGNUP_ALARM_COOLDOWN_HOURS (12).
#
# Examples:
#   make signup-alarm FORCE=1 DRY_RUN=1        # preview the decision, never sends
#   make signup-alarm FORCE=1                  # force a real send now (test the email)
#   make signup-alarm WINDOW=3 MIN=1           # ad-hoc check over a 3h window
signup-alarm:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-signup-alarm.mts $(if $(TO),--to $(TO),) $(if $(WINDOW),--window $(WINDOW),) $(if $(MIN),--min $(MIN),) $(if $(FORCE),--force,) $(if $(DRY_RUN),--dry-run,)'

# Flip ONE customer's cancel_at_period_end flag on their Stripe subscription.
# OFF=1 stops a scheduled cancellation (the sub renews, or — on a trial —
# converts to paid and charges at trial_end); ON=1 schedules a cancel at period
# end (access until then, no further charge); on a paused plan ON=1 ends the
# pause in the same update, as the Account page's Cancel does, so the plan is
# never paused and canceling at once. The webhook mirrors the flag onto the
# users row automatically; this also writes it directly for immediacy, except
# when ON=1 first drops a plan change the billing portal was holding: then the
# webhook alone writes it, with the cancellation email held.
# Only touches trialing/active subs. Sends NO email. NOTE: clearing the flag on
# someone who chose to cancel means she'll be charged at period end unless she
# cancels again — tell her, or a surprise charge invites a dispute.
# Examples:
#   make set-cancellation EMAIL=foo@example.com OFF=1 DRY_RUN=1
#   make set-cancellation EMAIL=foo@example.com OFF=1 YES=1
#   make set-cancellation EMAIL=foo@example.com ON=1 YES=1
set-cancellation:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make set-cancellation EMAIL=foo@example.com OFF=1 DRY_RUN=1)"; exit 1; fi
	@if [ -z "$(ON)" ] && [ -z "$(OFF)" ]; then echo "Error: pass ON=1 or OFF=1"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/set-cancellation.mts --email $(EMAIL) $(if $(OFF),--off,) $(if $(ON),--on,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Pause ONE member's subscription for MONTHS (1-3) on their behalf, for a member
# who asks by email: the same pause the Account page's "Pause instead of
# canceling" sets (Stripe pause_collection, invoices voided, resuming exactly
# MONTHS calendar months from now). No access and no charge while paused, then
# it resumes on its own; the webhook switches access off and back on. Stripe
# voids every bill dated inside the pause, so a member who just renewed loses
# nothing. The preview prints the bills skipped and the next charge date: put
# those in your reply. On a Pro plan the pause also revokes the member's API key
# for good (the key service can't suspend one); the preview says so and gives
# the link for a new key, which belongs in the reply too. Monthly plans only,
# active/trialing only; a sub with a scheduled cancel needs FORCE=1 (the pause
# clears it). Sends NO email.
# Examples:
#   make pause-subscription EMAIL=foo@example.com MONTHS=2
#   make pause-subscription EMAIL=foo@example.com MONTHS=2 YES=1
pause-subscription:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make pause-subscription EMAIL=foo@example.com MONTHS=2)"; exit 1; fi
	@if [ -z "$(MONTHS)" ]; then echo "Error: MONTHS is required: 1, 2 or 3 (e.g. make pause-subscription EMAIL=foo@example.com MONTHS=2)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/pause-subscription.mts --email $(EMAIL) --months $(MONTHS) $(if $(FORCE),--force,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# End ONE member's pause now, on their behalf: the Account page's "Resume now"
# (clears Stripe pause_collection, nothing else). Access comes back as soon as
# the webhook hears, and billing carries on at the usual monthly date. A cancel
# the member scheduled STAYS: access then lasts until the period ends, the plan
# ends, and nothing more is charged. That is the fix for a member who paused and
# then canceled, whose cancel email promised access until the period ended. The
# preview flags a period whose bill the pause already voided (resuming hands
# over the rest of it unpaid) and, on Pro, that the API key the pause revoked
# stays gone. Sends NO email.
# Examples:
#   make resume-subscription EMAIL=foo@example.com
#   make resume-subscription EMAIL=foo@example.com YES=1
resume-subscription:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make resume-subscription EMAIL=foo@example.com)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/resume-subscription.mts --email $(EMAIL) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Immediately cancel ONE customer's Stripe subscription and downgrade them to
# 'public' — the path set-cancellation can't take (it only flips
# cancel_at_period_end on a trialing/active sub and refuses past_due/unpaid).
# Use for a trial that failed to convert and is stuck in past_due / the payment-
# recovery grace + Stripe dunning cycle. VOID_INVOICE=1 also voids every still-
# open invoice on the sub, which is what actually stops Stripe's retry attempts
# on the failed charge (canceling alone does not void an open invoice). The
# webhook mirrors the downgrade (tier=public, sub mirror cleared, API keys
# revoked); this writes it directly too for immediacy. Keeps the account (use
# make delete-user to remove it). Sends NO email. Refuses an active/trialing sub
# unless FORCE=1 (that ends paid access immediately, no refund — prefer
# set-cancellation ON=1 for those). Run `make diagnose-user EMAIL=...` first.
# Examples:
#   make cancel-subscription EMAIL=foo@example.com DRY_RUN=1
#   make cancel-subscription EMAIL=foo@example.com VOID_INVOICE=1 YES=1
#   make cancel-subscription EMAIL=foo@example.com FORCE=1 VOID_INVOICE=1 YES=1
cancel-subscription:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make cancel-subscription EMAIL=foo@example.com VOID_INVOICE=1 DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/cancel-subscription.mts --email $(EMAIL) $(if $(VOID_INVOICE),--void-invoice,) $(if $(FORCE),--force,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Honor the evergreen win-back "reply 'discount'" offer for ONE member by hand:
# Apply a "<PERCENT>% off for one year" coupon alongside any discounts already on
# their subscription, and — unless KEEP_CANCELLATION=1 — clear
# cancel_at_period_end so a trialing sub
# converts to paid at trial_end (an active one renews) on the card already on
# file. No re-subscribe. The manual twin of the automated ?winback=1 path.
#
# Other discount families (public promo, referral, founding intro/lifetime,
# anything hand-applied) are preserved and never stripped. An EARLIER WIN-BACK
# coupon is the exception: Stripe applies discounts sequentially, so leaving both
# on would compound them — honoring 30% over an existing 50% bills 65% off, a
# rate nobody promised. The earlier grant is superseded instead, and the plan
# prints a "Superseding:" line naming what comes off. STACK=1 keeps the old
# stack-everything behavior for the deliberate exception.
# Coupon resolution: COUPON=<id> pins an exact coupon; otherwise the standing
# STRIPE_COUPON_WINBACK_<TIER>_<CADENCE> env for the member's plan; otherwise
# CREATE_COUPON=1 mints a deterministic PERCENT%-off 1-year coupon (annual:
# duration=once; monthly: repeating 12 months). PERCENT defaults to whatever
# rate WINBACK_DISCOUNT_LABEL advertises.
#
# PERCENT is BINDING when you pass it. The standing env coupon normally wins
# over CREATE_COUPON, so the rate you type has to be able to override it or it
# would be decoration: pass PERCENT=N and the run applies that rate or nothing.
# With the env coupon set and NOT at N%, it refuses and names the two ways out —
# add CREATE_COUPON=1 to mint/reuse at N% (overriding the standing coupon), or
# drop PERCENT to take the standing rate. Omit PERCENT for the ordinary case.
# Sends NO email — reply to the member yourself. Run
# `make diagnose-user EMAIL=...` first to confirm status/plan/discounts.
# Examples:
#   make honor-winback-discount EMAIL=foo@example.com DRY_RUN=1
#   make honor-winback-discount EMAIL=foo@example.com CREATE_COUPON=1 YES=1
#   make honor-winback-discount EMAIL=foo@example.com COUPON=winback25 YES=1
#   make honor-winback-discount EMAIL=foo@example.com PERCENT=50 CREATE_COUPON=1 YES=1
honor-winback-discount:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make honor-winback-discount EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/honor-winback-discount.mts --email $(EMAIL) $(if $(COUPON),--coupon $(COUPON),) $(if $(CREATE_COUPON),--create-coupon,) $(if $(PERCENT),--percent $(PERCENT),) $(if $(STACK),--stack,) $(if $(KEEP_CANCELLATION),--keep-cancellation,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Activate a Creator Partner end-to-end: flip partner_tier='creator', grant
# them DAYS days of Pro access (no Stripe sub), pre-mint a referral_code,
# AND register a Stripe promotion_code attached to the audience coupon with
# metadata.partner_user_id so the typeable code works at Stripe checkout
# too. The promo code is auto-derived from the email local-part if PROMO_CODE
# is omitted; pass an explicit one to match the creator's preferred brand.
# Usage:
#   make grant-partner-pro EMAIL=creator@example.com YES=1
#   make grant-partner-pro EMAIL=creator@example.com PROMO_CODE=SPYLEVELS25 DAYS=90 YES=1
#   make grant-partner-pro EMAIL=creator@example.com DRY_RUN=1
grant-partner-pro:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make grant-partner-pro EMAIL=foo@example.com YES=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/grant-partner-pro.mts --email $(EMAIL) $(if $(DAYS),--days $(DAYS),) $(if $(COMMISSION_BPS),--commission-bps $(COMMISSION_BPS),) $(if $(WINDOW_MONTHS),--window-months $(WINDOW_MONTHS),) $(if $(PROMO_CODE),--promo-code $(PROMO_CODE),) $(if $(COUPON_ID),--coupon-id $(COUPON_ID),) $(if $(DISCLOSURE_URL),--disclosure-url $(DISCLOSURE_URL),) $(if $(X_HANDLE),--x-handle $(X_HANDLE),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Move ONE paying member up a tier while LEAVING THEIR BILL WHERE IT IS --
# "you're paying for Basic, I'm giving you Pro at the price you already pay."
# A goodwill upgrade, not a comp: they keep paying, you just stop charging more
# for the better tier. For an actual freebie (no subscription at all), that's
# comp-member below.
#
# Do not hand-roll this as a tier flip. priceIdToTier (core/stripe.ts) derives
# the tier from the Stripe PRICE and every subscription sync recomputes it, so
# writing tier='pro' by hand holds only until the member's next renewal. This
# target instead switches the subscription onto the target tier's price and
# discounts it back down to what they pay today, so the webhook grants the tier
# itself -- and it therefore survives renewals.
#
# The held rate is read from the upcoming-invoice preview, i.e. net of any
# discount already on the sub (a discounted member must not get a stealth rise);
# override with CURRENT_PRICE=<dollars> if that preview isn't a representative
# full period. Existing discounts are REPLACED, not stacked -- an old coupon was
# sized against the old list price. Nothing is charged today
# (proration_behavior=none) and the member keeps the period they already paid
# for. Sends NO email -- write to the member yourself. Run
# `make diagnose-user EMAIL=...` first.
# Usage:
#   make upgrade-at-current-price EMAIL=foo@example.com DRY_RUN=1
#   make upgrade-at-current-price EMAIL=foo@example.com YES=1
#   make upgrade-at-current-price EMAIL=foo@example.com CURRENT_PRICE=19 YES=1
UPGRADE_TIER ?= pro
upgrade-at-current-price:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make upgrade-at-current-price EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/upgrade-at-current-price.mts --email $(EMAIL) --tier $(if $(TIER),$(TIER),$(UPGRADE_TIER)) $(if $(CURRENT_PRICE),--current-price $(CURRENT_PRICE),) $(if $(COUPON),--coupon $(COUPON),) $(if $(WAIT_SECONDS),--wait-seconds $(WAIT_SECONDS),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Permanently comp ONE member onto a paid tier for free -- the "thanks for the
# bug report, here's Pro on the house" path. Handles both shapes of account: a
# member with no subscription (bare tier flip) and a PAYING member, whose live
# subscription has to be retired first IN A SPECIFIC ORDER.
#
# Do not hand-roll this with update-user-tier. Both natural orderings are wrong:
# flipping the tier on a paying member does not hold (every subscription sync
# recomputes tier from the Stripe price, so their next renewal silently reverts
# it -- and they keep being charged), while canceling AFTER granting the comp
# destroys it (subscription.deleted hard-sets tier='public', leaving them BELOW
# where they started). This target cancels first, WAITS for the deleted webhook
# to actually land, and only then writes the comped tier.
#
# REFUND=1 also refunds the member's most recent paid invoice -- canceling is
# not a refund, and a member mid-period has already paid for time you are about
# to give away. FINALIZE=1 skips the cancel and just lands the comp; use it if
# the webhook wait times out (the script tells you when). Sends NO email --
# write to the member yourself. Run `make diagnose-user EMAIL=...` first.
# Usage:
#   make comp-member EMAIL=foo@example.com DRY_RUN=1
#   make comp-member EMAIL=foo@example.com REFUND=1 YES=1
#   make comp-member EMAIL=foo@example.com FINALIZE=1 YES=1
# List every hold-steady coupon `upgrade-at-current-price` has ever minted and
# say which are still applied to the member they were minted for. Read-only.
# Anything marked ORPHAN is applied to nothing and is safe to delete in Stripe;
# deleting a coupon never disturbs discounts already applied elsewhere. The
# configured STRIPE_COUPON_* coupons from .env.local are never listed here and
# must never be deleted -- every paying member shares those.
# Usage:
#   make held-rate-coupons
held-rate-coupons:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/upgrade-at-current-price.mts --list-orphans'

COMP_TIER ?= pro
comp-member:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make comp-member EMAIL=foo@example.com DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/comp-member.mts --email $(EMAIL) --tier $(if $(TIER),$(TIER),$(COMP_TIER)) $(if $(REFUND),--refund,) $(if $(FINALIZE),--finalize,) $(if $(WAIT_SECONDS),--wait-seconds $(WAIT_SECONDS),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Wind down a Creator Partner: clear partner_* state on the user, deactivate
# their Stripe promotion_code, downgrade tier='pro' -> 'public' only if no
# active paying Stripe sub. Keeps referral_code (referrals ledger references
# it) and the partner_commissions ledger (accrued financial records).
# Pass KEEP_STRIPE_PROMO=1 to skip the Stripe deactivation (e.g. you'll
# handle it manually). Idempotent: re-runs on an already-revoked user
# exit cleanly with "nothing to do".
#
# A downgrade also revokes the partner's API keys (the backend does not
# re-check tier, so a key made on Pro works until revoked). That needs
# ZEROGEX_API_TOKEN + ZEROGEX_ADMIN_TOKEN in frontend/.env.local. If the keys
# can't be revoked, the downgrade still stands and the run exits 3; a re-run
# finds nothing left to clear, so retry with partner-grant-revoke-backfill.
# Usage:
#   make revoke-partner EMAIL=creator@example.com DRY_RUN=1
#   make revoke-partner EMAIL=creator@example.com YES=1
#   make revoke-partner EMAIL=creator@example.com KEEP_STRIPE_PROMO=1 YES=1
revoke-partner:
	@if [ -z "$(EMAIL)" ]; then echo "Error: EMAIL is required (e.g. make revoke-partner EMAIL=foo@example.com YES=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/revoke-partner.mts --email $(EMAIL) $(if $(KEEP_STRIPE_PROMO),--keep-stripe-promo,) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Move a Creator Partner's typed audience code (e.g. PCB25) onto the current
# audience coupon, keeping the code. A Stripe promotion code is tied to the
# coupon it was made on for good, so after STRIPE_COUPON_PARTNER_AUDIENCE moves
# to a new coupon, partners' ?ref= links get the new deal but their typed codes
# still apply the old one. This switches off the old Stripe code, creates the
# same code on the new coupon (with the metadata.partner_user_id the webhook
# needs to credit the partner), and audits it; if the create fails, the old
# code is switched back on. Leaves the Pro grant, commission terms and ledger
# alone, unlike re-running grant-partner-pro. Pick the partner by PROMO_CODE=
# or EMAIL=. COUPON_ID= targets a different coupon and points the partner's
# link at it too. The dry run reads Stripe to show what's there.
# Usage:
#   make move-partner-promo PROMO_CODE=PCB25 DRY_RUN=1
#   make move-partner-promo PROMO_CODE=PCB25 YES=1
move-partner-promo:
	@if [ -z "$(PROMO_CODE)$(EMAIL)" ]; then echo "Error: PROMO_CODE or EMAIL is required (e.g. make move-partner-promo PROMO_CODE=PCB25 DRY_RUN=1)"; exit 1; fi
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/move-partner-promo.mts $(if $(PROMO_CODE),--promo-code $(PROMO_CODE),) $(if $(EMAIL),--email $(EMAIL),) $(if $(COUPON_ID),--coupon-id $(COUPON_ID),) $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Sweep expired Creator Partner Pro grants and downgrade tier=pro -> public
# for partners whose 90-day grant lapsed AND who don't have an active paying
# Stripe sub. partner_tier='creator' is left alone so the commission ledger
# keeps accruing on existing referees. Driven by
# zerogex-web-partner-grant-expiry.timer in production (deploy step 087);
# this Makefile target is what the timer's service unit invokes, and what
# operators use to dry-run before the next scheduled tick.
partner-grant-expiry:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/expire-partner-grants.mjs $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Revoke API keys for partners the expiry sweep or revoke-partner ALREADY
# downgraded but whose keys were never deprovisioned — neither revoked anything
# before its revocation wiring landed, so every partner they demoted kept a
# working key. Also the retry path when the key service was unreachable or not
# configured during either one: those partners no longer match the downgrade
# query, and revoke-partner finds nothing left to clear, so a plain re-run of
# either will not pick them up.
#
# Selects users with a partner_grant_expired or partner_revoked audit row whose
# CURRENT tier is still not API-key-eligible, so a partner who is on Pro now
# (paying for it) is left alone. Exits non-zero if any revocation fails, so
# re-running is safe and visible.
# Usage:
#   make partner-grant-revoke-backfill DRY_RUN=1
#   make partner-grant-revoke-backfill YES=1
partner-grant-revoke-backfill:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/expire-partner-grants.mjs --backfill-revocations $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Roster of every Creator Partner (partner_tier='creator'): X handle,
# referral + audience promo codes, commission rate/window, Pro-grant expiry,
# activation date, and FTC disclosure URL. Read-only. This is the "who are my
# partners" view; partner-commissions below is the "what do I owe them" view.
# Filter to one partner with EMAIL= (which also lists their signups), or pass
# SIGNUPS=1 to list every partner's signups: each member tied to them, whether
# by link or by typing the code at checkout, with where they stand now (the
# admin Total Subscribers chart's rule) and what they've paid.
# Usage:
#   make partners
#   make partners SIGNUPS=1
#   make partners EMAIL=creator@example.com
partners:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/list-partners.mts $(if $(EMAIL),--email $(EMAIL),) $(if $(SIGNUPS),--signups,)'

# Print the Creator Partner commission ledger. Read-only. Use at month-end
# to see what you owe each partner; drill into one partner with EMAIL=,
# see the whole row-by-row ledger with FULL=1, or filter to a status
# (accrued / paid / reversed) with STATUS=.
partner-commissions:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-partner-commissions.mjs $(if $(EMAIL),--email $(EMAIL),) $(if $(FULL),--full,) $(if $(STATUS),--status $(STATUS),)'

# Find refunds whose Creator Partner commission was never reversed. The refund
# webhook logged them "(no invoice — one-off charge)" because the Stripe event
# stopped carrying the charge's invoice (API version basil), so the reversal
# never ran. Re-reads each charge's real invoice from Stripe; also reports
# commissions still accrued on refunds that did name their invoice. YES=1
# reverses the accrued ones and appends audit rows naming the invoice; old rows
# are never rewritten. Commissions already paid are listed for a manual
# clawback. Dry run by default. Run before month-end payouts.
#   make repair-refund-commissions
#   make repair-refund-commissions YES=1
repair-refund-commissions:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/repair-refund-commissions.mts $(if $(YES),--yes,--dry-run)'

# Segment the tier='public' cohort into the four reactivation buckets used
# by the campaign (unverified / founding-eligible / churned / verified-
# never-paid). Default prints counts + a one-line copy hint per cohort,
# with the cohort key in the first column so it can be copy-pasted into
# COHORT=. Pass EMAILS=1 for a paste-ready recipient list, COHORT=<key> to
# filter to one segment (e.g. COHORT=founding-eligible EMAILS=1),
# SHOW_LAST_LOGIN=1 to further split each cohort into warm/cold/never by
# latest login_success audit row, WARM_DAYS=<n> to tune the warm threshold
# (default 30), and SINCE=<YYYY-MM-DD> to restrict the breakdown to users
# whose users.created_at is on or after the cutoff.
public-cohort:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-public-cohort.mjs --via-make $(if $(EMAILS),--emails,) $(if $(COHORT),--cohort $(COHORT),) $(if $(SHOW_LAST_LOGIN),--show-last-login,) $(if $(WARM_DAYS),--warm-days $(WARM_DAYS),) $(if $(SINCE),--since $(SINCE),)'

# List every customer whose subscription is currently canceled, and when they
# canceled. Two states: pending (users.cancel_at_period_end=1 — clicked Cancel,
# still has access until current_period_end) and lapsed (users.subscription_
# lapsed=1 — subscription ended, tier reset to public; dated by the latest
# 'stripe_subscription_deleted' audit event). Default prints a table sorted
# most-recent-first. STATUS=pending|lapsed filters to one state, EMAILS=1 prints
# a paste-ready recipient list, CSV=1 exports id,email,status,cancelled_at,
# access_ends_at,tier with full ISO timestamps, and SINCE=<YYYY-MM-DD> restricts
# to cancellations on/after a cutoff.
cancellation-alerts:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/send-cancellation-alerts.mts $(if $(TO),--to $(TO),) $(if $(SINCE),--since $(SINCE),) $(if $(LOOKBACK),--lookback $(LOOKBACK),) $(if $(LIMIT),--limit $(LIMIT),) $(if $(KIND),--kind $(KIND),) $(if $(PREVIEW_TO),--preview $(PREVIEW_TO),) $(if $(THROTTLE_MS),--throttle-ms $(THROTTLE_MS),) $(if $(INCLUDE_SILENT),--include-silent,) $(if $(MARK_ONLY),--mark-only,) $(if $(DRY_RUN),--dry-run,)'

cancellations:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/list-cancellations.mjs $(if $(STATUS),--status $(STATUS),) $(if $(EMAILS),--emails,) $(if $(CSV),--csv,) $(if $(SINCE),--since $(SINCE),)'

# Decompose a recent cancellation spike into its actionable parts. Trial users
# bailing before the first charge (a conversion problem) and established paid
# members leaving (a value/positioning problem) both show up as one "cancel" bar
# on the dashboard but need opposite fixes; this splits them, and adds tenure
# (trial-cliff detector), signup source, a daily timeline, and any captured
# Stripe cancel reasons. Read-only. WINDOW defaults to 14 days.
#   make churn-breakdown
#   make churn-breakdown WINDOW=7
#   make churn-breakdown SINCE=2026-07-24 CSV=1 > churn.csv
churn-breakdown:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --no-warnings scripts/churn-breakdown.mjs $(if $(WINDOW),--window $(WINDOW),) $(if $(SINCE),--since $(SINCE),) $(if $(CSV),--csv,)'

# One-shot: write the refund_issued audit rows for refunds issued before the
# webhook recorded them. The old charge.refunded handler logged only when a
# partner commission reversed, so refunds to members without a referrer left no
# trace — and Stripe keeps a refunded invoice 'paid', so diagnose-user showed
# the money leaving with nothing explaining it. Idempotent; rows carry the
# refund's own timestamp, not the run time. Always start with DRY_RUN=1.
#   make backfill-refund-audit DRY_RUN=1
#   make backfill-refund-audit YES=1
#   make backfill-refund-audit DRY_RUN=1 SINCE=2026-06-01
# Find everyone charged the wrong amount for one cycle because a plan switch
# reconciled its coupons a moment too late. The portal schedules downgrades at
# period end; for a trialing member that IS trial end, and Stripe draws the first
# invoice in the same instant it flips the sub to active — so the webhook's
# coupon swap (subscriptions.update) binds the NEXT cycle and the invoice already
# drawn is billed at the wrong rate. Fixed forward in the webhook
# (reconcileDiscountOnOpenInvoice); this names the members hit before that.
# Read-only: no writes, no emails, Stripe reads only.
#   make scan-late-discount-reconcile
#   make scan-late-discount-reconcile SINCE=2026-06-01
#   make scan-late-discount-reconcile CSV=1 > mispriced.csv
# What did the people who CONVERTED look at in their first hours that the people
# who left during the trial never found? churn-breakdown says 68% of cancels land
# inside 14 days and the survey clusters on "wasn't using it" / "too complex" —
# but there are 37 education pages, a Platform Guide, FAQs and Quick Starts all
# in the nav, so the gap is routing, not content. This compares the two outcomes
# page by page and prints the shortlist a first-run path should route to.
# Correlation on a small book — read the raw counts, not the percentages.
# Read-only.
# Use SINCE/UNTIL to compare signup cohorts either side of a change:
#   make scan-trial-activation UNTIL=2026-09-18   (signed up before it)
#   make scan-trial-activation SINCE=2026-09-18   (signed up after it)
# A 7-day trial plus the time it takes to convert or leave means an "after"
# cohort needs ~21 days before it can be compared with a mature one; the script
# says so itself when the window is too recent.
#   make scan-trial-activation
#   make scan-trial-activation DAYS=90 HOURS=24
scan-trial-activation:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-trial-activation.mts $(if $(DAYS),--days $(DAYS),) $(if $(HOURS),--hours $(HOURS),) $(if $(MIN_SUPPORT),--min-support $(MIN_SUPPORT),) $(if $(TOP),--top $(TOP),) $(if $(SINCE),--since $(SINCE),) $(if $(UNTIL),--until $(UNTIL),)'

scan-late-discount-reconcile:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/scan-late-discount-reconcile.mts $(if $(SINCE),--since $(SINCE),) $(if $(WINDOW_MINUTES),--window-minutes $(WINDOW_MINUTES),) $(if $(CSV),--csv,)'

backfill-refund-audit:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-refund-audit.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,) $(if $(SINCE),--since $(SINCE),) $(if $(LIMIT),--limit $(LIMIT),)'

# Record the courtesy refunds given before the charge.refunded webhook recorded
# them (core/courtesyRefunds.ts): full refunds marked "Requested by customer",
# outside the money-back guarantee. Each then counts as that customer's one
# refund, so the guarantee can't give them a second. Dry run unless YES=1;
# idempotent. Run once after the deploy that adds it.
#   make backfill-courtesy-refunds
#   make backfill-courtesy-refunds YES=1
backfill-courtesy-refunds:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/backfill-courtesy-refunds.mts $(if $(SINCE),--since $(SINCE),) $(if $(YES),--yes,--dry-run)'

# Enable the Stripe billing-portal cancellation survey so every future cancel
# records WHY (a feedback enum + optional free-text comment). Without this the
# webhook's new reason-capture has nothing to capture — Stripe only sends
# cancellation_details when the portal's cancellation flow collects a reason.
# Updates the portal configuration named by STRIPE_PORTAL_CONFIG_ID (or the
# account's default). CHANGES THE LIVE CUSTOMER-FACING PORTAL.
#   make enable-portal-cancel-reasons DRY_RUN=1
#   make enable-portal-cancel-reasons YES=1
enable-portal-cancel-reasons:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/enable-portal-cancel-reasons.mts $(if $(DRY_RUN),--dry-run,) $(if $(YES),--yes,)'

# Backup Admin->Monitoring data files (frontend/data/monitoring.json,
# signups.json, mrr.json, and monitoring-archive.json, the older traffic days
# `make import-traffic-history` recovered) into a timestamped tar.gz.
# signups.json and mrr.json hold the append-only daily subscriber/MRR history
# and are the only copy of it, so this is what keeps those daily numbers
# durable off-box.
# Defaults to a dir OUTSIDE the repo so archives are not swept into the
# whole-app backup or git. Files are written atomically by the app, so this is
# safe to run live. Set S3_BUCKET to also upload (e.g.
# S3_BUCKET=s3://my-bucket/zerogex). Prunes local archives older than
# BACKUP_RETENTION_DAYS (default 30).
BACKUP_DIR ?= $(HOME)/zerogex-monitoring-backups
BACKUP_RETENTION_DAYS ?= 30
backup-monitoring:
	@if [ ! -f frontend/data/monitoring.json ] && [ ! -f frontend/data/signups.json ] && [ ! -f frontend/data/mrr.json ] && [ ! -f frontend/data/monitoring-archive.json ]; then \
		echo "No monitoring data found in frontend/data/ (nothing to back up)."; \
		exit 0; \
	fi; \
	mkdir -p "$(BACKUP_DIR)"; \
	ts=$$(date +%Y%m%d-%H%M%S); \
	archive="$(BACKUP_DIR)/monitoring-data-$$ts.tar.gz"; \
	files=""; \
	if [ -f frontend/data/monitoring.json ]; then files="$$files monitoring.json"; fi; \
	if [ -f frontend/data/signups.json ]; then files="$$files signups.json"; fi; \
	if [ -f frontend/data/mrr.json ]; then files="$$files mrr.json"; fi; \
	if [ -f frontend/data/monitoring-archive.json ]; then files="$$files monitoring-archive.json"; fi; \
	tar -czf "$$archive" -C frontend/data $$files && echo "Created $$archive"; \
	if [ -n "$(S3_BUCKET)" ]; then \
		if command -v aws >/dev/null 2>&1; then \
			echo "Uploading to $(S3_BUCKET)/ ..."; \
			aws s3 cp "$$archive" "$(S3_BUCKET)/"; \
		else \
			echo "WARNING: S3_BUCKET set but aws CLI not found; skipped upload."; \
		fi; \
	fi; \
	find "$(BACKUP_DIR)" -name 'monitoring-data-*.tar.gz' -mtime +$(BACKUP_RETENTION_DAYS) -delete; \
	echo "Backup complete. Local dir: $(BACKUP_DIR) (retention: $(BACKUP_RETENTION_DAYS) days)."

# Put the older days back on the Daily traffic charts (Admin -> Monitoring ->
# Frontend: Unique Users, Page Accesses, API Calls, Unique Source IPs). They
# reach back a year, but the live store used to delete each day after 90, so
# those days are only in the backups above. Reads about one backup a month,
# local and (with S3_BUCKET, here or in deploy/systemd/monitoring-backup.env)
# from S3, and writes frontend/data/monitoring-archive.json, which the app
# reads but never writes: safe while the site is up, no restart, re-runnable.
#   make import-traffic-history DRY_RUN=1   # report only
#   make import-traffic-history
import-traffic-history:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/import-traffic-history.mts'

# Backup the SQLite auth database (users, sessions, OAuth identities,
# password-reset tokens, audit log). This file has NO other backup, so
# losing the instance volume loses every account and the user->tier
# mapping. Uses SQLite's online ".backup" (safe against the live PM2
# writer in WAL mode) instead of cp, which can capture a torn WAL and
# produce a corrupt copy. The snapshot is integrity-checked, gzip'd, and
# written to a dir OUTSIDE the repo. Set S3_BUCKET to also upload, and
# BACKUP_GPG_RECIPIENT to encrypt at rest -- STRONGLY recommended: this
# archive contains password hashes and PII. Once either is set, a failed
# upload or encryption exits non-zero (the local archive is still kept), so
# the unit's OnFailure alert fires instead of the off-box copy quietly
# stopping; nothing unencrypted is uploaded when GPG was asked for.
# Prunes local archives older than AUTH_BACKUP_RETENTION_DAYS (default 30).
# AUTH_DB_PATH defaults to the value in frontend/.env.local, then
# frontend/data/auth.db.
AUTH_DB_PATH ?=
AUTH_BACKUP_DIR ?= $(HOME)/zerogex-auth-backups
AUTH_BACKUP_RETENTION_DAYS ?= 30
# Floor: ALWAYS keep the newest AUTH_BACKUP_KEEP archives, even if older than
# AUTH_BACKUP_RETENTION_DAYS. 48 = two days of hourly backups. The auth DB is
# Tier-1 (only copy of every account, password hash, session, user->Stripe
# mapping; RPO ~1h), so an unfloored `find -mtime +N -delete` is a footgun: if
# backup-auth ever stalls (bad creds, full disk) it would keep deleting until
# ZERO backups remain. Set AUTH_BACKUP_KEEP=0 for raw mtime-only behavior.
AUTH_BACKUP_KEEP ?= 48

# Prune local auth-DB backup archives with a keep-newest-K FLOOR. Deletes
# auth-*.db.gz* older than AUTH_BACKUP_RETENTION_DAYS but ALWAYS keeps the newest
# AUTH_BACKUP_KEEP regardless of age. This is the ONE auth-backup pruner in the
# repo: `make backup-auth` calls it after each hourly snapshot AND the nightly
# `make janitor` calls it — same logic, two schedules, never a divergent second
# pruner. The floor is the safety net: even if EVERY archive is older than N
# days (a stalled backup), the newest K survive. AUTH_BACKUP_KEEP=0 restores the
# raw mtime-only behavior. Skips cleanly if the dir is absent; per-item rm errors
# are swallowed so one bad file can't fail the run. AUTH_BACKUP_DIR may be a
# symlink to another volume (prod points it at /data/zerogex-backups/auth), and a
# plain `find` does not descend into a symlinked start path: it counted 0 and
# never pruned. Hence `find -H`.
auth-backups-prune:
	@if [ ! -d "$(AUTH_BACKUP_DIR)" ]; then \
		echo "auth-backups: $(AUTH_BACKUP_DIR) not present — skipping"; \
	else \
		total=$$(find -H "$(AUTH_BACKUP_DIR)" -maxdepth 1 -type f -name 'auth-*.db.gz*' 2>/dev/null | wc -l); \
		if [ "$$total" -le "$(AUTH_BACKUP_KEEP)" ]; then \
			echo "auth-backups: $$total archive(s) <= keep-floor $(AUTH_BACKUP_KEEP) — nothing pruned"; \
		else \
			pruned_list=$$(ls -1t "$(AUTH_BACKUP_DIR)"/auth-*.db.gz* 2>/dev/null | tail -n +$$(( $(AUTH_BACKUP_KEEP) + 1 )) | \
				while read -r f; do \
					if [ -n "$$(find "$$f" -maxdepth 0 -mtime +$(AUTH_BACKUP_RETENTION_DAYS) -print 2>/dev/null)" ]; then \
						rm -f "$$f" && echo "$$f"; \
					fi; \
				done); \
			if [ -n "$$pruned_list" ]; then \
				printf '%s\n' "$$pruned_list" | sed 's/^/  pruned /'; \
				count=$$(printf '%s\n' "$$pruned_list" | wc -l | tr -d ' '); \
				echo "auth-backups: pruned $$count archive(s) older than $(AUTH_BACKUP_RETENTION_DAYS)d beyond the newest-$(AUTH_BACKUP_KEEP) floor ($(AUTH_BACKUP_DIR))"; \
			else \
				echo "auth-backups: nothing older than $(AUTH_BACKUP_RETENTION_DAYS)d beyond the newest-$(AUTH_BACKUP_KEEP) floor — kept all $$total ($(AUTH_BACKUP_DIR))"; \
			fi; \
		fi; \
	fi

backup-auth:
	@command -v sqlite3 >/dev/null 2>&1 || { \
		echo "ERROR: sqlite3 CLI not found. Install it: sudo apt-get install -y sqlite3"; \
		echo "(A plain cp of a live WAL database can be corrupt; .backup is required.)"; \
		exit 1; \
	}; \
	db="$(AUTH_DB_PATH)"; \
	if [ -z "$$db" ] && [ -f frontend/.env.local ]; then \
		db=$$(grep -E '^AUTH_DB_PATH=' frontend/.env.local | head -1 | cut -d= -f2- | tr -d '"'); \
	fi; \
	if [ -z "$$db" ]; then db="frontend/data/auth.db"; fi; \
	if [ ! -f "$$db" ]; then echo "Auth DB not found at '$$db' (set AUTH_DB_PATH). Nothing to back up."; exit 1; fi; \
	mkdir -p "$(AUTH_BACKUP_DIR)"; \
	ts=$$(date +%Y%m%d-%H%M%S); \
	snap="$(AUTH_BACKUP_DIR)/auth-$$ts.db"; \
	archive="$$snap.gz"; \
	echo "Backing up $$db ..."; \
	sqlite3 -cmd ".timeout 15000" "$$db" ".backup '$$snap'"; \
	if ! sqlite3 "$$snap" 'PRAGMA integrity_check;' | head -1 | grep -q '^ok$$'; then \
		echo "ERROR: integrity_check failed on snapshot; not keeping it."; rm -f "$$snap"; exit 1; \
	fi; \
	gzip -f "$$snap"; \
	if [ -n "$(BACKUP_GPG_RECIPIENT)" ]; then \
		if command -v gpg >/dev/null 2>&1 && gpg --yes --batch --encrypt --recipient "$(BACKUP_GPG_RECIPIENT)" "$$archive"; then \
			rm -f "$$archive"; archive="$$archive.gpg"; \
		else \
			echo "ERROR: BACKUP_GPG_RECIPIENT is set but gpg is missing or failed; kept $$archive locally, uploaded nothing."; \
			exit 1; \
		fi; \
	fi; \
	echo "Created $$archive"; \
	if [ -n "$(S3_BUCKET)" ]; then \
		if ! command -v aws >/dev/null 2>&1; then \
			echo "ERROR: S3_BUCKET is set but the aws CLI is not on PATH ($$PATH); this backup is local-only."; \
			exit 1; \
		fi; \
		echo "Uploading to $(S3_BUCKET)/ ..."; \
		if ! aws s3 cp --only-show-errors "$$archive" "$(S3_BUCKET)/"; then \
			echo "ERROR: upload to $(S3_BUCKET)/ failed; this backup is local-only."; \
			exit 1; \
		fi; \
		echo "Uploaded $$(basename "$$archive") to $(S3_BUCKET)/"; \
	fi; \
	echo "Backup complete. Local dir: $(AUTH_BACKUP_DIR)."
	@# floored prune (the SAME target the nightly janitor runs — one pruner, not
	@# two); leading '-' makes it non-fatal so a prune hiccup never fails a backup
	-@$(MAKE) --no-print-directory auth-backups-prune

# ---------------------------------------------------------------------------
# Nightly janitor — retention + regenerable-cache cleanup (all zerogex-web's own)
# ---------------------------------------------------------------------------
# Three safe/regenerable jobs: (1) prune old auth-DB backups with the
# keep-newest-K floor (the shared auth-backups-prune target), (2) delete ONLY
# Renders EVERY automated email as the recipient sees it, next to its exact
# trigger and schedule, into one PDF. Run this on a DEV MACHINE: it needs a
# Chromium to print, which the production box has no reason to carry. The
# committed docs/automated-email-audit.pdf is the artifact; prod never renders it. The bodies are captured from the live
# senders (the Resend transport is stubbed), so the audit cannot drift from the
# shipped copy; the trigger/schedule metadata is hand-maintained in
# scripts/email-audit/catalog.mjs and must be updated when a unit or cohort
# query changes. Re-run after any copy change — a stale audit reads as
# authoritative, which is worse than not having one.
email-audit:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && OUT=$(OUT) CHROME=$(CHROME) bash scripts/email-audit/run.sh'

# the Next.js build CACHE (frontend/.next/cache — never the built .next output),
# and (3) clean the npm cache as the app user (never root). `make janitor`
# prints the plan and waits for a typed 'yes'; `make janitor-noconfirm` is what
# the systemd timer fires. Every external tool is `command -v` guarded and
# per-item errors are swallowed so a missing tool/path can never fail the run.
NEXT_CACHE_DIR ?= frontend/.next/cache
APP_USER ?= ubuntu

janitor:
	@echo "Nightly janitor will:"
	@echo "  1. Prune $(AUTH_BACKUP_DIR)/auth-*.db.gz* older than $(AUTH_BACKUP_RETENTION_DAYS)d, keeping the newest $(AUTH_BACKUP_KEEP)"
	@echo "  2. Delete the Next.js build cache $(NEXT_CACHE_DIR) (regenerated on next build; the built .next output is left intact)"
	@echo "  3. npm cache clean --force (as $(APP_USER), never root)"
	@printf "Proceed? type 'yes': "; \
	read -r ans; \
	if [ "$$ans" != "yes" ]; then echo "aborted."; exit 1; fi
	@$(MAKE) --no-print-directory janitor-noconfirm

janitor-noconfirm:
	@echo "janitor: pruning auth-DB backups (keep-newest-$(AUTH_BACKUP_KEEP) floor)..."
	@$(MAKE) --no-print-directory auth-backups-prune
	@echo "janitor: clearing Next.js build cache ($(NEXT_CACHE_DIR))..."
	@if [ -d "$(NEXT_CACHE_DIR)" ]; then \
		rm -rf "$(NEXT_CACHE_DIR)" && echo "  cleared $(NEXT_CACHE_DIR) (regenerated on next build)" || echo "  WARNING: could not remove $(NEXT_CACHE_DIR)"; \
	else \
		echo "  $(NEXT_CACHE_DIR) not present — skipping"; \
	fi
	@echo "janitor: cleaning npm cache (as $(APP_USER), never root)..."
	@if [ "$$(id -un)" = "root" ] && [ "$(APP_USER)" != "root" ] && id -u "$(APP_USER)" >/dev/null 2>&1; then \
		sudo -u "$(APP_USER)" -H bash -lc 'source "$$HOME/.nvm/nvm.sh" >/dev/null 2>&1; nvm use 22 >/dev/null 2>&1 || true; if command -v npm >/dev/null 2>&1; then npm cache clean --force >/dev/null 2>&1 && echo "  npm cache cleaned" || echo "  npm cache clean failed (ignored)"; else echo "  npm not found — skipping"; fi' || true; \
	else \
		bash -lc 'source "$$HOME/.nvm/nvm.sh" >/dev/null 2>&1; nvm use 22 >/dev/null 2>&1 || true; if command -v npm >/dev/null 2>&1; then npm cache clean --force >/dev/null 2>&1 && echo "  npm cache cleaned" || echo "  npm cache clean failed (ignored)"; else echo "  npm not found — skipping"; fi' || true; \
	fi
	@echo "janitor: done."

# Clean build artifacts
clean:
	@echo "Cleaning build artifacts..."
# The running server rewrites ISR pages (the 60 s gamma-levels pages) into
# .next while this deletes it, so one rm -rf can lose that race with
# "Directory not empty" and stop the deploy before the build. Retry briefly;
# the last attempt still fails loudly if something else is wrong.
	@for i in 1 2 3 4 5; do rm -rf frontend/.next 2>/dev/null && exit 0; sleep 1; done; rm -rf frontend/.next
# The folders deploy/build-and-swap.sh keeps beside it. Nothing serves them.
	rm -rf frontend/.next-staging frontend/.next-previous frontend/.next-failed frontend/.next-swap
	rm -rf frontend/node_modules/.cache
	@echo "Clean complete!"

# Copy logos from assets to public
#
# The brand lockups ship as PNGs with a transparent margin baked in, and the
# margin differs per file, so they go through scripts/trim-png.js rather than
# cp: it crops to the artwork and caps the resolution, which is what lets the
# header/footer size the logo by height and get the same result in both themes.
# Prefer whatever node is on PATH, falling back to the deploy box's nvm-managed
# Node 22 (the same one `make build` uses).
TRIM_PNG = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/trim-png.js "$$@"' trim-png

OG_MANIFEST = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/og-image-manifest.js'

NT_MANIFEST = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/ninjatrader-manifest.js'

BLOG_MANIFEST = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/blog-image-manifest.js'

INTEGRATION_ASSETS = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/integration-assets-manifest.js'
OG_CHECK = bash -lc 'if ! command -v node >/dev/null 2>&1; then source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null; fi; exec node scripts/og-image-manifest.js --live'

logo:
	@echo "Copying logos from assets to public..."
	@$(TRIM_PNG) assets/branding/Dark_Full.png frontend/public/logo-dark.png --max-width 1024
	@$(TRIM_PNG) assets/branding/Light_Full.png frontend/public/logo-light.png --max-width 1024
	@$(TRIM_PNG) assets/branding/Dark_Title.png frontend/public/title-dark.png --max-width 1280
	@$(TRIM_PNG) assets/branding/Light_Title.png frontend/public/title-light.png --max-width 1280
# Email lockups. These used to be a hand-made PNG committed under
# frontend/public/email/, which is exactly why the campaign emails were still
# showing the pre-August logo months after `make logo` had refreshed every
# other surface -- nothing regenerated it. Deriving them here means a
# re-export from the design tool reaches the emails like it reaches the site.
#
# Always the DARK variants: both lockups sit on the navy header/footer bands,
# and per core/brand.ts the dark variant is the one carrying the light wordmark.
# Sized at 2x their CSS width (400px header, 240px footer) for retina.
#
# Deliberately NEW filenames rather than overwriting zerogex-header.png:
# zerogex.io is proxied through Cloudflare, which caches .png per edge and is
# never purged on deploy (same reasoning as the hashed og-image and favicon
# URLs below), so replacing the bytes in place could serve the old artwork to
# recipients for days. The old file stays put for the already-sent July send.
	@mkdir -p frontend/public/email
	@$(TRIM_PNG) assets/branding/Dark_Title.png frontend/public/email/zerogex-email-header.png --max-width 800
	@$(TRIM_PNG) assets/branding/Dark_Full.png frontend/public/email/zerogex-email-footer.png --max-width 480
# The social card goes through scripts/og-image-manifest.js rather than a plain
# cp. That script hashes the PNG's bytes into its filename and regenerates
# frontend/core/ogImageManifest.ts, so replacing the artwork produces a new URL
# for the og:image/twitter:image tags. The old fixed /og-image.png URL never
# moved, and zerogex.io is proxied through Cloudflare (which caches .png per
# edge and is never purged on deploy), so a scraper re-crawling the page could
# be handed the previous artwork days after the new one shipped -- and re-pin
# it. Same reasoning as the hashed favicon URL below.
	@$(OG_MANIFEST)
# The favicon goes to frontend/app/, not frontend/public/. Next's App Router
# treats app/favicon.ico as a metadata file: it serves it at /favicon.ico and
# emits <link rel="icon" href="/favicon.ico?favicon.<hash>.ico">, where the
# hash is derived from that file's bytes. That hash is the cache-buster, and
# it only moves when app/favicon.ico moves -- a copy dropped in public/ shadows
# the served bytes but leaves the hash (and so every browser's cached icon)
# untouched, which is why a new favicon used to keep showing up as the old one.
# The rm clears that shadowing copy from boxes deployed before this change;
# public/favicon.ico is gitignored, so `git pull` alone would never remove it.
#
# That rm went missing at some point and this comment outlived it, so the
# shadow was only ever cleared by hand. It is restored below. The ignore rule
# the comment claims also did not exist until now, which is how a `git add -A`
# from a Mac came to commit one.
	@rm -f frontend/public/favicon.ico
	cp assets/branding/favicon.ico frontend/app/favicon.ico
# Two PNG icons beside it, for the same reason. Next treats app/icon.png and
# app/apple-icon.png as metadata files too and emits hashed
# <link rel="icon" type="image/png" sizes="192x192"> and
# <link rel="apple-touch-icon"> tags. The 192px PNG is what Google's search
# result favicon wants (square, a multiple of 48px); the .ico only carries
# 16/32/48 frames for browser tabs. Both are gitignored like favicon.ico.
	cp assets/branding/icon.png frontend/app/icon.png
	cp assets/branding/apple-icon.png frontend/app/apple-icon.png
	@echo "Copying Folds of Honor partner-kit assets..."
	@if [ -f assets/branding/folds-of-honor-proud-supporter.png ]; then \
		cp assets/branding/folds-of-honor-proud-supporter.png frontend/public/folds-of-honor-proud-supporter.png && \
		echo "  ✓ Proud Supporter badge"; \
	else \
		echo "  ⚠ folds-of-honor-proud-supporter.png missing — /giving badge will 404 until you drop the PNG at assets/branding/folds-of-honor-proud-supporter.png"; \
	fi
	@if [ -f assets/branding/folds-of-honor-donation-qr.png ]; then \
		cp assets/branding/folds-of-honor-donation-qr.png frontend/public/folds-of-honor-donation-qr.png && \
		echo "  ✓ Donation QR code"; \
	else \
		echo "  ⚠ folds-of-honor-donation-qr.png missing — /giving donation QR will 404 until you drop the PNG at assets/branding/folds-of-honor-donation-qr.png"; \
	fi
	@if [ -f assets/branding/folds-of-honor-boilerplate.pdf ]; then \
		cp assets/branding/folds-of-honor-boilerplate.pdf frontend/public/folds-of-honor-boilerplate.pdf; \
	fi
	@echo "Logos copied successfully!"

# Answer "why is X still showing the old og-image?" without re-deriving it by
# hand. The symptom has four causes -- a stale committed manifest, a box that
# has not redeployed, a deploy where `make logo` did not run, and X's own card
# cache -- and only the last one is invisible from the repo, so it is the one
# people waste time on. This checks the first three against the live site and,
# when they all pass, prints the cache workaround. Read-only and safe to run
# from anywhere with network; it never writes or deploys.
og-check:
	@$(OG_CHECK)

# Smoke-test the BFF consumer-tier gate against a running deployment. The unit
# suite (npm run test:api-tier-gate) proves the decision table; this proves the
# deployed BFF enforces it, and that no free page or paying member got locked
# out in the process. Read-only: issues GETs only, never writes or deploys.
#
#   make verify-gate                              # against https://zerogex.io
#   make verify-gate BASE=http://127.0.0.1:3000   # against a local build
#
# Member-side checks need a session cookie (zgx_session from a logged-in
# browser) and the tier that account is on:
#   ZGX_SESSION=<cookie> TIER=basic make verify-gate
verify-gate:
	@cd frontend && ./scripts/verify-api-tier-gate.sh $(BASE)

# Copy blog post images from assets/blog to the Next.js public/blog directory
# (the path referenced by markdown image links like /blog/<name>.png). Source
# and destination filenames are identical, so a wildcard makes this target
# self-maintaining as more images get added. Skips gracefully when the source
# directory is empty so a fresh worktree doesn't fail the deploy chain.
blog-images:
	@echo "Copying blog images from assets to public..."
	@mkdir -p frontend/public/blog
	@if ls assets/blog/*.png >/dev/null 2>&1; then \
		cp assets/blog/*.png frontend/public/blog/ && echo "Blog images copied successfully!"; \
	else \
		echo "(no blog images found in assets/blog/ — skipping)"; \
	fi
# Record each PNG's pixel size in frontend/core/blogImageManifest.ts so the
# article renderer can hand next/image a width and height (no layout shift,
# and a resized copy instead of the full file). Running it here means a new
# screenshot dropped into assets/blog/ is measured on the same deploy that
# ships it; the manifest is committed, so a plain build needs no pre-step.
	@$(BLOG_MANIFEST)

# Publish the packaged NinjaTrader import archive, when one has been dropped in.
#
# Only NinjaTrader itself can produce an archive its importer accepts (Tools ->
# Export -> NinjaScript Add-On). We deliberately do NOT synthesize one here:
# a hand-rolled zip that NT8 rejects is worse than no zip at all, because the
# download button would be live and broken. So this is a guarded copy in the
# same spirit as `make logo` -- drop the real export at
# assets/ninjatrader/ZeroGexGammaLevels.zip and it ships on the next deploy;
# until then the site offers the .cs source only and this step no-ops.
#
# The .cs in frontend/public/ninjatrader/ stays the source of record either way,
# and the archive is verified against it before publishing: the export is built
# on someone else's machine and then served from our domain, so we prove the
# source inside matches ours rather than trusting the sender. That same check
# catches a stale archive exported before the last edit to the .cs.
#
# Verification, publication and the manifest entry all now happen inside
# scripts/ninjatrader-manifest.js, so they cannot disagree. They used to: the
# verify+cp lived here and the manifest was written there, which meant a failed
# verification aborted the deploy at this step while the COMMITTED manifest went
# on advertising the archive it had refused to publish. Whoever then built
# without this target shipped a page whose download button pointed at a file
# nothing had ever written — the 404 a customer hits, with no way to tell from
# the page that anything is wrong.
#
# An unverifiable archive is therefore no longer fatal: it degrades to the
# documented .cs-only path (the same one taken when no archive exists at all)
# and warns. Withholding one download is not worth blocking a whole deploy —
# and the old hard failure blocked every unrelated fix in the same push.
# Does GEX rank predict where price reacts, or is the number next to each line
# decoration? Prompted by a tester who kept pointing at levels we had told him
# were noise -- GEX 7, 8, and then 10 marking the high of day to the tick --
# against advice ("past 5 is mostly noise") that had no measurement behind it.
#
# The controls are the point. Sixteen lines on a chart means "a level got
# touched" is nearly certain, so the script compares against the same strikes
# with their rank labels shuffled, and against random strikes on the same grid,
# and reports everything inside distance buckets because the largest gamma
# strike is not the nearest one.
gex-rank-backtest:
	@cd $(CURDIR) && python3 scripts/gex-rank-backtest.py $(if $(SELF_TEST),--self-test,--symbol $(or $(SYMBOL),NQ) --last $(or $(SESSIONS),120)) $(if $(RANKS),--ranks $(RANKS),) $(if $(JSON),--json $(JSON),)

# The companion question to the backtest above: not "is the level real" but
# "is the band too wide". Published SPX coverage sat at 29/29 against an 80%
# target, which a coverage rate can flag as padded but cannot size. This
# finds, per session, the smallest scale factor about the open that would
# still have contained the day -- per side, because the call and put walls
# are not equidistant from spot -- and takes the percentile of those that
# lands on the target. Read-only; the range model lives in zerogex-oa.
forecast-range-width:
	@cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && node --experimental-strip-types --no-warnings scripts/forecast-range-width.mts $(if $(SYMBOL),--symbol $(SYMBOL),) $(if $(SESSIONS),--limit $(SESSIONS),) $(if $(TARGET),--target $(TARGET),) $(if $(MODEL),--model $(MODEL),) $(if $(SINCE),--since $(SINCE),) $(if $(JSON),--json,)'

ninjatrader-package:
	@echo "Publishing NinjaTrader package..."
	@mkdir -p frontend/public/ninjatrader
	@$(NT_MANIFEST)

# Content-addressed copies of the thinkorswim and Sierra Chart study sources.
#
# Same contract as ninjatrader-package above, minus the archive handling:
# frontend/core/integrationAssets.ts is COMMITTED so a plain build resolves,
# but the hashed files it names are GITIGNORED and written only here. Skip this
# on a box that has never run it and the two study pages ship download buttons
# pointing at files that are not on disk.
integration-assets:
	@echo "Publishing chart-platform study sources..."
	@$(INTEGRATION_ASSETS)

# Rebuild the Bookmap add-on jar from integrations/bookmap/ and publish it.
#
# NOT part of deploy: the jar is committed (frontend/public/bookmap/), so the
# box serves exactly what was tested, and needs no JDK. Run this in development
# after changing the add-on's Java source (needs JDK 17+, and maven.bookmap.com
# the first time), then commit the jar and frontend/core/integrationAssets.ts.
# frontend/tests/bookmapAddon.test.ts fails if the jar is older than its source.
bookmap-addon:
	@integrations/bookmap/build.sh --release
	@$(INTEGRATION_ASSETS)

# Full deployment
deploy:
	@echo "Starting full deployment..."
	@echo "1. Pulling latest changes..."
	git pull
	@echo "2. Installing dependencies..."
# `npm ci` and not `npm install`: install writes package-lock.json, so every
# deploy re-resolved the ^ ranges to whatever was newest on npm and left the
# tree dirty on release -- prod picked up unreviewed transitive versions and
# then those pins got committed back from the box. ci installs exactly what
# the lockfile says and never writes it. Dependency bumps belong in dev, via
# `make install`, where they can be reviewed. NOTE: ci wipes node_modules and
# reinstalls from scratch, and it hard-fails if package.json and the lockfile
# disagree -- that failure is the point, but it stops the deploy before the
# PM2 restart in step 7.
# --no-audit --no-fund: after the packages are in place, ci sends the whole
# tree to npm's security-advisory endpoint and waits for the answer before it
# exits. When that endpoint is slow the deploy sits on a spinner with every
# package already installed, for up to the fetch timeout times its retries.
# Nobody reads the audit on prod; run `npm audit` in dev instead.
	cd frontend && bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && npm ci --no-audit --no-fund'
	@echo "3. Copying logos..."
	@make logo
	@echo "4. Copying blog images..."
	@make blog-images
	@echo "5. Publishing NinjaTrader package..."
	@make ninjatrader-package
	@echo "5b. Publishing chart-platform study sources..."
	@make integration-assets
	@echo "6. Building beside the live site, then swapping it in and restarting PM2..."
# Builds into frontend/.next-staging while the site keeps serving
# frontend/.next, and swaps only a finished build in. A failed build stops the
# deploy here with the live site untouched. See the comment on rebuild.
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && bash deploy/build-and-swap.sh'
	@echo "7. Saving PM2 config..."
	bash -lc 'source $$HOME/.nvm/nvm.sh && nvm use 22 >/dev/null && pm2 save'
	@echo "Deployment complete!"
	@echo ""
	@make status
