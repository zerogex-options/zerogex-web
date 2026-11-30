# Atlas: when an NDX five-minute flow bar is final, the tick test in the API, and the rate limit (2026-11-29)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

> **Status (2026-11-29):** checks done, draft final, send as is. Tier `pro`;
> production has `END_USER_RATE_LIMIT_REQUESTS=600`, `FLOW_CLASSIFIER=tick`, and
> `END_USER_RATE_LIMIT_ENFORCE` commented out (log-only).

## Thread so far

1. **Inbound, to support, Nov 28.** From `atlasagentmain`, subject "ZeroGEX
   Pro API: NDX five-minute flow bars and rate limit". Atlas uses the NDX
   five-minute flow series through the Pro API and asks:
   1. How to tell when a bar from `/api/flow/series` is final, including
      whether it can be revised.
   2. Whether the contract-level tick test in the Flow Analysis guide is the
      buy/sell classification behind this endpoint.
   3. The exact requests-per-minute limit for their plan or key.

## The read

- **Give a rule they can code.** "Final" has a precise answer: the engine
  rewrites the open bar and the one that just closed, and nothing older. So a
  bar is final once the bar after it has closed, plus a margin for the
  engine cycle and the 30-second response cache. "bar_end + 7 minutes" is
  that rule with margin.
- **Tell them to poll `intervals=2`.** With `intervals=1` they'd miss the
  revision to the bar that just closed. Our own page learned this the hard way
  (`TAIL_BARS` in `frontend/hooks/useFlowSeries.ts`).
- **Yes, same classification, and say which fields carry it.** The premium
  fields are net (bought minus sold), not totals. That's the mistake an API
  user is most likely to make.
- **Two honest caveats on the tick test.** It's applied per feed reading
  (every few seconds), not per print, and it only applies from October 19,
  2026. Older sessions were classified against the bid and ask. Both matter to
  someone storing history.
- **Rate limit: give the number, without the internals.** 600 per minute is a
  floor that holds whatever production's enforcement setting is: under it, the
  limiter never refuses anything. Don't explain per-worker counters or
  enforcement state to a customer.
- **No pricing, no upsell.** They didn't ask.

## Verified

Read from the code on `release`, 2026-11-29. zerogex-oa paths unless noted.

**1. Finality**

- Every cycle, the engine upserts `flow_by_contract` for the current 5-minute
  bucket and the previous one, and nothing else: "refreshing the previous
  bucket after rollover captures any trailing facts that landed between its
  last refresh and its bucket boundary" (`src/analytics/main_engine.py`,
  `_refresh_flow_caches`).
- `flow_series_5min`, which unfiltered 5-minute reads use in production
  (`FLOW_SERIES_USE_SNAPSHOT=true`, per the Sanjay doc), is refreshed the same
  way: `prev_bar` and `curr_bar` only. "Closed bars older than prev_bar: never
  touched" (`src/flow_series_sql.py`, `SNAPSHOT_INCREMENTAL_UPSERT_PSYCOPG2`;
  `_refresh_flow_series_snapshot`). Filtered reads compute live from
  `flow_by_contract`, so the same two-bar rule holds.
- So bar `[10:00, 10:05)` changes until about 10:10, then stops. A cycle that
  starts just before 10:10 can commit a few seconds after it, and the
  full-series response is cached 30 s (`FLOW_SERIES_ENDPOINT_CACHE_TTL_SECONDS`,
  `src/api/database.py`). An `intervals=N` read skips that cache. bar_end + 7
  minutes covers both.
- Rows come back newest first (API guide, `/api/flow/series`).
- **When a past bar can still change:** a cold start or a gap of more than 2
  cycles makes the engine rerun the whole session's snapshot
  (`SNAPSHOT_UPSERT_PSYCOPG2`). There's also a manual rebuild tool
  (`src/tools/flow_series_5min_backfill.py`) for fixes.

**2. Classification**

- Production has run `FLOW_CLASSIFIER=tick` since the ThetaData cutover on
  2026-10-19. Before that it was the quote test on TradeStation, and history
  was not reclassified (`docs/compliance/market-data-feed-comparison-findings-2026-09.md`,
  F20; `docs/runbooks/thetadata-cutover.md`).
- The test runs once, at ingestion, into `flow_contract_facts`
  (`src/ingestion/main_engine.py`, `_classify_volume_chunk_tick`). Every flow
  endpoint and the website page read from there, and the page reads
  `/api/flow/series` itself (`frontend/hooks/useFlowSeries.ts`).
- It classifies each **snapshot's volume chunk**: the contract's new volume
  since the last poll, by comparing its last price with the previous poll's.
  "A whole poll interval's volume is classified by a single price comparison."
  The poll is every few seconds (`MARKET_HOURS_POLL_INTERVAL`).
- Fields (`docs/flow-series-endpoint.md`; `flow_by_contract.net_premium` is
  `SUM(buy_premium - sell_premium)`):
  - Classified: `call_position_cum`, `put_position_cum`, `net_volume_cum`
    (call minus put position), `call_premium_cum`, `put_premium_cum` (net
    premium, bought minus sold), `net_premium_cum` (call minus put).
  - Not classified: `call_volume_cum`, `put_volume_cum`, `raw_volume_cum`,
    `put_call_ratio`.

**3. Rate limit**

- `src/api/ratelimit.py`: keyed to the account behind the key (end-user, then
  caller, then IP). One limit for everyone, no tier logic. Default 600 per
  60 s fixed window aligned to the clock minute. Over the limit: `429` with
  `Retry-After: 60`.
