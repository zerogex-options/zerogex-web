# Vinoth Kumar SK: where to see SPX 0DTE dealer gamma, and is it in Basic? (2026-12-05)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** A reply to the automatic win-back email, the variant with the
discount already on his account ("A lot has changed at ZeroGEX - and your
discount's ready", `renderWinbackEmail` in `frontend/core/mailer.ts`):

> Mike
> Do you have a tutorial where to see dealer gamma levels on SPX for 0DTE
> Last time when I took trial, I have no visibility on those aspects.
>
> Is this available in basic?
> Dealer Positioning, GEX Heatmap, GEX Strike Profile, Volatility, and every
> other Metrics page.

> **Status:** sent Sat Dec 5. Waiting on his reply; see "If he replies".

## The read

- **The line he pasted is the pricing page's Basic card**
  (`basicFeature3` in `frontend/app/pricing/Client.i18n.ts`). He's checking
  that it's true. It is: every page on it is Basic-gated in
  `frontend/core/auth.ts` (Dealer Positioning since June 1, 2026).
- **SPX 0DTE dealer gamma is one menu choice, on Basic pages:**
  - **Gamma Terminal** (`/chart`). The toolbar's Expiry menu has
    "0DTE · today's expiry". It narrows the Gamma Flip, Call Wall, Put Wall,
    Max Pain, the Key Levels strip and the ladders to today's expiration. The
    Pin Strike is always same-day (`help/platform/gamma-terminal.md`, "The
    Expiry filter"). The free preview has no Expiry menu and is SPY only.
  - **Dealer Positioning** (`/gamma-exposure`). The Expiration menu on "Gamma
    Exposure by Strike" narrows its bars, curve, walls and flip. The regime
    header above it stays whole-chain.
  - **GEX Heatmap.** Same menu, same pick (filtering since the Nov 18 fix).
- **The pick sticks.** All three read one shared selection
  (`useSharedExpirations`; the heatmap through `useChartExpirations`). It's
  also saved as the default for new tabs, and "0DTE" is stored as "whatever
  expires today", so it's still 0DTE tomorrow
  (`frontend/core/expirationPersistence.ts`). The draft names only the pages
  it walks through rather than promising every expiry menu on the site. The
  symbol is global and saved too (`frontend/core/symbolPersistence.ts`), so
  SPX carries over to Dealer Positioning. The help article's "kept per
  browser tab" undersells this; the draft goes by the code.
- **There's no tutorial to send.** No videos are published yet (the Help
  Center says Quick Start videos are coming). The closest thing is the Gamma
  Terminal guide's Expiry filter section. "0DTE Dealer Positioning Explained"
  covers how to read it, not where to click. So the draft gives the clicks.
- **"No visibility last time": most likely he didn't find the menu.** The
  per-date expiry filter has been on these charts since July 2026, and the
  rolling 0DTE pick since Aug 26, 2026. Both menus start on all expirations.
  The draft apologizes without saying whether it existed during his trial, so
  it's right whatever his dates are.
- **One 0DTE trap the draft heads off.** A same-day book is often negative at
  every strike, so the flip shows "No flip in selected expiries". To someone
  who already felt he had no visibility, that reads as broken.
- **He can see it before paying.** Session Replay is public and renders the
  0DTE view on the server (`frontend/app/replay/[symbol]/[date]/page.tsx`),
  so the link works signed out. It's the only free 0DTE view: the free levels
  pages use the whole chain.
- **The discount link has no deadline.** Checkout applies the win-back coupon
  while he's lapsed and has the win-back stamp, which that email set
  (`frontend/app/api/billing/checkout/route.ts`). The draft doesn't restate
  the amount. His email named it, and checkout shows it before he pays.
- **Left out on purpose.**
  - Billing terms. He's had his trial, so Basic monthly is billed at once,
    with no trial and no money-back guarantee (the comment above
    `moneyBackCovered` in the checkout route). Checkout shows the amount and
    "billed today" before he confirms. See "If he replies".
  - The My Dashboard "0DTE Intraday" preset. Quick-start presets only show on
    an empty board, and the terminal's pick already stays on 0DTE day to day.

## Verify first

- **Open the Replay link.** This session couldn't reach zerogex.io. It should
  open SPX on Fri Dec 4 with the strike profile on 0DTE. If it doesn't, change
  the date to another recent session. If none work, delete that paragraph.
  The other links are routes and an anchor the help articles already use.

## Draft

Reply in the same thread.

```
Hi Vinoth,

Yes, all of that is in Basic: Dealer Positioning, the GEX Heatmap, the GEX Strike Profile, Volatility and every other Metrics page, plus the live Gamma Terminal. The 0DTE view is included too.

There's no video tutorial yet, so here are the steps. I'm sorry it wasn't clear during your trial. The 0DTE choice sits in a menu that starts on all expirations, so it's easy to miss.

1. Open the Gamma Terminal: https://zerogex.io/chart
2. Click the symbol in the chart's title and choose SPX.
3. In the chart's toolbar, open the Expiry menu and choose "0DTE · today's expiry".

The Gamma Flip, Call Wall, Put Wall and Max Pain, on the chart and in the Key Levels strip at the top, then come from today's expiration only, and so does the strike-by-strike gamma beside the chart. The Pin Strike is always 0DTE. Your choice stays on 0DTE the next time you come back, including the next day.

For a bar chart by strike, open Dealer Positioning from the Metrics menu. SPX and the 0DTE choice carry over, so the "Gamma Exposure by Strike" chart shows today's expiration only: its bars, its walls and its flip. The GEX Heatmap follows the same choice. https://zerogex.io/gamma-exposure

One thing that can look like missing data: on 0DTE the Gamma Flip sometimes reads "No flip in selected expiries". That means every same-day strike is on the same side of zero, so there's no flip to draw. The walls still show, and switching back to "All expirations" brings back the full-chain flip.

The written guide is here: https://zerogex.io/help/platform/gamma-terminal#the-expiry-filter

If you'd like to see it before paying, Session Replay is free and shows past sessions on 0DTE. Here's SPX on Friday, Dec 4: https://zerogex.io/replay/SPX/2026-12-04?exp=0dte

And the discount from my last email is still on your account. This link applies it at checkout: https://zerogex.io/pricing?winback=1

Best,
Michael
Founder, ZeroGEX
```

## If he replies

- **He still can't see it, or a page asks him to upgrade.** He's probably
  signed in to a different account, like Yordan's second account that Sign in
  with Google made (`2026-11-17-yordan-spx-0dte-oi-heatmap.md`). Look for a
  second account. Two rows means two accounts:

  ```bash
  sudo sqlite3 -readonly -header /var/lib/zerogex/auth.db "SELECT email, tier, created_at, last_seen_at, first_payment_at, subscription_lapsed, winback_email_sent_at FROM users WHERE email LIKE '%vinoth%';"
  ```

  If it finds nothing, his address doesn't contain "vinoth". Copy it from his
  email and run
  `cd ~/zerogex-web && AUTH_DB_PATH=/var/lib/zerogex/auth.db make diagnose-user EMAIL=<his address>`
  instead.
- **He asks for another trial, or a way to try it first.** One trial per
  account, and he's had his. Replay is the free way to look. Basic monthly is
  billed at checkout with no guarantee. Quarterly and annual come with the
  7-day money-back guarantee, as long as he's never had a refund. Anything
  beyond that is your call.
- **He asks for 0DTE signals or Trade Bias.** "0DTE Position Imbalance" is an
  Advanced Signal, so it's Pro, and so is the Trade Bias page. Say so in one
  line; don't pitch.
- **He wants everything on one screen.** On My Dashboard, with an empty
  board, the "0DTE Intraday" quick-start preset lays out Today's Read, Key
  Levels, the Gamma Chart, gamma by strike, Trade Bias and options flow, all
  pinned to today's expiry. All of it is Basic.
- **He asks for a video.** None yet. Noted, no date.
