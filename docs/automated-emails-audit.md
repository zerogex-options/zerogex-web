# Automated Emails — Full Audit

> Status: **complete and verified against source.** Section 4 (triggers, schedules,
> cohort windows) was read out of `deploy/systemd/`, the Makefile targets those units
> call, and each script's cohort SQL.
>
> For the rendered version — every email as the recipient sees it, beside its exact
> trigger and schedule — run `make email-audit`.

Every automated email ZeroGEX sends, with its copy, its trigger, how it runs on the
server, and how it is activated. Line references are to the current `release`-lineage
tree.

---

## 1. Sending infrastructure

All mail is sent through **[Resend](https://resend.com)**. There is no SMTP, no
SES, no queue — every send is a direct `resend.emails.send({ from, to, subject, text, html })`
HTTPS call made from the Node process that decides to send it.

- **Template layer:** `frontend/core/mailer.ts` — one exported `async` function per
  email type (~20 of them). Each builds a `subject`, a plain-`text` body, and an
  `html` body, then calls Resend. On a Resend error the function throws
  `Error(`Resend error: ${result.error.message}`)`.
- **Client:** a lazily-cached `Resend` instance (`getClient()`), created from
  `RESEND_API_KEY`. Throws if the key is missing.
- **From address:** `getFromAddress()` reads `RESEND_FROM_EMAIL` (throws if unset).
- **App URLs** in links come from `NEXT_PUBLIC_APP_URL` (falls back to
  `http://localhost:3000`).
- **XSS hardening:** all interpolated user/dynamic values pass through `escapeHtml()`.
- Two **one-off billing-credit scripts** (`back-credit-trial.mts`,
  `credit-founders-july1-delay.mts`) construct their own Resend client and their own
  email HTML inline rather than going through `mailer.ts`.

### Shared building blocks in `mailer.ts`

- **Folds of Honor footer** (`renderFohFooterHtml` / `renderFohFooterTextLines`):
  a compact "ZeroGEX is a Folds of Honor Proud Supporter… 3% of every subscription…"
  block. **Deliberately appended only to positive subscriber-facing emails**
  (referral reward, paid/founding welcome, welcome-back, payment recovered) and
  **omitted from urgent/transactional ones** (verify, password reset, payment failed,
  checkout recovery) so those read urgent, not decorated.
- **`TRIAL_START_HERE`** — the shared "start here" card list, in Main Dashboard order
  (Key Levels, Gamma Flip, Call/Put Wall, Today's Read, Gamma Chart,
  SPY/SPX/QQQ/NDX/ES/NQ). Every item is in Basic. Reused by the trial welcome and the
  trial-quickstart bridge so onboarding guidance stays in lockstep.
- **`TRIAL_DISCLAIMER_LINE`** — the "not financial advice / no guaranteed outcome"
  framing carried verbatim by every trial-facing email.
- **`API_KEY_STEPS` / `API_KEY_INTRO`** (`apiKeyTextLines` / `apiKeyHtmlBlock`) — the
  three-step self-service API-key walkthrough (open Account → API Access, click
  Generate API Key and copy the one-time secret, send it as
  `Authorization: Bearer <key>`) plus a deep link to `/account#api-access`. Carried by
  **both Pro welcome emails** (paid/trial and founding), since key generation is a Pro
  benefit (`isApiKeyEligibleTier`), and by the **welcome-back** email under a
  different intro (`API_KEY_INTRO_RETURNING`): dropping below Pro revokes every key
  the account held (`revokeApiKeysIfTierDropped`), so a resubscriber's old scripts and
  NinjaTrader charts are authenticating with a dead key and need a fresh one. The in-app Pro welcome modal
  (`components/ProWelcomeModal`) announces the same thing but fires once and is
  dismissed for good, so the email is the durable copy. Keep in sync with the modal and
  the account page's API Access section (`components/AccountApiKeys`). Covered by
  `tests/welcomeEmailApiKey.test.ts` (`npm run test:welcome-api-key`), which renders the
  real emails against a stubbed Resend transport.
- **`formatTrialEndDate`** — formats dates in **America/New_York**, so a displayed
  deadline never drifts off-by-one near midnight UTC.
- **`describeTrialLength(trialDays)`** — renders the trial-length phrase the welcome
  opens on (`"30-day free trial"`). A missing or implausible count (non-finite, `< 1`,
  `> 365`) degrades to a bare `"free trial"` rather than guessing: that phrasing is
  true for every trial length, whereas a wrong day count is a billing promise the
  trial-end date in the next sentence would immediately contradict.

### Signed unsubscribe tokens

`frontend/core/unsubToken.ts` mints stateless HMAC unsubscribe tokens
(`unsubToken`/`verifyUnsubToken`/`buildUnsubUrl`) keyed on the user id, using
`ZEROGEX_END_USER_TOKEN_SECRET`. Used by the marketing sends (reactivation,
product-update) so the `/unsubscribe` route can verify a link with no DB lookup and
nobody can forge an opt-out for another account.

---

## 2. Idempotency, gating & opt-out system

Most non-transactional emails are **latched once-per-account** in the SQLite auth DB
(`frontend/core/db.ts`, applied via `ensureColumn` migrations at boot). This is what
stops a cron re-firing the same email every run. Verified list of latch columns:

| Column | Email it gates | Set when | Cleared when |
|---|---|---|---|
| `paid_welcome_email_sent_at` | Trial/paid welcome | first paid checkout | never (see `subscription_lapsed`) |
| `trial_reminder_email_sent_at` | 48h-before-trial-end reminder | reminder sent | on each fresh `trialing` window (re-arms per trial) |
| `trial_converted_email_sent_at` | Trial-conversion confirmation | trial's first real charge clears | **never** (a paid account never gets a second trial) |
| `checkout_recovery_email_sent_at` | Abandoned-checkout nudge | nudge sent | **never** (permanent one-shot) |
| `verified_never_paid_email_sent_at` | ~2h "try the trial" nudge | nudge sent | **never** |
| `reactivation_email_sent_at` | ~3-week extended-trial nudge | nudge sent | **never** |
| `verify_reminder_email_sent_at` | "finish verifying" nudge | nudge sent | **never** |
| `founding_final_call_email_sent_at` | Founding final-call | email sent | **never** (deadline crosses once) |
| `cancel_ack_email_sent_at` | Cancellation acknowledgment | Stripe flips `cancel_at_period_end`→true | on reactivation, and when the subscription ends (re-cancel, or a cancel after resubscribing, can re-fire) |
| `winback_email_sent_at` | ~1-month-after-churn win-back | win-back sent | on welcome-back (`subscription_lapsed` 1→0) |
| `return_intent_email_sent_at` | Return-intent reply to a churned member who logged back in | reply sent | **never cleared — it is a COOLDOWN anchor, not a latch** (see below) |
| `marketing_unsubscribed_at` | **opt-out** — excludes from marketing sends | user unsubscribes | (opt back in only manually) |
| `payment_grace_warning_sent_for` | Grace-expiry warning (~24h before the window closes) | warning sent | **never cleared** — it stores the `payment_grace_started_at` anchor it was sent for, so a re-opened window (new anchor) stops matching and re-arms it by itself |
| `renewal_reminder_sent_for` | Renewal reminder (quarterly / annual) | claimed just before the send, released if the send fails | **never cleared** — it stores the `current_period_end` it was sent for, so the next billing period re-arms it by itself |
| `free_period_reminder_sent_for` | First-charge reminder after a free first month | reminder sent (with its audit row, in one transaction); not when Stripe could not confirm the charge, which leaves only the audit row and is once per period end | **never cleared** — it stores the subscription id it was sent for, so it goes out once per free period and a member back on a new free subscription is eligible again |
| `pro_interest_email_sent_at` | Pro interest email (sent by hand) | claimed just before the send, released if the send fails | **never** (once per member, ever) |
| `free_weekly_sent_at` | Weekly free levels email | claimed just before each send, put back if the send fails | **never cleared — a SPACING stamp, not a latch**: the next send waits 6 days (weekly) or 27 days (an account quiet for 90+ days); see `core/freeWeekly.ts` |

Two **flags** (not timestamps) drive the dunning/welcome logic:

- **`payment_recovery_pending`** (0/1): set to 1 when a sub enters `past_due`;
  CAS-consumed back to 0 — firing the **payment-recovered** email — on the next sync
  back to `active`. So recovery mail fires only after a real failure, never on an
  ordinary renewal, and re-arms for the next failure. Also cleared on
  `customer.subscription.deleted`.
- **`subscription_lapsed`** (0/1): set to 1 on subscription deletion, cleared to 0
  when the welcome-back fires. Discriminates "canceled then came back" (welcome-back)
  from "upgrading in place" (silent).
- **`payment_grace_started_at`**: anchors the `BILLING_PAYMENT_GRACE_DAYS` grace
  window so a sub keeps its paid tier through Stripe's Smart Retries instead of
  dropping to Public on the first failed charge. Trial-conversion failures **do**
  get grace (`BILLING_TRIAL_GRACE_ENABLED`, default on) provided the trial had
  already been granted access; `payment_grace_reason` records which failure
  opened the window (`'trial'` vs `'renewal'`) and picks the dunning copy.

Other gates that are **not** DB latches:

- **Return-intent** is the one nudge that is deliberately **not** one-shot.
  `return_intent_email_sent_at` is read as *how long since we last answered this
  member*, and `core/returnIntent.ts` additionally requires the login to be
  **newer than that timestamp**. Both guards are needed: the cooldown alone
  would let a stale visit re-fire the moment it lapsed, which would turn a reply
  into a recurring newsletter. Every other nudge column here is spent the first
  time it fires; this one re-arms, which is the only reason the churned cohort
  can be worked again without being spammed.

- **Payment-failed** email is gated in the webhook by `invoice.attempt_count === 1`
  so it does not re-fire on each Stripe Smart Retry. That gate is also why dunning
  needs a **second** touch: retries emit further `invoice.payment_failed` events
  that send nothing, and the grace window then expires with no email at all, so
  the member's last contact would otherwise be day 0. See the **grace-expiry
  warning** below, which is latched per window rather than per invoice.
- **Trial-conversion** emails (both the confirmation and its dunning bookend) are
  gated by `isTrialConversionInvoice` in `core/trialDunning.ts` — a pure predicate
  that identifies the conversion charge as "a `subscription_cycle` invoice created
  within ~2 days of `trial_end`". `invoice.paid` / `invoice.payment_failed` fire on
  every renewal too, so this classification is what keeps both emails off
  established members. Both branches share the one predicate so a conversion that
  clears and one that declines can never be classified differently.
- **Referral reward** is gated by the `referrals` ledger row walking
  `pending → rewarded` (a user can only be referred once — `UNIQUE referee_user_id`).
- **TradeWorkz alerts** are gated by rows in the `tw_notifications_log` table
  (one send per queued `channel='email'` row).
- **Wall alerts** are gated by rows in the zerogex-oa `wall_alert_deliveries`
  outbox: one row per wall event, member and channel (unique, so a re-run can
  never queue a second copy), and only `queued` rows can move to `sent`,
  `failed` or `cancelled`. A row still unsent 20 minutes after it was queued
  expires instead of arriving late, since a stale market alert is worse than
  none. The worker re-checks the plan (Basic and up), verification and
  `deleted_at` at send time (`core/wallAlertsDelivery.ts`). Each email Resend
  accepts is recorded in the worker's state file (`wall-alerts-notify.state.json`,
  beside the auth DB) before the row is marked, so a mark that fails is retried
  as a mark, never as a second email. Because the timer fires every 20 seconds,
  the worker also throttles its own failure reports: each kind of failure exits
  non-zero (and so reaches the `OnFailure=` alert) at most once an hour, and an
  unreachable backend only after 5 minutes, so an API restart pages no one. Opt-out is per alert
  on `/account/alerts`; the footer link and the RFC 8058 `List-Unsubscribe`
  header switch email off on all of the member's wall alerts, using an HMAC
  token on `ZEROGEX_END_USER_TOKEN_SECRET` (`core/wallAlertsServer.ts`) with a
  purpose prefix, so it is not interchangeable with the marketing token.
