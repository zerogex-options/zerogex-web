# Martin Hoppe: Black Friday Basic, wants Pro for the $50 difference (2026-12-01)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound, Tue Dec 1, 9:38 AM.** Martin Hoppe (gruende-zoepfe-90@icloud.com,
probably an iCloud "Hide My Email" address, in Germany), "Quick Upgrade Request – Basic
to Pro", replying to your email of Mon Nov 30 at 11:26 PM his time (5:26 PM
ET):

> I signed up for the Basic subscription less than 24 hours ago, taking
> advantage of your special offer. I've now realized that I'd actually prefer
> the Pro plan, which was just $50 more. Would you be willing to make a
> one-time exception and let me upgrade to Pro today by simply paying the
> additional $50?

> **Status:** resolved Tue Dec 1. Switched to Pro at 15:03 UTC (proration
> off, so no charge at the switch), $50 one-off invoice sent and paid, reply
> sent. His thanks came in at 10:28 AM; the optional answer is under
> "Follow-up" at the end. Nothing left to do.

## His account (`make diagnose-user`, Dec 1)

| | |
|---|---|
| User id | `user_a0abf966aff6fb72ab4fdd09` |
| Signed up | Mon Nov 30, 18:44 UTC. Checkout at 22:24 UTC, `blackFriday=chosen`, Basic annual |
| Paid | $99.50 on Nov 30 at 22:26 UTC (`in_1Uhd1U4AOiqteMYYB6TQIndq`). No tax on top |
| Now | Basic annual, `price_1TdDBn4AOiqteMYYRiguBydb` ($199/yr), active, not canceling, `ZGX_BLACK_FRIDAY_2026_50_OFF_12M` on |
| Renews | Nov 30, 2027 at 22:26 UTC (5:26 PM ET, 11:26 PM in Germany). Upcoming invoice $199.00, so the coupon is gone by then |
| Card | Mastercard ending 5395, the subscription's default |
| Stripe | `cus_Vj5Ak71kW5ExZx`, `sub_1Uhd1U4AOiqteMYYuYCSnxQx` |
| Refund used | no |

The two annual price ids start the same (`price_1TdDB...`). Pro ends in
`XfMVVOdU`, Basic in `RiguBydb`.

## The read

- **He's on Basic annual at the Black Friday price.** $50 is the gap only on
  annual: $99.50 for Basic, $149.50 for Pro. Monthly is $10 apart and
  quarterly $20 (`docs/black-friday-2026-runbook.md`, section 1). The check
  below confirms it.
