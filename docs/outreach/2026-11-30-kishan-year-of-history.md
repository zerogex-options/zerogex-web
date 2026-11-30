# Kishan: a full year of 1-minute SPX/ES history for an MES backtest (2026-11-30)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Mon Nov 30, 6:43 AM, Kishan Hickman (kishan.hickman@gmail.com),
same thread as `2026-11-10-kishan-sierra-pro-free-month.md`. He's on the free
Pro month (first charge Thu Dec 10). He's researching an automated MES strategy
in Sierra Chart, GEX for locations and futures price/volume for entries, and
won't subscribe unless ZeroGEX can support **at least 12 consecutive months**
of 1-minute history (09:30-16:00 ET), ideally 18-24. He asks about:

- **Fields:** walls, flip, net GEX with call/put components, per-strike profiles
  split by expiration (0DTE vs longer-dated), the underlying price used,
  timestamps and availability, definitions and signs.
- **Integrity:** recorded live or reconstructed, open-interest timing,
  revisions, and missing vs stale vs zero.
- **ES/MES conversion:** how it works across contract rolls.
- **Access and terms:** earliest dates, API or bulk, limits and charges,
  keeping data after cancelling, automated trading.
- **Samples:** a coverage manifest and sample sessions (Dec 2025, Jun, Aug and
  Nov 2026).

He'd "genuinely prefer to continue"; the deciding factor is a complete, usable
year.

> **Status:** final draft, unsent. Michael's decisions (Nov 30): no written
> grant to keep data after cancelling (point 4 uses the wording he chose), no
> promise of older history, and **yes to keeping per-strike detail
> permanently**. That change is not built yet; it goes to a separate session
> (prompt below), and the email promises it without a date and says he'll
> confirm when it's in place. Nothing has to run before sending.

## The read

- **The answer to his deciding question is no, and the reply leads with it.**
  The 1-minute summary starts June 29, 2026 (107 sessions to Nov 27), and the
  per-strike, per-expiration detail is a rolling 60 days (about Oct 1 on).
  Nothing older exists anywhere, so these are the real limits, not API limits.
- **Answer every question anyway, precisely.** He's a CTO who will check, and
  some of it decides whether he ever comes back: the history isn't one
  consistent method, and he should hear that from us. This continues the
  Maxim reply (Nov 27-28), which disclosed the same defects for SPY/QQQ.
- **No promise of older history.** A backfill would mean buying vendor history
  (pending in `zerogex-oa/docs/design/historical-options-data-vendors.md`), SPX
  index licensing, the open legal item on historical distribution (below), a
  reconstruction pipeline, and validation. That's months of work, and nothing
  is decided.
- **He can do the evaluation himself before Dec 10.** `/api/replay/sessions`
  is a self-serve coverage manifest (minutes per session, per-strike yes or no).
  So no production queries are needed unless he asks for gap-level detail.
- **For MES, steer him to SPX levels plus his own basis.** Our ES history is
  SPX converted at request time with today's carry settings: reproducible, but
  not the traded basis at the time, and not point-in-time.
- **No vendor names** (data-coverage policy). The Oct 19 change is "a data
  vendor change".

## Verified (read on `release`, zerogex-oa 26dbf9e, zerogex-web acafa5f7)

**What exists**

- **Summary start June 29, 2026** for SPX, and ES with it
  (`frontend/content/help/platform/data-coverage.md`, "Historical depth").
  `gex_summary` was pruned at about 60 days until ac170ffe (Aug 26) made it
  retention-exempt, which is why it starts there.
- **Per-strike 60 days:** `gex_by_strike` is in DB_MAINTAIN_TABLES.
  `DATA_RETENTION_DAYS=60` in production (Sanjay note, checked Nov 21).
- **`option_chains_archive`** (kept forever, from Apr 20) has quotes, IV and
  greeks but no open interest (schema.sql), so it can't rebuild GEX.
- **Summary has no call/put GEX split** (schema.sql).
- **No bulk export, no pre-June data, no cold storage**
  (deploy/BACKUP_RESILIENCE.md: the logical dump is "not yet wired up").

**Coverage**

- Strikes within ±3%, capped at 40 per expiration; for SPX that's about ±1.3%
  (config.py:878-882).
