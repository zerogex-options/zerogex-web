'use client';

import Link from 'next/link';
import { useState, useMemo } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, HelpCircle, Search } from 'lucide-react';
import { STOCK_SYMBOLS } from '@/core/symbols';

type FAQ = {
  id: string;
  q: string;
  a: string;
};

type FAQCategory = {
  id: string;
  title: string;
  blurb: string;
  faqs: FAQ[];
};

// The single stocks live today, and the rest of the Mag 7 still to come, read
// from the picker's own list so these answers stay true as each one is added.
const MAG_7 = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA'] as const;
const listed = (xs: readonly string[]) =>
  xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
const LIVE_STOCKS = listed(STOCK_SYMBOLS);
const NEXT_STOCKS = listed(MAG_7.filter((s) => !(STOCK_SYMBOLS as readonly string[]).includes(s)));

const FAQ_DATA: FAQCategory[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    blurb: 'New to ZeroGEX? Start here.',
    faqs: [
      {
        id: 'what-is-zerogex',
        q: 'What is ZeroGEX?',
        a: 'ZeroGEX is a real-time options analytics platform built around dealer positioning. It models where dealers are long or short gamma, where the gamma flip sits, where the call and put walls are, and runs a suite of real-time signals on top of all of it. The point is to give you the same lens market makers hedge through\u00a0- so you can read intraday price action in those terms. Dealer positioning is modeled from the option chain, not directly observed; see the Methodology page for the full disclosure.',
      },
      {
        id: 'who-its-for',
        q: 'Who is ZeroGEX built for?',
        a: 'Active intraday traders who trade SPY, SPX, QQQ, NDX, or the ES and NQ futures and want a structural read of the options market. Day traders, swing traders with intraday timing, quants who want signal data via API, and option-selling strategists for whom dealer positioning is the daily input. We are not a single-name equity research tool.',
      },
      {
        id: 'do-i-need-to-sign-up',
        q: 'Do I need to sign up to use ZeroGEX?',
        a: 'Not for the free tools. The Gamma Terminal and the free Gamma Levels pages\u00a0- SPX, SPY, QQQ, NDX, ES, NQ and the single stocks\u00a0- are open to anyone with no account: the gamma flip, call and put walls, max pain, and dealer gamma profile, delayed about 15 minutes. The Receipts pages (the daily forecasts, the all-time track record, the daily signal scorecard, and session replay), the Education Hub, articles, and guides are open too. The real-time Main Dashboard, signals, metrics, strategy tools, and Live Bulletin require a paid plan (Basic or Pro). See the Pricing page for the live tier breakdown.',
      },
      {
        id: 'free-trial',
        q: 'Is there a free trial?',
        a: 'Yes\u00a0- Basic monthly comes with a 7-day free trial (one per account): full access right away, no charge until the trial ends, and the subscription then continues automatically at the rate you signed up at. Cancel before it ends and you pay nothing. Every other plan (Pro, and any quarterly or annual plan) is billed when you subscribe and covered by a 7-day money-back guarantee instead: request a full refund from the Account page within 7 days of paying, limited to one refund per customer.',
      },
      {
        id: 'first-page',
        q: 'What page should I open first?',
        a: 'The Main Dashboard. The Key Levels strip across the top gives you spot, the gamma flip, the pin strike, the call and put walls, and max pain, each with its distance from price, plus a Long γ / Short γ chip for the modeled regime. Below it are Today\'s Read (a plain-English summary of the regime), the live Gamma Chart, and a compact Trade Bias card. The page opens in Simple mode, which folds the longer signal and flow sections; switch to Detailed to open them. From there, drill into the page that matches what you\'re looking for. No plan yet? Start with the free Gamma Terminal.',
      },
    ],
  },
  {
    id: 'data-refresh',
    title: 'Data &amp; Refresh',
    blurb: 'Coverage, cadence, and how the streaming works.',
    faqs: [
      {
        id: 'symbols',
        q: 'What symbols are currently supported?',
        a: `ZeroGEX provides full analytics coverage for SPY (S&P 500 ETF), SPX (S&P 500 Index), QQQ (Nasdaq 100 ETF), and NDX (Nasdaq 100 Index)\u00a0- the four most liquid, most gamma-rich underlyings in the U.S. options market, where dealer hedging activity has the greatest intraday impact. ES and NQ (the CME E-mini futures) are also first-class symbols in the picker: they carry the SPX and NDX dealer levels on the futures price axis, with the price series from the real-time CME feed. See the futures question below for how that projection works. Single stocks are live too: ${LIVE_STOCKS}.`,
      },
      {
        id: 'single-names',
        q: 'Will you add single-name equities (AAPL, TSLA, NVDA, etc.)?',
        a: `Yes, and the first are live: ${LIVE_STOCKS}, each in the symbol picker with a free delayed levels page.${NEXT_STOCKS ? ` The rest of the Mag 7 (${NEXT_STOCKS}) are next, added one at a time.` : ''} The dealer-positioning model works best where institutional options flow dominates the underlying, which is why the index complex came first, and single names carry idiosyncratic-news noise (earnings above all) that makes the GEX read less reliable. The signal and forecast models are tuned on the index complex, so they do not run on a stock yet.`,
      },
      {
        id: 'futures',
        q: 'Can I use ZeroGEX to trade futures like ES, MES, NQ, or MNQ?',
        a: 'Yes\u00a0- and for ES and NQ you no longer map anything by hand. Pick ES or NQ in the symbol picker and the levels come back already on the futures price axis. ES and SPX track the same index, so the dealer book behind an ES chart is the SPX book; only the price scale differs. We project the SPX (and NDX, for NQ) levels onto that axis using the theoretical cost of carry for the contract we are quoting, so the levels follow each quarterly roll\u00a0- there is no basis offset for you to configure. Carry is fair value, so the levels can sit slightly off when the futures trade rich or cheap to it. For the micros, /MES and /MNQ are the same contract at a tenth the size, so the levels are identical. ES and NQ trade the CME electronic session\u00a0- Sunday 6:00 PM ET through Friday 5:00 PM ET, less the 5:00-6:00 PM maintenance break\u00a0- so the price axis is live through the Asian and European sessions. The levels themselves come from the index options book, which prices during U.S. hours, so overnight they hold at their last computed state rather than recomputing tick-by-tick.',
      },
      {
        id: 'refresh-cadence',
        q: 'How often does the data refresh?',
        a: 'It depends on the data. The live price updates about once a second during market hours. The dealer-positioning analytics\u00a0- GEX, the gamma flip, the walls, max pain, and the strike profile\u00a0- are recomputed about once a minute. Signal scores update as their inputs change, which in practice means about once a minute, and options-flow totals build in five-minute bars. Pages update in place, so you do not need to reload.',
      },
      {
        id: 'pre-market',
        q: 'Does ZeroGEX show pre-market and after-hours data?',
        a: 'Yes. During pre-market and after-hours, the header (and the Gamma Chart) show the extended-hours price alongside the last regular-session close for context. Some signals (EOD Pressure, 0DTE Position Imbalance) only compute during the regular session by design.',
      },
      {
        id: 'data-source',
        q: 'Where does the data come from?',
        a: 'ZeroGEX uses real-time options and underlying market data. It is worth being precise, because it is not all one tape: option quotes and trades are based on OPRA, the consolidated U.S. options tape; the SPX and NDX index values come from a separate index feed; SPY and QQQ prices come from a real-time equity feed; and ES and NQ prices come from the real-time CME feed. Open interest is a separate end-of-session figure from clearing, not a real-time value. We don\'t disclose specific vendor names publicly.',
      },
      {
        id: 'history-depth',
        q: 'How far back does historical data go?',
        a: 'It varies by data type. The GEX summary (call wall, put wall, gamma flip, net GEX and max pain, one snapshot a minute) isn\'t trimmed: it starts on June 29, 2026 for SPY, QQQ and SPX, and on July 24, 2026 for NDX, and ES and NQ start with SPX and NDX. Per-minute price bars are kept the same way. Full option-chain snapshots, per-strike GEX, and trade-level flow are kept for a rolling window of about 60 days. A separate option-price archive backs the backtester, starting April 20, 2026 for SPY and SPX, April 24, 2026 for QQQ, and July 31, 2026 for NDX. The Backtesting page\'s date range shows exactly what is available for a test.',
      },
    ],
  },
  {
    id: 'signals',
    title: 'Signals',
    blurb: 'How scores work, what triggers mean, and how to use them.',
    faqs: [
      {
        id: 'how-many-signals',
        q: 'How many signals does ZeroGEX run?',
        a: 'Fourteen total\u00a0- eight Advanced (event-driven, with discrete triggers) and six Basic (continuous, advisory reads). See the Signals: Explained guide for the full reference matrix.',
      },
      {
        id: 'advanced-vs-basic',
        q: 'What is the difference between Advanced and Basic signals?',
        a: 'Advanced signals ask a sharp situational question and fire a discrete trigger when their score crosses a threshold\u00a0- each card reads Triggered or Stand by. Basic signals are continuous, advisory reads: they carry no weight in the Composite Score (MSI), but when they diverge from it they can warn of a regime shift before the MSI moves. Advanced signals trigger; Basic signals warn early. Basic signals come with the Basic plan; Advanced signals need Pro.',
      },
      {
        id: 'score-zero',
        q: 'What does a signal score of 0 mean?',
        a: 'Almost never "neutral market". Signal scores run from −100 to +100, and for most signals a flat 0 means the data is insufficient or this specific question has no answer right now. Read a 0 as "no read", not "no trade". A truly neutral market typically shows scores meandering around ±10, not a clean zero.',
      },
      {
        id: 'composite-score',
        q: 'What is the Composite Score?',
        a: 'The Composite Score, also called the Market State Index (MSI), is a single 0-100 reading of the options-structure regime on the active symbol\u00a0- not a direction call. It blends six weighted components: net dealer gamma sign, gamma anchor, put/call ratio, volatility regime, smart-money order-flow imbalance, and dealer delta pressure. 50 is neutral; 70 and up reads Trend / Expansion, 40-70 Controlled Trend, 20-40 Chop / Range, and under 20 Compression. A high reading means moves have historically traveled further, not that the market is bullish, so read direction from Trade Bias or the individual signals. Use it as a filter, not a forecast. The full Composite Score page is a Pro feature; on Basic, the Main Dashboard shows the MSI.',
      },
      {
        id: 'signal-alerts',
        q: 'Do I get alerts when signals fire?',
        a: 'In-app. When an Advanced signal crosses its threshold, its card on the Advanced Signal Dashboard switches from Stand by to Triggered, and each signal\'s Event Timeline charts its history. ZeroGEX does not currently send signal alerts by SMS, push, or email. The one exception is TradeWorkz™ (Pro, beta): follow a bot and you can get its entry and exit notifications in-app or by email, managed from Account → Notifications. Separately, on every paid plan, <a href="/help/platform/wall-alerts">wall alerts</a> tell you when price hits, breaks or bounces off a call or put wall: in the app, by email, or in Discord or Slack.',
      },
      {
        id: 'signal-accuracy',
        q: 'How accurate are the signals?',
        a: 'It depends on the signal, the regime, and how you use it. Signals are not standalone trade tickets\u00a0- they are filters and triggers inside a process. The free Daily Scorecard (under Receipts) publishes every session\'s signal receipt, including how the gradable signal flips resolved. On Pro, the Backtesting page (beta) lets you test strategy patterns, or your own rules built on the Composite MSI and the dealer levels, against historical option data. We strongly recommend out-of-sample validation before deploying any rule.',
      },
    ],
  },
  {
    id: 'tiers-billing',
    title: 'Tiers &amp; Billing',
    blurb: 'Plans, pricing, refunds, and managing your subscription.',
    faqs: [
      {
        id: 'tiers',
        q: 'What are the tier differences?',
        a: 'Public, with no plan, gets the free tools: the Gamma Terminal and the Gamma Levels pages (both delayed about 15 minutes), the Receipts pages, Education, and this Help Center. Basic unlocks the real-time data: the live Gamma Terminal, the Main Dashboard, My Dashboard, the Live Bulletin, the Basic Signal Dashboard, every Metrics page, and the Strategy Tools. Pro adds Trade Bias, the Composite Score page, the Advanced Signal Dashboard, TradeWorkz™ (Bot Trading, Backtesting, and Pattern Insights, all in beta), and API access, including the NinjaTrader, Sierra Chart, and Bookmap indicators. The Pricing page has the live breakdown.',
      },
      {
        id: 'monthly-vs-annual',
        q: 'Should I pay monthly, quarterly, or annual?',
        a: 'The longer the billing period, the less you pay per month\u00a0- the Pricing page shows what each plan bills, with its monthly equivalent underneath, so you can compare directly. You can switch in the Stripe billing portal at any time; proration handles the math.',
      },
      {
        id: 'switch-plan',
        q: 'How do I switch my plan (tier or billing period)?',
        a: 'Open the Account page and click "Manage Subscription" to open the Stripe billing portal\u00a0- you can move between Basic and Pro and between monthly, quarterly and annual right there. Upgrades (and moves to a longer billing period) take effect immediately; downgrades and moves to a shorter period take effect at the end of your current period, so you keep what you paid for until then. Proration is handled automatically. If you’re still in the Basic free trial, moving to Pro or to a quarterly or annual plan ends the trial and bills the new plan that day\u00a0- the Pricing page shows the exact amount and asks you to confirm\u00a0- and that payment is covered by the 7-day money-back guarantee.',
      },
      {
        id: 'tier-upgrade',
        q: 'How do I upgrade from Basic to Pro?',
        a: 'Open the Account page, click "Manage Subscription" to open the Stripe billing portal, and switch tiers there. Tier access updates immediately; the prorated difference is applied to your next invoice. Still on the Basic free trial? Upgrading ends the trial and bills Pro that day, and that payment is covered by the 7-day money-back guarantee.',
      },
      {
        id: 'cancellation',
        q: 'How do I cancel?',
        a: 'From the Account page: click Cancel subscription (on a monthly plan you will also be offered a pause, if a break suits you better). Cancellation takes effect at the end of the current billing period\u00a0- you keep paid access until then. After that, your tier reverts to Public; your account is not deleted.',
      },
      {
        id: 'refunds',
        q: 'Do you offer refunds?',
        a: 'Two protections, one per plan. The Basic monthly free trial is unconditional\u00a0- cancel before it ends and you are never charged. Every other plan comes with a 7-day money-back guarantee: request a full refund from the Account page within 7 days of your first payment and it is refunded in full, with your access ending when the refund is issued (one refund per customer). A purchase made at a sale price is final and isn\'t covered. Beyond that, subscriptions are billed in advance and not pro-rated on cancellation.',
      },
      {
        id: 'billing-issue',
        q: 'My payment failed. What now?',
        a: 'Stripe retries the card automatically over several days. You keep access for a short grace period while it retries; after that, paid features pause until the payment goes through. To fix it, use the pay link in the payment-failed email, or open the Account page and click Open billing portal to pay the open invoice with any card or update your payment method\u00a0- no need to sign up again. Typical causes are an expired card, insufficient funds, or a bank hold.',
      },
      {
        id: 'referrals',
        q: 'How does the referral program work?',
        a: 'When the referral program is running, the Account page shows a Refer a friend panel with your link and your standings (sign-ups, subscribers, and free months earned). Your friend gets a month free on a monthly or quarterly plan (or 10% off their first year on annual), and you earn a free month every time a referral subscribes, applied as a credit on your next bill. Free months stack; if you have no active subscription, they are banked and applied when you next subscribe.',
      },
    ],
  },
  {
    id: 'platform-usage',
    title: 'Using the Platform',
    blurb: 'Practical questions on the daily workflow.',
    faqs: [
      {
        id: 'dashboard-workflow',
        q: 'What is the right workflow for using ZeroGEX during a trading day?',
        a: 'Start simple. On the Main Dashboard, read the three levels that matter most first\u00a0- they sit in the Key Levels strip at the top: the Gamma Flip (stabilizing vs. amplifying regime), then the Call Wall and Put Wall (your likely upside and downside friction). Pull up the GEX Strike Profile to see how that structure sits on price, then confirm with your own price action\u00a0- VWAP, the opening-range break, whatever you already trust. On Pro, keep the Advanced Signal Dashboard open in a second tab: a card switching to Triggered is your trigger event. The levels tell you where to pay attention; your execution triggers tell you when. Don\'t try to watch all fourteen signals at once on day one.',
      },
      {
        id: 'multiple-symbols',
        q: 'Can I view multiple symbols at once?',
        a: 'Yes, in a few ways. My Dashboard can split into two halves, each pinned to its own symbol, so you can read, say, SPY against QQQ in one view. Pair Comparison (under Metrics) lines up the dealer-gamma structure of any two of SPY, QQQ, SPX, and NDX side by side. Everywhere else, the page follows the symbol picker in the header, one symbol per tab\u00a0- to watch several of SPY, SPX, QQQ, NDX, ES, and NQ at once, open a tab for each.',
      },
      {
        id: 'mobile-support',
        q: 'Does ZeroGEX work on mobile?',
        a: 'Yes\u00a0- every page is responsive. But the platform is built for desktop. The chart density assumes a wide screen. On mobile, the dashboard works for monitoring; complex multi-chart pages are denser than is ideal.',
      },
      {
        id: 'browser-compat',
        q: 'Which browsers are supported?',
        a: 'Evergreen Chrome, Edge, Firefox, and Safari. Older versions will technically work but will not get the performance optimizations. Aggressive ad blockers and script blockers sometimes break the streaming connection\u00a0- allowlist zerogex.io if needed.',
      },
      {
        id: 'page-stale',
        q: 'A page looks stale or frozen. What do I do?',
        a: 'First check the session badge in the header: outside market hours (CLOSED, PRE-MARKET, AFTER HOURS) many numbers legitimately stop moving. During the session, most pages show when they last updated; if that time stops advancing, hard reload (Cmd+Shift+R / Ctrl+Shift+R). If still stuck, try an incognito window. If still stuck, email support with the page URL, your browser, and the timestamp.',
      },
      {
        id: 'options-calculator',
        q: 'How does the Strategy Builder work?',
        a: 'Pick one of 44 preset strategies\u00a0- from single legs to spreads, condors, butterflies, ratios, and calendars\u00a0- then choose each leg\'s expiration and strike and the number of contracts. Each leg is priced off the live quote (long legs at the ask, short legs at the bid, refreshed every 5 seconds), and the builder shows your net credit or debit, the profit/loss curve at expiration, and the breakevens. For legs on different expirations, such as a calendar, the curve treats every leg as expiring together, so read it as a rough guide. It is a research tool, not a broker\u00a0- you take the structure and put it on yourself. It is not available for ES and NQ.',
      },
    ],
  },
  {
    id: 'account',
    title: 'Account &amp; Sign-in',
    blurb: 'Authentication, passwords, and identity providers.',
    faqs: [
      {
        id: 'forgot-password',
        q: 'I forgot my password.',
        a: 'Use the Forgot Password page. A reset link is emailed; click it and set a new password. If the email does not arrive, check spam. If you signed up with Google or Apple, you do not have a password\u00a0- sign in with the provider instead.',
      },
      {
        id: 'change-email',
        q: 'Can I change the email on my account?',
        a: 'The email is the account ID and cannot be changed in-app. To change it, email support@zerogex.io with verification of both the old and new addresses.',
      },
      {
        id: 'google-apple',
        q: 'Can I sign in with Google or Apple?',
        a: 'Google, yes. Apple sign-in is available when the button on the sign-in page reads "Continue with Apple"; while it reads "Continue with Apple (coming soon)", it is not switched on yet. Under Sign-in methods on the Account page you can connect or disconnect providers (you must keep at least one method active) and set a password as a fallback.',
      },
      {
        id: 'two-factor',
        q: 'Does ZeroGEX support two-factor authentication?',
        a: 'For Google and Apple sign-ins, you use the provider\'s 2FA. For password sign-in, 2FA on the ZeroGEX account itself is not currently supported\u00a0- using Google or Apple is the recommended path for elevated security.',
      },
      {
        id: 'email-verification',
        q: 'I never got the email-verification message.',
        a: 'Check spam first. Click "Resend" on the verify-your-email banner. If multiple resends do not arrive, the address may be misspelled or your mail server is rejecting our domain\u00a0- email support@zerogex.io from the address in question.',
      },
      {
        id: 'delete-account',
        q: 'How do I delete my account?',
        a: 'From the Account page: scroll to Delete account, click Delete my account, and type DELETE to confirm. It cancels any active subscription, signs you out, revokes any API key, and stops all email from us. It can\'t be undone from the app\u00a0- restoring access takes a request to support@zerogex.io.',
      },
    ],
  },
  {
    id: 'api',
    title: 'API &amp; Developer',
    blurb: 'For when you want the data programmatically.',
    faqs: [
      {
        id: 'api-public',
        q: 'Is the API publicly accessible?',
        a: 'API access to the real-time data\u00a0- including key generation and usage\u00a0- is a Pro-tier feature; the reference docs are at api.zerogex.io/docs. Public and Basic accounts cannot generate a key. The one exception is the free MCP server at zerogex.io/mcp, which serves the same ~15-minute-delayed levels as the free Gamma Levels pages to AI assistants, with no key or account\u00a0- see <a href="/help/platform/mcp-server">The ZeroGEX MCP Server</a>.',
      },
      {
        id: 'api-docs-format',
        q: 'What format are the API docs in?',
        a: 'OpenAPI 3.1. Both Swagger UI (interactive) and ReDoc (read-only) views are available. Responses are JSON.',
      },
      {
        id: 'api-rate-limits',
        q: 'What are the API rate limits?',
        a: 'Requests are rate-limited per minute, with room for production dashboards and bots that poll at a sensible cadence (the dealer levels recompute about once a minute, so polling them faster buys nothing). Over-limit responses return 429 with a Retry-After header.',
      },
      {
        id: 'api-keys',
        q: 'I\'m on Pro\u00a0- how do I get my API key?',
        a: 'Generate it yourself: sign in and go to <strong>Account → API Access</strong>, then click <em>Generate API Key</em>. The key is revealed once, so copy it straight into a password manager\u00a0- it can\'t be retrieved later. Use it as <code>Authorization: Bearer &lt;key&gt;</code> on every request. You hold one active key at a time, so rotating is just regenerating (which immediately revokes the old one). Need a key revoked out of band? Email support@zerogex.io.',
      },
      {
        id: 'api-ninjatrader',
        q: 'Can I plot the levels on NinjaTrader?',
        a: 'Yes\u00a0- our NinjaTrader 8 indicator draws the Gamma Flip, Call Wall, Put Wall, Max Pain, and Pin Strike on your chart and keeps them current by polling the API. It is included with Pro: signed in to a Pro plan, download it from any of the free gamma levels pages (for example <a href="/spx-gamma-levels">/spx-gamma-levels</a>), import it into NinjaTrader 8, and paste in your API key. On any other plan those pages show an <a href="/pricing?plan=pro">upgrade link</a> in place of the download. Unlike our TradingView script, which is manual-entry because Pine Script can\'t make HTTP calls, this one updates itself.',
      },
      {
        id: 'levels-not-touched',
        q: 'Price stopped just short of a level and my limit order never filled. Is the data late?',
        a: 'Almost certainly not, and the near miss is usually the signal rather than a fault. These levels are option <strong>strikes</strong>, not lines drawn off the chart, so they sit where the option chain puts them regardless of where price happens to turn. On ES and NQ they are the index strike carried onto the futures price axis, which is why they rarely land on a round futures number. More importantly, a big wall is where dealer hedging concentrates: as price walks into a heavy call strike the hedging flow leans against it, so the last couple of ticks into the level are the hardest ones to get. A resting order exactly on the number is the least likely fill of the whole approach. Treat a wall as a <strong>zone</strong> and work the order a few ticks in front of it rather than on it. Two things that would be a real data problem and look different: the NinjaTrader indicator\'s info panel showing <em>&#9888; not updating</em> with a reason, or an <em>updated</em> age that keeps climbing past a couple of minutes during the session.',
      },
      {
        id: 'api-interactive-brokers',
        q: 'Can I use ZeroGEX with Interactive Brokers?',
        a: 'Yes\u00a0- through NinjaTrader 8 or Sierra Chart, both of which connect to an IBKR account, and both of which run one of our auto-updating studies. What we can\'t offer is an indicator for Trader Workstation itself: TWS has no scripting language and no way to draw on its charts from outside, so no indicator\u00a0- ours or anyone else\'s\u00a0- can be installed into it. The setup is the same whichever platform you pick: TWS or IB Gateway running with its socket API enabled, then the <a href="/ninjatrader-indicator">NinjaTrader indicator</a> or the <a href="/sierra-chart-indicator">Sierra Chart study</a> with your ZeroGEX API key. Both are included with Pro. One thing that sounds like a problem and isn\'t: IBKR\'s own market data is thin by charting standards, which is why many traders pair a dedicated feed with IBKR for execution\u00a0- it makes no difference to the levels, because both studies fetch those from the ZeroGEX API rather than from the platform\'s quotes. See <a href="/integrations">all integrations</a>.',
      },
      {
        id: 'api-streaming',
        q: 'Is there a streaming endpoint or websocket?',
        a: 'Not currently exposed publicly. The web platform uses an internal channel. For most use cases, polling is sufficient: the dealer levels and GEX analytics recompute about once a minute, so polling them every 30-60 seconds is plenty.',
      },
    ],
  },
  {
    id: 'methodology',
    title: 'Methodology',
    blurb: 'How the numbers are actually computed.',
    faqs: [
      {
        id: 'modeled-vs-observed',
        q: 'Does ZeroGEX know the actual dealer positions?',
        a: 'No\u00a0- and no vendor does. Public options data shows how many contracts are outstanding at each strike, but not who is long and who is short. ZeroGEX therefore applies a defined positioning convention: calls are signed positive and puts negative, modeling dealers as net long the calls customers overwrite and net short the puts customers buy for protection. Every dealer-positioning metric on the platform is derived under that convention. It is disclosed, applied consistently, and useful precisely because it is consistent\u00a0- but it is a model, not a measurement. The Methodology & Validation page sets out the full assumptions, the limitations, and how we test them.',
      },
      {
        id: 'what-is-gex',
        q: 'What is Gamma Exposure (GEX) and why does it matter?',
        a: 'GEX is the aggregate sensitivity of options dealers\' delta hedges to price moves in the underlying. When dealers are modeled long gamma (positive net GEX at spot), the hedging reflex is to sell rallies and buy dips\u00a0- a dampening effect on volatility. When modeled short gamma, hedging chases price\u00a0- an amplifying effect. Knowing the modeled GEX regime tells you whether the market is more likely to mean-revert or trend.',
      },
      {
        id: 'gamma-flip',
        q: 'How is the Gamma Flip level calculated?',
        a: 'The flip is the level at which the dealer gamma curve crosses zero\u00a0- calculated from a spot-shift dealer gamma profile, not a cumulative-net-GEX approximation. Above the flip, modeled dealer hedging is stabilizing; below it, amplifying. See the Gamma Flip Calculation guide for the full methodology.',
      },
      {
        id: 'walls-explained',
        q: 'What are the call wall and put wall?',
        a: 'The call wall is the strike at or above spot with the largest call gamma exposure; the put wall is the strike at or below spot with the largest put gamma exposure. They often act as intraday resistance and support, but a wall is a concentration of modeled hedging, not a level anyone is obliged to defend: in our study of 737 wall tests, S&P walls held about two times in three within an hour and Nasdaq walls about half, whichever side of the gamma flip price was on. The walls can migrate intraday\u00a0- watching the migration is informative on its own.',
      },
      {
        id: 'max-pain-reliability',
        q: 'What is Max Pain, and how reliable is it?',
        a: 'Max pain is the strike that minimizes total option-buyer payout at expiration. It is most reliable in the final 24-48 hours before a meaningful expiry, especially for 0DTE on SPX. The honest read is that the "gamma magnet"\u00a0- the wall structure\u00a0- usually drives the pin, not the buyer-payout argument by itself. See the Max Pain article for the deep dive.',
      },
      {
        id: 'flow-explained',
        q: 'What is "premium-weighted" flow?',
        a: 'Premium-weighted flow multiplies contract volume by premium paid. It is the conviction read\u00a0- a trader paying $500/contract is making a real bet; a trader scalping $0.05 lotto tickets is not. Raw volume treats them the same; premium-weighted flow does not.',
      },
      {
        id: 'pricing-model',
        q: 'What pricing model does the Strategy Builder use?',
        a: 'It doesn\'t use a theoretical pricing model. Each leg is priced at the live market quote\u00a0- long legs at the ask, short legs at the bid\u00a0- and the chart shows profit and loss at expiration from intrinsic value, so the exercise style of the underlying doesn\'t come into it. For strategies whose legs expire on different dates, such as calendars and diagonals, the chart treats every leg as expiring together, which understates the far leg\'s remaining time value.',
      },
    ],
  },
  {
    id: 'support',
    title: 'Support &amp; Contact',
    blurb: 'How to reach us when you need a human.',
    faqs: [
      {
        id: 'how-to-contact',
        q: 'How do I get help?',
        a: 'Email support@zerogex.io. We answer fast\u00a0- usually the same trading day. Include the page URL you were on, a screenshot if relevant, your browser and OS, and (for billing) your account email.',
      },
      {
        id: 'feature-requests',
        q: 'Do you take feature requests?',
        a: 'Yes. Email support@zerogex.io with the request and how you would use it. We prioritize against the existing roadmap.',
      },
      {
        id: 'bug-reports',
        q: 'I think I found a bug.',
        a: 'Email support@zerogex.io with the page, the steps to reproduce, the expected vs actual behavior, browser, OS, and an approximate timestamp. The more specific the report, the faster we can chase it.',
      },
      {
        id: 'phishing',
        q: 'I got a suspicious email claiming to be from ZeroGEX.',
        a: 'We send from zerogex.io and noreply@zerogex.io (and occasionally support@zerogex.io). We will never ask for your password or session token by email. If something looks off, forward it to support@zerogex.io and we will confirm or flag.',
      },
    ],
  },
];

