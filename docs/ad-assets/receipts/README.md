# "Receipts" ad creative

Upload-ready images for the Receipts campaign. The plan, the post copy and the
links are in [`../../receipts-ad-campaign.md`](../../receipts-ad-campaign.md).

Every image comes in three sizes. Upload the size the placement asks for:

| Size | Use it for |
|---|---|
| `1080x1080` | X image ads, Reddit feed (1:1) |
| `1080x1350` | Reddit feed on phones (4:5), the better of the two on Reddit |
| `1200x628` | X website card (1.91:1) |

| Ad | What it says | Click goes to |
|---|---|---|
| `receipts-*` | No screenshots. Receipts. We post the SPX range every morning, grade it at 4 PM, and the misses stay up. | `/spx-gamma-levels` |
| `walls-*` | We tested 737 gamma walls. Flip side, wall size and time of day didn't predict a break; the index did. SPY 31%, SPX 31%, QQQ 50%, NDX 47%. | `/education/how-often-do-gamma-walls-break` |
| `map-*` | See where dealer hedging flips. The live gamma chart with the flip and both walls labeled, and the eight symbols with free levels pages. | `/spx-gamma-levels` (`/es-gamma-levels` for futures traders) |
| `offer-*` | Live dealer gamma, $39/mo, with live levels on all eight symbols. A receipt: $0.00 due today, $39/mo after 7 days. | `/pricing` |
| `sale-*` | The offer during the holiday sale: live dealer gamma, 40% off your first year, any plan, through December 31; Basic $23.40/mo instead of $39. A receipt: $23.40 due today, no trial. Runs in place of `offer-*` until the sale ends. | `/pricing` |

## Where the numbers come from

Nothing on these images is made up, and some of it can go out of date:

- **Wall figures** (`walls-*`): the 60-minute column of the table in
  `frontend/content/articles/how-often-do-gamma-walls-break.md` (SPY 31.1%,
  SPX 30.7%, QQQ 50.1%, NDX 46.8%). If the study is re-run, update the four
  bars in `generator.html` and re-render.
- **Price and trial** (`offer-*`): Basic monthly at $39 with the 7-day trial,
  from `frontend/core/billingPlans.ts`. If the price or the trial changes,
  stop running this ad until it is re-rendered.
- **Sale price** (`sale-*`): 40% off Basic monthly's $39 is $23.40, on every
  payment in a new member's first 12 months; the sale ends 11:59 PM ET,
  December 31, 2026. Stop running this ad when the sale ends: from January 1
  it is wrong. For another sale, change the percentage, the prices, the end
  date and the pill in `generator.html`, and re-render.
- **Symbols** (`map-*`, `offer-*`, `sale-*`): the eight in `frontend/core/symbols.ts`
  (`SYMBOLS`): SPX, SPY, QQQ, NDX, ES, NQ, NVDA and MSFT. If one is added or
  dropped, update the three ads in `generator.html` and re-render. The offer ad
  says "live levels", not "every second": the flip and walls are recomputed
  about once a minute, and only prices update every second.
- **Chart** (`map-*`): a crop of `assets/blog/zerogex-gamma-chart-live.png`
  (SPY, July 29, 2026) saved as `chart-crop.png`, with bigger copies of the
  chart's own flip and wall labels laid over it.

## Re-rendering

Edit `generator.html`, then:

    node docs/ad-assets/receipts/render.cjs          # all fifteen
    node docs/ad-assets/receipts/render.cjs offer    # one ad, three sizes

That needs Playwright. Without it, Chromium renders one image at a time; the
window size must match the size in the file name:

    chromium --headless=new --allow-file-access-from-files \
      --window-size=1080,1350 --screenshot=walls-1080x1350.png \
      "file://$PWD/docs/ad-assets/receipts/generator.html#walls-tall"

The hash is `#<ad>-<size>`, with `sq` for 1080x1080, `tall` for 1080x1350 and
`wide` for 1200x628. Fonts come from `frontend/app/fonts/` (Space Grotesk and
JetBrains Mono, the site's own).