- 3 nearest expirations through at least Sep 22-28
  (docs/compliance/market-data-feed-comparison-findings-2026-09.md). 10 plus 2
  SPX monthlies by Nov 6/19 (bae49dcc, cafc2bd4). The switch date isn't
  recorded; query F2 finds it.

**Endpoints**

- **`/api/gex/historical`:** 90 rows per call. Inside the 60-day window it
  recalculates walls (old rule) and net GEX at request time. Outside it, stored
  values, with call/put totals null (database.py:5617-5696).
- **`/api/replay/range`:** one session per call. At default scope it returns
  the stored flip, walls, max pain and pin; under an `expirations` scope those
  are re-derived. The strike band is centered on the session's **closing**
  spot (database.py:4474, default 0.04, max 0.10). Per-strike call/put dollars
  are recalculated at the minute's close.
- **`/api/replay/frame`:** returns the latest row at or before `ts`, with no
  lower bound. One row per (strike, expiration), up to 4000.
- **`/api/replay/sessions`:** up to 180 sessions, with `bar_count` (09:30-15:59
  rows) and `has_strikes` (replay.py:246-280).
- **Not served by any history endpoint:** the engine's exact spot
  (`gex_profile.spot_price`), `computed_at`, `data_as_of`, `gamma_flip_raw`.

**Timing**

- Row = minute start. Before Sep 8, the first calculation in the minute;
  since, the last (47ef1ab5). Final write within about 67 s at p95 (69bbcdf4).

**Defects and method changes (SPX)**

- **15:59 rows rewritten after the close** on 14 of 15 sessions, Sep 8-28
  (69bbcdf4). Sep 30's was rewritten by an Oct 1 restart (7bc662d2).
  Restart rewrites before Sep 8 can't be detected, hence "drop 15:59 before
  Oct 1".
- **Open interest:** could only rise until Nov 16 (f25bd4d8). Strikes entering
  the range mid-session had none until Aug 24 (c8c0335a). Polled every 15 min
  since Oct 19; before that, loaded at stream restarts after the close and
  after midnight. Which day's OI a row used isn't recorded.
- **SPX flip empty** for whole sessions Aug 7-17 (a825a884).
- **Wall rule:** Oct 7-10 (687a100a, 5d9246dd, db2bf4b8, ae8c29ec).
- **Vendor change:** Oct 19, IV solved in-house. SPX price refreshed about
  every 30-60 s from Oct 19 to 28 (c3687f07).
- **Nov 22** (code date; go-live not recorded, query F3 finds it):
  - no-IV contracts stopped adding gamma; before, net GEX about +8.6% and
    strikes near spot +30-37% on a production-shaped book (81896f19);
  - AM-settled monthly gamma, up to 3.9x on expiry morning (98b8459d).
- **No other rewrites:** no backfill, migration or tool ever updated
  `gex_summary`/`gex_by_strike` (`git log --all -G`, engine-only writes).

**Stale inputs**

- A stalled options feed skips the minute (a gap).
- Contracts carry their last quote up to 2 h.
- The engine refuses only when SPX spot is more than 900 s older than the chain
  (main_engine.py:1036-1052).
- No staleness marker is served.

**ES**

- Read-time only, nothing stored.
- Carry e^((r-q)T) to the active contract (more than 7 days to expiry), from
  the current RISK_FREE_RATE and dividend settings
  (src/jobs/futures_projection.py:570-596).
- Per-row `projection` block with `basis_ratio`, `basis_source`,
  `basis_observed_at` (:858-875).
- Dollar exposures not rescaled.

**Access and terms**

- History endpoints need a header key (only `/api/v1|v2/levels` take
  `?api_key=`).
- Per-minute rate limit per key, 429 plus Retry-After (`api-access.md`). Its
  production mode isn't in the repo, hence "about one request a second" rather
  than a number.
- No quotas.
- Terms Section 7: license for "personal or internal business use". Section 6:
  no redistribution without written permission. Nothing on automated trading
  or keeping data after cancelling.
- Units and signs: `content/methodology.md` section 3; API_Guide.md:692-694 and
  877-878.

## Decisions (made Nov 30)

1. **Keeping data after he cancels (point 4): no written grant yet.** Your own
   licensing audit lists historical distribution as an open High item
   (zerogex-oa `docs/compliance/market-data-licensing-audit-2026-09-02.md`,
   F7). Remediation step 17 ("ask about the stored history", built from the old
   vendor) has no written answer. Point 4 says the Terms don't address it and
   offers a written answer later.