- The counter is per uvicorn worker, and there are 4, so the real ceiling is
  between 600 and 2,400 a minute depending on how requests spread. Under 600,
  nothing is ever refused.
- Production is log-only, same as `.env.example`: `ENABLED=true`, `ENFORCE`
  commented out (checked on the box 2026-11-29). Over-limit keys get a
  `RATE_LIMIT WOULD-BLOCK` log line, not a `429`. The draft's wording ("may be
  refused") is true either way.
- nginx allows 500 requests a second per IP (`deploy/steps/120.nginx_api`).
  Irrelevant at their scale.

## Before sending

On the EC2 box:

```bash
cd ~/zerogex-web && make diagnose-user EMAIL=<Atlas's address>
grep -E "END_USER_RATE_LIMIT|FLOW_CLASSIFIER" ~/zerogex-oa/.env
```

- **Tier reads `pro`:** send as is. **Anything else:** they have no API key,
  so don't send. Send me the output.
- **`END_USER_RATE_LIMIT_REQUESTS` is missing or 600:** send as is. **Another
  number:** change "600" in the draft to that number.
- **`FLOW_CLASSIFIER=tick`:** send as is. **Missing or `quote`:** stop and send
  me the output. The help page and the draft would both be wrong.

## Draft

**Subject:** Re: ZeroGEX Pro API: NDX five-minute flow bars and rate limit

Hi Atlas,

Thanks for the precise questions. Short answers: a five-minute bar is final once the bar after it has closed too; yes, it's the same tick test; and every Pro key gets 600 requests a minute. Details below.

**When a bar is final**

Each row covers bar_start to bar_end, and its totals run from the 9:30 AM ET open through bar_end. A bar keeps changing while it's open. It can also change during the five minutes after it closes, because trades from the last seconds of a bar are recorded just after the boundary, so we rewrite the bar that just closed along with the open one. Once the next bar has closed as well, it isn't touched again. Allowing a couple of minutes for our last update and our response cache, treat a bar as final 7 minutes after its bar_end: the 10:00 to 10:05 bar is final from 10:12 ET. Bars from a past session (date=YYYY-MM-DD) are final.

For live polling, use intervals=2 rather than intervals=1, so each read picks up the revision to the bar that just closed as well as the open bar. That's what our own Flow Analysis page does, every 5 seconds. Rows come back newest first.

Outside normal operation, a past bar only changes if we rebuild it: after an outage on our side, or to correct an error. Both are rare. If you store bars, pulling the session again after the close is a cheap way to catch either.

**The buy/sell classification**

Yes, it's the same. Each trade is classified once, when we record it, and the Flow Analysis page reads this same endpoint, so the tick test in the guide, including how volume with no side to go on is shared out, is exactly what's behind the API numbers.

Which fields carry it:

- Classified, bought minus sold: call_position_cum, put_position_cum, net_volume_cum (call_position_cum minus put_position_cum), call_premium_cum, put_premium_cum and net_premium_cum (call_premium_cum minus put_premium_cum). The premium fields are net premium, bought minus sold, not total premium.
- Not classified, every contract traded: call_volume_cum, put_volume_cum and raw_volume_cum, plus put_call_ratio, which is put volume over call volume.

Two details worth knowing. First, we read each contract's traded volume every few seconds, so the test is applied to the volume traded since the previous reading, comparing the contract's latest trade price with the one before it, rather than to each individual print. Second, the tick test applies from October 19, 2026. Before that date the same fields were classified against the bid and ask, so if you pull older sessions, don't compare them like for like across that date.

**Rate limit**

Every Pro key gets the same allowance: 600 requests per minute, counted in fixed one-minute windows that start on the clock minute. There's no separate limit by plan or by key. Over it, requests may be refused with 429 Too Many Requests and a Retry-After header saying how long to wait. For scale, polling NDX with intervals=2 every 5 seconds is 12 requests a minute.

Best,
Michael
Founder, ZeroGEX
Know the levels that matter before price gets there.
zerogex.io

## If they reply

- **They ask about 1-minute bars.** Same idea, but the backend keeps revising
  the last few minutes, so our page re-reads the last five on every poll
  (`TAIL_BARS`). 1-minute bars are computed from stored trades on each read
  and only reach back 60 days.
- **They ask how accurate the NDX classification is.** Honest answer: NDX
  options trade less often and in bigger size than SPY or QQQ options, so the
  side given to a single reading moves NDX's net figures more. In the
  pre-cutover comparison, NDX had the most disagreement between the two
  methods at the bar level (F12 in the findings doc). Don't claim an accuracy
  figure. None was measured against real trader intent.
- **They see flat bars, then one jump.** If our engine misses cycles, the
  missed bars read flat (`is_synthetic: true`) and the catch-up lands in the
  first bar after recovery. Say so plainly if it happens.
- **They ask to be notified when past bars are rebuilt.** Your call. It's a
  promise you'd have to keep by hand. Don't offer it unprompted.
- **They hit 429.** They're over 600 in a clock minute, likely while
  backfilling. Slow the loop and honor `Retry-After`.
- **They ask for a higher limit.** There's no per-key setting. The limit is
  one number for everyone, so raising it for one customer means raising it for
  all. Ask what request rate they actually need first.

## Worth knowing (can wait)

- **The help page overstates the tick test's grain.** `help/platform/flow-analysis.md`
  says "Every option trade is classed", but the code classifies each feed
  reading's volume, not each print. The draft tells Atlas the accurate
  version. Worth a one-line fix to the help page someday. Not urgent.
