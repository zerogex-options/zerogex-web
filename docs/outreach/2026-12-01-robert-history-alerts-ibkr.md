# Robert Khan: historical gamma for backtesting, alerts and auto-trading, IBKR orders (2026-12-01)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound, Mon Nov 30, 10:23 PM ET.** Robert R. Khan (robert@4ncapital.com),
"hello from Japan", in the long-running thread "Re: RT gamma levels on ES
Futures?". He asks how ZeroGEX is coming along, and:

1. Did you create a historical gamma database for backtesting?
2. Any ability to auto-trade, or to alert on immediate high-value trade
   opportunities?
3. Integration with IBKR, pushing orders to it?

> **Status:** final draft, unsent. Nothing has to run before sending. The
> account check below is only needed if you want to add the optional offer
> line.

## Thread so far

- **Jul 23:** trial started. Asked about real-time ES gamma; trades ES, NQ and
  CL heavily. Pointed you at MenthorQ's 5-minute futures levels.
- **Aug 28:** you told him ES/NQ were live, offered another 7-day trial with
  50% off the first year, and described the NinjaTrader indicator. His old API
  key had been revoked when the July subscription lapsed.
- **Sep 11:** his agenda for a call: his SPX/SPY "data dump so you can recreate
  historical, for API use", his 0DTE algo traders who need an API, automation
  into IBKR, TradingView and/or Collective2, and "ability to actually generate
  trades". He doesn't use NinjaTrader.
- **Sep 13:** you confirmed Tue Sep 15, 3:00 PM ET. **Sep 16:** you followed
  up offering new times, so the call apparently didn't happen. No reply from
  him until now.

## The read

- **Two partial yeses and one no, and the draft leads each answer with it.**
  History exists from June 29 and is kept permanently; per-strike detail is 60
  days. Alerts exist for the walls; nothing trades. Nothing reaches IBKR.
- **Point him at the API, not the Backtesting page, for ES.** The backtester
  trades option structures on SPX, SPY, QQQ and NDX. It can't test an ES
  futures strategy. His algo traders' own backtester, fed from the API, can.
- **The IBKR "no" is the same one Rod and Noah got.** Brokerage connection is
  long-term, legal work first, no date
  (`2026-10-12-rod-futures-youtube.md`, `2026-11-04-noah-connecttrade-broker-api.md`).
  The draft then gives him the path that works today: his traders' code reads
  the API and places its own orders at IBKR. ZeroGEX stays the input, never
  the thing placing orders, which is the line the Collective2 partner page
  already holds.
- **Close the loop on his September data offer, in one sentence.** He offered
  his SPX/SPY data so you could rebuild history for the API. That's his
  licensed data, and historical distribution is already an open High item for
  our own data (F7 in zerogex-oa
  `docs/compliance/market-data-licensing-audit-2026-09-02.md`). The draft
  gives the simple reason only. Delete the paragraph if you'd rather not raise
  it; he may offer again.
- **"Each trader on their own key"** heads off one shared key for his whole
  team. Terms section 6 forbids sharing credentials or paid access.
- **Bot Trading gets the same caveat Naif got:** paper only, not enough record
  to call a winner. The forward-test records also just restarted on the
  corrected Nov 22 inputs (zerogex-oa 26dbf9e), so the caveat is stronger now,
  not weaker. No symbols named: `TRADEWORKZ_UNIVERSE` now defaults to `*`.
- **The per-strike sentence depends on the change you approved for Kishan on
  Nov 30.** It hasn't been started yet (no `keep-per-strike-history` branch on
  either remote as of this file). The prompt is in
  `2026-11-30-kishan-year-of-history.md`.
- **No pricing and no re-offer in the main draft.** He didn't ask, and whether
  the August trial and discount still apply isn't knowable from the repo. See
  the optional line.
- **Japan is 14 hours ahead of ET** in winter. Wall alerts run 9:30 AM to 4:00
  PM ET, which is 11:30 PM to 6:00 AM for him, so the draft says so. A call at
  3 PM ET would be 5 AM there; 7 to 8 PM ET is 9 to 10 AM.

## Verified

Read on `release`, zerogex-web afc75ca, zerogex-oa 4858649.

