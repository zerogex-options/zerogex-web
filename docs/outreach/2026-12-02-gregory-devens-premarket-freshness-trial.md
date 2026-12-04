# Gregory Devens: why were ES and NQ still on yesterday's close at 8:25? (2026-12-02)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Wed Dec 2, 8:35, from Gregory Devens (display name
"devensgregory") to support@. Not the Gregory Ian of
`2026-11-18-gregory-tradingview-without-website.md`. He started a trial today.
At about 8:25 AM ET the Basic Signals and the GEX summary for ES and NQ still
showed the 2026-12-01 20:59 UTC snapshot (his example: ES flip 7,426.5, call
wall 7,511, put wall 7,411). Three questions: do ES / NQ / SPX / NDX update
pre-market or only from 9:30, how often and with what delay, and is the trial
live or end-of-day.

> **Status:** ready to send (revised Fri Dec 4). Reply in the same thread.

**Update, Fri Dec 4.** Michael pasted the same email again. That screenshot
shows it arriving at 10:04 AM, while this note logged 8:35, so Gregory may
have written twice. Nothing here records the reply going out. Every claim
below was re-checked against `release` on Dec 4; none of the files it rests
on has changed since Wednesday. Three edits to the draft: an apology for the
wait, "8:25 on Wednesday", and the free pages are now described as delayed for
everyone. The old wording said they were "the ones you'd see signed out",
which is wrong: they're delayed when signed in too (point 7 below), and a
trial user who compares timestamps would read their delay as his trial's.

## The read

- **Nothing is broken.** 20:59 UTC on Dec 1 is 3:59 PM ET (EST since Nov 1),
  the last minute bar of Tuesday's session. SPX, NDX, ES and NQ levels and
  signals hold from the close until the 9:30 open, by design.
- **He's a careful trial user reading timestamps, so give him the mechanism and
  the numbers.** He'll watch it update today; the reply tells him what to
  expect so he can check it himself.
- **The reply says "we compute from the regular session", not "index options
  don't trade pre-market".** SPX options do trade overnight on Cboe (Global
  Trading Hours), and a trader who reads UTC timestamps may know that. What's
  true for us is that we price the book from the regular session and the cash
  index only prints from 9:30.
- **The trial is the full Basic plan, live.** No end-of-day version exists.
  One sentence on Pro so he doesn't wonder whether paying more buys speed. No
  pitch beyond that.

## Verified

1. **Levels for SPX / NDX, and ES / NQ drawn from them, aren't recomputed
   until 9:30.** `frontend/content/help/platform/data-coverage.md`, "Market
   hours" and "Pre-market and after-hours". Code: zerogex-oa
   `src/api/freshness.py`, `cash_index_session_open`: "nothing derived from
   one (its quote, the analytics computed from its chain and its level, the
   signals scored on its bars) can produce a new observation outside that
   window", and ES / NQ "cannot move before the index does".
2. **ES / NQ signals are the SPX / NDX signals on the futures axis.**
   zerogex-oa `src/api/futures_middleware.py`: a request for ES runs the SPX
   handler and projects the price fields; `/api/signals/` is on the projected
   list. The signal engine runs 24x5 (`is_engine_run_window` in
   `src/market_calendar.py`) but stamps its rows from the index's latest
   price row (`_fetch_market_context` in `src/signals/unified_signal_engine.py`),
   and SPX / NDX print nothing before 9:30, so the timestamp holds at the close.
3. **First fresh levels at about 9:31.** The 9:30 bar arrives stamped 09:31
   (zerogex-oa `src/analytics/main_engine.py`, comment near line 991).
4. **Cadence.** Levels and signal scores about once a minute
   (`ANALYTICS_INTERVAL=60`, zerogex-oa `src/config.py`), price about every
   second, pages poll every few seconds, 5 s on signal pages
   (`data-coverage.md`, "Refresh cadence by surface"). Open interest once a
   day, entering at 9:30 (same page).
5. **Expired options are removed from the pre-open levels.** `data-coverage.md`,
   "Options that expire at the close". So his 8:25 numbers can differ a little
   from what the page showed at 3:59 PM yesterday.
6. **Trial = full Basic, live.** The Stripe webhook treats `trialing` the same
   as `active` when granting the tier (`ACTIVE_STATUSES`,
   `frontend/app/api/webhooks/stripe/route.ts:131`). The trial is Basic monthly
   only (`help/platform/tiers-and-access.md`, "When you're on a trial"). Same
   speed on Basic and Pro; Pro's extras are in the same page, "Pro tier". Only
   the free public pages are delayed (~15 min).