function FAQItem({ faq, anchorId }: { faq: FAQ; anchorId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      id={anchorId}
      className="rounded-xl border border-[var(--color-border)] transition hover:border-[var(--color-warning-soft)]"
    >
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
        type="button"
      >
        <span className="text-[15px] font-semibold text-[var(--color-text-primary)]" dangerouslySetInnerHTML={{ __html: faq.q }} />
        {open ? (
          <ChevronUp size={18} className="flex-shrink-0 text-[var(--color-warning)]" />
        ) : (
          <ChevronDown size={18} className="flex-shrink-0 text-[var(--color-text-secondary)]" />
        )}
      </button>
      {open && (
        <div className="border-t border-[var(--color-border)] px-5 py-4">
          <p className="text-sm leading-7 text-[var(--color-text-secondary)]" dangerouslySetInnerHTML={{ __html: faq.a }} />
        </div>
      )}
    </div>
  );
}

export default function FAQsClient() {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FAQ_DATA;
    return FAQ_DATA.map((cat) => ({
      ...cat,
      faqs: cat.faqs.filter((f) => f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q)),
    })).filter((cat) => cat.faqs.length > 0);
  }, [query]);

  return (
    <div className="mx-auto max-w-4xl px-5 py-6 sm:px-6 sm:py-12">
      <Link href="/help" className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-warning)] hover:text-[var(--heat-low)]">
        <ArrowLeft size={14} />
        Back to Help Center
      </Link>

      <div className="zg-feature-shell mb-8 p-8">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--color-warning-soft)] bg-[var(--color-warning-soft)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-warning)]">
          <HelpCircle size={14} />
          FAQs
        </div>
        <h1 className="mb-3 text-3xl font-bold text-[var(--color-text-primary)]">Frequently Asked Questions</h1>
        <p className="max-w-2xl text-sm leading-7 text-[var(--color-text-secondary)]">
          Plain-English answers to the questions traders ask most often. Use the search box to jump
          straight to a question, or browse by category.
        </p>

        <div className="mt-6 flex items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--bg-card)] px-4 py-2.5">
          <Search size={16} className="text-[var(--color-text-secondary)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search FAQs..."
            className="flex-1 bg-transparent text-sm text-[var(--color-text-primary)] placeholder-[var(--color-text-secondary)] outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="zg-feature-shell p-8 text-center">
          <p className="mb-3 text-sm text-[var(--color-text-secondary)]">No FAQs match your search.</p>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Try a different query, or{' '}
            <a className="font-semibold text-[var(--color-warning)] hover:text-[var(--heat-low)]" href="mailto:support@zerogex.io">
              email support
            </a>
            .
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {filtered.map((cat) => (
            <section key={cat.id} id={cat.id}>
              <div className="mb-4">
                <h2 className="text-xl font-semibold text-[var(--color-text-primary)]" dangerouslySetInnerHTML={{ __html: cat.title }} />
                <p className="mt-1 text-sm text-[var(--color-text-secondary)]">{cat.blurb}</p>
              </div>
              <div className="space-y-3">
                {cat.faqs.map((faq) => (
                  <FAQItem key={faq.id} faq={faq} anchorId={faq.id} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <div className="zg-feature-shell mt-10 p-6">
        <h2 className="mb-2 text-lg font-semibold text-[var(--color-text-primary)]">Didn&apos;t find your answer?</h2>
        <p className="text-sm leading-7 text-[var(--color-text-secondary)]">
          Real questions don&apos;t always fit a category. Email{' '}
          <a className="font-semibold text-[var(--color-warning)] hover:text-[var(--heat-low)]" href="mailto:support@zerogex.io">
            support@zerogex.io
          </a>{' '}
          - we usually answer the same trading day.
        </p>
      </div>
    </div>
  );
}
