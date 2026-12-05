# Holiday sale 2026: operator runbook

*40% off the first year of any plan, for first-time members who pay today. It opens when the app restarts with the sale's three lines (planned for the weekend of December 5) and runs through 11:59 PM ET Thursday, December 31. It closes by itself.*

It is the Black Friday sale again (`docs/black-friday-2026-runbook.md`) at 40% instead of 50%, with three differences:

- **Sale purchases are final.** Since the Terms of 2026-12-03, a sale price isn't covered by the 7-day money-back guarantee, on any plan.
- **Business-card members keep their card rate.** An account that signed up through a campaign code (the card's `TARGET`), or a visitor who arrived through the card link, never sees or gets the sale. Their 50% off is better than the sale's 40%.
- **The strip along the bottom of the site also shows to visitors who aren't signed in**, so people arriving from the ads on `/spx-gamma-levels` and the other free pages see it. It says "New members" because some of those visitors have had a plan before.

## 1. The offer

| Plan | Regular | Holiday sale, first year |
|---|---|---|
| Basic monthly | $39/mo | $23.40/mo for 12 payments |
| Basic quarterly | $75 every 3 months | $45 for 4 payments ($15/mo) |
| Basic annual | $199/yr | $119.40 for the first year ($9.95/mo) |
| Pro monthly | $59/mo | $35.40/mo for 12 payments |
| Pro quarterly | $115 every 3 months | $69 for 4 payments ($23/mo) |
| Pro annual | $299/yr | $179.40 for the first year ($14.95/mo) |

- **Pay today, no free trial.** On Basic monthly the card offers the choice: the sale price charged today ("Get Basic at 40% off"), or the regular 7-day free trial at $39 ("Prefer to try it free first?").
- **First-time members only**: an account that has never held a subscription, a lapsed trial included. Current members, returning members and Black Friday buyers don't see it, and checkout refuses it for them. This is what stops current members canceling to come back at the sale price.
- **Final.** No money-back guarantee. The pricing card ("Sale price is final: no 7-day money-back guarantee."), the checkout terms line, the Refund & Cancellation Policy, the help pages and the Terms all say so.
- **Never stacks.** At checkout it replaces a referral or partner discount. Partner commission still accrues, on the sale price.
- **After the first 12 months** the plan renews at the regular price. Stripe drops the coupon by itself.

The rules live in `frontend/core/sale.ts` (both sales, their env keys and defaults) and the sale's name in each language in `frontend/core/saleNames.ts`. Stripe is the source of truth for what is charged, and `make setup-holiday-sale VERIFY=1` checks the coupon against what the page shows.

## 2. Turning it on

Merge `claude/holiday-sale-40` and deploy it first (`make deploy`). On its own the code changes nothing: the sale needs all three env lines below. With no start time set, the sale opens at the restart that loads them.

```bash
make setup-holiday-sale              # dry run: the coupon it would create, the window, and every sale price
make setup-holiday-sale YES=1        # creates the coupon, prints three .env.local lines
# paste the three lines into frontend/.env.local, replacing any existing line for the same key
make restart                         # env is read at start-up; no rebuild needed
make setup-holiday-sale VERIFY=1     # must say "Open now" and end "Verify: no problems"
```

The three lines:

```
STRIPE_COUPON_HOLIDAY_SALE=ZGX_HOLIDAY_2026_40_OFF_12M
HOLIDAY_SALE_START_AT=
HOLIDAY_SALE_END_AT=2027-01-01T04:59:59Z
```

The blank start means "open from the restart". The end is 11:59:59 PM ET Thursday, December 31. The setup script never edits `.env.local`, never changes an existing Stripe object, and never touches a customer. Re-running it reuses the coupon.

**Leave the three Black Friday lines in `.env.local`.** Their window closed on December 1, so they don't compete with this sale (VERIFY checks for overlap), and the coupon line is how a plan switch recognizes a Black Friday member.

Then check it the way a customer sees it, in a private window:

- `/pricing`: the `[ HOLIDAY SALE ]` banner ending "Ends Thursday, December 31", and the sale price on every card with the regular price struck through.
- `/spx-gamma-levels`: the strip along the bottom, "New members: 40% off your first year of ZeroGEX, on every plan."

## 3. What members see, and when

- **During the sale**, to anyone who could buy it (signed out, or signed in and never subscribed, and not a business-card member):
  - a `[ HOLIDAY SALE ]` banner above the plans: "40% off your first year, on every plan", "For new members who pay today · Ends Thursday, December 31";
  - the sale price on every card, with the regular price struck through and the line that the sale price is final;
  - sale prices in the "Compare billing options" table;
  - a "Holiday sale." entry in the Refund & Cancellation Policy, stating the terms.
- **A strip along the bottom of every other page** for the same people, signed in or not: "New members: 40% off your first year of ZeroGEX, on every plan. Ends Thursday, December 31." and a "See the sale" button to `/pricing`. Closing it with the X keeps it closed in that browser until the end date changes. It's left off `/pricing` (which has its own banner), the sign-in and password pages, Terms, Privacy and embedded pages.
- **Admins see both as a preview**, so you can check the live sale from your own account. The plan buttons on `/pricing` still say "Admin (no subscription)".
- **Who does not see it:** members with a subscription or trial, returning members, Black Friday buyers, business-card members (signed in, or arriving through the card link), and visitors from the reactivation email (their page keeps the extended trial it promised).
- **After 11:59 PM ET on December 31:** the page, the strip and checkout go back to normal on their own. Everyone who bought keeps 40% off for their first year.

If a page was loaded before the sale closed and the member clicks after, checkout refuses with "That sale isn't on right now, so that price isn't available. Refresh the page to see current prices." rather than charging a price they weren't shown.

## 3a. Telling free members

- **Announcement:** `--campaign 2026-12-holiday-sale` in `scripts/send-product-update.mts`, to every verified free account that has never held a subscription and didn't sign up through a campaign code. Tuesday, December 8, in the morning is the default: a week clear of the Black Friday last call. It fills its prices and deadline from the sale itself, and won't send unless the sale is on with at least two days left.
- **Last call:** `--campaign 2026-12-holiday-sale-last-call`, the morning of Thursday, December 31, to the announcement's recipients who still have no plan. It can't be sent on any other day.

The steps for both, preview first, are in the "Holiday sale" section of `docs/newsletters/SEND-RUNBOOK.md`.

The free daily levels email carries the sale too, with nothing to run: while the sale is on, the paragraph that usually pitches the paid plans becomes a holiday sale line with a link to `/pricing`, for subscribers the sale is for (`docs/daily-levels-email.md`, "During a sale").

The Receipts ads promote the sale from Monday, December 7 (`docs/receipts-ad-campaign.md`). Turn the sale on before they start.

## 4. Levers

| To… | Do |
|---|---|
| Open it at a set time instead of at the restart | Set `HOLIDAY_SALE_START_AT` (midnight in New York in December is `T05:00:00Z` on that date), restart, VERIFY |
| Extend it | Set `HOLIDAY_SALE_END_AT` later (the end of a day in New York in winter is `T04:59:59Z` on the next date), restart, VERIFY |
| End it early | Set `HOLIDAY_SALE_END_AT` to a past time, restart |
| Change the 40% | A code change (`SALES` in `core/sale.ts`) plus a new coupon (`COUPON_ID=...`). Ask for it; don't just make a different coupon, or checkout would charge a price the page doesn't show |

**Leave `STRIPE_COUPON_HOLIDAY_SALE` in `.env.local` after the sale.** The end date closes the offer. The coupon line is how a later plan switch recognizes a sale member, so a future public promo can't be stacked on top of their 40% off.

Only one sale is on at a time. If two sales' windows overlap, the holiday sale wins and VERIFY warns. Don't run the $10 monthly promo (`PROMO_END_AT`) at the same time either; VERIFY warns about that too.

## 5. How it did

Redemptions are on the coupon's page in Stripe (Products → Coupons → `ZGX_HOLIDAY_2026_40_OFF_12M`). Every sale subscription also carries `metadata.sale = holiday_2026`. (Black Friday's carry `black_friday = 1`.)