- **`deleted_at`** (soft-deleted accounts) are excluded from all outbound email,
  and enforced in **both** send paths: the cron/sweeper scripts filter
  `deleted_at IS NULL` in their cohort queries, and `findUserByCustomerId`
  (`core/billingUser.ts`, used by the Stripe webhook) refuses to resolve a
  deleted row at all — so no webhook branch can email, grant a tier to, or
  re-subscribe someone who asked to be forgotten. Both lookups are locked down
  against a real schema in `tests/billingUser.test.ts`
  (`npm run test:billing-user`). A deleted account keeps its `stripe_customer_id` and its still-open
  invoices (whose hosted payment pages stay live indefinitely), so those events
  do keep arriving; they simply no longer match anyone. The three branches that
  must still see a deleted row — the `customer.subscription.deleted` bookkeeping
  that clears its retained state, and the `charge.refunded` /
  `setup_intent.setup_failed` audit rows that would otherwise lose their
  attribution — opt in explicitly via `findUserByCustomerIdIncludingDeleted`,
  and none of them grants or sends anything. A payment that lands on a deleted
  account is recorded as `stripe_paid_invoice_on_deleted_account` for refund
  review, since nothing else in the system would surface it.

---

## 3. Email catalog — copy reference

Grouped by purpose. Subject lines are verbatim; bodies are summarized with key
verbatim phrasing. All are founder-voice ("Michael, Founder, ZeroGEX") except the
auth/transactional emails, TradeWorkz alerts and wall alerts.

### 3.1 Auth / transactional

**Email verification** — `sendEmailVerification(to, verifyUrl)`
- **Subject:** `Verify your ZeroGEX email`
- Body: "Welcome to ZeroGEX! Please confirm this email address… Verification is
  required before you can subscribe to a paid plan." Button + raw URL. "This link
  expires in 24 hours." No FOH footer.

**Password reset** — `sendPasswordResetEmail(to, link)`
- **Subject:** `Reset your ZeroGEX password`
- Body: "Someone requested a password reset…" Button + raw URL. "This link expires in
  30 minutes and can only be used once." No FOH footer.

### 3.2 Trial & subscription welcome