7. **The free gamma-levels pages are delayed signed in too.** They're server
   pages built only from delayed reads (`frontend/core/freeDelay.ts`; header
   comment in `frontend/app/spx-gamma-levels/gammaLevels.tsx`, which the ES
   and NQ pages share), so they can't vary by visitor. Paid visitors get a
   "Live dashboard" pitch there instead (`LiveReadConversion.tsx`). The live
   ES / NQ numbers are in the app: the dashboard, and GEX Summary
   (`/greeks-gex`, Basic).

## Before sending

If it's past 9:35 ET when you send, open ES on the dashboard and check the
timestamp is today's. The reply tells him it updates from the open, so it
should be true today.

## Draft

**Subject:** Re: (his subject line, same thread)

Hi Gregory,

Sorry for the slow reply, and thanks for the exact example. What you saw at 8:25 on Wednesday is how it's meant to work. Your questions, in order:

1. SPX, NDX, ES and NQ levels and signals start updating at the 9:30 ET cash open, not in the pre-market. We build them from the regular-session SPX and NDX options market, and the cash indexes themselves only print from 9:30. ES and NQ are drawn from those same SPX and NDX books, converted to futures prices, so they move when the indexes do. Before the open you're looking at the book as it stood at the previous 4:00 PM ET close, less the options that expired at it. Your 20:59 UTC timestamp is 3:59 PM ET, the last minute of Tuesday's session. The ES and NQ prices on the charts are live from the CME through the night, so in the pre-market you're watching live futures trade against yesterday's closing levels. The first fresh levels of the day arrive at about 9:31.

2. From the open to the 4:00 PM close, the gamma flip, the walls, the GEX summary and the signal scores are recomputed about once a minute, and the price updates about once a second. The pages refresh on their own, so a new figure shows up within a few seconds of being computed. There's no added delay on your trial. The levels simply move in one-minute steps rather than on every trade. (Our free public gamma-levels pages run about 15 minutes behind for everyone, signed in or not, so use the dashboard and the GEX Summary page for live numbers.) One more thing worth knowing: open interest is published by the clearinghouse once a day, and the new figures enter our levels at the 9:30 open. During the day, the levels move as price, time and implied volatility reprice the existing positions.

3. Your trial is the full Basic plan, with the same live intraday data paying Basic members get. It isn't end-of-day. The data speed is the same on Pro too; Pro adds the Advanced Signals, Trade Bias, the Composite Score page and API access, not faster data.

During the session, the timestamps on ES and NQ should move forward minute by minute. If they don't, reply here and I'll look into it right away.

Best,
Michael
Founder, ZeroGEX

## If he replies

- **"Can I get levels before the open?"** Not today: they're the previous
  close until 9:30. The free morning email (8:30 to 9:25 AM ET, all six
  symbols, `docs/daily-levels-email.md`) carries those same close-based levels
  if he wants them in his inbox. Don't give a date for anything pre-market.
- **"Why not use the overnight SPX options session?"** Honest answer: we
  price the book from the regular session today. Don't promise it.
- **"What about SPY and QQQ?"** Their prices are live from 4:00 AM ET; their
  levels also hold from the close until the open, because the option chain is
  read 9:30 to 4:15 (`OPTION_CHAIN` in zerogex-oa `src/api/freshness.py`).
  Some signals keep updating on the pre-market price where there's enough data
  (`data-coverage.md`, "Pre-market and after-hours").
- **"The timestamps didn't move after 9:30."** That's a real problem, not
  expected behavior. Ask which page and symbol, and check the box.
- **"Is open interest estimated during the day?"** No. The intraday reads are
  the Gamma Terminal's Volume basis and the Hedging Flow page, both Basic.

## Worth knowing (can wait)

- **Nothing on the page explains the pre-open hold.** I didn't find any text
  on the GEX summary or Basic Signals telling a visitor that SPX / NDX / ES /
  NQ hold from the close until 9:30; the header's session badge shows the
  window, not that. A one-line note there before 9:30 would head off the next
  email like this. Can wait.
- **Earlier replies say index options don't trade pre-market**
  (`2026-11-18-gregory-tradingview-without-website.md`,
  `2026-10-18-dave-premarket-history-trial-cancel.md`). SPX options do trade
  overnight on Cboe. Use "we compute from the regular session" instead. Can wait.
