# ZeroGEX ad campaign: "Receipts"

*What to run, where, when, what it costs, and how to tell whether it's working.
December 2026 test, January 2027 scale-up. Images are in
[`ad-assets/receipts/`](./ad-assets/receipts/).*

## The short version

- **The idea.** Anyone can post a winning screenshot. ZeroGEX posts its grades.
  Every morning it commits to the day's SPX range, at 4 PM it grades it, and
  the misses stay on the site. The line: **"No screenshots. Receipts."**
- **Where.** X, which is already set up and approved, plus Reddit and Google
  Search, which are new (section 3).
- **When.** A two-week test, Monday December 7 to Friday December 18. Everything
  off over the holidays. The winners run from Monday January 4.
- **Cost.** About $900 for the test: $25 a day on each of the three channels.
  In January, spend grows only while a paying member costs under $120.
- **NVDA and MSFT.** The two stocks added in November get their own Google ad
  groups and appear on the `map` and `offer` images. The `receipts` and `walls`
  ads stay index-only (section 3).
- **The offer doesn't change.** Ads send people to the free levels page, and the
  7-day Basic trial with a card on file does the converting. The no-card trial
  brought in fewer paying members in November (`no-card-trial-runbook.md`).
- **One thing before January.** The server is close to full from the open to
  noon (section 11). The test adds little load. Scaling it would add new
  trialers at the slowest hour of the day, so finish the engine-box split
  before January 4.

---

## 1. Why this idea

Traders have seen a thousand screenshots of winning trades and trust none of
them. What they rarely see is a tool that writes its forecast down before the
open and grades it in public afterward. ZeroGEX already does that, every
trading day, and calls these its Receipts pages:

- [`/forecast`](https://zerogex.io/forecast): the morning commitment (projected
  range, expected volatility, levels with touch odds, never a direction call).