**History**

- GEX summary (flip, walls, net GEX, max pain), one row a minute, kept
  permanently: from June 29, 2026 for SPX, SPY and QQQ, July 24 for NDX. ES and
  NQ come from the SPX and NDX books (`frontend/content/help/platform/data-coverage.md`,
  "Historical depth").
- Per-strike GEX, option-chain snapshots and contract-level flow: rolling
  ~60 days (same section; `DATA_RETENTION_DAYS=60` in production, checked for
  the Sanjay reply on Nov 21).
- No backfill of older history scheduled (Kishan file, Decisions 2).
- ES history is SPX converted at request time with modeled carry, not the
  traded basis (Kishan file, "ES"). Not in the draft; see "If he replies".

**Backtesting**

- `frontend/content/help/platform/backtesting.md`: Pro, beta. Symbols SPY,
  SPX, QQQ, NDX. Catalog strategies or a custom condition builder over the
  per-minute GEX structure. Fills at bid/ask plus slippage, commission per
  contract, results by gamma regime and MSI regime.
- Option-price archive from April 20, 2026 for SPX and SPY; tests that use the
  GEX levels reach back only to the summary's start (`data-coverage.md`).

**Alerts**

- Wall alerts (`frontend/content/help/platform/wall-alerts.md`): every paid
  plan. Hit, break and hold on the call or put wall. In the app, email, or a
  Discord or Slack webhook; text message is "coming soon". For ES or NQ, set
  on SPX or NDX. 9:30 AM to 4:00 PM ET only. On Pro,
  `GET /api/alerts/walls/stream` (SSE) and `/api/alerts/walls/events` (polling).
- `/api/alerts/` is not on the futures projection allowlist (zerogex-oa
  `src/api/futures_middleware.py`, `_PROJECTABLE_PREFIXES`), so alerts read in
  SPX points everywhere.
- Signal triggers are in-app only (`frontend/content/help/platform/alerts.md`).
  Not mentioned in the draft.
- Bot Trading follow alerts: in-app and email deliver; the webhook channel
  stores a preference but delivers nothing (`alerts.md`, "Outbound alerts").

**Trading and brokers**

- Bots are paper trades only; nothing in zerogex-oa `src/tradeworkz/` talks to
  a broker (`2026-11-12-naif-bot-trading-and-trade-audit-403.md`).
- No order routing anywhere. IBKR price alerts (Option B) and a ZeroGEX
  strategy on Collective2 are assessment only, no code
  (`docs/integrations-ibkr-collective2-feasibility.md`).
- IBKR today: levels on an IBKR-connected NinjaTrader 8 or Sierra Chart
  (`frontend/core/brokerConnections.ts`). He doesn't use NinjaTrader, so the
  draft leaves it out.
- Terms (`frontend/app/terms/Client.i18n.ts`): section 5, not a registered
  investment adviser or broker-dealer; section 6, no sharing or reselling
  credentials or paid access; section 7, personal or internal business use.

## Draft

Reply in the same thread.

Hi Robert,

Good to hear from you, and I hope Japan is treating you well. ZeroGEX is coming along nicely. Here's where it stands on your three questions.

**1. Historical gamma database**

Yes, from late June. Since June 29, 2026, we've stored the gamma flip, call wall, put wall, net GEX and max pain every minute of the US cash session for SPX, which is where our ES levels come from (NDX, behind NQ, starts July 24). That record is kept permanently and grows every trading day. Full per-strike detail is kept for a rolling 60 days today, and I'm switching that to permanent as well. There's nothing before June, and no backfill of older history is scheduled.

The Backtesting page (Pro, in beta) tests our strategies, or rules you build, over that history. It trades real option structures on SPX, SPY, QQQ or NDX, priced at the bid and ask and net of commission, and splits the results by gamma regime. It tests options, not futures, so for ES the better route is the Pro API, which serves the same history to your traders' own backtesters.

On the SPX/SPY data you offered in September: thank you, but I can't republish data licensed to someone else, so the history is only what ZeroGEX has recorded itself.

**2. Auto-trading and alerts**

No auto-trading, but alerts, yes.