Checkouts started at the sale price, and how many of those accounts now have a subscription:

```bash
sqlite3 /var/lib/zerogex/auth.db "
SELECT COUNT(DISTINCT a.user_id) AS started,
       COUNT(DISTINCT CASE WHEN u.stripe_subscription_id IS NOT NULL THEN a.user_id END) AS subscribed
  FROM audit_events a JOIN users u ON u.id = a.user_id
 WHERE a.type = 'billing_checkout_started'
   AND a.message LIKE '% sale=holiday_2026:%';"
```

In the audit message, `sale=holiday_2026:chosen` means they clicked the sale button; `sale=holiday_2026:auto` means the checkout started somewhere other than the pricing page.

## 6. Worth knowing (none of this blocks the launch)

- **The cancel flow's save offers stack on top of the sale**, as they did on Black Friday and do on any discount.
- **Plan switches keep the sale for the rest of the first 12 months**, on the new plan too, because Stripe carries the coupon.
- **Someone mid-trial when the sale opens** can't buy the sale from the page, because they already have a subscription. If one asks, it's your call, by hand.

## 7. Decisions on record

- **40% for 12 months**, the Black Friday sale otherwise unchanged: Michael's call on December 5.
- **Final, with no money-back guarantee**: the Terms of 2026-12-03, after several Black Friday sale buyers refunded within the week.
- **First-time only**, matching Black Friday, the trial and the November code.
- **Business-card members keep their card rate.** The sale replaces any other discount at checkout, so without this rule a card holder could have paid 40% off instead of their 50%.
- **Opens at the restart and runs through December 31**, so it is on before the ads start on December 7 and covers the whole holiday season.
