# Sigal Holdeman: will the site change for the new 23/5 market hours? (2026-12-05)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** From Sigal Holdeman to support@, forwarded by Michael on Sat Dec 5,
subject "New 23/5 market hours". A fairly new member who loves the site. One
question: will there be any site changes to support the new 23/5 market hours?

> **Status:** ready to send, after the check in "Before sending". Reply in the
> same thread.

## The read

- **The honest answer is "no change needed".** 23/5 is stock and ETF trading:
  from Sunday Dec 6 at 9:00 PM ET, U.S. stocks trade Sunday evening through
  Friday 8:00 PM ET, with a one-hour pause from 8:00 to 9:00 PM. Options aren't
  part of it, and every level we publish is built from the regular-session
  options market and from open interest that comes once a day. Overnight stock
  prints move the price, not the positioning.
- **Say "options aren't part of the change", not "options don't trade
  overnight".** SPX options do trade overnight on Cboe (Global Trading Hours),
  the same trap the Gregory Devens note flags
  (`2026-12-02-gregory-devens-premarket-freshness-trial.md`, "Worth knowing").
  What's true for us is that we price the book from the regular session.
- **Point her at ES and NQ for the overnight move.** They already trade
  through the night on the CME and already show live overnight against the
  SPX and NDX levels. Nothing to build.
- **SPY and QQQ prices stay on 4:00 AM to 8:00 PM ET.** That's what the
  zerogex-oa branch `claude/awesome-fermi-9ewkc8` (commit `5366d23`) locks in:
  if the price feed starts serving overnight prints, ingestion drops them
  instead of letting them reach the charts, the live price and the Greeks.
  The draft's SPY and QQQ paragraph is only true once that's deployed.
- **No promise, no date.** Whether to show overnight SPY and QQQ prices is
  open. The draft says we'll watch the new session first.
- **Left out on purpose:**
  - **Cboe's early and late sessions for some equity options** (7:30 to
    9:25 AM and 4:00 to 4:15 PM ET, SPY and QQQ among them). It's a separate
    change from 23/5, and it would invite "do you use it?".
  - **Trade dates.** An overnight trade after 9:00 PM counts toward the next
    day. True, but it isn't her question.

## Verified

1. **23/5 hours and start.** Sunday Dec 6, 2026 at 9:00 PM ET, then 9:00 PM
   Sunday through 8:00 PM Friday ET with a one-hour pause from 8:00 to
   9:00 PM, for Nasdaq and NYSE Arca. Options are excluded. nasdaq.com
   wouldn't load from the session, so this comes from secondary coverage:
   [Markets Media](https://www.marketsmedia.com/nasdaq-aims-to-debut-23-5-trading-on-6-december-2026/),
   [Sidley](https://www.sidley.com/en/insights/newsupdates/2026/12/235-trading-begins-december-6-a-reminder-for-nasdaq-and-new-york-stock-exchangelisted-companies),
   [Trend & Ticker, "Options stay on day hours"](https://trendandticker.com/news/markets/capital-markets/2026-12-03/stock-options-overnight-trading-hours).
   Nasdaq's own page is https://www.nasdaq.com/23-5-trading.
2. **Levels come from the regular-session options market and hold overnight.**
   `frontend/content/help/platform/data-coverage.md`, "Market hours" (SPX and
   NDX, and the ES and NQ levels drawn from them, "are not recomputed until
   the regular session opens at 9:30 AM ET") and "Pre-market and after-hours"
   ("The GEX surface holds the positioning from the regular-session close").
   For SPY and QQQ the option chain is read 9:30 AM to 4:15 PM ET (zerogex-oa
   `src/market_calendar.py`, `option_chain_feed_window`).
3. **Open interest once a day.** `data-coverage.md`, the note under "Refresh
   cadence by surface": published by the clearinghouse for the next trading
   day, picked up around the open.
4. **ES and NQ overnight.** `data-coverage.md`, "Market hours": CME Sunday
   6:00 PM to Friday 5:00 PM ET, and from 6:00 PM until the 9:30 AM open SPX
   and NDX show their future, against the levels as they stood at the close.
   Code: zerogex-oa `src/market_calendar.py`, `should_display_future`.
5. **SPY and QQQ prices 4:00 AM to 8:00 PM ET.** `data-coverage.md`, "Market
   hours". Held there through 23/5 by zerogex-oa `5366d23` (the
   `is_underlying_active_session` check in `_store_underlying`,
   `src/ingestion/main_engine.py`).

## Before sending

Deploy the zerogex-oa branch first. If it isn't deployed, delete the
paragraph that starts "SPY and QQQ prices".

## Draft

**Subject:** Re: New 23/5 market hours

```
Hi Sigal,

Thank you, that's really kind of you to say, and welcome aboard.

Short answer: the levels don't need any changes, and they'll keep working the way they do today. The new 23/5 hours, which start this Sunday at 9:00 PM ET, are for trading stocks and ETFs. Options aren't part of the change, and every ZeroGEX level (the walls, the gamma flip, net GEX) is built from the regular-session options market and from open interest, which the clearinghouse publishes once a day. So overnight the levels hold from the close, just as they do now, and they start updating again at the 9:30 AM ET open.

If you want to follow the overnight move, ES and NQ already cover it. They trade almost around the clock on the CME, and from 6:00 PM ET until the open, SPX and NDX switch to their futures price, live, against the same levels.

SPY and QQQ prices stay on their current 4:00 AM to 8:00 PM ET window for now. We'll watch how the new overnight session trades before deciding whether to add it.

Best,
Michael
Founder, ZeroGEX
```

## If she replies

- **"Will you add overnight SPY and QQQ prices?"** Not decided. No dates.
- **"SPX options trade overnight, so why don't the levels update?"** We price
  the book from the regular session. Don't promise overnight levels.
- **"Does overnight trading change open interest?"** No. It's published once a
  day by the clearinghouse and enters the levels at the open.
- **"What about the pre-market?"** Unchanged: SPY and QQQ prices from
  4:00 AM ET, levels from the 9:30 open.

## Worth knowing (can wait)

- **The help page doesn't mention the overnight session.**
  `data-coverage.md` "Market hours" lists pre-market, regular and after-hours
  only. A two-line note (23/5 exists; SPY and QQQ prices stay 4:00 AM to
  8:00 PM; use ES and NQ overnight) would head off the next email like this.
  Can wait.