2. **Older history: no promise and no date.**
3. **Keep per-strike detail permanently: yes.** It's the same complaint as
   Massimiliano (refunded Nov 29) and Sanjay ("start saving now"). Rough cost
   is 15-60 GB a year for SPX alone (an estimate; F5 below measures it). The
   change goes to a new session (prompt below).
   - It only keeps what's on disk when it ships: about 60 days back from the
     deploy, so "from early October" in the email.
   - Each night before then deletes another day.
   - Two traps it must handle: the prune list also drives the nightly VACUUM
     FULL, and `/api/gex/historical` would serve recalculated old-rule walls
     wherever per-strike rows exist.

## Steps

1. Send the draft as a reply in his thread.
2. Start a new Claude session with both repos and paste the prompt below.
   Merge and deploy what it produces.
3. Once it's live, tell Kishan in one line, with the oldest per-strike date
   still on file (the session gives you the query).
4. Only if he asks for gap-level detail, the exact chain-depth date or the
   Nov 22 go-live, run the follow-up queries below on the server (outside
   09:30-16:00 ET).

## Prompt for the per-strike retention session

Paste this into a new Claude Code session that has zerogex-oa and zerogex-web:

> Keep per-strike GEX history (`gex_by_strike`) permanently instead of
> pruning it at 60 days.
>
> **Repos and process.** The change is in zerogex-oa; there's a help-page
> update in zerogex-web. Follow each repo's CLAUDE.md: a new branch
> `claude/keep-per-strike-history` off the latest `release` in each repo,
> commit and push, no pull request.
>
> **Why.** Customers backtesting on the API keep hitting the 60-day limit on
> per-strike GEX: a refund on Nov 29, and a prospect evaluating now needs a
> year. `gex_summary` has been kept permanently since Aug 26 (ac170ffe), but
> `gex_by_strike` is still deleted nightly at DATA_RETENTION_DAYS (60 in
> production). Each night deletes another day, so this should ship soon, but
> correctness comes first.
>
> **What's already found.** Verify these, don't take them on trust.
>
> 1. **Pruning.**
>    - `gex_by_strike` is in `DB_MAINTAIN_TABLES` in the zerogex-oa Makefile
>      (around line 4318). That one list drives both the DATA_RETENTION_DAYS
>      DELETE and the VACUUM FULL / REINDEX maintenance.
>    - Nothing else deletes `gex_by_strike`: no Timescale retention policy,
>      no other DELETE. Confirm that.
>    - Don't just move it to the vacuum-only list. VACUUM FULL takes an
>      exclusive lock and rewrites the whole table, and on a table that only
>      grows it gets slower every night. A VACUUM FULL timeout on 2026-06-28
>      took services down for 8 hours.
>    - With no nightly DELETE there's little bloat to reclaim, but make sure
>      plain VACUUM / ANALYZE (autovacuum) still covers it.
> 2. **Side effect in `/api/gex/historical`** (`src/api/database.py`, about
>    lines 5617-5700).
>    - Per bucket, if per-strike rows exist (`sa.strike_rows > 0`), it
>      recalculates the walls with the old plain largest-gamma rule and net GEX
>      from those rows. Otherwise it serves the stored `gex_summary` walls and
>      `total_net_gex`.
>    - Today that switch happens as minutes age past 60 days. Keep the rows
>      forever and the endpoint serves recalculated old-rule walls, not the
>      published ones, for every minute from now on.
>    - Lay out the options with a recommendation before changing endpoint
>      behavior. One option: always serve the stored walls and net GEX, and
>      keep the call/put totals from per-strike rows where they exist.
> 3. **Licensing.**
>    - The audit (`docs/compliance/market-data-licensing-audit-2026-09-02.md`,
>      F7) asks for a stated retention policy for raw per-contract history.
>    - `gex_by_strike` is mostly derived: `call_gamma` and `put_gamma` are
>      Σγ·OI, and `net_gex` is dollars. But it also holds per-strike `call_oi`,
>      `put_oi` and volumes, which are close to raw.
>    - Give me the option of keeping only the derived columns past 60 days
>      (for example, null OI and volume after 60 days, or a separate derived
>      table), with what each costs in code and storage.
>    - `option_chains` stays at 60 days.
> 4. **Storage.**
>    - The repo has no measurement. The rough estimate is 0.06-0.23 GB per SPX
>      session, including indexes.
>    - Give me SQL to measure the table and index size, rows per session, and
>      growth per year across every symbol in `SIGNALS_UNDERLYINGS`, plus how to
>      check free space on the database.
>    - Say whether any of its indexes look unused.
> 5. **Query audit.** Find every read of `gex_by_strike` (src/api,
>    src/analytics, src/tools, src/tradeworkz). Flag any that scan without a
>    time bound, or that assume rows end at the retention window (comments
>    near `src/api/database.py` lines 2674 and 4421 mention "the whole
>    DATA_RETENTION_DAYS window"). Those slow down or change behavior as the
>    table grows.
> 6. **Docs, once it's in.** Update every user-facing statement that per-strike
>    detail is kept 60 days:
>    - zerogex-web `frontend/content/help/platform/data-coverage.md`,
>      "Historical depth": per-strike GEX is kept permanently from the deploy
>      date; full option-chain snapshots and contract-level flow stay at about
>      60 days.
>    - zerogex-oa `API_Guide.md`.
>    - The docstrings for `/api/replay/sessions` (`src/api/routers/replay.py`),
>      `/api/gex/historical` (`src/api/main.py`) and `get_strike_history_start`
>      (`src/api/database.py`).
>
> **Ask me before deciding items 2 and 3.**
>
> **Done looks like:**
> - `gex_by_strike` is no longer deleted, and is still vacuumed safely.
> - `/api/gex/historical` behaves the way I chose.
> - The test failure set matches a baseline from a clean `release` (see the
>   zerogex-oa CLAUDE.md).
> - Both branches are pushed.
> - A reply that tells me what to merge, whether anything needs
>   `make schema-apply` or a restart, and the SQL to run on the box the next
>   morning to confirm the prune skipped `gex_by_strike` and what its oldest
>   date is.

## Draft

Hi Kishan,

Thank you for setting out exactly what you need. I'll go through it in your order, but first the deciding point: ZeroGEX doesn't have a complete year of intraday history today.

**Historical period**

- The one-minute GEX summary (walls, flip, net GEX, max pain) for SPX, and therefore ES, starts on June 29, 2026: about five months, or 107 sessions through November 27. It's now kept permanently, so it grows by a session every trading day and reaches a full year on June 29, 2027.
- Per-strike GEX split by expiration is kept for a rolling 60 days, so today it starts around October 1, and the oldest day drops off each night.
- These are the limits of what we hold, not of what the API exposes. The summary starts where it does because it, too, was trimmed to about 60 days until late August, when we began keeping it. We keep option prices back to April for our own backtesting tool, but without open interest, so they can't produce GEX.
- So December 2025 through November 2026 isn't possible. There's no backfill of older history scheduled, so I can't give you a delivery date. If that changes, I'll tell you.
- One change as a result of your note: we're going to keep the per-strike detail permanently instead of for 60 days, so what we hold now, from early October, will stay and build up the way the summary does. I'll confirm when it's in place.

**Frequency and fields**

- One snapshot per minute, 09:30 to 16:00 New York time. A minute exists only if we calculated it, so there are no filler rows.
- Summary fields: call wall, put wall, gamma flip, net GEX (whole chain, and at the current price), max pain, and call and put open-interest totals. Replay adds the pin strike.
- The call/put split of GEX and the per-strike profiles exist only inside the 60-day window. Older summary rows don't store the split.
- Per-strike by expiration, inside the window: /api/replay/frame returns one row per strike and expiration for a given minute, and /api/replay/range takes expirations=0dte (or specific dates) to scope a whole session.
- Coverage: the 40 strikes nearest the price in each expiration, within 3%, which for SPX works out to roughly ±1.3%. Until at least late September that was the nearest 3 expirations; by early November it was the nearest 10 plus the next two SPX monthlies. So for much of the summary history, the whole-chain figures cover only the next few sessions' expirations. I'll confirm the exact date of that change.
- Underlying price: the exact spot each calculation used is stored but isn't served by the history endpoints today. They give the minute's SPX price bar. Since September 8 each row is the last calculation in its minute, so its spot is close to that bar's close.
- Timestamps are ISO 8601 in UTC. A row is stamped at the start of its minute and holds the last calculation during that minute (before September 8, the first). Treat it as available at the end of the minute: since September 8, 95% of final writes have landed within 67 seconds of the minute's start. We record each row's write time but don't serve it yet.
- Units and signs: dollar gamma exposure is gamma × open interest × 100 × price² × 0.01, so dollars per 1% move. Calls are positive and puts negative, the traditional convention that models dealers as long calls and short puts. It's a disclosed assumption, not an observation. Net GEX is call plus put. Full definitions are at zerogex.io/methodology and api.zerogex.io/docs.

**Historical integrity**

- Recorded live: yes. Every stored row was written by our engine during that session, and nothing has been backfilled or reconstructed. The one exception: before October 1, SPX's 15:59 row could be overwritten after the close. We've confirmed it on 14 of 15 sessions from September 8 to 28, with data from as late as the next day. Drop the 15:59 row for sessions before October 1.
- Open interest is the clearinghouse's once-a-day figure, and we don't record which day's figure each minute used. Since October 19 we check for new open interest every 15 minutes; before that, it was loaded when our data streams restarted, after the close and after midnight. Until November 16, a defect meant a contract's open interest could rise but never fall, so where it dropped overnight we kept the older, higher number. And before August 24, a strike that entered our range during a session could carry no open interest until the next load, so its gamma read zero.
- Revisions: stored values haven't been revised, but the method changed several times, and rows carry no version field, so identify the changes by date:
  - August 7 to 17: the SPX gamma flip was empty for whole sessions.
  - September 8: rows changed from the first calculation in each minute to the last.
  - October 7 to 10: a new wall rule. Walls now hold their place unless price breaks out or a rival strike is 25% bigger.
  - October 19: a data vendor change, after which we solve implied volatility ourselves. From October 19 to 28 the SPX price we used refreshed only every 30 to 60 seconds.
  - Late September to early November: the chain depth change above.
  - November 16: the open-interest fix above.
  - November 22: contracts whose implied volatility can't be solved stopped adding estimated gamma (on a test book, net GEX had read about 8.6% high, and strikes near the price 30 to 37% high), and gamma on AM-settled SPX monthlies was corrected (it had read up to 3.9 times too high on expiry morning). That's the date of the change; I'll confirm when it went live.
- Two endpoints calculate some values when you request them. /api/gex/historical recalculates walls and net GEX from the per-strike detail wherever we still hold it (today, the last 60 days), using our older wall rule, and serves the stored values elsewhere, so its recent walls can differ from what we published. For walls exactly as published, use /api/replay/range at its default expirations. Replay recalculates per-strike call and put dollar values at the minute's closing price. We've also corrected how some endpoints serve history, and the API docs note each one.
- Missing, stale and zero:
  - A missing minute is an absent row. One trap: /api/replay/frame returns the latest row at or before the time you ask for, so compare its frame timestamp with the time you requested.
  - An empty level is null, not zero. For example, there's no flip when the profile has no clean crossing near the price.
  - If our options feed stops, we skip the minute, so a full stall shows as a gap. Partial staleness doesn't show: a contract carries its last quote for up to two hours, rows keep coming on the last SPX price for up to 15 minutes if the index feed stalls, and nothing in the history marks either.
  - Stored net GEX is never empty, so treat zero open-interest totals as nothing loaded, not as zero exposure.

**Using SPX levels with MES**

- We don't store ES history. ES levels are SPX levels converted when you request them, at theoretical cost of carry: our interest-rate and dividend assumptions, to the expiry of the active contract, moving to the next contract seven days before expiry. MES has the same price as ES, so the same levels apply.
- Each converted row names the ratio it used (basis_ratio), so you can reproduce it. But the rate and dividend assumptions are our current settings, not the ones in force on that date, and carry is fair value rather than the traded basis.
- For a backtest against your own futures data, I'd take our SPX levels and apply your own measured ES/SPX basis, minute by minute. That stays consistent across rolls and uses only what was known at the time. Dollar exposures aren't rescaled either way.

**Access, pricing and evaluation**

1. Earliest dates: the one-minute summary, June 29, 2026; per-strike and per-expiration profiles, about October 1, 2026 (a rolling 60 days today; see the change above).
2. The API covers the full span we hold, so a bulk archive wouldn't reach any further back. The summary is about 500 requests for the whole span with /api/gex/historical (90 rows each), or one request per session with /api/replay/range. Per-strike detail is one /api/replay/range request per session per expiration scope, or /api/replay/frame per minute. Set strike_band_pct=0.10 on range: the default band is ±4% around the session's closing price, which can clip strikes on a trend day. The history endpoints need the key in a header, so pull them from outside Sierra.
3. There's no separate historical-data charge and no quota: it's part of Pro at $59 a month. There's a per-minute rate limit per key. At about one request a second you won't reach it, and a 429 response says how long to wait.
4. Private automated trading on your own account is fine. Our terms license the data for your personal use and don't currently address keeping downloads after a subscription ends; if you get to that point, ask me and I'll give you a written answer. Please don't redistribute it or share your key.
5. Samples and coverage: there's nothing for December 2025. June 2026 has only June 29 and 30 (summary only), August has the summary and price but no per-strike detail, and November has everything above. Your key works until December 10, so you can pull any of it yourself. GET https://api.zerogex.io/api/replay/sessions?symbol=SPX&limit=180 is the coverage manifest: every session with its count of stored minutes (390 is a full session, so short and gappy days show up) and whether per-strike detail is still on file. Then, for example, /api/replay/range?symbol=SPX&date=2026-08-12 returns a whole session with the levels as published, and /api/replay/frame?symbol=SPX&ts=2026-11-20T15:00:00Z&strike_limit=4000 returns one minute by strike and expiration. If it would help, I'll also send a list of every gap and empty level.

I know this isn't the year you need. If it rules ZeroGEX out for now, cancel from your Account page before December 10 and you won't be charged. Either way, thank you for the careful questions. Several of them showed me where our history needs to be clearer.

Best,
Michael
Founder, ZeroGEX

## Follow-up queries (only if he asks)

On the box, from `~/zerogex-oa`: `make psql`, then:

```sql
-- F1. Per session since June 29: minutes stored vs expected, and empty levels.
--     Holidays (Jul 3, Sep 7, Nov 26) are excluded and Nov 27 closes at 13:00.
WITH params AS (
  SELECT CASE WHEN (now() AT TIME ZONE 'America/New_York')::time >= TIME '16:15'
              THEN (now() AT TIME ZONE 'America/New_York')::date
              ELSE (now() AT TIME ZONE 'America/New_York')::date - 1 END AS last_day
),
sessions AS (
  SELECT d::date AS d,
         CASE WHEN d::date IN (DATE '2026-11-27') THEN TIME '13:00' ELSE TIME '16:00' END AS close_et
  FROM params, generate_series(DATE '2026-06-29', params.last_day, INTERVAL '1 day') AS d
  WHERE EXTRACT(ISODOW FROM d) < 6
    AND d::date NOT IN (DATE '2026-07-03', DATE '2026-09-07', DATE '2026-11-26')
),
rows_et AS (
  SELECT (g.timestamp AT TIME ZONE 'America/New_York') AS ts_et,
         g.call_wall, g.put_wall, g.gamma_flip_point, g.total_net_gex, g.max_pain
  FROM gex_summary g
  WHERE g.underlying = 'SPX'
    AND g.timestamp >= TIMESTAMPTZ '2026-06-29 00:00:00 America/New_York'
)
SELECT s.d AS session,
       (EXTRACT(EPOCH FROM (s.close_et - TIME '09:30')) / 60)::int AS expected_minutes,
       COUNT(r.ts_et) AS stored_minutes,
       (EXTRACT(EPOCH FROM (s.close_et - TIME '09:30')) / 60)::int - COUNT(r.ts_et) AS missing_minutes,
       COUNT(r.ts_et) FILTER (WHERE r.call_wall IS NULL) AS empty_call_wall,
       COUNT(r.ts_et) FILTER (WHERE r.put_wall IS NULL) AS empty_put_wall,
       COUNT(r.ts_et) FILTER (WHERE r.gamma_flip_point IS NULL) AS empty_flip,
       COUNT(r.ts_et) FILTER (WHERE r.max_pain IS NULL) AS empty_max_pain
FROM sessions s
LEFT JOIN rows_et r
  ON r.ts_et >= s.d + TIME '09:30'
 AND r.ts_et <  s.d + s.close_et
GROUP BY s.d, s.close_et
ORDER BY s.d;

-- F2. Expirations in the chain per day: dates the 3 -> 10+2 depth change.
SELECT (g.timestamp AT TIME ZONE 'America/New_York')::date AS session,
       MIN(e.n) AS min_expirations, MAX(e.n) AS max_expirations, MAX(e.far) AS farthest_expiration
FROM gex_summary g
CROSS JOIN LATERAL (
  SELECT COUNT(*) AS n, MAX(k::date) AS far FROM jsonb_object_keys(g.max_pain_by_expiration) AS k
) e
WHERE g.underlying = 'SPX' AND g.max_pain_by_expiration IS NOT NULL
  AND (g.timestamp AT TIME ZONE 'America/New_York')::time BETWEEN TIME '10:00' AND TIME '15:30'
GROUP BY 1 ORDER BY 1;

-- F3. First SPX minute written by the Nov 22 code (it detects one of that
--     day's changes, the dealer vanna sign).
SELECT MIN(timestamp) AT TIME ZONE 'America/New_York' AS first_minute_on_nov22_code
FROM gex_by_strike
WHERE underlying = 'SPX' AND timestamp >= TIMESTAMPTZ '2026-11-22 00:00:00 America/New_York'
  AND put_vanna_exposure <> 0
  AND abs(dealer_vanna_exposure - (put_vanna_exposure - call_vanna_exposure)) <= 1e-6 * greatest(abs(put_vanna_exposure), 1);

-- F4. Regular-session SPX rows written more than 2 minutes after their minute
--     (visible from Sep 8, when write times started).
SELECT timestamp AT TIME ZONE 'America/New_York' AS minute_et,
       created_at AT TIME ZONE 'America/New_York' AS first_write_et,
       computed_at AT TIME ZONE 'America/New_York' AS last_write_et
FROM gex_summary
WHERE underlying = 'SPX'
  AND (timestamp AT TIME ZONE 'America/New_York')::time >= TIME '09:30'
  AND (timestamp AT TIME ZONE 'America/New_York')::time <  TIME '16:00'
  AND (computed_at > timestamp + INTERVAL '120 seconds' OR created_at > timestamp + INTERVAL '120 seconds')
ORDER BY timestamp;

-- F5. Table sizes, for decision 3 (cost of keeping per-strike detail).
SELECT c.relname, pg_size_pretty(pg_total_relation_size(c.oid)) AS total,
       c.reltuples::bigint AS est_rows,
       ROUND(pg_total_relation_size(c.oid) / NULLIF(c.reltuples, 0)) AS bytes_per_row
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
  AND c.relname IN ('gex_by_strike', 'gex_summary', 'option_chains', 'option_chains_archive')
ORDER BY pg_total_relation_size(c.oid) DESC;
```

F1 to F4 parse as PostgreSQL (checked with pglast) but haven't been run
against production.

## If he replies

- **"Can you backfill a year?"** Not without the vendor-history purchase, SPX
  licensing and the step 17 answer. Don't give a date.
- **He'll take what exists and wants the exact spot or write times.** Both are
  stored (`gex_profile.spot_price`, `gex_summary.computed_at`) but no history
  endpoint serves them. Adding them to replay frames is a zerogex-oa change.
- **He asks for per-strike open interest.** Stored in `gex_by_strike`, but
  `/api/replay/frame` drops it (replay.py:183-200). Same as above.
- **He stays and backtests on SPX + his own basis.** Remind him that the 15:59
  rows before Oct 1 and the Nov 22 change are break points, and that
  `/api/gex/historical` walls inside 60 days aren't the published ones.

## Worth knowing

- **Massimiliano's first point is probably real.** His complaint (Nov 29) was
  that on sharp down days the history's strikes don't follow the price.
  `/api/replay/range` centers its strike band on the session's **closing**
  price (database.py:4468-4476), although its own docstring says "around each
  bar's" (replay.py:360). A big move can leave the morning outside the band.
  That's a zerogex-oa fix, and it can wait.
- **Stale docs, can wait:** API_Guide.md:540 says live ES is "measured off the
  current tape" (it's carry since a94c8e6f, Sep 23), and
  `docs/design/backtesting-platform.md:116-118` says the archive has the same
  columns as `option_chains` (it drops OI and volume).
