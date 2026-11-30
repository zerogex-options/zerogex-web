# M Asghari: level statistics like MenthorQ's, and GEX for SOXX or SMH (2026-11-28)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** From M Asghari (marc.asghari@gmail.com), Sat Nov 28, 7:15 PM ET,
replying to the automatic "Quick note from Michael at ZeroGEX" email:

> Thank you Michael, just a quick question, I have noticed MenthorQ offers some
> statistics, e.g., if the one day minimum is crossed the average move is these
> many points or to the next GEX level being XYZ, do you offer that? Is it
> possible to get the GEX for SOXX or SMH?

> **Status:** sent Mon Nov 30, as revised after the account check (they'd
> opened checkout three times for Basic annual at the sale price). They wrote
> back the same day with one more question, on alerts: see "Follow-up: alerts"
> at the end. That answer is unsent.

## The read

- **A partial yes and a no. Say both up front.**
- **Their second example, odds of reaching a level, we publish free.** Every
  morning before the open, the forecast commits SPX, SPY, QQQ, NDX, ES and NQ
  to a projected range for the day and to the odds that price reaches each
  wall and crosses the gamma flip. The 4:05 PM receipt grades both. No plan
  needed.
- **Their first example, the average move after a cross, we don't.** Nothing on
  the site publishes it. The nearest is the wall study: once price reaches a
  wall, how often it breaks within the hour. The draft quotes it the way the
  site does.
- **The match for MenthorQ's "1D Min" is the forecast range, not the Expected
  Range overlay.** MenthorQ's 1D Min and Max are implied-volatility bands for
  the session's expected low and high. Our overlay is also built from implied
  volatility, but it re-centers as price moves ("the range from here, not from the open"), so
  price can never "cross" it. The forecast range is fixed before the open, so
  the draft offers that one.
- **No Track Record numbers in the draft.** SPX's range has held 85 of 103
  sessions against an 80% target, but NDX and NQ have held 29 of 89, which the
  page itself calls too narrow (checked Sun Nov 29). Quoting SPX alone would
  pick the flattering number, so the draft links the page and lets the record
  speak.
- **SOXX and SMH: no, and no date.** The public coverage page names the rest
  of the Mag 7 as next, so the draft doesn't hint that chips are close. NVDA is
  the one chip stock we cover, and it has a free page. This is the first SOXX
  or SMH request on file; this note is the record of it.
- **They've tried to buy three times.** `make diagnose-user` (Mon Nov 30)
  shows three checkouts for Basic annual at the Black Friday price, none
  finished, no card attached: 3:17 and 4:13 PM ET Saturday, then 7:13 PM, two
  minutes before they sent these questions. So the questions are likely what
  stands between them and paying. Sunday's automatic recovery email ("Pick up
  where you left off at ZeroGEX") already told them we noticed, so the draft
  can name the plan.
- **The sale fits.** They've never held a subscription
  (`hasHeldSubscriptionBefore: no`). Basic annual is $99.50 for the first
  year, then $199 (live pricing page). One line at the end. If you send after
  Tuesday, December 1, delete it.
- **Name.** The display name is just "M Asghari". "Marc" comes from the
  address. If you're unsure, open with "Hi,".

## Verified

1. **The forecast and what it grades.** `frontend/app/forecast/page.tsx`: "we
   commit … to a projected range, an expected-volatility call, and the key
   gamma levels with touch odds", graded "at 4:05 PM". The receipt's "About
   this forecast" text: the range is "anchored on the open spot and bounded by
   the GEX call/put walls", graded on coverage, and "Key levels carry the
   reflection-principle odds that price reaches each wall and crosses the gamma
   flip today", graded by Brier score. The volatility call is "informational,
   not graded", so the draft doesn't mention it.
