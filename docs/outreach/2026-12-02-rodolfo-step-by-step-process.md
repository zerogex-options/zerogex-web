# Rodolfo Palencia: asks for a step-by-step process to get the most out of ZeroGEX (2026-12-02)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

Rodolfo Palencia replied at 12:54 to the day-2 trial email ("Getting a real
read out of your ZeroGEX trial", `buildTrialValueEmail` in
`frontend/core/mailer.ts`):

> Hi Michael, how are you?
>
> I wanted to ask you how I can establish a clear, step-by-step process for
> analyzing the market, or what key things I should keep in mind when trading
> in order to get the most out of ZeroGEX.
>
> Thank you!

## The read

- **Trialer, about two days in, on Basic.** The day-2 email only goes to
  trialers, and the only plan with a trial is Basic monthly
  (`help/platform/tiers-and-access.md`). So every step in the draft uses a
  Basic page: Main Dashboard, Smart Money, wall alerts, Replay (public). No
  Trade Bias, Composite Score or Advanced Signals.
- **This is the same ask as Mahesh's** (`2026-11-05-mahesh-onboarding-walkthrough.md`),
  without the call. Same line on advice: the routine and the reading are fine;
  sizing and which trade to take are his call (Terms section 5).
- **He wants a routine, so the draft is a routine.** Before the open, at the
  open, during the day, after the close. Each step is one action on one page.
- **Claims kept to what the articles already say.**
  - Above / below the flip changes which playbook the hedging supports, not
    the odds a wall breaks. The wall study found the regime didn't change the
    break rate, so the draft doesn't say breakouts fail more above the flip.
  - The ~0.1% contested zone is from "How to Trade Around Gamma Flip Levels",
    step 3.
  - Wall hold rates (S&P about two in three within the hour, Nasdaq near a
    coin flip, 737 tests) are from "How Often Do Gamma Walls Actually Break?"
  - Levels before 9:30 AM ET are the previous close, recomputed at the open,
    first fresh at about 9:31 (`help/platform/data-coverage.md`, and the
    Gregory Devens reply of the same day).
- **One question back** (what he trades and on what timeframe), so the next
  reply can be specific to him and the conversation keeps going during the
  trial.

## Draft

Reply in the same thread.

```
Hi Rodolfo,

I'm well, thanks for asking. Here's the routine I'd use. It takes about ten minutes before the open and a few checks during the day, and everything in it is included in your trial.

BEFORE THE OPEN

1. Open the Main Dashboard and pick your symbol. From the Key Levels strip at the top, write down the Gamma Flip, Call Wall, Put Wall and Pin Strike, and note whether the chip next to the symbol says Long γ or Short γ. That tells you which side of the flip price is on. Until 9:30 AM ET these levels reflect yesterday's close.
https://zerogex.io/dashboard

2. Pick your playbook from that one fact. Above the flip (long gamma), dealer hedging tends to lean against moves, so ranges and fades back toward the middle fit better. Below the flip (short gamma), hedging tends to add to moves, so trend-following fits better and buying into a falling market fits worse. Today's Read, just below the strip, gives you this in plain English (click its title to open it).

3. Set wall alerts with the small bell on the Call Wall and Put Wall cards, so you hear when price gets there instead of watching all day.

AT THE OPEN

4. Check the levels again after 9:31 AM ET, once the day's open interest is in. If the flip or a wall has moved, update your plan.

5. Open Smart Money and see whether the biggest trades lean to calls or puts. If the flow agrees with your playbook, good. If it disagrees, trade smaller or wait.
https://zerogex.io/smart-money

DURING THE DAY

6. Watch the flip. If price crosses it, your playbook switches with it. When price sits right on the flip (within about 0.1%), the regime is undecided, and that's the time to trade smaller or stand aside.

7. Treat a wall as a decision point, not a guaranteed turn. Before price gets there, know what you'll do if it holds and what you'll do if it breaks.

AFTER THE CLOSE

8. Open Replay for today's session and compare your plan with what happened. You can also practice on past sessions: click "Future" to hide what hasn't happened yet, drag the slider back to the open, make your plan, then press Play.
https://zerogex.io/replay

KEY THINGS TO KEEP IN MIND

- The levels are odds, not promises. We measured 737 wall tests: S&P walls (SPX, SPY) held about two times in three within the hour, and Nasdaq walls (NDX, QQQ) were close to a coin flip. Size your trades for the times a wall breaks.
- Regime first, levels second. The same move into a wall means something different above the flip than below it.
- The levels move during the day. A read from the morning can be out of date by lunch.
- Dealer positioning is estimated from the options market, not observed directly. The Methodology page explains what's measured, what's assumed and where it's weakest: https://zerogex.io/methodology
- Position size, stops and which trades to take are your call. ZeroGEX gives you the levels and the context, but it isn't an investment adviser, so I can't advise on your specific trades.

If you'd like to read more, these two go deeper on steps 2, 6 and 7:
https://zerogex.io/education/how-to-trade-around-gamma-flip
https://zerogex.io/education/how-often-do-gamma-walls-break

One question back: what do you trade, and on what timeframe (for example SPY 0DTE options, or ES futures intraday)? If you tell me, I can point you to the parts that matter most for it. And once you've tried this for a day or two, if something doesn't add up, click "Snapshot this minute" in Replay and send me the link with your question. I'll tell you what the levels were showing at that moment.

Best,
Michael
Founder, ZeroGEX
```

## If he replies

- **He names a symbol or style.**
  - ES or NQ: the levels come from the SPX and NDX option chains, converted
    to futures prices. NQ follows the Nasdaq wall rates (near a coin flip),
    and NDX strikes are 25 points apart, so don't expect NQ to respect a
    level to the tick. See Mat's round two in
    `2026-09-06-trial-reply-gamma-flip-unavailable.md`.
  - 0DTE options: send "How to Avoid Chasing 0DTE Moves"
    (https://zerogex.io/education/how-to-avoid-chasing-0dte), which has the
    late-day (after 2:00 PM ET) cautions.
  - His own charting platform: the TradingView and thinkorswim scripts are
    free; NinjaTrader, Sierra Chart and Bookmap need a Pro API key
    (https://zerogex.io/integrations).
- **A Replay link with a question.** Explain what the levels and flow showed
  at that minute. Stop short of what trade to take or how big.
- **He asks about Trade Bias, Composite Score or Advanced Signals.** Those are
  Pro. Say so in one line; don't pitch.
- **He asks how much to risk or where to put a stop.** His call, same as the
  last bullet in the draft.
