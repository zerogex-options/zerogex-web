# Joaquin Rodriguez: "Can I see how your dashboard looks like?" (2026-11-21)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Sat Nov 21, from joaquinr8@gmail.com, as a reply to the automatic
"Verify your ZeroGEX email" message sent at 3:47 PM that day, so he had just
registered:

> Can I see how your dashboard looks like?

Signed "Joaquin Rodriguez, JLM Group, LLC/ Triple 8 Enterprises", with a link
to a promotional-products catalog. Nothing says what he trades.

> **Status:** first reply sent as drafted (confirmed Tue Nov 24). He wrote
> back that he trades ES and asked whether the levels are converted for it
> (second draft, "Follow-up: he trades ES"; not recorded as sent). By Sat
> Nov 28 he had written again in a new thread, "INDICATOR FOR NINJA": he has
> our NinjaTrader indicator and can't find where to paste it. Account check
> passed (`tier` is `pro`) and that reply went out as drafted. He answered
> that he got "a lot of errors" and will wait until Monday to talk to
> NinjaTrader. The reply asking for the error list went out the same day.
> He says the errors are NinjaTrader's and older than our indicator, and asks
> whether we only show the major walls. That draft was never sent: at 5:32
> PM he wrote again, asking whether the levels are off and how to get closer
> ones. One combined draft answers both ("Follow-up: are the levels off?", at
> the end) and is unsent.

## The read

- **He hasn't seen the dashboard anywhere yet.** Registering lands on the
  pricing page (`app/register/RegisterClient.tsx`), which lists features but
  shows no dashboard. Signing in later lands on `/dashboard`, a Basic page, so
  a free account gets the "choose a plan" screen instead (`core/basicWall.ts`),
  with a four-card picture. He wants to see the real thing before he pays.
- **Answer with a picture, a free look, then the way in.**
  - *Picture:* there's no full-dashboard screenshot on file
    (`assets/blog/zerogex-dashboard-overview.png` is four cards,
    `docs/ad-assets/cold-1-dashboard.png` is an ad), so you take one.
  - *Free look:* the Gamma Terminal's free preview at `/chart`. SPY, about 15
    minutes delayed, no plan or sign-in needed (`app/chart/page.tsx`). It's the
    same chart that sits in the middle of the dashboard. Checked Sat Nov 21 at
    about 5 PM ET: it renders for a logged-out visitor and shows Friday's close.
- **Two ways in, and they exclude each other. Say so once.** He's a brand-new
  account that has never held a subscription, so the Black Friday sale applies
  to him (`docs/black-friday-2026-runbook.md`): Basic at $19.50 a month for 12
  payments, paid today, under the 7-day money-back guarantee. The free trial
  runs at the regular $39. Starting the trial costs him the sale: the page
  won't sell it while he holds a subscription, and after the trial he's no
  longer first-time. Either way he has seven days to back out at no cost.
