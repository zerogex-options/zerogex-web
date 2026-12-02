# James D: "$150 for just December, then $300 in January?" (2026-12-02)

American English, and each paragraph in the reply is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Wed Dec 2, 9:03 AM, from James D (whatcanidoforya@gmail.com),
replying to the automatic win-back email `A lot has changed at ZeroGEX - and
your discount's ready`, sent Mon Nov 30 at 2:05 PM:

> I would love to take advantage but I can't pay $150 for just December than
> another $300 in January. In the cart it shows this double payout schedule. If
> you can give me a year from now I will pay for the pro $300 today one time for
> a year. Let me know I would love to use it now instead of waiting until
> January. Thank you for your time.

> **Status:** drafted Wed Dec 2, not sent yet.

## The read

- **He misread the cart: the $149.50 buys the whole year.** His numbers are
  Pro annual with the win-back coupon (half of $299 is $149.50). A returning
  member's checkout has no trial and no billing anchor
  (`app/api/billing/checkout/route.ts`), so the year starts the moment he pays
  and runs to the same date in 2027. Nothing is charged in January. The $299
  he saw is the renewal price for the year after. That he took it for a January
  charge is my reading of his words; I can't see his screen.
- **So he's offering to pay twice what his link already charges.** The reply
  says so and sends him back to the same link. Nothing to set up: the coupon
  doesn't expire, and checkout attaches it while his account is lapsed and
  stamped (`winbackEligible`). His cart showing $149.50 proves both.
- **It also answers the question the Ogre note left open**
  (`2026-11-25-ogre-30-day-trial-or-black-friday.md`): the Pro annual win-back
  coupon is 50% too, not just the Basic monthly one.
- **The renewal is the regular $299.** Only the first yearly invoice is
  discounted, whether the coupon is `once` (the setting `.env.example`
  documents) or 12 months like `B6vo4Qlk`, the same as the Black Friday coupon.
  The renewal reminder emails him 30 days ahead with the exact amount
  (`core/renewalReminder.ts`).
- **The money-back guarantee is left out on purpose.** Pro annual carries it
  for a returning member unless he's had a refund before, and the checkout page
  says so when it applies. He asked about the schedule, not refunds.
- **Not suggested: buying, then turning renewal off right away** to make it
  "one time". Canceling a just-paid annual plan sends the "Sorry to see you go"
  email that made michasbausrl think they still owed money
  (`2026-11-09-michasbausrl-yellow-button-annual.md`). The reminder a month
  before renewal is the better moment for that choice.

## Reply

Same thread. Your Gmail signature goes under the sign-off.

Hi James,

You don't need to pay $300. The $149.50 in your cart is the discount from my email, and it pays for a full year of Pro, not just December.

Your year starts the day you pay. If you check out today, you're covered through December 2, 2027, and nothing is charged in January.

The $299 in the cart is the regular price for the year after that. It isn't charged until your year is up, and only if you keep Pro going. You'll get a reminder email about a month before, and you can cancel any time from your Account page.

To sign up, use the same link as before and pick Pro with Annual billing: https://zerogex.io/pricing?winback=1. Your Pro access starts as soon as you pay.

Thanks for checking with me first.

Best,
Michael

## After he pays

Nothing to do if his payment in Stripe reads $149.50. If it reads $299, he
reached checkout without the link and the coupon didn't attach. Refund $149.50
of that payment in the Stripe Dashboard with the reason **Other**. A partial
refund never counts as his one refund (`docs/refund-requests.md`). That's the
whole fix: on a yearly plan only the first payment was ever discounted.
