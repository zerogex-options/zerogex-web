/**
 * Per-article FAQ content — the single source for both the visible
 * "Frequently asked questions" block (<ArticleFaq />) and the FAQPage
 * structured data mirrored from it, so the two can never drift.
 *
 * Answers are deliberately plain-English and self-contained: each one stands
 * alone as a quotable definition for a question-style search or an AI Overview
 * ("what is a put wall", "what does negative gamma mean"). The wording matches
 * the hedged, mechanism-first tone of the articles themselves — describing what
 * dealer positioning *tends* to do, never giving trade advice or predictions.
 *
 * Google requires FAQ answers to be visible on the page, which <ArticleFaq />
 * guarantees by rendering these same strings. Only slugs with an entry here
 * get a FAQ block; everything else renders nothing.
 */
import { competitorCheckedLabel } from './comparisonPrices.ts';

export type FaqItem = { q: string; a: string };

export const ARTICLE_FAQ: Record<string, FaqItem[]> = {
  'what-is-a-put-wall': [
    {
      q: 'What is a put wall?',
      a: 'The put wall is the strike below the current price that carries the heaviest concentration of put-side gamma on the options chain. It is the level where dealer hedging can most readily defend the downside, which is why traders often treat it as the structural floor of the current positioning range.',
    },
    {
      q: 'Why does the put wall act as support?',
      a: 'In a positive-gamma regime, aggregate dealer hedging leans against moves\u00a0- tending to buy the underlying as price falls. Because the heaviest hedging clusters at the put wall, that buy-pressure can slow or stall declines as price approaches it.',
    },
    {
      q: 'Does the put wall always hold?',
      a: 'No. In our study of 737 wall tests, S&P walls broke about one test in three within an hour and Nasdaq walls about half, whichever side of the gamma flip price was on. If price does break below it in a negative-gamma regime, the same hedging can flip to selling and accelerate the move lower.',
    },
    {
      q: 'How is the put wall different from the call wall?',
      a: 'The put wall is the densest put-gamma strike below spot and tends to support price; the call wall is the densest call-gamma strike above spot and tends to cap it. Together they bracket the range dealer hedging tends to defend.',
    },
  ],
  'what-is-a-call-wall': [
    {
      q: 'What is a call wall?',
      a: 'The call wall is the strike above the current price with the heaviest concentration of call-side gamma. It is the level dealer hedging tends to defend on the way up, often acting as resistance or an upside magnet.',
    },
    {
      q: 'Why does price stall at the call wall?',
      a: 'In a positive-gamma regime, aggregate dealer hedging leans against moves\u00a0- tending to sell the underlying as price rises. Because the heaviest hedging clusters at the call wall, that sell-pressure can cap rallies as price approaches it.',
    },
    {
      q: 'What happens if the call wall breaks?',
      a: 'A clean break above the call wall can signal a positioning or regime change. The hedging that capped the move can reverse into buying, which sometimes fuels an extension higher.',
    },
  ],
  'what-is-gex-in-trading': [
    {
      q: 'What is GEX in trading?',
      a: 'GEX, or gamma exposure, estimates how much stock options dealers must buy or sell to stay hedged as price moves. It is the single number that helps explain why some days pin and mean-revert while others trend and expand.',
    },
    {
      q: 'What is the difference between positive and negative GEX?',
      a: 'In positive GEX, dealer hedging leans against moves\u00a0- buying dips and selling rips\u00a0- which tends to produce a calmer, mean-reverting tape. In negative GEX, hedging amplifies moves\u00a0- selling lower and buying higher\u00a0- which tends to produce wider ranges and more directional sessions.',
    },
    {
      q: 'Is GEX the same as net GEX?',
      a: 'Net GEX is the market-wide, signed sum of modeled dealer gamma across the whole chain\u00a0- the aggregate that sets the regime. GEX is often used loosely for the same idea, but net GEX is the precise total.',
    },
  ],
  'gamma-exposure-explained': [
    {
      q: 'What is gamma exposure?',
      a: 'Gamma exposure (GEX) measures how fast options dealers’ hedging needs change as the underlying moves. It translates the options chain into an estimate of dealer buying or selling pressure at each price.',
    },
    {
      q: 'Why does gamma exposure move markets?',
      a: 'Dealers work to stay delta-neutral, so when their gamma is large they must trade the underlying continuously as price moves. Those hedging flows are mechanical and sizable, which is why gamma exposure shapes intraday support, resistance, and volatility.',
    },
    {
      // Replaces "What is the gamma flip?", which the flip explainer and the
      // levels pages already answer; this is the question only the pillar's
      // own "How is gamma exposure calculated?" section answers.
      q: 'How is gamma exposure calculated?',
      a: 'For each strike, multiply the option’s gamma by its open interest, the 100-share contract multiplier and spot squared, then scale to a 1% move, which gives the dollars of underlying dealers would trade if price moved 1%. A sign is then assigned under the standard convention: dealers are modeled as long the calls customers sell and short the puts customers buy, so calls count positive and puts negative. Summing across the chain gives net GEX. It is a modeled estimate, not observed dealer inventory.',
    },
  ],
  'how-to-read-a-gamma-flip': [
    {
      q: 'What is a gamma flip?',
      a: 'The gamma flip is the price level where net modeled dealer gamma switches sign\u00a0- from positive (stabilizing) to negative (amplifying), or vice versa. It marks the boundary between the model’s two hedging regimes.',
    },
    {
      q: 'What happens above versus below the gamma flip?',
      a: 'Above the flip, modeled dealer hedging dampens moves, so ranges tend to be tighter. Below it, hedging reinforces moves, so ranges widen and a break that does happen has hedging behind it. What the flip did not change, in our study of 737 wall tests, is how often walls broke.',
    },
    {
      q: 'How do traders use the gamma flip?',
      a: 'Most use it as a regime filter rather than a signal: mean-reversion playbooks above the flip, momentum and breakout playbooks below it, and extra caution when price hovers right at the level, where conditions are choppiest.',
    },
  ],
  'spx-net-gamma-exposure-today': [
    {
      q: 'What is SPX net gamma exposure?',
      a: 'SPX net gamma exposure (net GEX) is the modeled aggregate dealer gamma across SPX options, using the standard call-positive/put-negative convention. A positive reading points to a stabilizing, mean-reverting regime; a negative reading points to a more volatile, trending one.',
    },
    {
      q: 'How do I read the current SPX net GEX?',
      a: 'Look at the sign and the distance from the gamma-flip zero-cross. Deep positive suggests dealer hedging is strongly dampening moves; near or below zero suggests that cushion is thinning and volatility can pick up.',
    },
    {
      q: 'How often does net GEX change?',
      a: 'It moves through the day as price, time, and volatility shift the modeled exposure, and large expirations can change it sharply. ZeroGEX refreshes free delayed SPX levels through the trading day.',
    },
    {
      q: 'Where can I see the current SPX net GEX value?',
      a: 'Today’s SPX net GEX, delayed roughly 15 minutes, is shown at the top of this page with the gamma flip, call wall, put wall, and max pain\u00a0- the same snapshot the free SPX gamma levels page publishes. The live, session-long value updates inside the ZeroGEX dashboard.',
    },
    {
      q: 'What does "dollar gamma" mean for SPX net GEX?',
      a: 'Dollar gamma is net GEX expressed in dollars per 1% move: a rough estimate of how much S&P index exposure dealers would need to trade to re-hedge if SPX moved 1%. A print like +$1.5B is dollar gamma. The sign gives the regime; the magnitude says how much modeled hedging sits behind it.',
    },
  ],
  'trading-spreads-with-gamma-levels': [
    {
      q: 'Where should the short strike of a put credit spread go relative to the put wall?',
      a: 'A common placement is below the put wall, so price has to get through the heaviest put strike before the spread is threatened. The wall is not a guarantee: in ZeroGEX\'s measurement of 737 wall tests, SPX walls broke about one time in three within the hour, so decide before entering what you will do if price closes beyond the wall.',
    },
    {
      q: 'Can gamma levels tell you which way SPX will move?',
      a: 'No. The call wall, put wall, gamma flip and pin strike describe where modeled dealer hedging is concentrated and how it is modeled to behave, which helps with placing strikes and defining risk. They do not forecast direction: on consecutive days in October 2026, SPX sat below its gamma flip at 10:00 AM both times, then rallied 62 points into the close on one and fell 79 on the other.',
    },
    {
      q: 'How often does a far out-of-the-money 0DTE option bought late in the day pay off?',
      a: 'Rarely. In the 41 SPX sessions from August 28 to October 26, 2026, the index settled 25 or more points away from its 3:00 PM price once. An option that far out of the money at 3:00 PM usually ends the day with no value, so its cost is best treated as money you expect to lose.',
    },
  ],
  'pin-strike-explained': [
    {
      q: 'What is the Pin Strike?',
      a: 'The Pin Strike is the reachable 0DTE strike with the strongest modeled positive (restoring) dealer gamma into expiration. It is estimated by re-pricing the options book as if spot were sitting at each candidate strike, keeping only the locally-concentrated net-positive gamma, and weighting that by the probability price can reach the strike before the close. It reads as a modeled center of gravity for an into-the-close pinning range, not a price target.',
    },
    {
      q: 'How is the Pin Strike different from the largest-gamma strike (King Node)?',
      a: 'The King Node is simply the strike with the biggest current dollar gamma. The Pin Strike deliberately does not select it. It adds two things the raw size measure ignores: it only counts net-positive (stabilizing) local gamma, and it multiplies by a reachability weight so a huge but unreachable node is demoted in favor of a reachable positive-gamma node. When the two coincide it is because the dominant gamma also happens to be near spot and stabilizing.',
    },
    {
      q: 'How is the Pin Strike different from max pain?',
      a: 'Max pain uses only open interest and strikes to find the settlement price that minimizes option-holder payout\u00a0- no Greeks, no volatility, no dealer-hedging model, and no notion of reachability. The Pin Strike is a hedging-mechanics level: it models where net-positive dealer gamma is concentrated and reachable. They frequently disagree, and when they agree it is usually because heavy gamma and heavy open interest happen to sit at the same strike.',
    },
    {
      q: 'Why is the Pin Strike sometimes blank?',
      a: 'Because it is allowed to report no active pin rather than force a level. It returns nothing when there is no same-day (0DTE) expiration, when that expiration has already settled, when no reachable strike has net-positive local gamma (a short-gamma, destabilizing regime), or when there is not enough valid option or implied-volatility data to model. In those states there genuinely is no gamma pin, so the honest output is a dash\u00a0- with the specific reason recorded\u00a0- not the nearest strike dressed up as a magnet.',
    },
    {
      q: 'When is the Pin Strike most useful?',
      a: 'Late in a 0DTE session and in a positive-gamma regime\u00a0- when spot is above the gamma flip and a reachable positive-gamma node exists. There, stabilizing dealer hedging tends to concentrate around the Pin Strike and price often mean-reverts around it into the close. It is best read alongside its confidence score and the call/put walls, as context rather than a standalone signal.',
    },
  ],
  'max-pain-explained': [
    {
      q: 'What is max pain?',
      a: 'Max pain is the hypothetical settlement price with the smallest total payout to option holders\u00a0- the price that causes the most aggregate loss to option buyers. It is often cited as a potential price magnet into expiration.',
    },
    {
      q: 'Does max pain actually move price?',
      a: 'The evidence is mixed. Where price does drift toward max pain, the likelier mechanism is dealer gamma hedging around heavy strikes (the gamma-magnet effect), not the option-writer-payout theory usually cited for it.',
    },
    {
      q: 'How should I use max pain?',
      a: 'Treat it as a cross-check rather than a forecast\u00a0- a rough gravity level to weigh alongside the gamma flip and the walls, not a standalone trade signal.',
    },
  ],
  'gamma-walls-explained': [
    {
      q: 'What is a gamma wall?',
      a: 'A gamma wall is a strike on the option chain where modeled dealer gamma exposure is heavily concentrated. Option positioning is unusually dense there, so the hedging dealers may do around it can be larger than at neighboring strikes. There are two: the call wall above spot and the put wall below it.',
    },
    {
      q: 'What is the difference between a call wall and a put wall?',
      a: 'The call wall is the heaviest call-gamma concentration above spot; the put wall is the heaviest put-gamma concentration below spot. Together they bracket the current price. Whether the hedging around either one leans against a move or adds to it depends on the modeled dealer gamma sign, not on whether the contracts are calls or puts.',
    },
    {
      q: 'Is a gamma wall support or resistance?',
      a: 'Not by construction. A gamma wall is a positioning reference, not a defended level: nothing obliges anyone to trade at a strike, and hedging is only one source of order flow. A wall marks where a reaction is more likely than at a random strike, and on its own it says nothing about direction. Walls break regularly, about one S&P test in three within an hour in our study of 737 wall tests.',
    },
    {
      q: 'What does the distance between the call wall and put wall tell you?',
      a: 'The gap is the range current positioning is most consistent with. A narrow gap means gamma is concentrated close to spot on both sides, which in a positive-gamma regime is the classic pinning setup. A wide gap means the nearest dense strikes are far away, so price can travel further before meeting concentrated hedging. Both readings depend on the regime: below the gamma flip, a narrow range is not a pin.',
    },
    {
      q: 'Why do gamma walls seem to work on some days and not others?',
      a: 'Mostly because a wall is a base rate, not a guarantee. In our study of 737 wall tests, S&P walls held about two times in three within an hour and Nasdaq walls about half, and the regime did not change that. What the regime changes is the hedging around the wall: in positive gamma it leans against moves, so a wall can slow price; in negative gamma it leans with them, so a wall that gives way can become a breakout vector rather than a brake.',
    },
    {
      q: 'How do gamma walls behave on 0DTE?',
      a: 'Same-day gamma is very large near spot and falls away quickly, so 0DTE walls sit tight to price and carry heavier concentration than longer-dated ones. That makes pinning stronger when the regime supports it, but also makes the walls unstable\u00a0- they can migrate several times an hour purely from repricing, with no new positions opened.',
    },
    {
      q: 'Do gamma walls move during the day?',
      a: 'Yes. Within a session the official open interest is fixed until it updates after clearing, but spot, time and implied volatility reprice the gamma each contract carries, so a different strike can become the heaviest; movement is fastest on 0DTE. A wall that has moved means the level you were watching is no longer the heaviest strike, not that anyone opened new positions at the new one. It is not, by itself, a sign the wall will break: in our study of 737 wall tests, whether a wall was migrating with price did not predict whether it broke.',
    },
  ],
  'what-is-negative-gamma': [
    {
      q: 'What does negative gamma mean?',
      a: 'Negative gamma means dealer hedging amplifies price moves instead of dampening them\u00a0- dealers sell as price falls and buy as it rises. The result tends to be wider ranges and broken pins, and a break that does happen has hedging behind it.',
    },
    {
      q: 'How do I know if the market is in negative gamma?',
      a: 'When net GEX is below the gamma flip (negative), the tape is in a negative-gamma regime. Expect trendier, more volatile sessions and less mean reversion.',
    },
    {
      q: 'How does trading change in negative gamma?',
      a: 'Traders typically favor momentum and breakout setups, widen stops and targets for the bigger ranges, and are more cautious fading moves, since dips and rips can accelerate rather than revert.',
    },
  ],
  'forced-flow-and-zero-flow-explained': [
    {
      q: 'What is the zero-flow level?',
      a: 'It is the price at which the modeled dealer book, carried to today\u2019s 4:00 PM ET close, would owe no hedging at all. With price held still, time decay already owes some amount of stock by the close; the zero-flow level is the price move whose own hedge cancels it.',
    },
    {
      q: 'Is the zero-flow level a price target?',
      a: 'No. It is where the modeled hedging nets to zero, built on an assumed dealer position. It says which way that hedging leans around the level, not where price will go, and ZeroGEX has not published a multi-session study of how often price closes near it.',
    },
    {
      q: 'What is the difference between a magnet and a pivot?',
      a: 'Both are zero-flow levels. At a magnet, dealers are modeled long gamma, so the hedging leans toward the level from both sides: net buying below, net selling above. At a pivot, they are modeled short gamma, so it leans away: net selling below, net buying above. The same price can be either, depending on the slope of the forced-flow curve through it.',
    },
    {
      q: 'How is Forced Flow different from Hedging Flow?',
      a: 'Forced Flow reprices the standing book and asks what hedging a move in price, time or implied volatility would force from here to the close. Hedging Flow estimates the hedge implied by the options that actually traded today. They share units and a sign convention, so they can be read side by side.',
    },
  ],
  'hedging-flow-explained': [
    {
      q: 'Does Hedging Flow show what dealers are actually buying or selling?',
      a: 'No. It estimates the stock hedge implied by option trades classified as buyer- or seller-initiated, assuming a market maker took the passive side and hedges to stay delta-neutral. ZeroGEX does not see who traded or what any dealer holds, and that assumption has not been validated against exchange-classified data.',
    },
    {
      q: 'Why can put activity show positive hedging pressure?',
      a: 'The sign comes from delta and trade direction together. A customer selling puts implies a hedge that buys the underlying, so heavy put selling shows up as positive Put-driven pressure. A customer selling calls does the opposite.',
    },
    {
      q: 'What is the difference between Session pressure and Pressure now?',
      a: 'Session pressure is the running total since the open. Pressure now reads only the latest five-minute bar and its 15-minute average, so a strongly negative session can read Mixed, or even Buying, right now.',
    },
    {
      q: 'Does the 0DTE toggle change Gamma Weather?',
      a: 'No. The toggle filters the flow side of the page (the four cards and the flow chart) to contracts expiring that day. The Gamma Weather headline and chips and the dealer gamma structure always read all tracked expirations.',
    },
  ],
  'gamma-levels-in-claude': [
    {
      q: 'Can Claude or ChatGPT tell me where the SPX gamma flip is?',
      a: 'Not on its own\u00a0- with no live source it answers from training data and will state a plausible number that is not today\u2019s. Connect it to an MCP server that publishes the levels and it reads the real figure instead. ZeroGEX runs a free one at https://zerogex.io/mcp, no key and no account.',
    },
    {
      q: 'Is the ZeroGEX MCP server free?',
      a: 'Yes. Reading is free and unauthenticated\u00a0- no key, no account, no per-user quota. It serves the same 15-minute-delayed levels as the public gamma levels pages. The real-time feed stays a Pro feature behind an API key.',
    },
    {
      q: 'How do I know the assistant is giving me a real level and not making one up?',
      a: 'Every response from the server leads with the snapshot time and how old it is, and tells the assistant to repeat that. A gamma flip quoted with no mention of when it was computed probably came from the model rather than the server\u00a0- ask it directly where the number came from and how old it is.',
    },
  ],
  'best-gex-tools': [
    {
      q: 'What should I look for in a GEX tool?',
      a: 'The criteria that matter most are real-time versus delayed data, 0DTE coverage, a transparent methodology, signal quality, and price. A good tool is clear about how it calculates and signs dealer gamma.',
    },
    {
      q: 'What is the best GEX tool?',
      a: 'There is no single answer\u00a0- it depends on whether you need real-time or delayed data, 0DTE coverage, and your budget. A fair comparison lays out the category on equal footing so you can match a tool to your workflow.',
    },
    {
      q: 'Are there free GEX tools?',
      a: 'Yes. Some platforms, including ZeroGEX, publish free delayed gamma levels\u00a0- gamma flip, call wall, put wall, and net GEX\u00a0- with no signup, while real-time data and deeper analytics are typically paid.',
    },
  ],
  // No dollar figures here: the page fills its prices from
  // core/comparisonPrices.ts, and these answers only state how the two price
  // lists compare, which tests/comparisonPrices.test.ts checks.
  'zerogex-vs-bullflow': [
    {
      q: 'Is ZeroGEX a Bullflow alternative?',
      a: 'For gamma levels on the index complex, yes: ZeroGEX covers SPX, SPY, QQQ, NDX, ES, and NQ in depth. For unusual options flow in single stocks, dark pool trades, or push alerts to your phone, no: ZeroGEX does not offer those, and Bullflow does.',
    },
    {
      q: 'Is ZeroGEX cheaper than Bullflow?',
      a: `Month to month, the entry plans cost the same and ZeroGEX Pro costs less than Bullflow Premium. On yearly billing, ZeroGEX costs less at both levels, and API access comes with ZeroGEX Pro instead of being sold as a separate plan. Bullflow prices as listed on its site on ${competitorCheckedLabel('bullflow')}.`,
    },
    {
      q: 'Does Bullflow have GEX?',
      a: 'Yes. Bullflow lists gamma and net GEX levels on its Basic plan, and its Premium plan adds a GEX bubble chart, a multi-map view, a GEX heatmap replay, and vanna exposure data. ZeroGEX goes deeper on eight symbols instead of wider across many.',
    },
    {
      q: 'Can I use Bullflow and ZeroGEX together?',
      a: 'Yes. They answer different questions: a flow scanner shows what is being bought, and a positioning tool shows where a move is likely to run into dealer hedging. The two can sit side by side.',
    },
  ],
  // Same rule as the Bullflow entry: no dollar figures, only how the price
  // lists compare, which tests/comparisonPrices.test.ts checks.
  'zerogex-vs-quant-data': [
    {
      q: 'Is ZeroGEX a Quant Data alternative?',
      a: 'For gamma levels and dealer positioning on SPX, SPY, QQQ, NDX, ES, and NQ, yes. For options order flow, dark pool prints, news, and exposure maps across thousands of tickers, no: Quant Data covers those, and ZeroGEX does not.',
    },
    {
      q: 'Does ZeroGEX have something like the Quant Data Interval Map?',
      a: 'Yes. The GEX Heatmap on ZeroGEX Basic plots net dealer gamma by strike through the session, with the gamma flip drawn on top, and its Dots view draws it the way the Interval Map does: one dot per strike per interval, sized by the gamma there, green for positive and red for negative. The Interval Map also shows delta, vanna, and charm exposure and covers many more tickers; ZeroGEX maps gamma only, on eight symbols.',
    },
    {
      q: 'Why does gamma build up at one strike during the day?',
      a: 'Open interest is published once a day, so on a gamma map built from it, a strike changes during the session because its options are repriced as price, time, and implied volatility move. Near expiration, gamma near the money rises as time runs out, so a 0DTE strike next to price can deepen through the day without any new positions being opened.',
    },
    {
      q: 'Is ZeroGEX cheaper than Quant Data?',
      a: `On list prices, yes. Both ZeroGEX plans cost less than Quant Data's non-professional platform plan, on monthly or yearly billing, and API access comes with ZeroGEX Pro instead of being sold as a separate plan. Quant Data's price covers far more tickers and data types, including order flow, dark pool prints, and news. Quant Data prices as listed on its site, checked ${competitorCheckedLabel('quantdata')}.`,
    },
  ],
  // Same rule again: no dollar figures, only how the price lists compare.
  'zerogex-vs-menthorq': [
    {
      q: 'Is ZeroGEX a MenthorQ alternative?',
      a: 'For gamma levels on SPX, SPY, QQQ, NDX, ES, and NQ, yes: both publish the call and put levels and the gamma flip, and both deliver them into charting platforms. For stocks beyond NVDA and MSFT, forex, crypto, or other futures, or for an academy and live coaching, no: MenthorQ covers those, and ZeroGEX does not.',
    },
    {
      q: 'What are the MenthorQ HVL, Call Resistance, and Put Support in ZeroGEX terms?',
      a: 'The High Vol Level (HVL) is MenthorQ’s name for the gamma flip, the line between positive and negative modeled dealer gamma. Call Resistance and Put Support are its names for the strikes carrying the most call and put gamma, which ZeroGEX calls the call wall and the put wall.',
    },
    {
      q: 'Is ZeroGEX cheaper than MenthorQ?',
      a: `On list prices, yes. Both ZeroGEX plans cost less than either MenthorQ plan, on monthly or yearly billing, and API access comes with ZeroGEX Pro. MenthorQ discounts its first month, and its price covers far more markets, more integrations, an academy, and on its Pro plan, live coaching. MenthorQ prices as listed on its site, checked ${competitorCheckedLabel('menthorq')}.`,
    },
    {
      q: 'Does MenthorQ Pro include more data than Premium?',
      a: 'No. MenthorQ lists its Pro plan as everything in Premium plus coaching: mentorship meetings, live trading sessions, and a monthly strategy session.',
    },
  ],
  // Same rule again: no dollar figures, only how the price lists compare.
  'zerogex-vs-tradegex': [
    {
      q: 'Is ZeroGEX a TradeGEX alternative?',
      a: 'For gamma levels on ES and NQ, yes: both draw the call and put walls and the gamma flip on the futures chart, and ZeroGEX also covers SPX, SPY, QQQ, and NDX themselves, plus NVDA and MSFT. For the Dow, the Russell, gold, crude oil, or tech stocks other than NVDA and MSFT, or for a desktop app with a trade simulator, no: TradeGEX covers those, and ZeroGEX does not.',
    },
    {
      q: 'Are TradeGEX’s call and put walls the same as ZeroGEX’s?',
      a: 'They share names but not definitions. TradeGEX’s key-levels guide places each wall at the strike with the most call or put open interest. ZeroGEX weights that open interest by gamma, which is highest near the current price, so a large block of contracts far from price counts for less.',
    },
    {
      q: 'Is ZeroGEX cheaper than TradeGEX?',
      a: `Month to month, ZeroGEX Basic costs less than TradeGEX and ZeroGEX Pro costs about the same. On yearly billing, ZeroGEX Pro costs about half as much, and API access comes with it. TradeGEX’s price covers more markets, desktop apps, and a trade simulator. TradeGEX prices as listed on its site, checked ${competitorCheckedLabel('tradegex')}.`,
    },
    {
      q: 'Where do TradeGEX’s ES and NQ levels come from?',
      a: 'From the options on the index or ETF each future tracks. TradeGEX lets you pick an ETF source, such as SPY or QQQ, or an index source, such as SPX or NDX, and converts the levels onto the futures price. ZeroGEX builds ES levels from the SPX options chain and NQ levels from the NDX chain, and projects them onto the futures contract it quotes.',
    },
  ],
  'zerogex-vs-spotgamma': [
    {
      q: 'Is ZeroGEX a SpotGamma alternative?',
      a: 'For gamma levels on the index complex, yes: both publish the call wall, the put wall, and the price where modeled dealer gamma crosses zero, which ZeroGEX calls the gamma flip, and ZeroGEX recomputes them about once a minute through the session on both of its plans for SPX, SPY, QQQ, NDX, ES, and NQ. For a twice-daily research note, GEX levels across thousands of single stocks, or SpotGamma\u2019s proprietary Volatility Trigger and Risk Pivot, no: SpotGamma has those, and ZeroGEX does not.',
    },
    {
      q: 'Is there a free alternative to SpotGamma?',
      a: 'ZeroGEX publishes the gamma flip, call wall, put wall, and net GEX for SPX, SPY, QQQ, NDX, ES, and NQ free, about 15 minutes delayed and refreshed through the session, with no signup, on its GEX levels today page. SpotGamma\u2019s own free gamma exposure chart covers SPX and, by its own description, is updated daily.',
    },
    {
      q: 'Is ZeroGEX cheaper than SpotGamma?',
      a: `On list prices, yes. Both ZeroGEX plans cost less than either SpotGamma plan, on monthly or yearly billing, and API access comes with ZeroGEX Pro. SpotGamma\u2019s price covers thousands of stocks, a twice-daily research note, webinars, and on its Alpha plan, real-time tools. SpotGamma prices as its checkout forms charged them, checked ${competitorCheckedLabel('spotgamma')}.`,
    },
    {
      q: 'Is SpotGamma\u2019s call wall the same as ZeroGEX\u2019s?',
      a: 'By definition, nearly: SpotGamma describes the call wall as the strike with the largest concentration of call gamma, and the put wall as the same on the put side; ZeroGEX uses the strike above spot carrying the heaviest call gamma exposure, and the strike below spot carrying the heaviest put gamma exposure. The strikes can still differ on a given day, because the two model dealer positions differently: ZeroGEX uses the standard convention that dealers are long calls and short puts, and SpotGamma says its paid model estimates market-maker and buyside positioning strike by strike.',
    },
    {
      q: 'Does ZeroGEX have a Volatility Trigger?',
      a: 'No. The Volatility Trigger is a proprietary SpotGamma level, which SpotGamma describes as derived from its estimated distribution of gamma rather than a zero crossing. ZeroGEX\u2019s nearest level is the gamma flip, the price where modeled dealer gamma crosses zero, computed from a gamma profile across a range of prices.',
    },
  ],
  'zerogex-vs-volland': [
    {
      q: 'Is ZeroGEX a Volland alternative?',
      a: 'For dealer-positioning levels on the index complex, yes: ZeroGEX publishes the gamma flip, call wall, put wall, max pain, and Pin Strike for SPX, SPY, QQQ, NDX, ES, and NQ, plus NVDA and MSFT, recomputed about once a minute on both of its plans. For exposure charts across ten greeks and thousands of tickers, or a model built trade by trade from the options tape, no: Volland has those, and ZeroGEX does not.',
    },
    {
      q: 'How is Volland different from GEX?',
      a: 'Volland builds dealer positioning from individual trades: its help center says it reads every option trade on the OPRA feed and decides whether the dealer side bought or wrote it, using the trade\u2019s price, its implied volatility, a binomial fair value, and the bid/ask spread. Classic GEX, which ZeroGEX uses, models positioning from open interest under the standard convention that dealers are long calls and short puts. Neither one sees dealer inventory directly.',
    },
    {
      q: 'Does ZeroGEX show vanna and charm like Volland?',
      a: 'In part. ZeroGEX shows aggregate vanna and charm flow, an end-of-day charm estimate for hedging pressure into the close, and per-strike vanna and charm in its GEX table. Volland charts vanna and charm by strike as full exposure charts, alongside delta, delta decay, vega, theta, rho, and vomma.',
    },
    {
      q: 'Is ZeroGEX cheaper than Volland?',
      a: `On list prices, yes: both ZeroGEX plans cost less than Volland\u2019s cheapest plan, and ZeroGEX Pro includes API access, which Volland sells separately to subscribers on its 0DTE plan or higher. Volland\u2019s price covers thousands of tickers and ten greeks. Volland prices as its pricing page showed them, checked ${competitorCheckedLabel('volland')}.`,
    },
    {
      q: 'Does Volland have a free trial?',
      a: 'No. Volland\u2019s help center says it does not offer a traditional free trial of its live dashboard and points to the Volland Academy, a free self-directed course, instead, and its terms say all sales are final. ZeroGEX Basic monthly starts with a 7-day free trial, and ZeroGEX\u2019s delayed levels are free with no signup.',
    },
  ],
  'zerogex-vs-unusual-whales': [
    {
      q: 'Is ZeroGEX an Unusual Whales alternative?',
      a: 'For gamma exposure on the index complex, yes: ZeroGEX publishes the gamma flip, call wall, put wall, max pain, and Pin Strike for SPX, SPY, QQQ, NDX, ES, and NQ, plus NVDA and MSFT, recomputed about once a minute on both of its plans. For the options flow tape, alerts, dark pool prints, news, and a GEX heatmap for every ticker, no: Unusual Whales has those, and ZeroGEX does not.',
    },
    {
      q: 'What is Unusual Whales True GEX?',
      a: 'True GEX, which Unusual Whales also calls Periscope, is its gamma exposure for SPX only, built on a Cboe dataset that, it says, separates market-maker orders from customer orders. It refreshes every 10 minutes on the Retail Pro plan and every minute on Retail Max; Retail Basic does not include it.',
    },
    {
      q: 'Is ZeroGEX cheaper than Unusual Whales?',
      a: `On list prices, ZeroGEX Basic costs less than any Unusual Whales dashboard plan, and ZeroGEX Pro, which includes API access, costs less than Retail Pro, the first Unusual Whales plan with True GEX. Unusual Whales\u2019 price covers the whole options tape and much more than gamma. Unusual Whales prices as its pricing page showed them, checked ${competitorCheckedLabel('unusualwhales')}.`,
    },
    {
      q: 'Are Unusual Whales\u2019 call and put walls the same as ZeroGEX\u2019s?',
      a: 'Not quite. Unusual Whales\u2019 API documentation defines its call wall and put wall as the strikes above and below spot with the largest positive net gamma, built from directionalized volume by default. ZeroGEX\u2019s call wall is the strike above spot with the heaviest call-side gamma, and its put wall the strike below spot with the heaviest put-side gamma, from open interest. The two can land on different strikes.',
    },
    {
      q: 'Does Unusual Whales have a free plan?',
      a: 'Yes. A free Unusual Whales account shows options flow, dashboards, and screeners delayed two trading days. ZeroGEX\u2019s free pages show the gamma flip, call wall, put wall, and net GEX for all eight of its symbols about 15 minutes behind, with no signup.',
    },
  ],
  'how-to-trade-around-gamma-flip': [
    {
      q: 'How do you trade around the gamma flip?',
      a: 'Treat the gamma flip as a regime switch, not a signal line. Above it, in positive gamma, lean on mean reversion and fade extremes back toward the walls. Below it, in negative gamma, lean on momentum and trade breakouts and trends. The flip tells you which playbook to run, not which direction to take.',
    },
    {
      q: 'What changes when price crosses the gamma flip intraday?',
      a: 'Crossing the flip flips the sign of the modeled hedging tendency, so the tape can change character\u00a0- from dip-buying and pinning above it to trend-extending, wider-range behavior below it. It is a tendency, not a switch, so many traders change playbooks and widen their range expectations when spot crosses the level.',
    },
    {
      q: 'Why is the zone right at the gamma flip so choppy?',
      a: 'Near the flip, net dealer gamma is close to neutral, so hedging gives little consistent push either way. Neither the mean-reversion nor the momentum playbook works cleanly there, so many traders size down or wait until price commits to one side.',
    },
  ],
  'spy-vs-spx-gamma-levels': [
    {
      q: 'What is the difference between SPY and SPX gamma levels?',
      a: 'SPY and SPX track the same index but trade as two separate options books, each with its own dealer gamma. So each has its own gamma flip, call wall, and put wall\u00a0- related, but not identical, and they can diverge intraday.',
    },
    {
      q: 'How do you convert SPX levels to SPY?',
      a: 'SPY trades at roughly one-tenth of the S&P 500 index, so divide an SPX level by about 10 for the rough SPY equivalent, and multiply a SPY level by about 10 for the SPX equivalent. The ratio is never exactly 10 because of dividends and tracking drift, so use it for orientation, not to the penny.',
    },
    {
      q: 'Which matters more, SPY or SPX gamma?',
      a: 'SPX is the heavier index-level book, so it usually sets the larger structural levels, while SPY adds granularity and pinning detail. Levels where both books line up can carry extra weight, though that confluence is a tendency, not a rule.',
    },
  ],
  'why-spy-pins-near-strikes': [
    {
      q: 'Why does SPY pin near certain strikes?',
      a: 'Pinning tends to come from dealer hedging at a heavy-gamma strike, not superstition. When dealers are modeled as long gamma at a strike, they buy dips and sell rips around it to stay hedged, and that two-sided hedging can pull price toward the strike.',
    },
    {
      q: 'Why does pinning get stronger near expiration?',
      a: 'As expiry approaches, gamma at near-the-money strikes spikes, so the hedging required for each point of price movement grows. That intensifying, tightening hedging is why pins often firm up into the close on expiration days.',
    },
    {
      q: 'Does SPY always pin to a strike?',
      a: 'No. Pinning needs concentrated dealer gamma and a positive-gamma regime. In a negative-gamma regime, or when no single strike carries dominant gamma, hedging pushes price away from strikes instead of toward them, and the pin breaks.',
    },
  ],
  'options-support-and-resistance': [
    {
      q: 'Why does SPY reverse at certain levels?',
      a: 'Many SPY reversals happen at options-positioning levels rather than chart lines. Dealer hedging concentrates at specific strikes, and as price reaches them that hedging flow can absorb and turn the move.',
    },
    {
      q: 'Which levels does SPY tend to reverse at?',
      a: 'Four options-based levels matter most: the call wall, which tends to cap the upside; the put wall, which tends to support the downside; a gamma magnet, a heavy strike price gravitates toward; and the gamma flip, the regime line. Each comes from real positioning, which is why price reacts there.',
    },
    {
      q: 'Do these levels always hold?',
      a: 'No. In our study of 737 wall tests, S&P walls held about two times in three within an hour and Nasdaq walls about half, and the regime did not change those odds. What the regime changes is the hedging around a level: in positive gamma it leans against the move, while in negative gamma it adds to a break once the level gives way.',
    },
  ],
  'how-often-do-gamma-walls-break': [
    {
      q: 'How often do gamma walls break?',
      a: 'Measured over 737 wall tests across four index products in mid-2026, S&P walls (SPY and SPX) broke about 31% of the time within an hour of being tested, and Nasdaq walls (QQQ and NDX) closer to 48-50%. The figure depends on the horizon you hold for: on SPX the same tests break roughly 18% of the time within thirty minutes and 31% within sixty.',
    },
    {
      q: 'Do call walls break more often than put walls?',
      a: 'No. Call walls and put walls broke at statistically indistinguishable rates at every horizon in every product measured. Whatever differences exist between the two, they are not in how often the level gives way.',
    },
    {
      q: 'Does the size of a gamma wall predict whether it holds?',
      a: 'Not reliably. Across four index products, wall size points weakly in the intuitive direction\u00a0- larger walls break slightly less\u00a0- but the effect is too small to separate from noise in a ten-week sample. Nineteen candidate predictors were tested and none pointed the same way across products more often than chance would produce.',
    },
    {
      q: 'Why do Nasdaq gamma walls break more often than S&P ones?',
      a: 'The data shows it is a property of the underlying index rather than the option chain. SPY and SPX behave identically despite $1 and $5 strike ladders, as do QQQ and NDX, while every S&P-versus-Nasdaq comparison differs. That rules out finer strike spacing as the explanation.',
    },
  ],
  'why-do-breakouts-fail': [
    {
      q: 'Why do breakouts fail?',
      a: 'Failed breakouts are often dealer hedging, not weak momentum. In a long-gamma regime, dealers sell into rallies and buy into dips at concentrated strikes to stay hedged, which absorbs the move and snaps price back before a breakout can extend.',
    },
    {
      q: 'How can you tell a breakout is likely to fail?',
      a: 'Not reliably from structure alone. Traders check three conditions\u00a0- a long-gamma (positive) regime, a strengthening net GEX, and a static gamma wall just beyond the breakout level\u00a0- but in our study of 737 wall tests none of them predicted which walls broke. The base rate is the better guide: S&P walls held about two times in three within an hour, Nasdaq walls about half.',
    },
    {
      q: 'When do breakouts actually hold?',
      a: 'There is no reliable structural tell. In our study of 737 wall tests, breaks came in about one test in three for S&P walls and about half for Nasdaq walls, whatever the regime. What a negative-gamma regime changes is the follow-through: when a wall does give way there, dealer hedging reinforces the move instead of fading it.',
    },
  ],
  'how-to-avoid-chasing-0dte': [
    {
      q: 'How do you avoid chasing 0DTE moves?',
      a: 'Replace the urge to chase with a structural read before entering: the gamma regime (spot versus the flip), the nearest wall, whether net GEX is strengthening or decaying, and where price sits in its range. That read tells you whether dealer hedging is leaning against the move or adding to it. It does not tell you the move will fail: in our study of 737 wall tests, the regime and net GEX did not predict which walls broke.',
    },
    {
      q: 'How do you know if you are chasing?',
      a: 'The tells are positional and emotional: entering only because price is already moving fast, buying into a call or put wall, or adding size so you do not miss out. Those are chase signals, not setups\u00a0- and 0DTE punishes them, because the same gamma reflex that ran a contract up can reverse it just as fast.',
    },
    {
      q: 'When is 0DTE momentum actually real?',
      a: 'No structural read makes it reliably real. A short-gamma (negative) regime with open room to the next wall and a supportive net-GEX backdrop is where dealer hedging pushes a move along instead of absorbing it, but in our study of 737 wall tests the regime did not change how often walls broke.',
    },
  ],
  '0dte-dealer-positioning-explained': [
    {
      q: 'What is 0DTE dealer positioning?',
      a: 'It is how options dealers are hedged in same-day-expiry (0DTE) options. Because 0DTE now makes up a large share of SPX volume, that positioning drives much of the intraday tape through dealers’ minute-to-minute hedging.',
    },
    {
      q: 'Why does 0DTE matter so much for intraday moves?',
      a: '0DTE options carry very high gamma near the money, so dealers must hedge aggressively as price moves. With same-day expiries dominating daily SPX volume, those hedging flows have an outsized effect on intraday support, resistance, and volatility.',
    },
    {
      q: 'How does 0DTE behave in different gamma regimes?',
      a: 'In a positive-gamma regime, 0DTE hedging dampens moves\u00a0- tighter ranges and pinning into the close. In a negative-gamma regime, it amplifies them\u00a0- faster trends, wider ranges, and sharper reversals as dealers chase price.',
    },
  ],
  'vanna-and-charm-explained': [
    {
      q: 'What are vanna and charm?',
      a: 'They are two ways an option’s delta changes without the underlying moving. Vanna is how delta shifts when implied volatility changes; charm is how delta shifts as time passes. Both force dealers to trade the underlying to stay hedged, even on a flat tape.',
    },
    {
      q: 'How does vanna move the market?',
      a: 'When priced-in fear drains out and implied volatility falls\u00a0- often after an event that did not deliver\u00a0- vanna can push dealers toward a steady bid, depending on how the book is positioned. That can produce the slow "up on no news" grind, which shows up more in the drift than in obvious volume spikes.',
    },
    {
      q: 'How does charm affect the close?',
      a: 'Charm bleeds delta as expiration nears, pressuring dealers to hedge as the clock runs down. Because time passes predictably, charm is one of the few dealer flows you can anticipate\u00a0- though spot and volatility moves can still override it\u00a0- and it often shapes a directional drift into the final hours of the session.',
    },
  ],
  'zero-gamma-level-explained': [
    {
      q: 'What is the zero gamma level?',
      a: 'The zero gamma level is the price at which modeled net dealer gamma exposure equals zero\u00a0- the boundary between a positive-gamma regime above it and a negative-gamma regime below it. It is the same level as the gamma flip.',
    },
    {
      q: 'Is zero gamma the same as the gamma flip?',
      a: 'Yes. "Zero gamma" names the value\u00a0- net dealer gamma is zero there\u00a0- and "gamma flip" names the event, the sign of dealer gamma flipping there. Tools label the same price either way; ZeroGEX labels it "gamma flip".',
    },
    {
      q: 'What happens when price crosses the zero gamma level?',
      a: 'The modeled sign of dealer hedging changes. Above the level, hedging tends to lean against moves and dampen volatility; below it, hedging tends to lean with moves and amplify it. Crossing does not by itself predict direction.',
    },
    {
      q: 'Why is there no zero gamma level today?',
      a: 'When the modeled dealer-gamma profile has no zero crossing close enough to spot\u00a0- deep inside one regime, or a thin, one-sided chain\u00a0- there is no honest level to publish, so ZeroGEX leaves it blank. The sign of net GEX still shows which regime is in force.',
    },
  ],
  'gamma-squeeze-explained': [
    {
      q: 'What is a gamma squeeze?',
      a: 'A gamma squeeze is a fast move, usually higher, that is fed by option dealers\u2019 hedging. When dealers are short gamma, a rising price raises the delta of the options they are short, so they buy more of the underlying to stay hedged, and that buying can push price further in the same direction.',
    },
    {
      q: 'What causes a gamma squeeze?',
      a: 'Two ingredients: a dealer book that is short gamma near the current price, and a move that sets it off. Heavy buying of short-dated calls is the classic source of that short gamma, because near-the-money contracts close to expiration carry the most gamma. Once started, the hedging can continue without news until the gamma behind it fades.',
    },
    {
      q: 'What is the difference between a gamma squeeze and a short squeeze?',
      a: 'In a short squeeze, short sellers buy back borrowed shares as price rises. In a gamma squeeze, option dealers buy the underlying to hedge options they are short. The forced buyers, the fuel and the ending differ, though both can happen in the same stock at the same time.',
    },
    {
      q: 'How long does a gamma squeeze last?',
      a: 'Usually only as long as the gamma behind it. Short-dated options carry most of it, so many squeezes fade around expiration, or once price runs far enough past the concentrated strikes that those options\u2019 gamma drops. New call buying at higher strikes can extend one.',
    },
    {
      q: 'Can gamma exposure data predict a gamma squeeze?',
      a: 'It can show the conditions, not the event. Negative net GEX at spot, or price below the gamma flip, describes a modeled book in which hedging chases price. What public option data cannot show is who opened each trade, so an open-interest model can understate squeeze risk exactly when customers are buying the calls it assumes they sold.',
    },
  ],
};

export function getArticleFaq(slug: string): FaqItem[] | null {
  return ARTICLE_FAQ[slug] ?? null;
}