- **The trial asks for a card right now.** The live pricing page renders the
  card-first wording ("Your card is collected at signup but isn't charged until
  the trial ends") and its `noCardTrial` is false, checked at the same time.
  The draft says so. If you turn the no-card trial back on before sending, use
  the swap under the draft.
- **Verification comes first.** Checkout needs a verified email. His link
  expires 24 hours after 3:47 PM, so Sunday afternoon. Signed in, the pricing
  page shows a yellow banner with a Resend button
  (`components/VerifyEmailBanner.tsx`). The draft says "if you haven't
  already", so it works whether or not he has clicked it.
- **Automatic mail will cross with yours. Nothing to do.** Still unverified two
  hours after signup, he gets "Finish setting up your ZeroGEX account".
  Verified with no checkout, he gets "Quick note from Michael at ZeroGEX",
  which pitches the trial. Neither contradicts the draft.
- **Ask what he trades.** The dashboard covers SPX, SPY, QQQ, NDX, ES and NQ.
  His answer says which pages to point him to, and whether we cover his market
  at all.

## Check first (10 seconds)

The draft offers the trial and the sale, which only fit if he hasn't started
either. Read-only:

```bash
sudo sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT email, tier, created_at, email_verified_at, stripe_subscription_id, subscription_status FROM users WHERE lower(email) = 'joaquinr8@gmail.com';"
```

`tier` should read `public` and `stripe_subscription_id` should be empty. If it
has a value, he has already started a trial or bought a plan: send only the
first two paragraphs and the last one.

## Before sending: the screenshot

Open the Main Dashboard on SPX from your own account and take one screenshot of
the top of the page: the Key Levels strip and the Gamma Chart. Crop it to the
page itself (no browser bar, no admin menu) and attach it to the reply. If
you'd rather not attach one, use the no-screenshot first paragraph under the
draft.

## Draft

Reply in the same thread.

Hi Joaquin,

Thanks for signing up! I've attached a screenshot of the Main Dashboard. The key levels run across the top: the gamma flip, the call and put walls, and max pain. Below them, the Gamma Chart draws those same levels right on the price candles, and further down are the flow, volatility and signal readings.

You can also try the chart yourself right now, free and without a plan. The free version shows SPY, delayed about 15 minutes: https://zerogex.io/chart

To use the full dashboard with live data, first click the yellow "Verify email" button in the email you replied to, if you haven't already. If that link has expired, sign in and click "Resend" on the pricing page for a new one. Then there are two ways in, both at https://zerogex.io/pricing:

1. A 7-day free trial of Basic. You enter a card to start it, but nothing is charged until the trial ends, and if you cancel before then you pay nothing. After the trial, Basic is $39 a month.

2. Our Black Friday sale, through Tuesday, December 1: 50% off your first year, so Basic is $19.50 a month for your first 12 months, then $39. You pay when you sign up instead of starting with a trial, but you're covered by our 7-day money-back guarantee: if ZeroGEX isn't for you, you can get a full refund from your Account page within 7 days of paying.

One thing to know: the sale is only for members who haven't had a trial or a plan before, so if you'd like the half-price year, choose it instead of the trial.

The dashboard covers SPX, SPY, QQQ, NDX, ES and NQ. What do you trade? Tell me and I'll point you to the pages that fit best.

Best,
Michael
Founder, ZeroGEX

**No screenshot?** Replace the first paragraph with:

Thanks for signing up! The Main Dashboard puts the key levels across the top: the gamma flip, the call and put walls, and max pain. Below them, the Gamma Chart draws those same levels right on the price candles, and further down are the flow, volatility and signal readings.

**No-card trial back on?** Replace item 1 with:

1. A 7-day free trial of Basic, with no card needed. Nothing is charged: add a card before it ends to keep the plan, or let it end and pay nothing. After the trial, Basic is $39 a month.

## If he replies

- **He asks what something on the screenshot means.** "Reading the Dashboard"
  walks through every section: https://zerogex.io/help/platform/dashboard
- **He wants to see it move before paying.** GEX Replay is free with no
  sign-in: pick a symbol and a recent session and step through it minute by
  minute. https://zerogex.io/replay
- **He starts the trial, then asks for the sale price.** The page won't sell it
  mid-trial. The runbook leaves that to you, by hand (section 6).
- **He takes the trial and says it felt short.** A trial started now spans
  Thanksgiving week (closed Thursday, early close Friday). Extending is
  `make extend-trial EMAIL=joaquinr8@gmail.com EXTEND_DAYS=2 DRY_RUN=1`, then
  the same with `YES=1`.
- **He trades something we don't cover** (anything outside SPX, SPY, QQQ, NDX,
  ES, NQ, NVDA and MSFT). Say so plainly, with no dates.
- **He asks for a call or a demo.** Same answer as Mahesh (Nov 5): a
  one-person company, so no calls, but happy to answer anything by email.

## Follow-up: he trades ES (received by Tue Nov 24)

Same thread:

> Hi Michael,
>
> Sorry, I must have missed your previous email.
>
> I trade ES and am interested to know how this could help me. Do you have the
> levels converted for ES?
>
> Thanks,
> Joaquin

### The read