- Wall alerts, on every paid plan, tell you when price hits, breaks or bounces off the call or put wall: in the app, by email, or in your own Discord or Slack channel. For ES you set them on SPX, where the ES walls come from, so they read in SPX points. They run during the US cash session only, 9:30 AM to 4:00 PM ET, which is overnight in Japan.
- On Pro, the same alerts stream to your own code through the API the moment they fire.
- Bot Trading (Pro, in beta) runs automated strategies that paper-trade options on our data, and you can follow a bot to be alerted to each entry and exit. They're paper trades only, and there isn't enough of a record yet to call any of them a winning strategy, so I wouldn't put real money behind them yet.

**3. IBKR**

No. ZeroGEX doesn't connect to brokerage accounts or place orders, and that isn't coming soon. Connecting a brokerage is on my long-term list, but it would turn ZeroGEX from a data service into something that trades for people, and the legal work has to come first. I don't have a date for it.

What works today is letting your algo traders' code do the trading: it reads our levels and alerts through the Pro API, each trader on their own key, and sends orders to IBKR through IBKR's own API. The trading decisions stay with them, and ZeroGEX is the input.

If your 0DTE traders are still looking for an API, I'm happy to set up a call, or they can email me directly.

Best,
Michael
Founder, ZeroGEX
Know the levels that matter before price gets there.
https://zerogex.io

## Optional: re-offer the August trial and discount

Only if you want to. On the EC2 box, from `~/zerogex-web` (read-only):

```bash
make diagnose-user EMAIL=robert@4ncapital.com
```

Look at **Tier**, **Status**, **Trial checkout would grant** and
**Win-back discount** (the last two print what checkout will actually give
him). How the August offer was set up isn't recorded in either repo, so go by
these lines, not the August email.

- **Both show a trial and the discount:** add this before the call paragraph:
  "If you'd like to try any of this, your account is still there, and the
  7-day trial and 50% off from August still apply."
- **Only the discount:** "If you'd like to try any of this, your account is
  still there, and the 50% off your first year from August still applies."
- **He's already an active subscriber:** add nothing, and change "On Pro, the
  same alerts stream..." to "On Pro, which you're on, the same alerts
  stream..." if his tier is Pro.
- **Neither:** add nothing.

## If he replies

- **He offers his data again, or asks for history before June.** Same answer:
  no backfill, no date (Kishan decision). His data is licensed to him, and we
  can't republish it.
- **His traders ask how ES history is converted.** Use the Kishan reply's "Using SPX
  levels with MES" section: converted at request time at modeled cost of carry with today's
  rate and dividend settings, `basis_ratio` on every row. For a precise ES
  backtest, take the SPX levels and apply their own measured ES/SPX basis.
  This is different from the live ES levels, which use a ratio measured off
  the tape (your Aug 28 email).
- **One key for several traders, or a firm license.** Not under the current
  Terms: section 6 forbids sharing credentials or paid access, and onward
  distribution needs written permission. Don't grant a multi-user arrangement
  before the F8 channel inventory and licensing work in zerogex-oa
  `docs/compliance/market-data-licensing-audit-2026-09-02.md`; until then, one
  Pro subscription per trader.
- **He asks about TradingView or Collective2** (both on his September list).
  TradingView: a free, manual-entry Pine script; Pine can't fetch data, so it
  doesn't update itself (`docs/tradingview-indicator.md`). Collective2: we
  don't publish a strategy there, but a C2 manager can use the API in their own
  strategy; that's the `/collective2-strategy-data` page.
- **He wants alerts on the gamma flip or a price he picks.** Wall alerts cover
  the call and put walls only (`wall-alerts.md`). Several of the chart
  integrations can alert on the levels they draw; which one fits depends on the
  platform he charts on, and he doesn't use NinjaTrader.
- **He wants push alerts for signals, or webhooks.** Not shipped. Signal
  triggers are in-app only, and the Bot Trading webhook channel delivers
  nothing yet (`alerts.md`). Don't promise a date.
- **He wants CL.** Still not covered; it needs its own crude oil options data
  (your Jul 23 email).
- **He wants a call.** 7 to 8 PM ET is 9 to 10 AM in Japan; your usual 3 PM ET
  is 5 AM there.
