# Saffa (saffav@googlemail.com): missed the Black Friday sale (2026-12-02)

American English, and each paragraph in the reply is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Wed Dec 2 at 4:22 AM, a reply to the free daily levels email ("SPY
gamma map for Tuesday · flip 734.08 · call wall 740.00"), the day after the sale
closed:

> Dear Team,
> unfortunately I missed the black friday offer . had some personal issues. is
> it possible to get the discount for the yearly plan?
>
> Thanks and best regards
> Saffa

> **Status:** `make diagnose-user EMAIL=saffav@googlemail.com` says "No user
> found". That lookup matches the exact address only, and Gmail delivers
> `googlemail.com`, `gmail.com`, dotted and `+tag` spellings to one inbox, so
> check those before creating the code (query below). He reached us through the
> levels email, so no account at all is the likely answer.
>
> **Checked Dec 2:** the Gmail-aware lookup below returned no rows, so he has
> no account under any spelling and the first-time code works for him. The
> reply goes as drafted, once `SAFFA50` exists in Stripe.

## The read

- **Yes, with a one-time promotion code on the sale's own coupon.** The coupon
  (`ZGX_BLACK_FRIDAY_2026_50_OFF_12M`, 50% off for 12 months) deliberately has
  no `redeem_by`, so it still works after the sale. Checkout shows Stripe's "Add
  promotion code" box whenever the server applies no discount of its own, which
  is the case for a new member who didn't arrive through a referral, partner or
  campaign link (`app/api/billing/checkout/route.ts`, `allow_promotion_codes`).
  No code change, no deploy, and the sale stays closed for everyone else.
- **Same deal he missed.** Annual plans have no trial, so the purchase carries
  the 7-day money-back guarantee like every sale purchase did. Basic annual
  comes to $99.50 for the first year, Pro annual $149.50.
- **The pricing page shows the regular price.** The discount appears only once
  he enters the code at checkout, so the reply says so.
- **Limits on the code:** first-time customers only, one redemption, and an
  expiry (Sunday, December 6, 11:59 PM ET) so it can't linger or travel.

## Account check

```bash
sqlite3 /var/lib/zerogex/auth.db "SELECT email, tier, created_at, email_verified_at IS NOT NULL AS verified, stripe_subscription_id IS NOT NULL AS has_plan, (paid_welcome_email_sent_at IS NOT NULL OR COALESCE(subscription_lapsed, 0) = 1) AS paid_before FROM users WHERE deleted_at IS NULL AND LOWER(SUBSTR(email, INSTR(email, '@') + 1)) IN ('gmail.com', 'googlemail.com') AND REPLACE(LOWER(SUBSTR(email, 1, INSTR(REPLACE(email, '+', '@'), '@') - 1)), '.', '') = 'saffav';"
```

- **No rows:** send the reply as drafted.
- **A row with `paid_before` 1:** he has paid before, and Stripe's first-time
  restriction would refuse the code at checkout. Say so before promising it.
- **A row with `paid_before` 0:** change step 1 of the reply to "Sign in at
  https://zerogex.io/login with that address" (the one the row shows).

## Create the code (Stripe, live mode)

Product catalog → Coupons → `ZGX_BLACK_FRIDAY_2026_50_OFF_12M` → Promotion
codes → New:

- Code: `SAFFA50`
- First-time order only: on
- Limit redemptions: 1
- Expiration: Sunday, December 6, 2026, 11:59 PM ET

## Draft reply

Same thread.

Hi Saffa,

Thanks for writing, and I'm sorry to hear about the personal issues. I hope things are better now.

Yes, I can still give you the Black Friday price. Use code SAFFA50 at checkout and your first year of an annual plan is 50% off: $99.50 for Basic (normally $199) or $149.50 for Pro (normally $299). The code works until Sunday, December 6.

1. Create your account at https://zerogex.io/register and confirm your email.
2. Go to https://zerogex.io/pricing, choose Annual, and pick your plan.
3. At checkout, click "Add promotion code" and enter SAFFA50.

The pricing page shows the regular price; the discount appears at checkout once you enter the code. Like every annual plan, it comes with our 7-day money-back guarantee.

If anything doesn't work, just reply here.

Best,
Michael
Founder, ZeroGEX