- **Yes, and lead with it.** ES is a first-class symbol. Its levels are the
  SPX book projected onto the ES price at fair value (cost of carry to the
  contract's expiry), on the contract carrying the volume, ESZ26 until the
  December roll. MES takes the same levels. Source: the help center's Data
  Coverage page (`content/help/platform/data-coverage.md`), which also says
  they "can sit slightly off when futures trade rich or cheap" to fair value.
- **"Converted" tells you he knows the basis.** So the draft names the method
  in one phrase (fair value, cost of carry) and stops there. An ES trader can
  reason from that. No number for the gap: we don't have a typical one.
- **The free ES page answers it on the spot.** `/es-gamma-levels`, about 15
  minutes delayed, checked Tue Nov 24 at about 3:40 PM ET: it renders, shows
  ESZ26, and says the conversion in its intro.
- **Expect "Gamma Flip Unresolved" when he clicks.** Friday's SPX page and
  today's ES page were both deep short gamma (net GEX about −$33B and −$35B)
  and published no flip. The page explains why, but the draft says it once so
  it doesn't read as broken, in close to the words JP got (Oct 12).
- **Overnight is the honest caveat for a futures trader.** We price the SPX
  options in the regular session only, so ES trades overnight against the
  4:00 PM ET levels until the 9:30 AM ET open. Careful with the wording: SPX
  options do trade overnight (Cboe's extended hours). It's our computation
  that stops, so the draft says "we compute".
- **The platform decides the plan.** NinjaTrader, Sierra Chart and Bookmap
  indicators update themselves and need Pro. TradingView and thinkorswim
  can't fetch data, so their free scripts take the numbers by hand
  (`docs/integrations.md`). Ask which he uses.
- **One line on the sale, with Pro's price.** First-time members only,
  through Tue Dec 1. Pro is $29.50 a month for 12 payments, then $59 (live
  pricing page, checked Tue Nov 24). Basic's sale price was in the first
  reply.
- **Wall study, quoted the way the site does.** 737 tests, "S&P walls held
  about two times in three within the hour"
  (`content/articles/how-often-do-gamma-walls-break.md`). It's a base rate,
  and the article says so.

### Check first (10 seconds)

Same query as before:

```bash
sudo sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT email, tier, created_at, email_verified_at, stripe_subscription_id, subscription_status FROM users WHERE lower(email) = 'joaquinr8@gmail.com';"
```

If `stripe_subscription_id` has a value, he's already on a trial or a plan:
drop the last paragraph (the sale). A trial can't take the sale price from the
page.

### Draft

Reply in the same thread.

Hi Joaquin,

No problem at all, thanks for getting back to me.

Yes, ES is its own symbol on ZeroGEX. Since ES and SPX track the same index, the levels come from the SPX options and are converted to ES prices at fair value (the cost of carry to expiry), on the contract carrying the volume, which is December right now. They work on MES as is. Here are today's ES levels, free and delayed about 15 minutes: https://zerogex.io/es-gamma-levels

How it can help an ES trader comes down to two things:

1. Where price may react. The call wall and put wall are the strikes with the most call and put gamma, and they often act as resistance and support. In our study of 737 wall tests, S&P walls held about two times in three within the hour: https://zerogex.io/education/how-often-do-gamma-walls-break. You see them in ES prices before price gets there.

2. What kind of day it is. Above the gamma flip, dealer hedging tends to dampen moves, so ranges and pinning are more common. Below it, hedging tends to amplify moves, so trends can run. If the flip reads "unresolved" when you look, that's deliberate: when it sits too far from price to be tradable, we leave it blank rather than draw a misleading line.

One thing to know as a futures trader: we compute the levels from the SPX options during the regular session, so overnight they hold where they stood at the 4:00 PM ET close and update again at the 9:30 AM ET open. The ES price itself stays live through the night.

Which platform do you chart ES on? With Pro, our NinjaTrader, Sierra Chart and Bookmap indicators draw the levels on your chart and keep them current through the day. On TradingView and thinkorswim, our free script plots them, but you type in the day's numbers yourself, because those platforms can't pull in outside data. Setup for each is here: https://zerogex.io/integrations

If Pro fits, it's $29.50 a month for your first 12 months (then $59) in our Black Friday sale, which runs through Tuesday, December 1.

Best,
Michael
Founder, ZeroGEX

### If he replies

- **NinjaTrader, Sierra Chart or Bookmap.** That's Pro. Send the platform's
  page (https://zerogex.io/ninjatrader-indicator,
  https://zerogex.io/sierra-chart-indicator or
  https://zerogex.io/bookmap-indicator). On an ES chart he sets the
  indicator's Symbol to ES (`docs/ninjatrader-indicator.md`, "ES and NQ").
  If he'd rather pay once, Pro annual is $149.50 for the first year in the
  sale.
- **SabrTrader.** Also Pro: SabrTrader built its own ZeroGEX connector, so
  he pastes his Pro API key under Connections → Levels. Steps are on
  https://zerogex.io/integrations.
- **TradingView or thinkorswim.** Basic covers the live levels on the site,
  and the free script takes them by hand:
  https://zerogex.io/tradingview-indicator or
  https://zerogex.io/thinkorswim-indicator. Don't promise auto-updating
  there: the platforms block it.
- **Another platform** (Tradovate, TopstepX, Quantower, MotiveWave). No
  indicator for it. Say so plainly, with no dates; the website runs next to
  any platform.
- **Our ES levels differ from his own conversion or another site's.** Ours
  are the SPX book at carry. A traded-basis conversion, or levels built from
  SPY, land elsewhere, and ours can sit a little off when ES trades rich or
  cheap to fair value.
- **He started the trial and asks for the sale price.** As before: the page
  won't sell it mid-trial, so it's your call, by hand (runbook section 6).

## Follow-up: where to paste the NinjaTrader indicator (received by Sat Nov 28)

New thread, subject "INDICATOR FOR NINJA":

> Hi Mike,
>
> Where do i need to paste it? Is not letting me paste in any window.

Attached: a screenshot of NinjaTrader 8's **New Indicator** window, open on
its **General** page (Name and Description boxes; Back, Next, Generate and
Cancel buttons).

### The read

- **Our page sent him there, and it skips a step.** With no packaged import
  published, step 2 of the NinjaTrader section
  (`frontend/components/PlotOnNinjaTrader.tsx`) says to open the NinjaScript
  Editor, right-click Indicators → New Indicator, "paste in the downloaded
  file", and press F5. New Indicator opens NinjaTrader's setup wizard, which is
  his screenshot, and the wizard has no box for code. Clicking **Generate**
  creates a starter file and opens it in the editor, and the code goes there.
  The page never mentions Generate. The draft owns that in one line.
- **"Not letting me paste in any window" points to a second gap.** "Paste in
  the downloaded file" doesn't say to copy the text out of the file first.
  Copying the file itself in File Explorer puts a file on the clipboard, not
  its text, and a text box ignores it. That's a likely reading, not a certain
  one, so the draft has him open it in Notepad and copy the text either way.
- **The one-step import isn't an option.** `NT_PACKAGE_PATH` is null in
  `frontend/core/ninjaTraderManifest.ts`, and the archive in
  `assets/ninjatrader/` fails `scripts/verify-ninjatrader-package.py` today:
  it holds an older build, named `EDQUANTGAMMA`. Don't send it by hand.
  Paste-and-compile is the only current route.
- **He's almost certainly on Pro.** The download only renders for Pro
  (`useHasTierAccess('pro')`), and only Pro can generate an API key
  (`frontend/app/api/account/api-keys/route.ts`). The check below confirms it.
- **Name the file to match the code.** Typing `ZeroGexGammaLevels` in the
  wizard gives the file the same name as the class inside it, so a later
  update means opening the obvious file.
- **Leave Symbol on AUTO.** That's the default, and it reads the chart's
  instrument: ES gives ES levels, and MES maps to ES too (`ChartSymbol()` in
  `frontend/public/ninjatrader/ZeroGexGammaLevels.cs`).
- **A weekend install works.** The indicator fetches once as it loads, so on a
  closed market it draws the last session's levels, and the info panel reads
  "updated 1d ago" with no warning attached (`Age()` in the same file). The
  draft says so, so a weekend setup doesn't read as broken.
- **The page fix is on `claude/ninjatrader-paste-steps`:** the same steps as
  the draft. Sending this reply doesn't depend on it.

### Check first (10 seconds)

```bash
sudo sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT email, tier, subscription_status, stripe_subscription_id FROM users WHERE lower(email) = 'joaquinr8@gmail.com';"
```

`tier` should read `pro`. If it doesn't, don't send the draft as is: below
Pro he can't generate a key, so the indicator would install and then sit on
"no API key set". Ask him whether he'd like Pro, and send the steps once he
has it.

### Draft

Reply in the same thread.

Hi Joaquin,

Sorry about that, our instructions skip a step. That window doesn't take the code. It only names the indicator, and clicking Generate opens the window where the code goes. Here's the whole thing:

1. Copy the code. Find the file you downloaded (its name starts with ZeroGexGammaLevels, probably in your Downloads folder). Right-click it, choose Open with, then Notepad. In Notepad, press Ctrl+A, then Ctrl+C. It has to be the text inside the file: copying the file itself won't paste anywhere.

2. In the New Indicator window from your screenshot, type ZeroGexGammaLevels in the Name box (one word, no spaces) and click Generate. You can skip the other pages.

3. A code window opens with some sample code in it. Click anywhere in that code, press Ctrl+A to select all of it, then Ctrl+V to paste ours over it.

4. Press Ctrl+S to save, then F5 to compile. If no errors are listed at the bottom of the window, it's installed.

5. On your ES chart, right-click and choose Indicators. Find "ZeroGEX Gamma Levels" in the list and add it. In its settings, paste your API key into the "API key (Bearer)" box, leave Symbol on AUTO (it reads ES from your chart), and click OK.

If you don't have your API key yet, it's on your Account page under API Access: https://zerogex.io/account#api-access. Click Generate API Key and copy it right away, because it's only shown once.

The levels then appear on your chart, with a small panel in the top right that says when they were last updated. From 9:30 AM to 4:00 PM ET they update themselves about every minute. Outside those hours they hold where they stood at the close, so if you set it up over the weekend you'll see Friday's levels until Monday at 9:30 AM ET.

If anything looks off, send me a screenshot and I'll sort it out.

Best,
Michael
Founder, ZeroGEX

### If he replies

- **Errors listed after F5.** NinjaTrader compiles every script on the
  machine together, so one broken script, ours or anyone's, blocks them all.
  The error list's File column names the culprit. If it's another vendor's
  script, that script needs fixing or removing first. If it's
  `ZeroGexGammaLevels`, ask for a screenshot of the list: this file isn't
  compiled anywhere in our toolchain (`docs/ninjatrader-indicator.md`,
  Limitations).
- **"already contains a definition for 'ZeroGexGammaLevels'".** The code got
  pasted into two files, say from a second try. He deletes the extra one from
  the Indicators list in the NinjaScript Editor and presses F5 again.
- **The wizard says the name is already in use.** An earlier try already
  generated the file. He opens `ZeroGexGammaLevels` from the editor's
  Indicators list instead and does steps 3 and 4 there.
- **The panel says "no API key set" or "key rejected (HTTP 401)".** The key is
  missing, mistyped, or retired: only one key is live per account, so
  generating a new one retires the old one. He generates a key and pastes it
  into the indicator's settings again.
- **Nothing to download, or no API Access section on his Account page.** He
  isn't on Pro after all. Same answer as a failed check above.

## Follow-up: a lot of errors after compiling (received by Sat Nov 28)

Same thread ("Re: INDICATOR FOR NINJA"), no screenshot:

> I have to wait until Monday; there are a lot of errors that I need to talk
> to Ninja. Thanks.

### The read

- **Don't let him wait on NinjaTrader for something we can read today.** The
  error list names the file behind each error, and the two likeliest causes
  look different in it, so a screenshot settles it. If the errors are in our
  file, they're ours to fix, and Monday would be a wasted wait.
- **Likeliest: the starter code is still in the file next to ours.** Pasting
  without selecting all first leaves two `ZeroGexGammaLevels` classes and two
  sets of `using` lines in one file, and that one slip throws dozens of
  errors: "already contains a definition for 'ZeroGexGammaLevels'", "already
  defines a member called 'OnStateChange'", "A using clause must precede all
  other elements". Given the paste trouble before, it's the first suspect.
  The draft gives him the fix: empty the file, paste once, save, compile.
- **Also likely: other broken scripts on his machine.** NinjaTrader compiles
  every NinjaScript file together, so one broken indicator from anywhere stops
  all of them, ours included. The errors then name other files, and that is
  something NinjaTrader's support can help with.
- **Our file is unlikely to be the cause, but it isn't proven.** v2.3
  compiled on a real install: the archive in `assets/ninjatrader/` holds
  exactly the v2.3 source (commit `4a1e08ab`), exported from NinjaTrader
  8.1.7.2 on Sep 20. The page now serves v2.4 (Oct 13, the Expiration
  setting, `8558dbd5`), and nothing on record shows anyone compiling it. Its
  additions read clean: every helper it calls exists with a matching
  signature, no new names clash, braces balance, and the whole file uses no
  syntax newer than C# 5, so even an old NinjaTrader would accept it.
- **Nothing to fix yet.** Wait for the screenshot. Errors in
  `ZeroGexGammaLevels` that aren't the duplicate kind would be the first sign
  that v2.4 itself is broken.
- **One line on the dashboard.** He's paying for Pro and can't use the part
  he bought it for yet. The same ES levels are on his dashboard meanwhile.

### Draft

Reply in the same thread.

Hi Joaquin,

Before you wait on NinjaTrader, could you send me a screenshot of that error list? It shows what's wrong, and if the errors come from our indicator, they're mine to fix, not NinjaTrader's.

If you'd like to look first, the list says which file each error comes from:

1. If they're in ZeroGexGammaLevels, the likeliest cause is the sample code still sitting in there next to ours. Open ZeroGexGammaLevels in the NinjaScript Editor (under Indicators, if it isn't still open), click in the code, and press Ctrl+A and then Delete so the window is empty. Paste our code with Ctrl+V (copy it from Notepad again first if you've copied anything since), then press Ctrl+S and F5.

2. If they're in other files, those are other indicators on your computer that NinjaTrader can't compile. It compiles all of them together, so one broken indicator stops the rest, ours included. That's the part NinjaTrader can help you with on Monday.

Until it's working, you can follow the same ES levels on your ZeroGEX dashboard (switch the symbol to ES): https://zerogex.io/dashboard

Best,
Michael
Founder, ZeroGEX

### If he replies

- **He sends the screenshot.** Read the file column, then the messages:
  - *Duplicate definitions in `ZeroGexGammaLevels`* ("already contains a
    definition", "already defines a member", "using clause must precede"):
    the starter code or a second copy is still in there. Same fix as item 1
    of the draft. If two files hold the code, he removes the extra one under
    Indicators.
  - *Errors in other files only:* item 2. NinjaTrader's support can walk him
    through removing or excluding those scripts.
  - *Anything else in `ZeroGexGammaLevels`:* ours. Save the exact messages
    and line numbers and fix the `.cs`; `docs/ninjatrader-indicator.md` has
    the publishing steps (a new build needs the manifest regenerated).
- **Item 1 worked.** He's on step 5 of the previous reply: add it to the ES
  chart with his API key, Symbol left on AUTO.
- **He talks to NinjaTrader first.** Fine. If they send him back to us about
  our code, ask for the screenshot.

## Follow-up: are the levels only the major ones? (received Sat Nov 28)

Same thread, with one picture attached:

> Hi Michael,
>
> Yes they are Ninja. It happened a while back ago. Playing with the
> Dashboard . One thing I noticed is that you only have like mayor put walls,
> gamma walls etc correct? Because I was using more current levels or closer
> to where we were trading. Check picture

### The read

- **The errors aren't ours, by his account.** "Yes they are Ninja. It
  happened a while back ago" answers item 2 of the last reply: the errors are
  in other files and predate our indicator. Nothing for us to fix. He sent no
  error list, so one line in the draft keeps the door open in case any name
  our file once NinjaTrader clears theirs.
- **The picture is a chart, not the error list.** It's ES on another platform
  (it looks like TradingView) with another provider's GEX levels (CWALL 7310,
  PWALL 7305, VTRIG 7290, MPAIN 7280, FLIP 7268) and session and volume
  levels (YHOD, Close, Open, YPOC, Half, YVAL, LVN/HVN), with price around
  7,300. His GEX levels all sit within about 40 points of price, with the
  walls 5 points apart, which reads like a same-day book. Don't name or judge
  the provider.
- **Yes, ours are the bigger levels by default, and that's by design.** The
  walls are the largest call gamma at or above spot and the largest put gamma
  at or below it, summed over every expiration we load. The flip is the
  structural one, weighted to down-weight near-dated 0DTE walls. "Raw
  nearest" under it on GEX Summary (`/greeks-gex`, Basic and up) is the
  unweighted crossing, "the convention many other dashboards publish". All
  three from `frontend/content/help/platform/gex-summary.md`.
- **The Expiry menu gets him his kind of levels.** The Gamma Chart on the
  dashboard has **Expiry** in its toolbar: All expirations,
  **0DTE · today's expiry**, or ticked dates (`ExpirationMultiSelect` with
  label "Expiry" in `frontend/components/GammaTerminalChart.tsx`). The walls,
  flip, max pain and the Key Levels strip follow it. The Pin Strike is always
  same-day and the GEX King always whole-chain ("The Expiry filter" in
  `frontend/content/help/platform/gamma-terminal.md`). The Positioning & Flow
  wall cards lower on the dashboard stay whole-chain
  (`frontend/content/help/platform/dashboard.md`), so under 0DTE they can
  differ from the strip.
- **Weekend caveat.** There's no same-day expiry on a weekend, so 0DTE widens
  to all expirations and the chart says `NO 0DTE TODAY · SHOWING ALL
  EXPIRIES`. Ticking Monday's date shows Monday's book now. He's on the
  dashboard this weekend, so the draft says so. If you send this during a
  weekday session, drop item 1.
- **0DTE often has no flip.** A same-day book is often one-signed, so the
  chart shows `NO FLIP IN SELECTED EXPIRIES`. The draft says so once, so it
  doesn't read as broken.
- **NinjaTrader works the same way.** The indicator's Expiration setting takes
  `0DTE` and scopes the walls, flip, max pain, GEX 1..N and the histogram to
  it. GEX 1..N is on by default with four strikes
  (`frontend/public/ninjatrader/ZeroGexGammaLevels.cs`).

### Draft

**Not sent.** He wrote again first; use the combined draft in the next
section instead.

Hi Joaquin,

Thanks, that helps. If those errors are in NinjaTrader's own files and were there before ours, NinjaTrader is the right call on Monday. Once they're cleared, ours should compile. If anything still names ZeroGexGammaLevels after that, send me the list.

You're right about the levels. By default, the call and put walls are the biggest call and put strikes across every expiration we track, so they tend to be the larger levels, further from price. The flip also gives same-day options less weight on purpose, so it reflects positioning beyond today. Your picture looks like levels built from today's options, which usually sit much closer to price.

You can get those too. On the dashboard's Gamma Chart, click Expiry in the toolbar and choose 0DTE. The walls, flip and max pain on the chart, and the Key Levels strip at the top, then come from today's expiration alone. Two things to know:

1. On a weekend there's no same-day expiration, so 0DTE shows all expirations until Monday, and the chart says so. To see Monday's levels now, tick Monday's date in the same menu.

2. With only today's options, dealer gamma is often positive (or negative) at every price, so there's no flip point. The chart then says "NO FLIP IN SELECTED EXPIRIES". That's expected, not a glitch.

If you'd like to compare flips, the GEX Summary page shows a "Raw nearest" figure under ours. That's the unweighted flip, which is how many other sites calculate it, and it can sit much closer to price: https://zerogex.io/greeks-gex

And once NinjaTrader is running, set Expiration to 0DTE in the indicator's settings for the same-day levels. The GEX lines it draws (the four strikes with the most gamma, on by default) follow that setting too, so you also get levels between the walls.

Best,
Michael
Founder, ZeroGEX

### If he replies

- **He wants more levels between the walls on the dashboard.** The Gamma
  Chart's Strike Panel and ladders show gamma strike by strike around price,
  and they follow the Expiry menu ("The Expiry filter" in
  `frontend/content/help/platform/gamma-terminal.md`). The ladder header also
  names the heaviest same-day strike (the teal crown).
- **He asks for the volume and session levels from his picture** (LVN/HVN,
  YPOC, YVAL, yesterday's high, open, close, half-gap). They don't come from
  the option chain, so they aren't ours. There's no volume profile, and the
  chart's PD/PM Levels don't run on ES ("PD/PM Levels" in the same help
  page). Say so plainly; the tools he uses now cover them.
- **Our 0DTE levels still don't match his old ones.** Different books and
  conventions: which expirations, the weighting, open interest versus volume.
  Don't argue the other provider's numbers. The wall study is the evidence we
  have for ours.
- **NinjaTrader's support clears their errors and ours still won't compile.**
  Ask for the error list and use the triage in the previous section.

## Follow-up: are the levels off? (received Sat Nov 28, 5:32 PM)

He wrote again before the previous draft went out:

> Ate the levels off? The ones I was using ? Is there a way to have closer
> levels?

### The read

- **Same question, one worry added.** He hasn't seen the unsent draft, which
  already answers "closer levels" (the 0DTE setting). What's new is "Are the
  levels off?": he's comparing ours with his old provider's and wondering
  which set is wrong.
- **Answer the worry first, honestly.** We stand behind ours. We can't vouch
  for another provider's, so the draft says theirs "probably aren't" off
  either. The gap he sees is mostly scope, the whole chain versus one day's
  options, not an error. Some gap after switching to 0DTE is normal:
  providers differ in which expirations they use, how they weight them, and
  how they carry SPX levels onto ES (the ES section's "If he replies" covers
  the carry point). The draft says they won't match exactly, without the
  detail.
- **Everything else carries over** from the unsent draft, weekend line
  included. The errors paragraph moves to the end, since it's no longer his
  main question.

### Draft

Reply in the same thread. It replaces the unsent draft above and answers both
of his emails.

Hi Joaquin,

No, ours aren't off, and the ones you were using probably aren't either. They answer different questions, and yes, you can get the closer ones on ZeroGEX too.

By default, our call and put walls are the biggest call and put strikes across every expiration we track, so they tend to be the larger levels, further from price. Our flip also gives same-day options less weight on purpose, so it reflects positioning beyond today. The levels in your picture look like they're built from today's options, which usually sit much closer to price.

To get the closer ones, open the dashboard's Gamma Chart, click Expiry in the toolbar and choose 0DTE. The walls, flip and max pain on the chart, and the Key Levels strip at the top, then come from today's expiration alone, which usually puts them much nearer price. They won't match another provider's numbers exactly, since each one builds them a little differently. Two things to know:

1. On a weekend there's no same-day expiration, so 0DTE shows all expirations until Monday, and the chart says so. To see Monday's levels now, tick Monday's date in the same menu.

2. With only today's options, dealer gamma is often positive (or negative) at every price, so there's no flip point. The chart then says "NO FLIP IN SELECTED EXPIRIES". That's expected, not a glitch.

If you'd like to compare flips, the GEX Summary page shows a "Raw nearest" figure under ours. That's the unweighted flip, which is how many other sites calculate it, and it can sit much closer to price: https://zerogex.io/greeks-gex

In NinjaTrader, once it's running, set Expiration to 0DTE in the indicator's settings for the same-day levels. The GEX lines it draws (the four strikes with the most gamma, on by default) follow that setting too, so you also get levels between the walls.

And thanks for checking the errors. If they're in NinjaTrader's own files and were there before ours, NinjaTrader is the right call on Monday. Once they're cleared, ours should compile. If anything still names ZeroGexGammaLevels after that, send me the list.

Best,
Michael
Founder, ZeroGEX

### If he replies

Same list as the previous section.