- **It isn't an exception.** The sale coupon stays on a subscription through
  any plan change: the webhook treats it as exclusive and never strips it
  (`planSwitchDiscounts`, `frontend/core/switchDiscounts.ts`; runbook section
  6), and it applies to both products. So Pro annual costs him $149.50 for his
  first year, the same as if he'd picked it at checkout. The difference is
  just under $50 (about $49.90, because he's had a day of Basic).
- **Why he thinks he needs one:** now that he has a plan, the pricing page
  shows him regular prices, so Pro annual reads $299 (`saleEligible` in
  `frontend/app/pricing/Client.tsx`).
- **Do it yourself in Stripe rather than point him at "Switch to Pro".** For a
  paying member that button opens the Stripe portal (`decidePlanSwitch`
  returns `portal`, `frontend/core/planSwitch.ts`). The portal shows Pro at
  $299 and, per the help page, puts the difference on his *next* invoice. On
  an annual plan that's the Nov 30, 2027 renewal, after the half-off has run
  out, and I can't tell from the code whether Stripe would still take half off
  a difference billed then. Charging it today is what he asked for and leaves
  nothing to chance.
- **No rush from the sale ending tonight.** The end date only closes checkout.
  The coupon is already on his subscription, so this works the same tomorrow.
- **The Pro price you pick must be the one in `.env.local`.** The webhook sets
  his tier from the price. A Pro price it doesn't recognize would drop him to
  public on the next event (`docs/pricing-october-2026-runbook.md`, "Never
  blank a `STRIPE_PRICE_*` value").
- **The money-back guarantee still covers him**, through 7 days after the Nov
  30 payment, and it covers this upgrade charge too: the Account page refund
  pays back every payment on the subscription (`frontend/core/moneyBackGuarantee.ts`,
  "WHAT IS REFUNDED"). Nothing to do. The draft doesn't raise it.
- **Renewal:** Nov 30, 2027 at Pro's regular $299. The coupon covers 12
  months. The annual renewal reminder emails him 30 days ahead. The draft says
  so, so it's no surprise.

## Check first

On the server, in `~/zerogex-web`:

```bash
make diagnose-user EMAIL=gruende-zoepfe-90@icloud.com
```

Go ahead only if it shows:

- `Tier`: `basic`
- Under "Stripe subscription": `Status` `active`, `Item 0 price` ending in
  `$199.00 / year`, `Cancel at period end` `no`, and `Discounts` listing
  `ZGX_BLACK_FRIDAY_2026_50_OFF_12M`
- Under "Stripe invoices": `$99.50  status=paid`

If the paid amount is higher than $99.50, tax is being added, and the upgrade
will carry tax too: put the amount Stripe charges in the draft in place of
"just under $50". If it finds no account, he signed up with a different
address; ask him which. If he's on monthly or quarterly, the $50 doesn't fit;
don't send this as written.

The renewal date in the draft comes from `Current period end`.

## Switch him in Stripe

1. Get the Pro annual price id the site uses:

   ```bash
   grep '^STRIPE_PRICE_PRO_ANNUAL=' frontend/.env.local
   ```

   For him: `price_1TdDBo4AOiqteMYYXfMVVOdU`.

2. Stripe Dashboard: open his subscription
   (https://dashboard.stripe.com/subscriptions/sub_1Uhd1U4AOiqteMYYuYCSnxQx),
   then **Actions → Update subscription**.
3. Replace the Basic product with Pro, on the $299/year price whose id matches
   step 1 (it ends in `XfMVVOdU`). Leave the Black Friday coupon on, and don't
   reset the billing cycle.
4. Keep proration on, and pick the option that **invoices it now**, not on the
   next invoice.
5. Before confirming, read the preview. It should charge **just under $50
   today**: a credit for unused Basic time, a charge for the rest of the year
   on Pro, and 50% off. About $100 means the coupon isn't applying. $0 today
   means the difference is going on next year's bill. Either way, stop.
6. Confirm.

Then check:

```bash
make diagnose-user EMAIL=gruende-zoepfe-90@icloud.com
```

- `Tier`: `pro` (give the webhook a few seconds)
- `Item 0 price`: the id from step 1, `$299.00 / year`
- `Discounts`: still `ZGX_BLACK_FRIDAY_2026_50_OFF_12M`
- `Upcoming invoice`: `$299.00`, next year's renewal. More than that means
  the difference went onto next year's bill instead of being charged today
- A new invoice at the top of "Stripe invoices", just under $50,
  `status=paid`

`Metadata` will still say `tier=basic`. Leave it: nothing reads it, and the
tier comes from the price (see the header of
`frontend/scripts/upgrade-at-current-price.mts`).

If that invoice isn't paid (declined, or his bank wants to approve it), don't
send the draft. Come back to me with the output.

## What the switch did (Dec 1)

The re-check after the switch: `Tier` `pro`, `Item 0 price`
`price_1TdDBo4AOiqteMYYXfMVVOdU — $299.00 / year`, coupon still on, period end
unchanged, `Upcoming invoice` `$299.00`. All right, except there was **no new
invoice**: the script lists every invoice on the customer, and the only one is
the Nov 30 $99.50. With the upcoming invoice at exactly $299.00, the
difference wasn't put on next year's bill either. So the switch ran with
proration off: Pro for the rest of the first year, with the difference never
billed.

## Collect the $50

A one-off invoice for the $50, which he pays from Stripe's email. $50, not the
$49.90 proration: it's the exact gap between $99.50 and $149.50, and what he
offered.

1. Stripe Dashboard: his customer
   (https://dashboard.stripe.com/customers/cus_Vj5Ak71kW5ExZx) → **Create
   invoice**.
2. Add one item: "ZeroGEX Pro upgrade, rest of first year", $50.00 USD,
   quantity 1.
3. Payment collection: **Request payment**, so Stripe emails him the invoice
   with a pay link. Not autocharge: his card is the subscription's default
   but not the customer's (`Customer default PM` `not set`), so an autocharge
   may find no card to use, and a pay link lets his bank approve the payment
   if it wants to.
4. Send it. The total should read $50.00.

Then send the draft. Once he pays, the invoice reads Paid in Stripe, and
`make diagnose-user` lists `$50.00  status=paid` under "Stripe invoices". No
`stripe_invoice_paid` audit row is written for it; that row is only for
invoices on a subscription.

Why this is safe with the webhook: it ignores the invoice except for partner
commission (he has no partner) and decline bookkeeping. Orphan recovery
skips manual invoices (`SUBSCRIPTION_BILLING_REASONS`,
`frontend/core/orphanPayment.ts`), and the first-payment stamp and
renew-on-new-card steps skip invoices with no subscription. If his card is
declined on Stripe's page, the site also sends its usual payment-failed
email with a pay link. Harmless.

**If he takes the money-back refund** (open until Dec 7, 22:26 UTC): the
Account page refund covers only the invoices on his subscription, so it
returns the $99.50 and not this $50. Refund the $50 by hand in Stripe too.

## Draft reply

Reply in the same thread.

Hi Martin,

Done: you're on Pro now.

You didn't need an exception, either. Your Black Friday half-off stays with your subscription when you change plans, so you get Pro at the sale price too.

For the difference, Stripe has emailed you a separate invoice for $50. Once it's paid, your first year of Pro comes to $149.50, the same as if you had picked Pro at the start.

Pro is already active on your account. If you have ZeroGEX open, refresh the page.

Your plan renews on November 30, 2027, at Pro's regular price of $299 a year. About 30 days before that, you'll get an email with the date and amount.

Thanks for upgrading, and enjoy Pro.

Best,
Michael

## Worth knowing (can wait)

Any other Black Friday annual member who moves to Pro on their own goes
through the portal, which bills the difference at renewal a year out, after
the coupon has ended. Whether Stripe still halves it then, and whether it's
collected at all if they cancel first, is worth one look in Stripe the first
time it happens. Nothing to do now.

## Follow-up: his thanks (Dec 1, 10:28 AM)

After paying the invoice, he wrote back in the same thread ("Re: Thank you
for subscribing to ZeroGEX!", the paid welcome email):

> Wow, I'm truly impressed! Thank you so much for your extreme fast response
> and for making it possible to upgrade to Pro for just $50. I really
> appreciate how easy and straightforward you made the whole process. And my
> Pro account was activated immediately, too! A huge thank you from Germany!

- **Nothing in it needs an answer.** It closes the thread.
- **No ask to quote him.** His praise is about the upgrade, not the product,
  and he has had Pro for an hour. If he writes again once he's used it, that
  is the time.
- **Founder-run, yes, in one sentence; "new", no.** Founder-run explains the
  fast answer he praised and turns into an invitation for feedback. The paid
  welcome he's replying to already told him ZeroGEX is early ("your support
  this early", "still growing quickly") and was signed "Founder". For someone
  who just paid for a year of trading data, with the refund window open until
  Dec 7, "new" reads as risk, not charm.
- **NQ** is the market he picked in the Basic welcome on Nov 30
  (`basic_welcome_seen ... market=NQ`).

### Optional reply

Same thread. Skip it if you'd rather let the thread end on his thanks.

Hi Martin,

Thank you, that's very kind of you. I'm glad it went smoothly, and welcome to Pro.

Quick answers are one of the perks of ZeroGEX being founder-run: the person who reads your email is the one who builds the platform. So if there's anything you'd like to see for NQ, or anything that could work better, just reply here.

Best,
Michael
