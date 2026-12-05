# Product Update Campaigns — Send Runbook

Campaigns are sent **directly, per-recipient, from the server** via Resend
(`emails.send`) with `scripts/send-product-update.mts`. Each campaign is registered
in that script's `CAMPAIGNS` map and selected with `--campaign`; the newest is the
default, so a bare invocation sends the current one.

Every message carries a per-recipient `{{UNSUB_URL}}` — a signed `/unsubscribe`
link in the body, and the same URL as a one-click `List-Unsubscribe` header
(RFC 8058; disable the header with `--no-list-unsubscribe`, not recommended).
Users who have opted out (`users.marketing_unsubscribed_at`) and accounts that
self-deleted (`users.deleted_at`) are excluded from every cohort.

---

## Holiday sale, December 2026 (`--campaign 2026-12-holiday-sale`)

The holiday sale announcement for free members: the Black Friday pair again,
at 40% off the first year, through Thursday, December 31. There is no code:
the sale prices are on `/pricing` and checkout applies them
(`docs/holiday-sale-2026-runbook.md`).

| Campaign | Who | Files | Subject |
|---|---|---|---|
| `2026-12-holiday-sale` | Every verified free account that has never held a subscription (a lapsed trial counts as one) and did not sign up through a campaign code, including accounts that verified but never signed in again | `2026-12-holiday-sale-registrants.html` / `.txt` | `Holiday sale: {{SALE_PERCENT}} off your first year of ZeroGEX, through {{SALE_DEADLINE_SHORT}}`, i.e. "Holiday sale: 40% off your first year of ZeroGEX, through December 31" |

**Idempotency key:** `offer_2026_12_holiday_sale`.

**The copy states nothing about the sale by itself.** The rate, the deadline and
the four prices are filled from the sale module the pricing page and checkout
read (`core/sale.ts`, sale `holiday_2026`), and from `HOLIDAY_SALE_END_AT`
(`core/saleEmail.ts`). A real send is refused unless the sale is on right now
with at least two days left, so nobody clicks through to regular prices. A
preview can go out before the sale opens.

**Two differences from Black Friday.**

- The sale price is final. From the Terms of 2026-12-03 on, a sale purchase
  isn't covered by the 7-day money-back guarantee, and the email says so where
  the Black Friday email offered the guarantee.
- Campaign signups are left out (see below).

**Who is in, and who is left out.**

- Left out: anyone who has held a subscription, a lapsed trial included.
  Checkout won't sell them the sale, so the email would promise a price they
  can't get. The dry run prints how many.