- [`/track-record`](https://zerogex.io/track-record): every graded session, with
  the misses named and dated.
- [`/scorecard`](https://zerogex.io/scorecard): what the signals did each day.
- [How Often Do Gamma Walls Actually Break?](https://zerogex.io/education/how-often-do-gamma-walls-break):
  737 wall tests, including the parts that didn't work.

So the ads claim accountability, not accuracy. Accountability is true every
single day and never goes stale. The hit rates live on those pages, where they
are always current and come with their caveats. That also keeps the ads clear of
the claims that get financial ads rejected.

The free SPX levels page is the right landing page: it already shows the
track-record line, today's levels, the trial button and the daily-email signup.

The forecast and the signals run on the six index products only (SPX, SPY,
QQQ, NDX, ES, NQ). NVDA and MSFT have levels and flow but no forecast, so their
ads sell the free levels, not the receipts.

## 2. The ads

Four new images, each in three sizes, plus the July hero as the control to beat.
Google Search runs text ads only (section 8).

| Ad | Job | Headline | Click goes to | Runs on |
|---|---|---|---|---|
| `receipts` | Trust (the hero) | No screenshots. Receipts. | `/spx-gamma-levels` | X, Reddit |
| `walls` | Curiosity | We tested 737 gamma walls. | the wall study | X, Reddit |
| `map` | Show the product | See where dealer hedging flips. | `/spx-gamma-levels` (`/es-gamma-levels` for futures traders) | X, Reddit |
| `offer` | Close | Live dealer gamma. $39/mo. | `/pricing` | X CONVERT only |
| control | The one to beat | Stop trading SPY blind. (`ad-assets/cold-1-dashboard.png`) | `/spx-gamma-levels` | X |

Sizes: `1080x1080` for X and Reddit, `1080x1350` for Reddit on phones (use it
where Reddit offers 4:5), `1200x628` for X website cards. The `offer` ad stays
off Reddit for now: Reddit can't retarget without its pixel, and the July
plan's rule holds here too: strangers go to the free page, the price goes to
people who have already been there.

## 3. Where it runs

### X (@ZeroGEXOptions)

Keep everything set up in July: the pixel and its events, the audiences, the
Converters exclusion, and the rule that WARM stays off until a retargeting pool
passes about 500 people (`twitter-ad-campaign.md`, sections 3, 5 and 9). Only the
ads change.

- **COLD** (Website traffic): `receipts`, `walls`, `map` and the control.
- **CONVERT** (Website conversions, optimizing for `TrialStart`): `offer` and
  the receipts post X-5 below.
- **Stop these July ads if any are still running.** COLD-1 and COLD-5 say the
  free levels refresh every second; the free pages run 15 minutes behind live.
  CONVERT-1 and CONVERT-5 quote $19 and $29, the summer promo; it's $39 and $59
  now.

Optional, once the test runs: your server writes a 4:10 PM post with the day's
grade, range held or broken, and a link to that day's receipt
(`zerogex-oa/src/jobs/forecast_tweet.py`). When it's posting, promoting one a
week, including a day the range broke, is this campaign in its purest form.
Those links carry no UTM, so judge them in X's own numbers.

### Reddit (new)

Reddit restricts ads for financial products, so expect a manual review and
perhaps a question about what you sell. Submit by Friday December 4 so the ads
are approved by Monday. If asked, the accurate description is: *"ZeroGEX is
market data and analytics software for options traders: charts and levels
computed from options market data. It is not a broker or an investment adviser,
does not hold or manage money, and does not give personalized advice."*

- **Campaign:** objective Traffic, United States only. Traffic, because the
  Reddit pixel isn't installed; the links below still let the admin page count
  signups and paying members from Reddit.
- **Ad group A, options:** communities r/options, r/thetagang, r/Daytrading,
  r/RealDayTrading. Ads: `receipts`, `walls`, `map` (4:5 where offered, else
  1:1), plus the founder post below.
- **Ad group B, futures:** r/FuturesTrading. Ads: `map` and `receipts`, both to
  `/es-gamma-levels`.
- If Reddit won't target one of those communities, use its closest interest
  group (investing or trading) rather than adding r/wallstreetbets.
- **Comments:** off on the image ads. On for the founder post only if you can
  answer them the same day; an unanswered question under a "we're transparent"
  post does more harm than no post.

### Google Search (new)

A small test is worth running now, and it ends before Google's new rules for
financial advertisers reach the US. People who search "nvda gex" or "spx gamma
levels" want exactly this, and the NVDA and MSFT pages are still climbing in
organic search.

- **The risk.** Google announced on October 20 that from early 2027 it will ask
  US advertisers of certain financial services to prove they're licensed. It
  hasn't published which businesses that covers; where the check already runs,
  "brokerages and day trading" is one of the categories. If it covers analytics
  software, these ads stop then, because ZeroGEX holds no financial license to
  show. Google may also reject the ads under its trading rules. A rejection
  costs nothing, and the test is over by December 18 either way.
- **Campaign.** Search network only (turn off Display and Search Partners),
  United States, English. $25 a day, December 7 to 18. Bidding: Maximize
  clicks, with a maximum cost-per-click limit of $2. No Google tag is needed:
  the links in section 6 credit signups to `google`.

Three ad groups, one responsive search ad each (copy in section 8):

| Ad group | Keywords (phrase match) | Click goes to |
|---|---|---|
| SPX | spx gamma levels, spx gex, spx gamma exposure, 0dte gamma levels, gamma exposure chart, gex levels | `/spx-gamma-levels` |
| NVDA | nvda gex, nvda gamma exposure, nvda gamma levels, nvidia gamma exposure, nvda call wall | `/nvda-gamma-levels` |
| MSFT | msft gex, msft gamma exposure, msft gamma levels, microsoft gamma exposure | `/msft-gamma-levels` |

- **Negative keywords** (campaign level): zerogex, "zero gex", squeeze,
  definition, meaning. About 80% of organic search clicks are already name
  searches (`seo/2026-11-28-volland-unusual-whales-comparisons.md`), and
  "gamma squeeze" or definition searches are mostly people learning.
- **ES and NQ stay out.** `/nq-gamma-levels` is already the site's
  second-biggest source of search clicks, and Reddit group B covers futures
  traders.

### NVDA and MSFT

They get their own Google ad groups and now appear on the `map` and `offer`
images. There's no stock-only image ad on X or Reddit in December; if the
Google stock ad groups bring in paying members, make one for January. The
`receipts` and `walls` ads stay index-only: no forecast or signal model runs on
a stock (`frontend/content/help/platform/data-coverage.md`), and the wall study
covered SPY, SPX, QQQ and NDX only.

## 4. Calendar

| When | What |
|---|---|
| Fri Dec 4 to Sun Dec 6 | Set up Reddit and Google, upload the ads, swap the X ads (about 3 hours). Section 10. |
| Mon Dec 7 to Fri Dec 18 | The test. Leave it alone apart from the mid-test check. Dec 18 is the quarterly options expiration, a day GEX traders watch closely, so keep everything on through it. |
| Mon Dec 14 | Mid-test check (section 7). |
| Fri Dec 18, after the close | Pause everything. |
| Sat Dec 19 to Sun Jan 3 | Off. A 7-day trial started then runs through Christmas or New Year's and the thinnest market of the year, so it judges the product on its quietest days. |
| Mon Dec 28 | Read the test. Every trial from the test has ended by then. Pick the winners. |
| Mon Jan 4 to Fri Feb 12 | Run the winners and grow the spend while the numbers hold. Jan 15 is monthly options expiration; markets are closed Mon Jan 18. |

## 5. Budget

- **Test:** $25 a day each on X, Reddit and Google, so about $900 for the
  twelve days. Google may spend less: these searches are few. If July ads are
  still running on X, replace them with these rather than adding budget on
  top.
- **January:** start at $50 a day behind the winning channel and ads. Raise it
  20 to 30% every three or four days while a paying member costs under $120.
  Stop raising the first time it doesn't.
- **Why $120:** about three months of Basic at $39. It's a starting bar. Pro and
  annual members are worth more; once you know how long the average member
  stays, raise it.

Two weeks at $25 a day won't produce enough paying members to call a winner on
its own: expect a handful per channel at most. It will produce enough clicks and
signups to drop the weak ads and spot a weak channel. The paying-member read
becomes reliable in January.

## 6. Links

Use these exactly. `utm_source` is what the admin "Conversion by Source" table
and your signup records group by: `x` for X (a `twitter` tag is folded into it
anyway), `reddit` for Reddit and `google` for Google. The other tags label the
ad in PostHog.

**X**

| Ad | Link |
|---|---|
| `receipts` | `https://zerogex.io/spx-gamma-levels?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=receipts` |
| `walls` | `https://zerogex.io/education/how-often-do-gamma-walls-break?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=walls` |
| `map` | `https://zerogex.io/spx-gamma-levels?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=map` |
| control | `https://zerogex.io/spx-gamma-levels?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=control` |
| `offer` | `https://zerogex.io/pricing?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=offer` |
| X-5 | `https://zerogex.io/pricing?utm_source=x&utm_medium=paid&utm_campaign=receipts&utm_content=receipts_convert` |

**Reddit**

| Ad | Link |
|---|---|
| `receipts` (A) | `https://zerogex.io/spx-gamma-levels?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=receipts` |
| `walls` (A) | `https://zerogex.io/education/how-often-do-gamma-walls-break?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=walls` |
| `map` (A) | `https://zerogex.io/spx-gamma-levels?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=map` |
| founder post (A) | `https://zerogex.io/spx-gamma-levels?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=founder` |
| `map` (B) | `https://zerogex.io/es-gamma-levels?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=map_es` |
| `receipts` (B) | `https://zerogex.io/es-gamma-levels?utm_source=reddit&utm_medium=paid&utm_campaign=receipts&utm_content=receipts_es` |

**Google** (each ad group's final URL)

| Ad group | Link |
|---|---|
| SPX | `https://zerogex.io/spx-gamma-levels?utm_source=google&utm_medium=paid&utm_campaign=receipts&utm_content=spx` |
| NVDA | `https://zerogex.io/nvda-gamma-levels?utm_source=google&utm_medium=paid&utm_campaign=receipts&utm_content=nvda` |
| MSFT | `https://zerogex.io/msft-gamma-levels?utm_source=google&utm_medium=paid&utm_campaign=receipts&utm_content=msft` |

Attribution is first touch: someone who first arrives from X and later from
Reddit or Google counts as X.

## 7. How to read it

**During the test, nothing daily.** Glance at spend in each ads manager if you
like. Once each ad has about 2,000 impressions, pause the one with the lowest
click-through rate in each ad group and keep the rest.

**The numbers that decide it**, per channel, from your own database. Signups
from the test window, how many are in a trial now, and how many are paying:

```bash
sqlite3 -header -column /var/lib/zerogex/auth.db "
SELECT COALESCE(signup_utm_source, '(none)') AS source,
       COUNT(*) AS signups,
       SUM(CASE WHEN subscription_status = 'trialing' THEN 1 ELSE 0 END) AS in_trial,
       SUM(CASE WHEN subscription_status = 'active' THEN 1 ELSE 0 END) AS paying
  FROM users
 WHERE created_at >= '2026-12-07' AND created_at < '2026-12-19'
   AND deleted_at IS NULL
 GROUP BY 1 ORDER BY signups DESC;"
```

Divide each channel's spend (from its ads manager) by its row:

| When | Measure | Good | Act |
|---|---|---|---|
| Mon Dec 14 | spend ÷ (in_trial + paying) = cost per trial | under $36 | over $75 with $150 or more spent: halve that channel's budget and keep only its best ad. A channel under $150 keeps running. |
| Mon Dec 28 | spend ÷ paying = cost per paying member | under $120: scale it in January | $120 to $240: run it again at test budget for two weeks in January. Over $240, or none paying: stop it |

$36 is $120 times 0.30: in October and November, about 3 in 10 card-first
trials became paying members (46 of 154).

Also look at the total: Admin, Monitoring, Growth, "Day by day", daily signups
for Dec 7 to 18 against the two weeks before. Last-click attribution
under-credits ads that people see first and act on later, as the July X log
found, so a lift in the total counts even when a channel's own row looks thin.

## 8. The copy

Everything here is ready to paste. X posts are under 280 characters and card
headlines under 70.

### X

**X-1 · `receipts` · COLD**
> Anyone can post a screenshot of a winning trade.
>
> We post the day's $SPX range before the open, grade it at 4 PM, and leave the misses up.
>
> Today's gamma levels are free. No signup.

Card headline: `No screenshots. Receipts.`

**X-2 · `walls` · COLD**
> We tested 737 gamma walls on $SPY $SPX $QQQ $NDX.
>
> Side of the flip, wall size, time of day: none of them predicted a break. The index did.
>
> S&P walls broke within an hour about 3 times in 10. Nasdaq walls, about half the time.

Card headline: `How often do gamma walls actually break?`

**X-3 · `map` · COLD**
> Above the gamma flip, dealer hedging tends to absorb moves. Below it, the same hedging tends to amplify them.
>
> Know where the flip is before you trade.
>
> Today's flip and walls for $SPX $SPY $QQQ $NDX, free on a 15-minute delay.

Card headline: `Today's gamma flip and walls, free`

**X-4 · `offer` · CONVERT**
> Live dealer gamma for $SPX $SPY $QQQ $NDX, ES, NQ, $NVDA and $MSFT.
>
> $39 a month, and the first 7 days are free on Basic monthly. Card on file, nothing charged for 7 days, cancel from your account page.

Card headline: `Start 7 days free`

**X-5 · `receipts` · CONVERT**
> We grade our own forecast every day at 4 PM, and the misses stay on the site.
>
> If that's the kind of tool you want, try the live desk free for 7 days. Basic monthly, $39 a month after the trial.

Card headline: `Try the live desk free for 7 days`

**Control · `ad-assets/cold-1-dashboard.png` · COLD** (the July hero, with its
claims corrected)
> Stop trading SPY blind.
>
> Call walls, put walls and the gamma flip for $SPX $SPY $QQQ $NDX.
>
> Today's levels are free on a 15-minute delay. Live from $39/mo.

Card headline: `Free daily gamma levels: SPX, SPY, QQQ, NDX`

### Reddit

Reddit shows the headline above the image and cuts it off on phones after about 100 characters, so each one leads with its point. Keep the button on **Learn More**.

| Ad | Headline |
|---|---|
| `receipts` | We grade our SPX forecast every day at 4 PM and keep the misses up. No screenshots, just receipts. |
| `walls` | We tested 737 gamma walls. Flip side, wall size and time of day didn't predict a break. The index did. |
| `map` (A) | Free daily gamma flip, call wall and put wall for SPX, SPY, QQQ and NDX. 15-minute delay, no signup. |
| `map` (B) | Free daily ES gamma levels: the flip, call wall and put wall. 15-minute delay, no signup. |
| `receipts` (B) | We grade our forecast every day at 4 PM and keep the misses up. No screenshots, just receipts. |

**Founder post** (ad group A). Reddit's text ad format, in your voice. Edit it
into your own words before it runs; it should sound like you, because it is
you.

Title: `I built a GEX tool and grade its forecast in public every day. Here's the record, misses included.`

> I'm Michael. I design the models behind ZeroGEX, write the code (with help from AI tools) and answer the support emails myself.
>
> Every morning before the open it posts a projected range for SPX. At 4 PM it grades that range against the close, and every graded day stays on the site, the misses too: zerogex.io/track-record
>
> I also measured how often gamma walls actually break, across 737 tests. Almost nothing I expected to predict a break did; the index mattered more than anything else. The write-up includes the parts that didn't work: zerogex.io/education/how-often-do-gamma-walls-break
>
> Today's levels for SPX, SPY, QQQ, NDX, ES, NQ, NVDA and MSFT are free on a 15-minute delay, no signup. The live version is $39 a month, with a 7-day free trial on Basic monthly.
>
> Questions welcome. I'll answer them here.

If your Reddit account doesn't offer the text format, use the title as the
headline of the `receipts` image ad instead.

### Google Search

One responsive search ad per ad group. Google mixes the headlines (30
characters at most) and descriptions (90 at most) itself; pin nothing. Display
path: `zerogex.io/SPX/Gamma-Levels`, with NVDA or MSFT in place of SPX.

**SPX ad group.** Headlines:

- SPX Gamma Levels, Free
- Free Daily SPX GEX Levels
- Gamma Flip and Call/Put Walls
- See Where Dealer Hedging Flips
- No Signup for Free Levels
- SPX Forecast Graded at 4 PM
- Our Misses Stay Published
- No Screenshots. Receipts.
- Live Levels From $39/mo
- 7-Day Free Trial on Basic
- SPX, SPY, QQQ, NDX, ES and NQ

Descriptions:

- Today's SPX gamma flip, call wall and put wall. Free, 15 minutes behind, no signup.
- We post the SPX range before the open and grade it at 4 PM. The misses stay on the site.
- Live levels on 8 symbols, NVDA and MSFT included, from $39/mo. Trial on Basic monthly.
- Dealer positioning is modeled from the options chain. Not investment advice.

**NVDA ad group.** Headlines:

- NVDA Gamma Levels, Free
- NVDA GEX: Flip and Walls
- NVIDIA Dealer Gamma Today
- Free NVDA Call and Put Walls
- No Signup for Free Levels
- Live NVDA Levels From $39/mo
- 7-Day Free Trial on Basic
- Plus SPX, SPY, QQQ and NDX

Descriptions:

- Today's NVDA gamma flip, call wall and put wall. Free, 15 minutes behind, no signup.
- Live on Basic with SPX, SPY, QQQ, NDX, ES, NQ and MSFT. 7-day free trial on Basic monthly.
- Dealer positioning is modeled from NVDA's options chain. Not investment advice.

**MSFT ad group.** Headlines:

- MSFT Gamma Levels, Free
- MSFT GEX: Flip and Walls
- Microsoft Dealer Gamma Today
- Free MSFT Call and Put Walls
- No Signup for Free Levels
- Live MSFT Levels From $39/mo
- 7-Day Free Trial on Basic
- Plus SPX, SPY, QQQ and NDX

Descriptions:

- Today's MSFT gamma flip, call wall and put wall. Free, 15 minutes behind, no signup.
- Live on Basic with SPX, SPY, QQQ, NDX, ES, NQ and NVDA. 7-day free trial on Basic monthly.
- Dealer positioning is modeled from MSFT's options chain. Not investment advice.

The stock pages show the stock's levels first, then the six index products;
they don't show each other, which is why the stock ads say "Plus SPX, SPY, QQQ
and NDX" and name the other stock only as part of the paid plan.

## 9. Rules for anything you write later

- **Say:** posted before the open, graded at 4 PM, misses published, modeled from
  the options chain, never a direction call. All true every day.
- **Don't quote a hit rate in an ad.** It changes daily, and the track-record page
  explains it with its caveats. Point to it instead.
- **Free means delayed.** The free pages are 15 minutes behind; "live" belongs
  only to the paid plans. "Every second" is true of prices only: the flip and
  walls are recomputed about once a minute
  (`frontend/content/help/platform/data-coverage.md`).
- **Wall figures:** only the study's four, with "within an hour" and the dates
  (late June to early September 2026).
- **NVDA and MSFT:** levels and flow only. No forecast, no signals and no place
  in the wall study, so never imply a graded record on a stock.
- **Price:** Basic $39 a month, Pro $59. Only Basic monthly has the 7-day trial,
  with a card on file. Every other plan is paid up front under the 7-day
  money-back guarantee, except a purchase at a sale price: since the Terms of
  December 3, 2026, those are final. Don't promise the guarantee in an ad that
  runs during a sale.
- **Folds of Honor:** "3% of every subscription goes to Folds of Honor", as on
  `/giving`.
- **No** win rates, no "signals that make money", no customer quotes, and no
  competitor names in the ads or the Google keywords. The comparison pages make
  the price case.

## 10. Launch checklist

1. **X Ads Manager.** Pause the four July ads named in section 3 if they are
   running. In COLD, add X-1, X-2, X-3 and the control; in CONVERT, add X-4 and
   X-5. Use the images and links above, and set the end date to Friday
   December 18.
2. **Reddit.** Create the ads account at ads.reddit.com and add a card. Build the
   campaign and ad groups from section 3, paste the headlines from section 8 and
   the links from section 6, schedule it to start Monday December 7 and end
   Friday December 18, and submit by Friday December 4.
3. **Google Ads.** Create the account at ads.google.com and switch to Expert
   Mode rather than the Smart campaign it suggests. Add billing, and complete
   advertiser verification if Google asks. Build the campaign and the three ad
   groups from section 3, paste the ads from section 8 with the links from
   section 6, and set the end date to Friday December 18. If Reddit or Google
   approval runs past Monday, start the others on time and add the late one
   when it clears.
4. **Check the links.** Open one X, one Reddit and one Google link in a private
   window. Each should load the right page; a few minutes later the admin
   "Conversion by Source" table shows a visit under `x`, `reddit` or `google`.
5. **Calendar reminders:** Mon Dec 14 (mid-test check), Fri Dec 18 after the close
   (pause everything), Mon Dec 28 (read the test), Mon Jan 4 (relaunch the
   winners).

## 11. Before scaling in January: server capacity

In the check run on December 2, CPU averaged 88 to 94% from 10 AM to noon,
with peaks of 98%, and one request in twenty took more than 2 seconds from the
open on (`outreach/2026-11-30-truong-slow-page-changes.md`). Day traders lean on
the live desk hardest at the open, which is exactly when it is slowest, and slow
pages cost trials: one in September was canceled 14 minutes in with "webpage
loading very slow". The engine-box split in
`zerogex-oa/docs/runbooks/engine_box_split.md` is the written-up fix. The test
budget won't move the load; a scaled campaign adds new trialers at the worst
hour, so do the split before January 4.