**Trial / paid welcome** — `sendPaidWelcomeEmail(to, { trialEndIso?, trialDays?, promoIntroLabel? })`
- **Subject:** `Your ZeroGEX trial is active` (trial) **or** `Thank you for subscribing to ZeroGEX!` (immediate paid)
- Trial branch avoids "thank you for subscribing" (a trialer hasn't paid). Includes the
  **trial length** and trial-end date, cancel-anytime language, an optional **promo
  intro-rate** line, the shared "start here" list + dashboard CTA, the disclaimer line,
  the shared **API-key walkthrough** (after the disclaimer, so the dashboard stays the
  primary CTA), a founder note, a P.S. linking `/updates`, and the FOH footer.
- **The trial is not always 7 days.** `trialDays` carries the real length, which the
  webhook measures off the subscription's own window (`trial_start` → `trial_end`)
  rather than assuming `TRIAL_PERIOD_DAYS`: a cold signup returning through the
  reactivation email's `?reactivate=1` link checks out with the extended
  `REACTIVATION_TRIAL_DAYS` (default 30), and an operator can restore a hand-picked
  window with `restore-trial-after-switch.mts`. The copy renders "Your 30-day free
  trial is now active" for that member — hard-coded "7-day" copy used to promise a
  charge three weeks before the date printed in the very next sentence. Covered by
  `tests/trialWelcome.test.ts` (`npm run test:trial-welcome`).

**Founding welcome** — `sendFoundingWelcomeEmail(to, { trialEndIso? })`
- **Subject:** `Thank you for subscribing to ZeroGEX!`
- "As a Founding Member your rate is locked in for the first year, and the 25% lifetime
  discount applies automatically after that." Deferred-charge trial line when present.
  Shared **API-key walkthrough** (founding members are Pro, so they're key-eligible too).
  FOH footer.

**Trial quickstart bridge** — `sendTrialQuickstartEmail(to, { trialEndIso? })`
- **Subject:** `Getting the most out of your ZeroGEX trial`
- One-time bridge for users who were mid-trial before the activation-focused welcome
  shipped. Same "start here" guidance + disclaimer, without repeating billing mechanics.
  FOH footer. (Sent manually as a one-shot — not webhook-wired.)

**Welcome back (resubscribe)** — `sendWelcomeBackEmail(to)`
- **Subject:** `Welcome back to ZeroGEX!`
- "Your full access has been restored…" Shared **API-key walkthrough** under the
  returning-member intro — their prior key was revoked on the tier drop, so this is a
  repair notice, not a feature announcement. FOH footer.

### 3.3 Trial-end & billing / dunning

**48h trial-end reminder** — `sendTrialReminderEmail(to, { trialEndIso, promoIntroLabel?, billing?, dormant?, proUpgrade?, noCard?, firstPeriodFree? })`
- **Subject:** `Your ZeroGEX free trial ends in 2 days` (`... - then a free month` when the
  first bill after the trial is $0, below)
- Courtesy heads-up before auto-conversion. When `billing` is resolved from Stripe it
  names the exact charge + card ("Your subscription will begin at $X/month using your
  Visa card ending in 1234"). Manage-subscription CTA. No FOH footer.
- **The email must never imply the trial needs an action to continue.** The opener says
  the trial "turns into a paid subscription automatically", and the "there's nothing you
  need to do" line sits directly under the price (when the first bill after the trial is
  $0, it says that month is free too instead). Locked down in
  `tests/trialReminder.test.ts`.
- **Carries no discount.** It used to offer 25% off for a year via a signed one-click
  `/convert` link. That handed a discount to the highest-intent cohort in the book — a
  trialer with a card on file, about to be charged automatically — without them asking,
  and it spent the once-per-account retention latch
  (`users.retention_offer_claimed_at`, shared with `/save`): a member who claimed it at
  conversion and later cancelled found the cancellation email's save button already
  claimed. The 25% is a win-back lever, offered where someone is actually leaving. Same
  reasoning `core/returnIntent.ts` applies to a churned member who returns unprompted.
- **Opens the two-day Pro upgrade** (`core/trialProUpgrade.ts`). For an engaged Basic
  monthly trialer who has not opted out of marketing email, a "Want Pro instead?"
  paragraph after the "nothing you need to do" line: switch now and the rest of the trial
  stays free, the first charge becomes Pro's list price, and they can still cancel before
  it. Links to `/pricing?switch=pro` through `/login`, which opens the switch with the
  exact first charge. Never in the dormant copy. Full price, no discount.
  A test asserts neither variant contains `discount`, `% off` or `/convert`.
- The `/convert` route still resolves so links sent before the change don't 404. It
  expires on its own — claiming requires `subscription_status = 'trialing'`, so every
  outstanding link goes inert within ~48h of the mail that carried it.
- `promoIntroLabel` is NOT an offer: it names an intro rate the member already locked in
  at signup, and still renders.
- `dormant` (member never returned after signup) leads with the charge, puts the help
  offer before the exit, and carries no CTA button at all.
- **When the first bill after the trial is $0** (`firstPeriodFree`): the refer-a-friend
  month stacked onto the Basic monthly trial, a 100%-off code typed with a trial, or a
  credit that pays the invoice. The job reads it from Stripe's preview of the invoice
  that ends the trial. Nothing is charged when the trial ends, so the opener says the
  month after the trial is free too and that another email comes before the first
  payment (the first-charge reminder below, or the renewal reminder on a quarterly or
  annual plan). The cancel line gives "before your first payment" as the deadline, with
  "no need to decide before the trial ends" (a cancel during the trial would give up the
  free month). No charge or card line, no Pro offer (its "first payment on <trial end>"
  would be wrong), no promo-rate line. Subject `Your ZeroGEX free trial ends in 2 days -
  then a free month` (quarter or year by plan; `- nothing is charged then` for a price
  we can't place), dormant or not; the dormant body keeps its own wording. The no-card
  copy still wins. The audit row adds "first bill after the trial is $0". Preview with
  `make trial-reminders PREVIEW_TO=<you> FREE_AFTER_TRIAL=1`; `RENDER=<email>` prints a
  member's "First bill" line.

**No-card trial variants** (`BILLING_NO_CARD_TRIAL`, `core/noCardTrial.ts`)
- A trial that started without a card gets its own copy wherever the card copy
  would promise a charge. The **welcome** says there is no card, nothing will be
  charged, and how to keep the plan (`noCardTrial`, from the subscription's
  `no_card_trial` metadata). The **48h reminder** becomes `Your ZeroGEX trial ends
  in 2 days - add a card to keep it`, with the price and one **Add a card**
  button, and never the Pro offer or the dormant copy (`noCard`, chosen per
  member from `users.no_card_trial_*` and the live card lookup; a member who has
  added a card gets the ordinary reminder). The **verified-never-paid** note and
  the **verify reminder** describe the trial as needing no card while the flag is
  on (the scripts read it from `.env.local`). Preview the reminder with
  `make trial-reminders PREVIEW_TO=<you> NO_CARD=1`. Runbook:
  `docs/no-card-trial-runbook.md`.

**First-charge reminder after a free first month** — `sendFreePeriodReminderEmail(to, { periodEndIso, cadence?, billing?, moneyBack?, severalPeriods? })`
- **Subject:** `Your free month of ZeroGEX ends in 2 days` (`Your free period on ZeroGEX ends in 2 days` when the plan's period is unknown, or when more than one month was free)
- The 48h reminder's twin for a plan paid up front whose first period a discount made
  free (the refer-a-friend free month, or a 100%-off promotion code). Stripe calls
  those subscriptions `active` from the start, so the trial reminder never sees them.
  Also for a trial whose first bill after it a discount covered (the refer-a-friend
  month stacked onto the Basic monthly trial, or a 100%-off code typed at checkout
  with a trial): the trial reminder went out, nothing was charged when the trial
  ended, and this one goes out before the first real charge a month later. It also
  goes out when the member ended the trial early by switching plans in the app with
  that month or code still pending: the switch keeps it (`core/switchDiscounts.ts`),
  so the plan-change bill is $0 and the first real charge comes a month later.
  Sent by the same run of `send-trial-reminders.mts`, in the same window, after the
  trial reminders. Who is due: `core/freePeriodReminder.ts`: a billing period on the
  subscription was free (it opened free, or a renewal or plan change on it cost $0) and
  nothing on it has taken money since, read from the paid-invoice records (the
  webhook's `stripe_invoice_paid` audit rows and `stripe_invoice_history`), not from
  `last_paid_subscription_id`, which a $0 renewal can move too. So a code 100% off
  for several months keeps the member due through each $0 renewal, and the reminder
  goes out before the period whose invoice is real, saying "your free period"
  (`severalPeriods`) instead of "your free month". The dry run tags a member whose
  free time came after a trial `free after the trial`, and so does the audit row.
- Names when the free month ends, that the first payment is charged automatically, the
  amount and card from Stripe's upcoming invoice (neutral wording for Link or a
  wallet), what the bank statement shows, that there is nothing to do to keep it, and
  how to cancel before then from the account page. Never says "trial"; no discount.
- States the 7-day money-back guarantee ("within 7 days of the charge") only when the
  subscription was sold under it (`money_back=1` in its Stripe metadata): after a free
  first month the guarantee runs from the first real charge, and the welcome email
  could give no date for it.
- Monthly plans only, plus any price the app cannot place: on a quarterly or annual
  plan the first charge after a free period is also a renewal, and the renewal
  reminder already gives 7 or 30 days' notice of it, worded as a first payment.
  Skipped while paused or set to cancel, and, unmarked, when Stripe shows a $0 next
  invoice (a later run in a later period reminds them).
- When Stripe cannot be read (an error, or no `STRIPE_SECRET_KEY`), a $0 next invoice
  looks like the first real charge, so the reminder waits, unmarked, while the
  timer's next run (6 hours on) still reaches the charge. On the last run that does,
  it goes out without the amount, but sets no latch, so a period end that turns out
  free cannot use up the reminder before the real charge. Its audit row (`not
  latched`) keeps it to one per period end, and the run exits non-zero so the
  failure alert names who got it.
- A billing notice: sends regardless of the marketing opt-out, like the trial
  reminder. Latch: `free_period_reminder_sent_for`. Preview:
  `make trial-reminders PREVIEW_TO=<you> FREE_PERIOD=1`. Locked down in
  `tests/freePeriodReminder.test.ts`.

**Trial-conversion confirmation** — `sendTrialConvertedEmail(to, { amountFormatted?, cardBrand?, cardLast4?, nextChargeIso?, coveredBy? })`
- **Subject:** `Your ZeroGEX trial just became a full membership`
- Fired from the Stripe webhook's `invoice.paid` when a trial's **first real charge
  clears** — the success bookend to `sendTrialConversionFailedEmail`. Names what was
  actually collected (`amount_paid`, so an applied referral credit is reflected) and
  the card it came off, the next charge date, and the account page for invoices /
  card / cancel. Deliberately short: the start-here guidance shipped with the trial
  welcome and the billing mechanics with the 48h reminder, so this only confirms the
  charge. FOH footer. `coveredBy` is set when the conversion invoice took no money,
  and the copy then never claims a payment was taken. It says what covered the
  bill, read off the invoice's `total` (`invoiceCoveredBy` in
  `core/subscriptionPayments.ts`):
  - `'credit'`: account credit paid it (a referral reward, a gifted month). The
    email says a credit on the account covered the first period and dates the next
    charge.
  - `'discount'`: a discount took it to $0 (the refer-a-friend first month free on
    the Basic monthly trial, a 100%-off code typed with a trial). The email says the
    discount covered the first period and never mentions credit or a charge. It
    gives the date the plan renews, not a next-charge date, because a code 100% off
    for several months makes that bill $0 too. It also says another email comes
    before the first payment (the free-period reminder, or the renewal reminder on a
    quarterly or annual plan), as the trial reminder told them.
- Pure builder `buildTrialConvertedEmail` + thin sender, locked down in
  `tests/trialConverted.test.ts`.

**Payment failed** — `sendPaymentFailedEmail(to, { amountFormatted?, cardBrand?, cardLast4?, nextAttemptIso?, graceUntilIso?, declineCategory?, payUrl? })`, and its trial-conversion twin `sendTrialConversionFailedEmail` (same options)
- **Subject:** renewal → `Your ZeroGEX payment was declined`; trial conversion →
  `Your ZeroGEX trial ended - your payment was declined`. Two exceptions, each in both
  framings: a 3DS step-up asks them to `confirm your payment`, and a Radar block says the
  payment `didn't go through` (our check stopped it, not their bank).
- **Opens with what happened and one instruction, then the button.** The instruction
  follows the bank's reason (`core/declineEmailCopy.ts`): insufficient funds → pay with a
  different card; a bank refusal → call the bank to approve the charge, or use a
  different card; a card fault → update the card; no usable reason → a different card
  or call the bank. Then the date access ends (the grace window) or, with no window
  confirmed yet, that the account moves to Public until it is paid. A short balance with
  a retry scheduled also gets "have the funds there before {retry date}"; an exhausted
  retry schedule gets "the subscription will be canceled". Names the failed card and
  the amount when resolved. No FOH footer (urgent).
- **It never says there is nothing to do.** The wording before this one opened with
  "your card itself is fine, there is nothing to fix", "good news: nothing changes right
  now" and "Stripe will try again automatically", which reads as "ignore this email".
  `tests/declineEmailCopy.test.ts` and `tests/paymentFailedEmail.test.ts` fail on any of
  those phrases returning.
- **Every link stays on our domain, never Stripe's `hosted_invoice_url`.** A tokenized
  `invoice.stripe.com` payment link in a "payment failed" email looks like phishing to
  spam filters. Unless the decline is a card fault, the button is the signed `/pay`
  link (`core/payLink.ts`, `app/pay/route.ts`): it checks the signature and redirects
  to the invoice's current Stripe payment page, so paying is still one click, any
  card, no sign-in. A card fault goes to `/account` to update the card, and so does
  every button if the signing secret is missing. Same rules for the trial-conversion
  twin and the open-invoice recovery email; locked down in
  `tests/paymentFailedEmail.test.ts` (`npm run test:payment-failed-email`).
- `make resend-payment-failed` re-sends this email (either framing), as it reads
  today, to members sent it in the last `DAYS` (default 7) whose invoice is still
  unpaid and whose subscription Stripe is still retrying. For members whose earlier
  copy carried the Stripe link and may have gone to spam. Skips never-verified
  addresses and anyone named in `SKIP=` (people already written to by hand; the
  same flag works on `make open-invoice-recovery`). One resend per invoice
  (`payment_failed_email_resent`). Dry run by default.
- **The wording follows the bank's reason, read when the payment fails.** Stripe
  renders webhook events in a newer API shape that leaves out the charge the
  reason lives on, so `core/stripeDeclineLookup.ts` re-reads such an invoice
  through the app's pinned API client, which returns it. Until that re-read
  existed every live decline was stored as `unknown` and this email always used
  its neutral wording; `make backfill-payment-declines` refills those rows.

**Grace-expiry warning** — `sendGraceExpiryWarningEmail(to, { reason, graceUntilIso, cardBrand?, cardLast4?, nextAttemptIso?, declineCategory?, payUrl? })`
- **Subject (2 variants):** trial → `Your ZeroGEX access ends {date} - the first charge didn't go through`; renewal → `Your ZeroGEX access ends {date} - your last payment didn't go through`
- The **second dunning touch**, ~24h before the payment-recovery grace window
  closes and access drops to Public. Leads with the deadline, repeats the bank's
  reason, and gives the same instruction and button as the first email: the sweeper
  reads the reason the webhook recorded for the open invoice (`payment_declines`)
  and signs a `/pay` link for it. With no reason on record it offers both
  instructions; with no open invoice, Stripe key or signing secret the button falls
  back to `/account`. A short balance with a retry scheduled gets "have the funds
  there before {retry date}"; "no automatic retries left" is said only when
  Stripe's own invoice says so, never because Stripe could not be reached. States
  that the downgrade is non-destructive and reverses automatically on the next
  successful charge. No FOH footer (urgent), same trial/renewal copy split the first
  nudge makes.
- **Sweeper, not a webhook send**, on purpose: no Stripe event fires at "24h
  before the window closes", and the `past_due` syncs that do arrive follow
  Stripe's retry schedule, which is unrelated to `graceDays`. Runs from
  `frontend/scripts/send-grace-expiry-warnings.mts` / `make grace-expiry-warnings`,
  driven every 4h by `zerogex-web-grace-expiry-warnings.timer`.
- Timing decision is pure and unit-tested in `core/graceExpiryWarning.ts`
  (`tests/graceExpiryWarning.test.ts`, `npm run test:grace-expiry-warning`): send
  when the window has ≤ `--lead-hours` (24) left **and** has been open ≥
  `--min-open-hours` (12), the second guard stopping the warning from stacking on
  the day-0 email when `BILLING_PAYMENT_GRACE_DAYS` is short. The deadline itself
  comes from the same `graceWindowEndIso` the first nudge quotes, so the two
  emails can never disagree about when access ends.
- Idempotency is the `payment_grace_warning_sent_for` latch above. Excluded:
  soft-deleted accounts, anyone not currently `past_due`, and anyone who already
  clicked Cancel. `--dry-run` reports why each skipped member was skipped, and
  counts `window-elapsed` separately as an operational alarm: **anything above
  zero is a member who dropped to Public with no heads-up**, which means the
  sweep ran less often than the window is long. A member who *was* warned and
  whose window has since closed counts as `already-warned`, not as a miss —
  `payment_grace_started_at` survives for as long as the subscription stays
  `past_due`, so every warned member eventually reaches the elapsed state, and
  counting them would make the alarm climb forever and bury the real misses.

**Open-invoice recovery** — `sendOpenInvoiceRecoveryEmail(to, { amountFormatted, payUrl, planLabel, raisedLabel, declineCategory? })`
- **Subject:** `Your ZeroGEX access ended - your payment was declined` (a 3DS step-up:
  `- please confirm your payment`; a Radar block: `- your payment didn't go through`)
- Operator-run (`make open-invoice-recovery`, dry run by default), not automatic: a
  lapsed member whose invoice Stripe stopped retrying but never voided, and whose
  paid-for period is still ahead, so paying restores access by itself. One email per
  invoice, ever.
- Same opening as the dunning emails: what happened, the instruction for the bank's
  reason as the decline ledger recorded it, then the `/pay` button. A dead card is told
  to pay with a different card, since no subscription is left to put a new card on.
  Still no invented deadline and no implied debt: it says nothing more will be charged
  and that someone who does not want to come back need do nothing.

**Payment recovered** — `sendPaymentRecoveredEmail(to)`
- **Subject:** `You're all set — your ZeroGEX payment went through`
- Reassurance bookend to payment-failed. Dashboard CTA. FOH footer.

**Renewal reminder (quarterly / annual)** — `sendRenewalReminderEmail(to, { planLabel, renewalIso, amountFormatted, freeFirstPeriod? })`
- **Subject:** `Your ZeroGEX {plan} plan renews on {date}`
- The auto-renewal notice the pricing page promises: 7 days before a quarterly plan
  renews, 30 days before an annual one (`core/renewalReminder.ts`); monthly plans are
  never reminded. Names the plan, the renewal date and the exact amount from Stripe's
  upcoming-invoice preview (every discount applied). When that read fails it says "at
  your plan's current rate" rather than guess a figure. Cancel instructions are plain,
  with no retention pitch. No FOH footer.
- **After a free first quarter or year** (a 100%-off promotion code, at signup or
  on the first bill after a trial; nothing on the subscription has taken money yet,
  however many $0 renewals a longer code gave it, `awaitingFirstCharge` in
  `core/freePeriodReminder.ts`), the same notice is worded as
  the first payment it is: subject `Your free {year|quarter} of ZeroGEX ends on {date}`
  (`Your free period of ZeroGEX ends on {date}` when more than one period was free),
  "your first payment, {amount}, will be charged automatically then", cancel before
  then "and you won't be charged", and access lasts "until your free year ends". No
  "renews", no "the period you've already paid for". When the subscription was sold
  under the guarantee (`money_back=1`, read live from Stripe) it adds the 7-day
  money-back paragraph, word for word the 48h free-month reminder's. When that
  member's next invoice is $0 too, nothing is sent and the latch is left alone, so
  the notice goes out before the period whose invoice is real. The audit row ends
  `; first payment after a free first period` (or `; first payment after several
  free billing periods`). Preview:
  `make renewal-reminders PREVIEW_TO=<you> FREE_PERIOD=1`. Locked down in
  `tests/renewalReminder.test.ts` and `tests/renewalReminderJob.test.ts`.

**Referral reward** — `sendReferralRewardEmail(to, { kind: 'credited'|'banked', amountFormatted?, accountUrl })`
- **Subject:** `🎉 You earned a free month on ZeroGEX`
- `credited` = immediate Stripe balance credit; `banked` = applied next time they
  subscribe. FOH footer.

### 3.4 Conversion nudges

**Checkout recovery** — `sendCheckoutRecoveryEmail(to, { foundingDeadlineLabel, promoDeadlineLabel?, promoPricing?, unsubUrl })`
- **Subject (3 variants):** founding → `Your ZeroGEX founding rate is still available — only until {date}`; promo → `Your ZeroGEX limited-time offer is still open — only until {date}`; plain → `Pick up where you left off at ZeroGEX`
- Founding wins precedence over promo. All variants link to `/pricing`. No FOH footer.
- A sales email, so it carries a real marketing unsubscribe footer **and** the one-click
  `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058), and honors
  `marketing_unsubscribed_at`: every run counts the opted-out members it skipped, and
  a dry run names them.

**Founding final call** — `sendFoundingFinalCallEmail(to, { deadlineLabel, foundingHref, billingStartLabel, pricing? })`
- **Subject:** `Final reminder: ZeroGEX founding rate closes tomorrow, {deadlineLabel}`
- Punchy urgency closer with live Basic/Pro intro vs. list pricing + lifetime %-off
  bullets (drops figures if Stripe pricing unavailable). No FOH footer.

**Verify reminder** — `sendVerifyReminderEmail(to, verifyUrl)`
- **Subject:** `Finish setting up your ZeroGEX account`
- For users who registered but never clicked verify. Freshly-minted 24h verify link;
  copy is about verification (which unlocks checkout + trial), not a discount.

**Verified, never paid** — `sendVerifiedNeverPaidEmail(to, { unsubUrl, noCardTrial?, aiAssistant? })`
- **Subject:** `Quick note from Michael at ZeroGEX`
- Founder note to verified signups who never opened checkout; pitches the 7-day trial,
  no discount. Links `/pricing?trial=1`.
- Anyone with a `billing_checkout_started` audit row has opened checkout, so they are
  skipped and left to the abandoned-checkout recovery email. Every run counts them; a dry
  run names them.
- Carries a real marketing unsubscribe footer **and** the one-click `List-Unsubscribe` /
  `List-Unsubscribe-Post` headers (RFC 8058), and honors `marketing_unsubscribed_at`.
  Opted-out signups are skipped before `--limit` cuts the batch, so they never use up a
  slot.
- **AI-assistant edition.** A sign-up whose first-touch source is an AI assistant
  (`signup_utm_source` `chatgpt.com` and similar, `core/aiAssistantSource.ts`) gets
  the same subject with different copy: "Looks like ChatGPT pointed you our way",
  then three free ways in (the levels page with the how-to-read guide, a one-click
  join to the daily levels email, the MCP connector guide) and the trial last. The
  join step is left out for an inbox already on, or opted out of, the levels email.
  The audit row's message ends `edition=ChatGPT`. Preview with
  `make verified-never-paid PREVIEW_TO=you@example.com PREVIEW_ASSISTANT=ChatGPT`.

**Reactivation (extended trial)** — `sendReactivationEmail(to, { trialDays, unsubUrl })`
- **Subject:** `I extended your ZeroGEX free trial to {trialDays} days`
- Second-touch for cold signups; the *offer* is a longer trial (granted server-side at
  `?reactivate=1`), no discount. Carries a real marketing unsubscribe footer **and** the
  one-click `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058).
- Says plainly that the trial hasn't started and that a card is added when they
  activate. Recipients have never started a trial or entered a card, so copy that reads
  as already done ("I've set your trial", "your card is on file") sends them looking for
  a trial that isn't on their account.

**Pro interest email** — `sendProInterestEmail(to, { priceLine, termsLine, annualLine, features, switchUrl, annualUrl, unsubUrl })`
- **Subject:** `About the Pro pages you tried to open`
- **Sent by hand, never on a timer:** `make pro-interest-email` (dry run by default;
  `YES=1` sends, `PREVIEW_TO=` sends one sample of each version, `DAYS=` and
  `EXCLUDE=`). Goes to Basic members who visited the locked Pro screen (`/unauthorized`
  in `page_view_events`) in the last 14 days. Skips the marketing opt-out, past-due,
  canceling and paused members, and anyone already sent it (`core/proInterest.ts`).
- Founder note: what Pro adds, Pro's price next to Basic, and what switching means for
  that member today, in the locked screen's own words (`core/proWall.ts`): in a trial's
  last two days, keep the rest free; earlier, Pro starts today under the guarantee (or
  wait for the two-day window); a paying member sees Stripe's price before anything
  changes. The button opens the switch on `/pricing` through `/login`. Full price.
  Marketing unsubscribe footer and one-click `List-Unsubscribe` headers.

**Weekly free levels email** — `renderDailyLevelsEmail(model, { unsubUrl, siteUrl, sale, weekly })` → `sendDailyLevelsEmail`
- **Subject:** `Week ahead: SPX gamma map · flip {flip} · call wall {callWall}`
- The daily levels digest's table, framed as the week ahead, sent Sunday evening to
  free accounts that are not on the daily email. A "Send me the daily levels" button
  up top (`/levels-email/join`, signed over the account id; the page asks for one
  more click so mail scanners cannot subscribe anyone).
- Closing line by account: the trial and money-back line for first-timers, the sale
  line while a sale is on and is for them, and no trial offer for former members.
- A marketing email: footer opt-out is the account's `marketing_unsubscribed_at`
  (one-click headers too), with the postal address from `MARKETING_POSTAL_ADDRESS`.
- Operator page: `docs/free-weekly-email.md`.

### 3.5 Retention / churn

**Money-back refund confirmation** — `sendMoneyBackRefundEmail(to, { amountFormatted, planLabel, cardBrand?, cardLast4? })`
- **Subject:** `Your ZeroGEX refund is on its way`
- Sent by `core/moneyBackServer.ts` once a 7-day money-back guarantee refund is
  issued, whether from the Account page button or `make money-back-refund`. Names the
  amount and the card, says the plan is canceled and access has ended, and that the
  guarantee is one refund per customer. Asks what didn't work. No retention pitch:
  they asked to leave. No FOH footer.

**Cancellation acknowledgment** — `sendCancellationEmail(to, { periodEndIso, saveUrl?, conversionChargePending?, trialing?, cancellationFeedback?, cancellationComment?, savePercent?, cadence? })`
- **Subject:** `Sorry to see you go — mind sharing why?` when they gave no reason;
  `Sorry to see you go` when they picked one or typed one.
- Fires at the click-Cancel moment (still has access until period end). Offers 25% off
  for a year (50% for "Too expensive") **through the one-click `/save` button and
  nothing else**. No FOH footer.
- **Paid cancels say the period is paid for:** "You've already paid through {date}, so
  you keep full access until then and won't be charged again." The old "nothing changes
  yet on your end" never said so, and a yearly member who canceled in week one thought
  they still owed for the year
  (`docs/outreach/2026-11-09-michasbausrl-yellow-button-annual.md`). Trial,
  charge-pending and failed-payment cancels keep their own sentences.
- **Yearly plans** (`cadence: 'annual'`, the subscription's price mapped by
  `priceIdToSku` in the webhook) get the save offer as the renewal, since the coupon is
  a one-time discount on the next yearly invoice: "keep ZeroGEX going after {date}, at
  25% off your next year. Nothing is charged today.", button "Renew at 25% off" (50% for
  "Too expensive"). "Nothing is charged today" is left out when a conversion charge is
  in flight. Monthly, quarterly and unknown plans keep "keep your access at 25% off for
  a full year" and "Keep my access & claim 25% off".
- **The page the button opens matches** (`app/save/route.ts`, its words in
  `app/save/copy.ts`). On a yearly plan it reads "Keep ZeroGEX going at 25% off": access
  lasts until {date} either way, renewing makes the next year 25% off, it charges
  nothing today, and the button is "Renew at 25% off". After the click: "Your plan now
  renews on {date} at 25% off your next year". It doesn't repeat the email's "already
  paid through", because the page reads only the database and can't tell when a trial
  conversion charge is still in flight. Other plans keep "Wait - here's 25% off to
  stay" and "Keep my access & apply 25% off".
- **Trial cancels** (`trialing`, status `trialing` at the cancel) open with "canceled
  your ZeroGEX trial, so you won't be charged anything" instead of thanking them for
  being "a real part of what I've been building". Not when `conversionChargePending`
  is set: that member is being charged.
- **Never asks why twice.** Only a member who skipped the survey gets "what made you
  cancel?" and the common-reasons list. A picked reason gets one narrower question
  about that reason (`CANCEL_REASON_QUESTIONS` in `core/mailer.ts`); a typed comment
  gets a thank-you and no question.
- **One offer, one route.** The email used to carry a manual second route as well
  ("reply 'discount' and I'll set it up"). Two routes to one offer read as two
  different deals, and a member who clicked the button and then replied anyway hit the
  shared one-shot latch in `core/retentionOffer` — the second ask can't be honored, so
  the reply goes unanswered. A null `saveUrl` (only possible when
  `ZEROGEX_END_USER_TOKEN_SECRET` is unset) therefore means **no discount offer at
  all**, not a manual one: that is a broken deployment, not a mode worth writing copy
  for. The acknowledgment and the survey still send. Locked down in
  `tests/cancellationEmail.test.ts`.
- `conversionChargePending` (they cancelled after trial end but before Stripe finalized
  the draft cycle invoice) replaces "nothing changes yet on your end" with the charge
  that is already in flight — see the test file's note on the dispute that prompted it.

**Win-back** — `sendWinbackEmail(to, opts)` / `renderWinbackEmail(opts)`
- **Subject (3 variants):** auto → `A lot has changed at ZeroGEX — and your discount's ready`; promo → `Your ZeroGEX intro rate is open again — through {date}`; none → `A lot has changed at ZeroGEX since you left`
- ~1 month after a sub actually lapses. Discount precedence **auto > promo > none**,
  and both surviving variants redeem themselves at checkout.
  "What's new" bullets come from `content/winback-highlights.json` (falls back to
  `DEFAULT_WINBACK_HIGHLIGHTS`).
- Carries a real marketing unsubscribe footer **and** the one-click
  `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058), signed per member
  (`core/unsubToken.ts`), and honors `marketing_unsubscribed_at`: an opted-out member
  is skipped, and the dry run and the digest name them. The footer used to point at
  self-service account deletion, so the only way out of a discount pitch was closing
  the account, and members who had unsubscribed from marketing still got it.
- **No reply-for-discount fallback.** The third variant used to be a manual offer
  ("reply 'discount' and I'll set it up by hand"), which put that member on different
  terms from everyone else and promised a coupon precisely when the coupon plumbing was
  the thing not configured. With neither `STRIPE_COUPON_WINBACK_*` nor a live
  `PROMO_END_AT`, the email now ships with **no discount paragraph at all** — the
  what's-new bullets and the open door still carry it. Same rule as the cancellation
  acknowledgment: an offer the system can't apply itself isn't made.
- The script's third mode is named `none` (was `manual`); `--preview-mode manual` still
  resolves to it with a note, for runbooks that predate the rename.

**Return intent** — `sendReturnIntentEmail(to, { angle, highlights, freshCount, foundingMember, unsubUrl })`
- **Subject (2 variants):** something shipped since they left → `What's changed at ZeroGEX since you left`; otherwise → `Your ZeroGEX account is still here`
- The reply to a churned member who came back to the site **on their own** — the
  only churn touch that fires on behaviour rather than a calendar. Sent by
  `frontend/scripts/send-return-intent.mts` / `make return-intent`, driven daily
  at 16:50 UTC by `zerogex-web-return-intent.timer` (deploy step 093), which
  **sends to members on its own** (`return-intent YES=1`). It started in
  review-digest mode; `make return-intent DIGEST=1` still produces that digest
  by hand.
- **Sweeper, not a webhook send**, on purpose: the trigger is a `login_success`
  audit row, which no Stripe event corresponds to. Eligibility is a pure,
  unit-tested predicate in `core/returnIntent.ts` (`tests/returnIntent.test.ts`,
  `npm run test:return-intent`): lapsed, verified, not deleted, not
  unsubscribed, non-admin, and a login **after** their most recent
  `stripe_subscription_deleted` that is between `--quiet-hours` (24) and
  `--max-login-age-days` (14) old. The quiet floor matters — a member still in
  the session may convert on their own, and same-minute mail reads as
  surveillance rather than service.
- **No discount and no trial claim.** They walked back unprompted; paying
  someone to do what they are already doing erodes margin on the likeliest
  conversion in the book (the reasoning `core/trialOffer.ts` applies to coupon
  stacking). The 25% save (`core/retentionOffer.ts`) stays unspent for a later
  touch.
- **Per-reason copy.** `returnIntentAngle()` maps the member's own Stripe
  cancellation survey (`cancel_feedback`, parsed back out of the churn audit row
  by `core/cancellationReason.ts`) to one paragraph that answers *that*
  objection. Unknown or absent feedback falls to `neutral` and addresses none —
  inventing an objection the member never raised tells them the mail is
  automated and wrong.
- **Per-cohort "what's new."** The bullets come from
  `content/winback-highlights.json` filtered by `core/winbackHighlights.ts`
  against the member's own churn date, so a June leaver and a September leaver
  get different mail from one template. `freshCount` governs the subject and the
  framing, so the copy never claims "a lot has changed" to someone for whom it
  hasn't.
- Carries a real marketing unsubscribe footer **and** the one-click
  `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058), and honors
  `marketing_unsubscribed_at`.

**Return-intent founder digest** — `sendReturnIntentDigestEmail(to, { recipients, sendCommand, draft })`
- **Subject:** `[ZeroGEX] Return-intent review — N returning member(s) ready`
- Pre-send review digest listing each member with when they left, when they came
  back, and which angle their copy will take. Embeds the **first recipient's
  real rendered email** rather than a synthetic sample, so the reviewer sees
  what will actually go out. **Sends nothing to members.**

**Win-back founder digest** — `sendWinbackDigestEmail(to, { recipients, skipped, mode, sendCommand, draft })`
- **Subject:** `[ZeroGEX] Win-back review — N churned members ready (mode)`
- Weekly "here's exactly who it would go to + the rendered draft" review email to the
  founder, plus who was skipped and why (unsubscribed from marketing, or not a
  customer). **Sends nothing to users** — the real send is a separate `make winback YES=1`.
  The embedded draft's unsubscribe link is an unsigned placeholder, so a click in the
  founder's inbox opts no member out.

**Reactivation founder digest** — `sendReactivationDigestEmail(to, { recipients, sendCommand, trialDays, draft })`
- **Subject:** `[ZeroGEX] Reactivation review — N cold signups ready (N-day trial)`
- Pre-send review digest, mirrors the win-back digest.

**Money-back refund alert (operator)** — `sendMoneyBackOperatorAlertEmail(to, alert)`
- **Subject:** `[ZeroGEX] Money-back refund issued — {email} ({amount})`, or
  `[ZeroGEX] ACTION NEEDED — money-back refund for {email}` when a step could not
  finish (most importantly a subscription refunded but still live in Stripe, which
  bills again at renewal unless someone cancels it).
- Goes to `REFUND_ALERT_EMAIL`, else `CANCELLATION_ALERT_EMAIL`, `SIGNUP_ALARM_EMAIL`,
  `FOH_REMINDER_EMAIL`. Carries the reason, the member's own words, the refund ids,
  and the resume command. Also flags a referrer already rewarded for the refunded
  signup.
- Also sent, as ACTION NEEDED, by the hourly `money-back-sweep` timer for any request
  still pending 30 minutes after its last activity (the app died mid-request). Once
  per stall, latched on `money_back_refunds.stale_alert_for`.

**Cancellation alert (operator)** — `sendCancellationAlertEmail(to, alert)`
- **Subject:** `[ZeroGEX] <email> canceled — <what they typed>` (falls back to the survey
  label, then `no reason given`)
- Fires from `frontend/scripts/send-cancellation-alerts.mts` / `make cancellation-alerts`,
  driven every 15 minutes by `zerogex-web-cancellation-alerts.timer`. **Sends nothing to
  users** — one email to the operator per churn event, carrying the Stripe cancellation
  survey (`cancel_feedback` label + verbatim `cancel_comment`), tenure, the save-window
  deadline, and the `make diagnose-user` / `save-url` / `honor-winback-discount` commands
  pre-filled with the address.
- Alerts on **both** churn rows, which mean different things: `stripe_cancellation_requested`
  (they clicked Cancel and **still have access** — the only window in which a reply can
  save them) and `stripe_subscription_deleted` (access is gone).
- A Cancel after the payment had already failed ends the plan on the spot and voids the
  bill, and its `stripe_cancellation_requested` row says so: `(ended now, payment had
  failed, bill voided)` or `bill not voided`. That alert says the plan already ended and
  whether the bill was voided instead of "savable", drops the save commands, and adds
  `make cancel-subscription … VOID_INVOICE=1 DRY_RUN=1` when the bill was not voided. A
  bill left unvoided alerts even when no reason was given.
- A member who clicks Cancel and then takes the 7-day money-back refund before the sweep
  runs has no plan left to save. The sweep reads `money_back_refunds` for the subscription
  the churn row names: a `completed` refund turns the alert into `[ZeroGEX] Canceled and
  refunded: …` (badge "Canceled and refunded — access ended", a Refund line with the amount
  and time, Tier at churn from the refund ledger rather than the `public` the refund left
  on the row, and only `make diagnose-user`). A `pending` one reads `Canceled, refund not
  finished: …` and adds `make money-back-refund` (a dry run; it resumes without refunding
  twice). A refused (`failed`) request changed nothing, so that alert reads as before.
- **Sweeper, not a webhook send**, on purpose: the alert is derived from `audit_events`, so
  a failed send simply isn't latched and the next tick retries it, and history is
  backfillable with `SINCE=`. Idempotency is a `cancellation_alert_sent` audit row keyed
  to the churn event's own audit id (`alert_for=<id>`), so a cancel → reactivate → cancel
  alerts twice while a re-run alerts zero more times.
- No Folds of Honor footer, no unsubscribe — internal operational mail.

### 3.6 Product / ops / receipts

**Product-update newsletter** — `frontend/scripts/send-product-update.mts` (inline copy from `docs/newsletters/2026-07-*.{html,txt}`)
- **Subject (subscribers):** `What's new at ZeroGEX — and what's coming next`
- **Subject (registrants):** `Your ZeroGEX account is ready — start with the free levels`
- Founder-voice "What's new / What's coming next" product announcement. Per-recipient
  send, invisible `List-Unsubscribe` header, honors `marketing_unsubscribed_at`.

**Free-member offer** — `send-product-update.mts --campaign 2026-11-free-member-offer` and its `-last-call` reminder (copy in `docs/newsletters/2026-11-free-member-offer*.{html,txt}`)
- **Subject:** filled from the code, e.g. `40% off your first year of ZeroGEX, through November 15`; last call `Ends November 15: 40% off your first year of ZeroGEX`
- Sent by hand, never on a timer. Verified free members who never subscribed,
  signed up 7+ days ago, not through a referral, partner or campaign link (their
  checkout hides the code box). The last call reaches only members the offer
  reached who still have no plan.
- The offer is a Stripe promotion code passed with `--promo-code`. The sender
  checks it against Stripe and fills the rate, deadline and prices from it
  (`core/promoCodeOffer.ts`), so the copy carries no offer of its own. No latch:
  the code's first-time-customer restriction bounds who can redeem it. Same
  unsubscribe footer and header as the product update. See
  `docs/newsletters/SEND-RUNBOOK.md`, "Free-member offer".

**Holiday sale** — `send-product-update.mts --campaign 2026-12-holiday-sale` (copy in `docs/newsletters/2026-12-holiday-sale-registrants.{html,txt}`)
- **Subject:** filled from the sale, e.g. `Holiday sale: 40% off your first year of ZeroGEX, through December 31`
- Sent by hand, never on a timer. Every verified free account that has never
  held a subscription (a lapsed trial counts), including referral and partner
  signups, whose discount the sale replaces at checkout, and, unlike the other
  free-member campaigns, accounts that never signed in after verifying.
  Campaign signups (the business card) are left out: checkout keeps their
  campaign rate instead of the sale.
- States that the sale price is final (no 7-day money-back guarantee, Terms of
  2026-12-03); the Black Friday email offered the guarantee.
- The free daily levels email swaps its paid-plan paragraph for a sale line
  while a sale is on, for subscribers the sale is for. See
  `docs/daily-levels-email.md`, "During a sale".

**Holiday sale last call** — `send-product-update.mts --campaign 2026-12-holiday-sale-last-call` (copy in `docs/newsletters/2026-12-holiday-sale-last-call-registrants.{html,txt}`)
- **Subject:** filled from the sale, e.g. `Last day: 40% off your first year of ZeroGEX ends tonight`
- Sent by hand on the sale's last morning, December 31, only to recipients of
  the holiday sale email who still have no plan (`onlyRecipientsOf`). Same rate
  and prices, filled from the sale. A real send is refused on any other day
  (the copy says "tonight") and with less than six hours of the sale left. See
  `docs/newsletters/SEND-RUNBOOK.md`, "Last call, Thursday, December 31".

**Black Friday sale** (sent November 2026) — `send-product-update.mts --campaign 2026-11-black-friday` (copy in `docs/newsletters/2026-11-black-friday-registrants.{html,txt}`)
- **Subject:** filled from the sale, e.g. `Black Friday: 50% off your first year of ZeroGEX, through December 1`
- Sent by hand, never on a timer. Every verified free account that had never
  held a subscription (a lapsed trial counts), including referral, partner and
  campaign signups, whose discount the sale replaced at checkout, and, unlike
  the other free-member campaigns, accounts that never signed in after
  verifying. (A re-run today would leave campaign signups out, as every sale's
  cohort now does.)

**Black Friday last call** (sent December 1, 2026) — `send-product-update.mts --campaign 2026-11-black-friday-last-call` (copy in `docs/newsletters/2026-11-black-friday-last-call-registrants.{html,txt}`)
- **Subject:** filled from the sale, e.g. `Last day: 50% off your first year of ZeroGEX ends tonight`
- Sent by hand on the sale's last morning, only to recipients of the Black
  Friday email who still had no plan (`onlyRecipientsOf`). Same rate and
  prices, filled from the sale. A real send is refused on any other day (the
  copy says "tonight") and with less than six hours of the sale left. See
  `docs/newsletters/SEND-RUNBOOK.md`, "Last call, Tuesday, December 1".

For every sale email: no code, the sale prices are on `/pricing`. The sender
fills the rate, deadline and prices from `core/sale.ts` and the sale's
configured window (`core/saleEmail.ts`), and refuses a real send unless that
sale is on with two days left (six hours for a last call). No latch. Same
unsubscribe footer and header as the product update. See
`docs/newsletters/SEND-RUNBOOK.md`, "Holiday sale" and "Black Friday sale".

**TradeWorkz bot alert** — `sendTradeworkzNotification(to, { botId, botDisplayName, eventType, payload, dashboardUrl? })`
- **Subject:** dynamically built, e.g. `{Bot} closed LONG SPY +$1.20K (+8.3%)` /
  `{Bot} opened SHORT SPY · 5 contracts @ $4.20`
- Short entry/exit/add/cut/stopped/target alert with a structured detail table, win/loss
  chip, and dashboard CTA. Footer: "You are receiving this because you followed this bot
  on TradeWorkz™."

**Wall alert** — `sendWallAlertEmail(to, { alerts, unsubUrl })` (copy in `core/wallAlertEmail.ts`), sent by `scripts/wall-alerts-deliver.mts`
- **Subject (one alert):** `{headline} ({strength})`, e.g. `SPX put wall 7,700 hit (Strong)`
- **Subject (several):** `3 wall alerts: SPX put wall 7,700 hit, SPY put wall 768 hit, …`
  (cut at 120 characters)
- A Call/Put Wall hit, break or hold the member asked for on `/account/alerts`. One
  email per member per pass carries every alert that arrived together (up to 10), each
  with price, distance from the wall, wall strength against its own 30-day history,
  test count and, on a hit whose research sample is large enough, the historical odds
  of a break. An "Open {symbol} levels" button per symbol. Footer: "You are receiving this because you set a wall
  alert on ZeroGEX." with "Manage your alerts" and "Stop wall-alert emails" links.
  Invisible `List-Unsubscribe` + `List-Unsubscribe-Post` headers. No Folds of Honor
  footer.

**Today's Read by email (before the open)** — `sendPreopenReadEmail(to, { subject, text, html, stopUrl })` (copy in `core/preopenRead.ts`), sent by `scripts/send-preopen-read.mts`
- **Subject:** `Today's Read · SPX: {heading}`, e.g. `Today's Read · SPX: Dealers long gamma above the 6,780 flip`
- The dashboard's Today's Read for SPX, word for word (`buildReportModel`), then the SPX
  key levels (flip, call wall, put wall, pin, max pain, net GEX) with their as-of time,
  a row for each of the six symbols with its own time, and an "Open your dashboard"
  button. A member's first one opens with "New for members: … the link at the bottom
  turns it off." Footer: the modeled-positioning disclosure and "Stop these morning
  emails" (`/preopen-read/stop`, GET confirms, POST stops; also the RFC 8058 one-click
  target). No sales copy, no Folds of Honor footer.
- Members with paid access: tier basic or pro, not deleted, not stopped
  (`users.preopen_read_opt_out_at`). Its own opt-out, separate from
  `marketing_unsubscribed_at`. Latched per ET session on
  `users.preopen_read_last_sent_on`. Same three guards as the free daily levels email
  (trading day, 08:30-09:25 ET, freshness). **The timer runs `AUTO=1`: one preview a
  morning to the operator until `PREOPEN_READ_LIVE=1` is set, then members.**
  See `docs/preopen-read-email.md`.

**One-off: trial back-credit** — `back-credit-trial.mts` (inline copy)
- **Subject:** `A small credit on your ZeroGEX account`
- Notifies a pre-trial monthly subscriber they were credited ~7/31 of a month.

**One-off: founding July-1 delay credit** — `credit-founders-july1-delay.mts` (inline copy)
- **Subject:** `A credit on your ZeroGEX Founding Member account`
- Notifies a founder they were credited one month at the founding rate ($12 Basic /
  $19 Pro) to match the deferred-first-payment change.

**Quarterly Folds of Honor receipt** — `quarterly-receipt.mts` / `make quarterly-receipt`
- Not a customer email. An **interactive, calendar-triggered** (not cron) publish loop
  that updates the giving ledger and prints a tweet draft. Optional `EMAIL=` flag mails
  the tweet draft to the operator. See `docs/quarterly-receipt-workflow.md`.

---

## 4. Triggers & activation

Read out of `deploy/systemd/*.{timer,service}`, the Makefile targets those units call,
and the cohort SQL in each script. Times are **server time (UTC)** unless marked ET;
every unit carries a `RandomizedDelaySec` (2s–10m) so they don't all fire on the
same second, and `Persistent=true` so a missed run catches up after a reboot.

### 4.1 Scheduled (systemd timers)

| Unit | `OnCalendar` | Cadence | Sends | Auto-sends to members? |
|---|---|---|---|---|
| `wall-alerts-notify` | `*:*:05/20` | every 20 seconds | Wall alert | yes |
| `tradeworkz-notify` | `*:0/1:12` | every minute | TradeWorkz bot alert | yes |
| `cancellation-alerts` | `*:07,22,37,52` | every 15 min | Cancellation alert | operator only |
| `signup-alarm` | `*:35:00` | hourly | Signup-rate alarm | operator only |
| `verify-reminders` | `00/2:20:00` | every 2h | Verify reminder | yes |
| `verified-never-paid` | `00/2:30:00` | every 2h | Verified, never paid | yes |
| `grace-expiry-warnings` | `00/4:35:00` | every 4h | Grace-expiry warning | yes |
| `trial-reminders` | `00/6:15:00` | every 6h | 48h trial-end reminder, and the first-charge reminder after a free first month | yes |
| `checkout-recovery` | `00/6:45:00` | every 6h | Abandoned-checkout recovery | yes |
| `trial-value-nudge` | `00/6:45:00` | every 6h | Mid-trial value nudge, or its comeback variant for a trialer who has not been back | yes |
| `preopen-read` | `Mon..Fri 08:42 ET` | weekdays, before the open | Today's Read by email | **preview to the operator until `PREOPEN_READ_LIVE=1`, then yes** |
| `free-weekly` | `Sun 17:12 ET` | weekly | Weekly free levels email | **preview to the operator until `FREE_WEEKLY_LIVE=1`, then yes** |
| `card-expiry` | `04:20:00` | daily | Card expiring | yes |
| `renewal-reminders` | `14:20:00` | daily | Renewal reminder (quarterly 7 days / annual 30 days out) | yes |
| `money-back-sweep` | `*:25:00` | hourly | Money-back refund alert (stalled request) | operator only |
| `reactivation` | `16:40:00` | daily | Reactivation (extended trial) | **yes** |
| `return-intent` | `16:50:00` | daily | Return intent | **yes** |
| `winback` | `Mon 16:35:00` | weekly | Win-back **digest** | **no — operator digest only** |
| `foh-donation-reminder` | `*-01,04,07,10-05 09:00 ET` | quarterly | Folds of Honor reminder | operator only |

**The digest asymmetry is deliberate but easy to misread.** The installed units pass:

- `winback DIGEST=1` — nothing reaches a member until someone runs
  `make winback YES=1` by hand.
- `return-intent YES=1` — delivers to members on the daily tick. It ran in
  digest mode until the first batches had been reviewed.
- `reactivation YES=1` — this one **does** deliver to members on the daily tick.
  `--digest` is an exclusive branch that `process.exit(0)`s before sending
  (`scripts/send-reactivation.mts:446`), and the unit doesn't pass it, so **no one
  reviews the reactivation batch before it goes out**. If that is not intended, the
  fix is a one-word change to `zerogex-web-reactivation.service`.

### 4.2 Event-driven (no clock)

| Source | Event | Sends |
|---|---|---|
| Stripe webhook | `checkout.session.completed` / `customer.subscription.created` | Trial/paid welcome, Founding welcome |
| Stripe webhook | subscription sync, `subscription_lapsed` 1→0 | Welcome back |
| Stripe webhook | subscription sync, `cancel_at_period_end` false→true | Cancellation acknowledgment |
| Stripe webhook | subscription sync, `past_due` → `active` | Payment recovered |
| Stripe webhook | `invoice.paid` + `isTrialConversionInvoice` | Trial conversion confirmation |
| Stripe webhook | `invoice.payment_failed`, `attempt_count === 1` | Trial conversion declined **or** Payment failed (split by the same conversion predicate) |
| App (`core/serverAuth.ts`) | registration | Email verification |
| App (`app/api/auth/password/forgot`) | forgot-password submit | Password reset |
| App (`core/referrals.ts`) | referral ledger `pending` → `rewarded` | Referral reward |
| App (`core/moneyBackServer.ts`) | a money-back refund, from the Account page or `make money-back-refund` | Money-back refund confirmation (member) and Money-back refund alert (operator) |
| systemd `OnFailure=` | any scheduled unit exits non-zero | Scheduled-unit failure alert |

### 4.3 Cohort windows at a glance

| Email | Anchor | Window |
|---|---|---|
| Verify reminder | `created_at` | 2h–7d after signup, unverified |
| Verified, never paid | `created_at` | 2h–7d after signup, verified, no checkout |
| Abandoned-checkout recovery | `billing_checkout_started` audit row | 24h–7d after, still no subscription |
| Mid-trial value nudge | `current_period_end` | 120h before trial end, ±3h |
| Day-two comeback (the value nudge's dormant variant) | same slot and latch as the value nudge | sent instead of it when `last_seen_at` shows no visit after the first 24h of the trial (`core/trialEngagement.ts`); carries the latest levels for the market the member picked in the first-run welcome (SPX if none) and the last graded forecast. Falls back to the value nudge when `ZEROGEX_API_TOKEN` is unset or the levels are older than 96h |
| 48h trial-end reminder | `current_period_end` | 48h before trial end, ±3h |
| First-charge reminder after a free first month | `current_period_end` | 48h before the first real charge, same window as the trial reminder, once per subscription |
| Grace-expiry warning | `payment_grace_started_at` | ≤24h left **and** ≥12h open |
| Card expiring | card `exp_month`/`exp_year` from Stripe | within 45 days, once per calendar month |
| Renewal reminder | `current_period_end` | 7 days before (quarterly) or 30 days before (annual), once per period |
| Reactivation | `created_at` | 21+ days, max 50 per run |
| Weekly free levels email | later of `last_seen_at` and `created_at` | 3+ days old; weekly while active in the last 90 days, every 4th week to 365 days, then never; at most `FREE_WEEKLY_LIMIT` (600) a run |
| Win-back | `stripe_subscription_deleted` audit row | 30+ days after lapse |
| Return intent | `login_success` after their churn row | 24h–14d after the visit, 90-day cooldown |

### 4.4 Regenerating the rendered audit

`make email-audit` renders **every** email in this catalog exactly as the recipient
sees it, next to its trigger and schedule, into a single PDF
(`frontend/build/email-audit/automated-email-audit.pdf`). The bodies are captured
from the live senders with the Resend transport stubbed, so the rendered copy cannot
drift from what ships. The trigger/schedule metadata is hand-maintained in
`frontend/scripts/email-audit/catalog.mjs` and **does** need updating when a unit,
Makefile flag, or cohort query changes. Re-run it after any email copy change — a
stale audit reads as authoritative, which is worse than not having one.