2. **Live example, checked Sun Nov 29.** The SPX receipt for Wed Nov 25
   (https://zerogex.io/forecast/SPX/2026-11-25) was committed at 8:30 AM ET.
   Range $6,905.66 to $7,272.74, actual $6,970.09 to $7,199.34, so it held.
   Put wall $7,000 at 45%, reached. Call wall $7,400 at 1%, not reached. No
   flip row that day: the ladder draws one only when the flip resolved that
   morning (`LevelsLadder` in `frontend/app/forecast/[symbol]/[date]/page.tsx`).
3. **Forecast symbols and access.** `MODELED_SYMBOLS` in
   `frontend/core/symbols.ts` is the six index products; NVDA and MSFT are left
   out. The Receipts pages are public (`content/help/platform/tiers-and-access.md`),
   and `/forecast` opened signed out.
4. **Wall study.** `content/articles/how-often-do-gamma-walls-break.md`: 737
   tests, late June to early September 2026. Break within 60 minutes: SPY
   31.1%, SPX 30.7%, QQQ 50.1%, NDX 46.8%, and "S&P walls held about two times
   in three within the hour. Nasdaq walls were close to a coin flip." The
   15-, 30- and 45-minute rates are in its table.
5. **No average-move-after-a-cross figure anywhere.** The only "Avg move" in
   the app is the Pro Signal Score panel's Calibrated Edge
   (`frontend/components/SignalScorePanel.tsx`), which is for past setups like
   the current composite signal, not for a level being crossed.
6. **The overlay re-centers.** `content/help/platform/gamma-terminal.md`,
   Expected Range: "It re-centers as price moves, so it describes the range
   from here, not from the open."
7. **MenthorQ's 1D Min.** MenthorQ's own guide describes it as the lower bound
   of its 1-Day Expected Move, derived from implied volatility:
   https://menthorq.com/guide/understanding-the-1d-min-in-trading/
8. **Coverage.** `frontend/core/symbols.ts`: SPY, QQQ, SPX, NDX, ES, NQ, NVDA,
   MSFT. `content/help/platform/data-coverage.md` lists AAPL, AMZN, GOOGL, META
   and TSLA as next. Neither SOXX nor SMH appears anywhere in the repo.
9. **NVDA page.** https://zerogex.io/nvda-gamma-levels is free and "Delayed ~15
   minutes" (checked Sun Nov 29).
10. **The sale.** Live pricing page, Sun Nov 29: "For new members who pay today
    · Ends Tuesday, December 1". Basic annual is $99.50 for the first year,
    then $199. It closes at 11:59 PM ET on Dec 1
    (`docs/black-friday-2026-runbook.md`).
11. **The account, Mon Nov 30** (`make diagnose-user`): tier `public`, no
    subscription, no card, nothing ever paid. Three `billing_checkout_started`
    rows, each `tier=basic cadence=annual blackFriday=chosen`. The "Quick
    note" went out Sat 6:32 PM ET, and the plain checkout-recovery email Sun
    6:48 PM ET (`sendCheckoutRecoveryEmail` in `frontend/core/mailer.ts`).
12. **Why they got the "Quick note" after opening checkout.** The Makefile
    help and `docs/automated-emails-audit.md` say it goes to signups who
    "never opened checkout", but its query only checks for no subscription
    (the `SELECT` in `frontend/scripts/send-verified-never-paid.mts`). Not
    for this reply; a separate fix.

## Check first (done Mon Nov 30)

`stripe_subscription_id` was empty, so the sale paragraph stays. If you send
after Monday, re-run it. Read-only:

```bash
sudo sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT email, tier, created_at, email_verified_at, stripe_subscription_id, subscription_status FROM users WHERE lower(email) = 'marc.asghari@gmail.com';"
```

If `stripe_subscription_id` has a value by then, they've bought or started a
trial on their own: delete the last paragraph.

## Draft

**Subject:** Re: Quick note from Michael at ZeroGEX

```
Hi Marc,

Thanks for the questions.

On the statistics, partly. Every morning before the open, for SPX, SPY, QQQ, NDX, ES and NQ, we publish a projected range for the day, which is the closest thing we have to a one-day minimum and maximum. Alongside it go the odds that price reaches the call wall, reaches the put wall and crosses the gamma flip before the close. After the close we grade both against what actually happened and publish the result, misses included. It's free, with no plan needed, and every past day's grade is there too: https://zerogex.io/forecast

What we don't publish is the average move after a level is crossed. The nearest we have is our study of how often call and put walls break once price reaches them. Across 737 tests over ten weeks this summer, S&P walls (SPX and SPY) held about two times in three within the hour, while Nasdaq walls (QQQ and NDX) were closer to a coin flip. The study also has the odds at 15, 30 and 45 minutes: https://zerogex.io/education/how-often-do-gamma-walls-break

On SOXX and SMH: not today, sorry. ZeroGEX covers SPX, SPY, QQQ, NDX, the ES and NQ futures, and two stocks, NVDA and MSFT. I can't give you a date for SOXX or SMH, but I've noted the request, and if I add either one, I'll email you myself. The one chip stock we cover is NVDA. Its levels are live on any plan, and free here with about a 15-minute delay: https://zerogex.io/nvda-gamma-levels

If Basic annual is still the plan you're considering, it's $99.50 for your first year in our Black Friday sale (then $199 a year), through Tuesday, December 1. The 7-day money-back guarantee covers it, so if ZeroGEX isn't the right fit, you can get a full refund from your Account page within 7 days of paying: https://zerogex.io/pricing

Best,
Michael
Founder, ZeroGEX
```

## If they reply

- **They ask how the odds are worked out.** A reflection-principle model: the
  chance price reaches each line during the session, given the day's expected
  move. They're graded by Brier score (0 is perfect, 0.25 is a coin flip).
  Each receipt's "About this forecast" section explains it.
- **They ask why a day has no gamma flip odds.** The flip was unresolved that
  morning. When the chain doesn't support a confident crossing, we leave it
  blank, so only the walls get odds.
- **They ask about the Nasdaq misses on the Track Record.** The NDX and NQ
  range has held 29 of 89 sessions, short of its target, and the page says the
  band is too narrow. Say so plainly, with no fix date.
- **They want to measure their own rule.** Pro's Backtesting (beta) builds
  rules on distance to the walls or the flip, on SPX, SPY, QQQ and NDX, with
  results split by gamma regime. It prices option trades, so it reports P&L,
  not an average move in points. Say that before they pay:
  https://zerogex.io/help/platform/backtesting
- **They ask for an average move of any kind.** Pro's Signal Score full panel,
  a My Dashboard widget, shows the hit rate and average move of past setups
  like the current composite reading. It's about the signal, not a level
  being crossed, so don't present it as the statistic they asked for.
- **They ask for odds or a forecast on NVDA.** Not on stocks yet: the forecast
  and signal models run on the six index products only. NVDA has its levels,
  flow and option chain.
- **They compare our levels with MenthorQ's.** Call Wall is their Call
  Resistance, Put Wall their Put Support, Gamma Flip their HVL:
  https://zerogex.io/education/zerogex-vs-menthorq
- **They start the trial, then ask for the sale price.** The page won't sell it
  mid-trial. It's your call, by hand (runbook section 6).
- **They say checkout gave them trouble.** None of the three sessions took a
  card. Look up the `cs_live_…` ids from `make diagnose-user` in the Stripe
  Dashboard before you reply.

## Follow-up: alerts (Mon Nov 30)

Same thread, after the reply above went out:

> This is great, and helpful - thanks!
> One last question, can I set up alerts if a level is hit to receive a
> notification?
> Thanks again!
> Marc

They signed "Marc", so the name is confirmed.

### The read

- **Yes, for the call and put walls, and it comes with Basic.** Wall alerts
  (launched in October) fire when price hits a wall, breaks it or bounces off
  it, in the app, by email or in their own Discord or Slack channel. Lead with
  the yes.
- **Say plainly what isn't covered.** No alert on the gamma flip or on a price
  they pick, and text messages show as "Coming soon" with no date.
- **Point to the phone.** "Receive a notification" probably means away from
  the screen. Desktop notifications only show while ZeroGEX is open in a
  browser tab, so the draft names email and Discord or Slack for the phone.
- **Tie it to the study they liked.** Hit alerts carry the symbol's 60-minute
  break rate where the sample is large enough, the same measure as the wall
  study.
- **NVDA only if you confirm it.** The alerts page's upgrade text and its
  fallback list say SPY, QQQ, SPX and NDX. A code comment says NVDA was
  switched on later on the server (the deep-link block in
  `frontend/app/account/alerts/WallAlertsClient.tsx`), but the real list lives
  in zerogex-oa (`src/alerts/config.py`), which this session couldn't open.
  The check below settles it, and for a chip trader it's worth a line.
- **One line on the sale's end.** "One last question" means they're close to
  deciding, and the sale price ends Tuesday at 11:59 PM ET. It's a fact, not
  pressure. Delete it if they've subscribed or you send after Dec 1.
- **Left out:** the Pro API stream for alerts (they aren't building a
  program), the noise-filter profiles by name, and the daily cap.

### Verified

1. **What fires.** `frontend/core/wallAlerts.ts`: `WallEventKind` is `hit`,
   `break` or `hold`, on a call or put wall ("Wall hit", "Wall broke", "Wall
   held", with "Bounced to {price}" on a held put wall).
2. **Basic.** `frontend/core/basicWall.ts`: "wall alerts, which come with every
   paid plan". The alerts page's upgrade card: "Wall alerts are part of
   Basic".
3. **Symbols.** `frontend/app/account/alerts/WallAlertsClient.i18n.ts`:
   "SPY, QQQ, SPX and NDX", and "Trading ES or NQ? Set the alert on SPX or
   NDX — futures walls are implied from the index options." The live list
   comes from the server (`config.data.symbols`).
4. **Channels.** `WALL_CHANNELS`: in-app, email, webhook (shown as "Discord or
   Slack") and SMS (shown as "Coming soon"). Desktop notifications show "when
   an alert arrives while ZeroGEX is open in another tab".
5. **Hours.** "Alerts run during the regular session, 9:30 AM–4:00 PM ET",
   every trading day until paused or deleted, or for one session with "Today
   only".
6. **Quiet by design.** One alert per approach, breaks confirmed on
   consecutive 1-minute closes, and a minimum-strength setting
   (`docs/newsletters/2026-10-wall-alerts.txt` and the page copy).
7. **The history line.** `frontend/core/wallAlerts.ts`: "History: {symbol}
   {side} walls broke within {horizon} min of a test {pct} of the time.",
   added to hit alerts when the odds are present.
8. **Walls only.** A rule is a symbol and a side (call, put or both). There's
   no rule type for the gamma flip or a custom price.

### Check first (optional, 10 seconds)

Signed in, open https://zerogex.io/account/alerts, start a new alert and open
the symbol menu. If NVDA is listed, change "Alerts work on SPX, SPY, QQQ and
NDX" to "Alerts work on SPX, SPY, QQQ, NDX and NVDA".

If they might have subscribed since your last reply, re-run the account check
above. If `stripe_subscription_id` has a value, delete the last paragraph
before the sign-off.

### Draft

**Subject:** Re: Quick note from Michael at ZeroGEX

```
Hi Marc,

Glad it helped!

Yes, for the call and put walls. Pick a symbol and a wall, and ZeroGEX alerts you when price hits it, breaks through it or bounces off it. Alerts work on SPX, SPY, QQQ and NDX. For ES or NQ, you set them on SPX or NDX, since the futures levels come from the index options.

They're built to stay quiet: price chopping around a wall is one alert, not dozens, and you can set a minimum wall strength so small walls never ping you. Where we have enough history, a hit alert also tells you how often that symbol's walls have broken within the hour of a test, the same measure as the wall study I sent you.

You can get them in the app, by email, or in your own Discord or Slack channel. Email, Discord and Slack can all reach your phone, and there are desktop notifications while ZeroGEX is open in your browser. Alerts run during the regular session, 9:30 AM to 4:00 PM Eastern, and come with Basic. You set them up here: https://zerogex.io/account/alerts

They don't cover the gamma flip or a price you pick, and text messages are coming but don't have a date yet.

Just so you don't miss it: the Black Friday price ends Tuesday, December 1, at 11:59 PM Eastern.

Best,
Michael
Founder, ZeroGEX
```

### If they reply

- **They subscribe and ask how to set one up.** Account → Wall alerts, or the
  bell on a wall card on the Main Dashboard, which opens the editor
  prefilled. Balanced is the recommended starting point.
- **Alerts feel too frequent or too rare.** Responsive warns earliest,
  Conservative sends the fewest; the strength setting cuts small walls.
- **They want alerts on the flip, their own price, or SOXX/SMH.** Not built,
  no date. Note the request here.