- Left out: members who signed up through a campaign code (the business
  card's `TARGET`). Checkout keeps their campaign rate, which is at least as
  good, and never shows them the sale. The dry run prints how many.
- Left out: never verified, unsubscribed, deleted. Mail to an address nobody
  confirmed is what bounces and gets marked as spam, which hurts delivery of
  every other email.
- In, unlike the other free-member campaigns: accounts that verified but never
  signed in again. The others leave them out; a sale is the one email worth
  sending them. The dry run says so on its "Reach:" line.
- In: members who signed up through a referral or partner link. The sale
  replaces their discount at checkout, and it's worth more.
- In: members who signed up in the last week. The sale is on the pricing page
  for them anyway.

### When to send

After the sale is on (`make setup-holiday-sale VERIFY=1` ends "no problems",
and `/pricing` shows the sale banner when you're signed out), and at least a
week after the last email to free members. The Black Friday last call went out
on December 1. Check the date:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT type, substr(MAX(created_at), 1, 10) AS last_sent, COUNT(*) AS sent
     FROM audit_events
    WHERE type LIKE '%_sent' AND message = 'registrants product update sent'
    GROUP BY type ORDER BY last_sent;"
```

Tuesday, December 8, in the morning is a good default: a week clear of the
Black Friday last call, and more than three weeks left in the sale.

### Send

```
cd frontend

# 1. Cohort, held-back counts, and the sale exactly as the email will state it
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale --audience registrants --since 2026-01-01 --dry-run

# 2. One copy to yourself (works before the sale opens); open on desktop and phone
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale --audience registrants --since 2026-01-01 \
  --preview-to Michael@zerogex.io

# 3. First 5 real recipients, then everyone else
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale --audience registrants --since 2026-01-01 --send --yes --limit 5
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale --audience registrants --since 2026-01-01 --send --yes
```

### Results

Recipients who started a checkout after the email, and recipients who now
have a subscription:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(DISTINCT c.user_id) FROM audit_events c
     JOIN audit_events s ON s.user_id = c.user_id AND s.type = 'offer_2026_12_holiday_sale_sent'
    WHERE c.type = 'billing_checkout_started' AND c.created_at > s.created_at;"

sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(*) FROM users u
     JOIN audit_events s ON s.user_id = u.id AND s.type = 'offer_2026_12_holiday_sale_sent'
    WHERE u.stripe_subscription_id IS NOT NULL;"
```

### Last call, Thursday, December 31 (`--campaign 2026-12-holiday-sale-last-call`)

A short reminder on the sale's last morning, to the members the announcement
reached who still have no plan. Files `2026-12-holiday-sale-last-call-registrants.html`
/ `.txt`; subject "Last day: 40% off your first year of ZeroGEX ends tonight";
idempotency key `offer_2026_12_holiday_sale_last_call`.

- **Who:** only recipients of `offer_2026_12_holiday_sale`. Anyone who has
  subscribed or unsubscribed since drops out through the cohort's usual filters.
- **When:** the copy says the sale ends tonight, so a real send is refused on
  any day but the sale's last (New York time), and with less than six hours of
  the sale left. The dry run says "Not today" on any other day. A preview can go
  out any time. December 31 is New Year's Eve: send it in the morning.
- **Same rates and prices** as the announcement, filled from the sale, and the
  same "the sale price is final" line. It also links the trade examples guide,
  for readers unsure how they'd use ZeroGEX.

```
cd frontend

# 1. Cohort and the sale as stated (shows "Not today" before December 31)
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale-last-call --audience registrants --since 2026-01-01 --dry-run

# 2. One copy to yourself; open on desktop and phone
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale-last-call --audience registrants --since 2026-01-01 \
  --preview-to Michael@zerogex.io

# 3. On December 31: first 5 real recipients, then everyone else
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale-last-call --audience registrants --since 2026-01-01 --send --yes --limit 5
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-12-holiday-sale-last-call --audience registrants --since 2026-01-01 --send --yes
```

Results: the two queries above, with `offer_2026_12_holiday_sale_last_call_sent`
in place of `offer_2026_12_holiday_sale_sent`.

---

## Black Friday sale, November 2026 (`--campaign 2026-11-black-friday`)

Sent; kept for the record. The sale announcement for free members. There is no
code: the sale prices are on `/pricing` and checkout applies them
(`docs/black-friday-2026-runbook.md`).

| Campaign | Who | Files | Subject |
|---|---|---|---|
| `2026-11-black-friday` | Every verified free account that has never held a subscription (a lapsed trial counts as one), including accounts that verified but never signed in again | `2026-11-black-friday-registrants.html` / `.txt` | `Black Friday: {{SALE_PERCENT}} off your first year of ZeroGEX, through {{SALE_DEADLINE_SHORT}}`, i.e. "Black Friday: 50% off your first year of ZeroGEX, through December 1" |

**Idempotency key:** `offer_2026_11_black_friday`.

**The copy states nothing about the sale by itself.** The rate, the deadline and
the four prices are filled from the sale module the pricing page and checkout
read, and from `BLACK_FRIDAY_END_AT` (`core/saleEmail.ts`). A real send
is refused unless the sale is on right now with at least two days left, so
nobody clicks through to regular prices. A preview can go out before the sale
opens.

**Who is in, and who is left out.**

- Left out: anyone who has held a subscription, a lapsed trial included.
  Checkout won't sell them the sale, so the email would promise a price they
  can't get. The dry run prints how many.
- Left out: never verified, unsubscribed, deleted. Mail to an address nobody
  confirmed is what bounces and gets marked as spam, which hurts delivery of
  every other email.
- In, unlike the other free-member campaigns: accounts that verified but never
  signed in again. The others leave them out; a sale is the one email worth
  sending them. The dry run says so on its "Reach:" line.
- In, unlike the November code offer: members who signed up through a
  referral, partner or campaign link. The sale replaced their discount at
  checkout, so they got it too. (Since the holiday sale, campaign signups keep
  their campaign rate and are left out of every sale's cohort.)
- In: members who signed up in the last week. The sale is on the pricing page
  for them anyway.

### When to send

After the sale is on, and at least a week after the last email to free
members. The November offer's last call went out the day its code ended. Check
the date:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT type, substr(MAX(created_at), 1, 10) AS last_sent, COUNT(*) AS sent
     FROM audit_events
    WHERE type LIKE '%_sent' AND message = 'registrants product update sent'
    GROUP BY type ORDER BY last_sent;"
```

Monday, November 23, in the morning is a good default: Thanksgiving week,
a week clear of the November offer, and eight days left in the sale.

### Send

```
cd frontend

# 1. Cohort, held-back count, and the sale exactly as the email will state it
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday --audience registrants --since 2026-01-01 --dry-run

# 2. One copy to yourself (works before the sale opens); open on desktop and phone
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday --audience registrants --since 2026-01-01 \
  --preview-to Michael@zerogex.io

# 3. First 5 real recipients, then everyone else
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday --audience registrants --since 2026-01-01 --send --yes --limit 5
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday --audience registrants --since 2026-01-01 --send --yes
```

### Results

Recipients who started a checkout after the email, and recipients who now
have a subscription:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(DISTINCT c.user_id) FROM audit_events c
     JOIN audit_events s ON s.user_id = c.user_id AND s.type = 'offer_2026_11_black_friday_sent'
    WHERE c.type = 'billing_checkout_started' AND c.created_at > s.created_at;"

sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(*) FROM users u
     JOIN audit_events s ON s.user_id = u.id AND s.type = 'offer_2026_11_black_friday_sent'
    WHERE u.stripe_subscription_id IS NOT NULL;"
```

### Last call, Tuesday, December 1 (`--campaign 2026-11-black-friday-last-call`)

A short reminder on the sale's last morning, to the members the announcement
reached who still have no plan. Files `2026-11-black-friday-last-call-registrants.html`
/ `.txt`; subject "Last day: 50% off your first year of ZeroGEX ends tonight";
idempotency key `offer_2026_11_black_friday_last_call`.

- **Who:** only recipients of `offer_2026_11_black_friday`. Anyone who has
  subscribed or unsubscribed since drops out through the cohort's usual filters.
- **When:** the copy says the sale ends tonight, so a real send is refused on
  any day but the sale's last (New York time), and with less than six hours of
  the sale left. The dry run says "Not today" on any other day. A preview can go
  out any time.
- **Same rates and prices** as the announcement, filled from the sale. It also
  links the trade examples guide, for readers unsure how they'd use ZeroGEX.

```
cd frontend

# 1. Cohort and the sale as stated (shows "Not today" before December 1)
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday-last-call --audience registrants --since 2026-01-01 --dry-run

# 2. One copy to yourself; open on desktop and phone
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday-last-call --audience registrants --since 2026-01-01 \
  --preview-to Michael@zerogex.io

# 3. On December 1: first 5 real recipients, then everyone else
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday-last-call --audience registrants --since 2026-01-01 --send --yes --limit 5
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-black-friday-last-call --audience registrants --since 2026-01-01 --send --yes
```

Results: the two queries above, with `offer_2026_11_black_friday_last_call_sent`
in place of `offer_2026_11_black_friday_sent`.

---

## Free-member offer, November 2026 (`--campaign 2026-11-free-member-offer`)

A time-boxed discount for free members who never subscribed, carried by a
Stripe promotion code they type at checkout. Two sends: the offer, then a last
call on the day the code ends, to the members the offer reached who still have
no plan.

| Campaign | Who | Files | Subject |
|---|---|---|---|
| `2026-11-free-member-offer` | Verified free members who never subscribed, signed up 7+ days ago, have opened a page while signed in | `2026-11-free-member-offer-registrants.html` / `.txt` | `{{OFFER_HEADLINE}}, through {{OFFER_DEADLINE_SHORT}}`, e.g. "40% off your first year of ZeroGEX, through November 15" |
| `2026-11-free-member-offer-last-call` | The same, and sent the offer | `2026-11-free-member-offer-last-call-registrants.html` / `.txt` | `Ends {{OFFER_DEADLINE_SHORT}}: {{OFFER_HEADLINE}}` |

**Idempotency keys:** `offer_2026_11_free_members`, `offer_2026_11_free_members_last_call`.

**The copy states nothing about the offer by itself.** `--promo-code` names
the code; the sender looks it up in Stripe and fills in the rate, the
deadline, the four prices and the trial/guarantee line from it
(`core/promoCodeOffer.ts`). To change the offer, change the code in Stripe, not
the email. The sender refuses a code that is inactive, not limited to
first-time customers, limited to one customer, to a minimum order or to some
products, used up, without an expiry, or expiring within two days (six hours
for the last call). It also refuses while the public promo is open, because
checkout then applies the promo and Stripe hides the code box.

**Who is left out, and why.** The dry run prints the first two counts.

- Signed up in the last 7 days: still in the onboarding emails at full price.
- Signed up through a referral, partner or campaign link: checkout applies that
  link's discount, and Stripe hides the code box when one is applied, so they
  could not use the code.
- Churned and trial-canceled accounts: the weekly win-back owns them.
- Never verified: checkout refuses them until they verify.
- Unsubscribed from marketing.

### 1. Make the code in Stripe (live mode)

Make a coupon, then a promotion code on it:

- **Coupon:** a percentage off (40% is the suggestion) for **multiple months,
  12** (the email reads that as "your first year"). No redemption limit. Either
  no product limit, or both the Basic and the Pro product: each tier is one
  Stripe product with all its billing periods, so those two cover every plan. A
  coupon's products can't be changed after it is made. The sender refuses a "once" coupon: with the Basic trial the
  first invoice is the $0 trial invoice, so "your first payment" is not a safe
  promise. It also refuses anything over 12 months.
- **Promotion code:** the code (e.g. `ZGX40`), **first-time order only** turned
  on, and an **expiration date**, e.g. Sunday, November 15, 11:59 PM ET. No
  customer limit and no minimum order. Cap redemptions only as a backstop
  against a leaked code, and well above the cohort; the email does not mention
  a cap.

The dry run checks every one of these and names whichever is wrong.

### 2. Check when free members were last emailed

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT type, substr(MAX(created_at), 1, 10) AS last_sent, COUNT(*) AS sent
     FROM audit_events
    WHERE type LIKE '%_sent' AND message = 'registrants product update sent'
    GROUP BY type ORDER BY last_sent;"
```

If the latest went out within the last week, wait a few days.

### 3. Send the offer

```
cd frontend

# 1. Cohort, held-back counts, and the offer exactly as the email will state it
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-free-member-offer --audience registrants --since 2026-01-01 \
  --promo-code ZGX40 --dry-run

# 2. One copy to yourself; open on desktop and phone
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-free-member-offer --audience registrants --since 2026-01-01 \
  --promo-code ZGX40 --preview-to Michael@zerogex.io

# 3. First 5 real recipients, then everyone else
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-free-member-offer --audience registrants --since 2026-01-01 \
  --promo-code ZGX40 --send --yes --limit 5
node --experimental-strip-types --no-warnings scripts/send-product-update.mts \
  --campaign 2026-11-free-member-offer --audience registrants --since 2026-01-01 \
  --promo-code ZGX40 --send --yes
```

### 4. Last call, the morning the code ends

The same four commands with `--campaign 2026-11-free-member-offer-last-call`.
It reaches only members the offer reached, and anyone who has subscribed since
drops out on their own. The code needs at least six hours left.

### 5. Results

Recipients who opened checkout after the email, and recipients who now have a
subscription:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(DISTINCT c.user_id) FROM audit_events c
     JOIN audit_events s ON s.user_id = c.user_id AND s.type = 'offer_2026_11_free_members_sent'
    WHERE c.type = 'billing_checkout_started' AND c.created_at > s.created_at;"

sqlite3 /var/lib/zerogex/auth.db \
  "SELECT COUNT(*) FROM users u
     JOIN audit_events s ON s.user_id = u.id AND s.type = 'offer_2026_11_free_members_sent'
    WHERE u.stripe_subscription_id IS NOT NULL;"
```

Redemptions of the code itself are on the promotion code in Stripe.

---

## Feature promo: Wall alerts, October 2026 (`--campaign 2026-10-wall-alerts`)

One feature, one call to action. Members already have wall alerts (Basic and
up), so theirs is "set up your first alert"; free registrants get "part of
Basic" and a plain `/pricing` link. The example day in both is a real replay:
SPX on Tuesday, October 13, default settings, four alerts
(`make wall-alerts-replay SYMBOL=SPX DATE=2026-10-13` on the API box).

| Audience | Who | Files | Subject |
|---|---|---|---|
| `subscribers` | Active + trialing customers | `2026-10-wall-alerts.html` / `.txt` | New: get alerted when price hits a call or put wall |
| `registrants` | Verified, never subscribed, logged in, signed up since `--since` | `2026-10-wall-alerts-registrants.html` / `.txt` | New at ZeroGEX: alerts when price hits a call or put wall |

**Idempotency key:** `product_update_2026_10_wall_alerts`.

**Not the default campaign.** A bare invocation still sends October, so the
October commands below keep working. Always pass `--campaign 2026-10-wall-alerts`
for this one.

**No offer, no latch.** The registrants copy names no trial length and no price
(both are settings, and the July email had to be retired when its trial wording
went stale) and links to a bare `/pricing`, so the campaign is
`grantsExtendedTrial: false` and a send stamps nothing but its audit row.

**No `cancelled` variant.** Wall alerts are first in
`content/winback-highlights.json` (dated 2026-10-14), so the weekly automated
win-back now leads with them, and so does the return-intent email for anyone
who left before that date.

**Which registrants.** `--since 2026-01-01` reaches every free member who has
not unsubscribed. If the October update went to registrants in the last few
days, consider waiting a week so the two do not land back to back.

```
cd frontend

# Members
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience subscribers --dry-run
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience subscribers --preview-to Michael@zerogex.io
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience subscribers --send --yes --limit 5
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience subscribers --send --yes

# Free registrants
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience registrants --since 2026-01-01 --dry-run
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience registrants --since 2026-01-01 --preview-to Michael@zerogex.io
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience registrants --since 2026-01-01 --send --yes --limit 5
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-10-wall-alerts --audience registrants --since 2026-01-01 --send --yes
```

---

## Current campaign: October 2026 (`--campaign 2026-10`, the default)

Covers what shipped in September (one Gamma Terminal, Spread Monitor, 0DTE on
the Daily Replay, Hedging Flow and Gamma Weather, the Intraday Cone and Track
Record, My Dashboard on the account, the phone rebuild), the first Folds of
Honor donation ($459 for Q3 2026, sent October 1), and the roadmap: single
stocks (most likely the Mag 7 first), licensed history for
backtesting, and a look at futures and indices outside the U.S.

| Audience | Who | Files | Subject |
|---|---|---|---|
| `subscribers` | Active + trialing customers (`subscription_status IN ('active','trialing')`) | `2026-10-product-update.html` / `.txt` | What's new at ZeroGEX, and our first Folds of Honor donation |
| `registrants` | Verified, never subscribed, signed up **since the August send**, logged in | `2026-10-product-update-registrants.html` / `.txt` | What's new at ZeroGEX this month |

**Idempotency key:** `product_update_2026_10`. Each successful send stamps
`audit_events(type='product_update_2026_10_sent')`, so a re-run (including after a
`--limit` test batch) skips anyone already emailed and an interrupted run resumes
cleanly.

**Subscribers have not had a campaign since July.** The August send went only to
registrants and cancelled members, so the subscriber copy also carries a short
"In case you missed it" list of the late-August features. Trialing members are
in this cohort, so the copy names Pro-only items as Pro.

**The subscriber copy pitches the referral program.** Its box only makes sense
while `REFERRAL_PROGRAM_ENABLED=1` in `frontend/.env.local` (the Account page
hides the Referrals panel otherwise). Check before sending, from `frontend/`:

```
grep '^REFERRAL_PROGRAM_ENABLED=' .env.local    # must print REFERRAL_PROGRAM_ENABLED=1
```

**There is no `cancelled` variant this time.** August swept the never-win-backed
backlog, so what that cohort holds now is mostly members who left in the last
few weeks, and the weekly automated win-back (`092.winback`) reaches each of them
about a month after they leave, with the dated highlights from
`winback-highlights.json`. A campaign would only pitch them the same discount
sooner. `--audience cancelled` on this campaign refuses with "no content".

## How the audiences and offers work

These apply to every campaign registered in the script.

### Why `registrants` no longer skips the already-nudged

July excluded anyone the automated ~2h onboarding nudge
(`scripts/send-verified-never-paid.mts`) had reached, to avoid a same-week
double-touch. That rule is wrong once the automation is in steady state: its
timer fires **every 2 hours** over a 2h–7d window, so it stamps
`verified_never_paid_email_sent_at` on essentially every verified signup within
hours of registration. A live August run with the exclusion returned **2
recipients against 146 skipped**.

So August and October keep them. The flag is per-campaign
(`CampaignSpec.excludeOnboardingNudged`), not deleted, so re-running
`--campaign 2026-07` still reproduces the cohort July actually sent to. The
dry-run reports the overlap either way — `Excluded:` when the campaign skips
them, `Second touch:` when it doesn't.

### The `registrants` audience grants the extended trial

The August and October emails tell registrants "your **extended free trial** is
still on the table" and their CTA is `/pricing?trial=1&reactivate=1`. That link is only a
*signal*: `/pricing` renders the longer number straight off the URL parameter,
but `app/api/billing/checkout/route.ts` re-derives the actual grant server-side
and gives the extended `REACTIVATION_TRIAL_DAYS` trial **only** when
`users.reactivation_email_sent_at` is set. So each successful `registrants` send
on a campaign flagged `grantsExtendedTrial` stamps that column. Two
consequences, both intended:

- the recipient actually gets the trial length the email promised, instead of
  seeing 30 days on `/pricing` and being charged by Stripe after 7, and
- the daily reactivation timer (`scripts/send-reactivation.mts`) will never
  pitch the same extended-trial offer to them a second time.

The flag lives per-campaign in `CAMPAIGNS` because it is a property of the copy:
July's registrant email linked to a bare `/pricing` and named no length, so it is
`grantsExtendedTrial: false`. Before sending, the script cross-checks the flag
against what the template actually links to and **refuses to run** if the two
disagree in either direction — a campaign cannot promise the offer without
claiming the latch, or claim the latch without promising the offer.

> The 2026-08 send went out before this was wired up, so its recipients were
> promised the extended trial without the stamp. Repair that batch with
> `make backfill-reactivation-entitlement DRY_RUN=1` and then `YES=1`. It also
> takes `EMAIL=<addr>` for honoring the offer for one member who writes in.
>
> Read the dry run's call-out lists before applying — a stamp cannot help any of
> them. **OWED AN EXTENSION** is anyone mid-trial on less than the promised
> length; their trial lives on the Stripe subscription, so the run prints a
> ready-to-paste `make extend-trial` line per account with the exact
> `EXTEND_DAYS`. Being mid-trial is not by itself a shortfall — someone the
> reactivation email had already reached started a full-length trial, and those
> are listed separately as **already on N days**, with a do-not-extend. The
> length is measured from the account's own `billing_checkout_started` audit row
> (when the trial began) to where `trial_end` sits now, because neither the
> users row nor Stripe records how long a trial is — only when it ends. That
> measures the trial as it stands TODAY, so an account you have already extended
> drops off the list by itself; deciding on the `trial=<n>d` the checkout row
> records instead would re-report it forever, and a second pass would push a
> 30-day trial to 53. **ALREADY CHARGED** converted off a short
> trial and was billed on day 7 having been told 30 — a refund or credit
> decision, by hand.
> Both lists are restricted to recipients of the *registrants* copy, so a
> churned member who resubscribed after the win-back email is not mistaken for
> one of them.

Write query strings in the HTML as `&amp;` (`?trial=1&amp;reactivate=1`). A raw
`&` is invalid in an attribute, and a mail client that sanitizes links can drop
the second parameter — which sends the reader to a pricing page showing the
standard trial. `npm run test:newsletter-offers` enforces this and the flag
cross-check.

### The `cancelled` audience needs a win-back coupon

The email's CTA is `/pricing?winback=1`, and `app/api/billing/checkout/route.ts`
only attaches the coupon when **both** `subscription_lapsed=1` **and**
`users.winback_email_sent_at` is set. So each successful `cancelled` send also
stamps `winback_email_sent_at`. Two consequences, both intended:

- the member becomes eligible for the discount the email promises, and
- the weekly automated win-back (`092.winback`) will never double-touch them.

The Stripe webhook clears the stamp on re-subscribe, so a future re-churn
re-qualifies for the automated flow.

Because the promise is worthless without a coupon, the script **refuses to run**
the `cancelled` audience unless at least one `STRIPE_COUPON_WINBACK_*` env is
set, and warns per missing (tier, cadence). Pass `--allow-missing-coupon` only if
you are honoring the discount by hand with
`scripts/honor-winback-discount.mts`.

### The discount rate is never hardcoded

The cancelled email does not state a percentage of its own. It carries
`{{DISCOUNT_LABEL}}` (the full phrase, e.g. "50% off your first year") and
`{{DISCOUNT_SHORT}}` (the button, e.g. "50% off"), both substituted at send time
from **`WINBACK_DISCOUNT_LABEL`** — the same value `scripts/send-winback.mts`
and the `/pricing` welcome-back banner read. Set it to match whatever the
configured coupon actually grants, and the coupon, the banner, the automated
win-back and this campaign all state one rate.

The script **refuses to send** when a template needs the label and
`WINBACK_DISCOUNT_LABEL` is unset — a default would reintroduce exactly the
drift this exists to prevent. Every run echoes what the copy will claim:

```
Discount copy:  "50% off your first year"  (button reads "Come back at 50% off")
```

Check that line against the coupon before sending. To confirm the coupon itself:

```
KEY=$(grep -m1 '^STRIPE_SECRET_KEY=' .env.local | cut -d= -f2- | tr -d '"')
curl -s "https://api.stripe.com/v1/coupons/<coupon id>" -u "$KEY:"
```

### Before a `cancelled` send

Consider pausing the weekly automated win-back timer for the duration of the
`cancelled` send so the two can't interleave mid-run:

```
sudo systemctl stop zerogex-web-winback.timer     # re-enable when the send is done
```

It is not strictly required — the shared `winback_email_sent_at` latch already
prevents a double-touch — but it keeps the digest's counts honest while a
campaign is draining the same cohort.

---

## Prerequisites (run in production, from `frontend/`)

- Real `auth.db` reachable (`AUTH_DB_PATH`), `RESEND_API_KEY` + `RESEND_FROM_EMAIL`
  set (or in `frontend/.env.local`), Resend sending domain verified, `sqlite3`
  CLI installed.
- `ZEROGEX_END_USER_TOKEN_SECRET` and `NEXT_PUBLIC_APP_URL` set — used to sign the
  per-recipient unsubscribe links.
- For `cancelled`: `STRIPE_COUPON_WINBACK_{BASIC,PRO}_{MONTHLY,ANNUAL}` configured
  in Stripe and in `.env.local`.
- **Deploy first.** It serves the header and footer logos at
  `https://zerogex.io/email/zerogex-email-header.png` and `zerogex-email-footer.png`
  (generated from `assets/branding/` by `make logo`; otherwise the logo is broken)
  and publishes the `/unsubscribe` route the footer link and one-click header point
  to.

## Send to subscribers

No date window: the cohort is everyone on an active or trialing subscription.

```
cd frontend

# 1. See the count + a sample (nothing sent)
node --experimental-strip-types scripts/send-product-update.mts --audience subscribers --dry-run

# 2. Send one preview to yourself; open on desktop + phone
node --experimental-strip-types scripts/send-product-update.mts --audience subscribers --preview-to Michael@zerogex.io

# 3. Small live test batch (first 5 real recipients)
node --experimental-strip-types scripts/send-product-update.mts --audience subscribers --send --yes --limit 5

# 4. Send to everyone remaining
node --experimental-strip-types scripts/send-product-update.mts --audience subscribers --send --yes
```

## Send to registrants

`--since` pins the signup floor to the last campaign, so only people who
registered after it are contacted. For October, use the date the August send
started, which the audit log records:

```
sqlite3 /var/lib/zerogex/auth.db \
  "SELECT MIN(created_at) FROM audit_events WHERE type = 'product_update_2026_08_sent';"
```

Put its date (the first 10 characters) in place of `<AUGUST_SEND_DATE>`:

```
cd frontend

# 1. See the count + a sample (nothing sent)
node --experimental-strip-types scripts/send-product-update.mts \
  --audience registrants --since <AUGUST_SEND_DATE> --dry-run

# 2. Send one preview to yourself; open on desktop + phone
node --experimental-strip-types scripts/send-product-update.mts \
  --audience registrants --since <AUGUST_SEND_DATE> --preview-to Michael@zerogex.io

# 3. Small live test batch (first 5 real recipients)
node --experimental-strip-types scripts/send-product-update.mts \
  --audience registrants --since <AUGUST_SEND_DATE> --send --yes --limit 5

# 4. Send to everyone remaining
node --experimental-strip-types scripts/send-product-update.mts \
  --audience registrants --since <AUGUST_SEND_DATE> --send --yes
```

## Send to cancelled (campaigns that have a `cancelled` variant)

Same shape, no `--since`: the cohort is defined by the never-win-backed latch,
not a date window. October has no `cancelled` variant, so these name the August
campaign explicitly.

The admin, creator partners and comped members are never in this cohort
(`frontend/core/excludedAccounts.ts`): they are not customers, so there is no
discount to offer them. Every run lists them under "Skipped, not customers",
and `--csv` leaves them out.

```
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-08 --audience cancelled --dry-run
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-08 --audience cancelled --preview-to Michael@zerogex.io
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-08 --audience cancelled --send --yes --limit 5
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-08 --audience cancelled --send --yes
```

Or export the cohort and send from the Resend UI:

```
node --experimental-strip-types scripts/send-product-update.mts --campaign 2026-08 --audience cancelled --csv cancelled.csv
```

## Notes

- **Throttle:** `--throttle-ms` (default 550ms ≈ 1.8/s) stays under Resend's rate
  limit; 429s are retried with backoff automatically.
- **`--send` requires `--yes`.** Default mode is dry-run.
- **Verified only:** every cohort requires `email_verified_at`; subscribers are
  verified by definition.
- **Keep the copy in sync.** The highlights appear in three places: the
  campaign emails here, `frontend/content/winback-highlights.json` (the automated
  win-back's dated "what's new since you left" bullets), and the matching entry
  on `/updates` (`app/updates/page.tsx`). Update all three together.

---

## Past campaigns

### August 2026 (`--campaign 2026-08`)

The follow-up to the July send: the TradingView and NinjaTrader indicators,
ES/NQ futures coverage, Gamma Shift, Pin Strike, and the Market Tide / Pair
Comparison / Volatility metric pages.

| Audience | Who | Files | Subject |
|---|---|---|---|
| `registrants` | Verified, never subscribed, signed up **since the July send** (`--since 2026-07-20`), logged in | `2026-08-product-update-registrants.html` / `.txt` | What's new at ZeroGEX since you signed up |
| `cancelled` | Churned (`subscription_lapsed=1`), verified, no live sub, not an operator, and **never win-backed** (`winback_email_sent_at IS NULL`) | `2026-08-product-update-cancelled.html` / `.txt` | What's changed at ZeroGEX since you left |

**Idempotency key:** `product_update_2026_08`. Sent in early September 2026; still
registered so the cohort can be re-counted or audited, and so the `cancelled`
variant stays available.

### July 2026 (`--campaign 2026-07`)

| Audience | Who | Files | Subject |
|---|---|---|---|
| `subscribers` | Active + trialing customers (`subscription_status IN ('active','trialing')`) | `2026-07-product-update.html` / `.txt` | What's new at ZeroGEX — and what's coming next |
| `registrants` | Signed up ≤30d, verified, logged in, never subscribed, not already sent the verified-never-paid nudge | `2026-07-product-update-registrants.html` / `.txt` | Your ZeroGEX account is ready — start with the free levels |

**Idempotency key:** `product_update_2026_07`. Complete; still registered so the
cohort can be re-counted or audited.
