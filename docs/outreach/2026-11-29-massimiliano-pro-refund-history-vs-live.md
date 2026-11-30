# Massimiliano: refunded Pro, with three specific reasons about history and the API (2026-11-29)

American English for the notes. The reply comes in English and in Italian (he
wrote in Italian). Each paragraph in the drafts is a single line with no hard
wrapping, so it pastes straight into a mail client.

> **Status:** drafts, unsent. Nothing to run: the refund is finished.

**Inbound.** No email from him, only the money-back alert, Sun Nov 29, 6:19 AM
ET:

| | |
|---|---|
| Member | mungaimassimiliano1@gmail.com |
| Plan | Pro monthly, bought at the Black Friday price |
| Refunded | $29.50, from the Account page (self-serve), within the 7-day guarantee |
| Reason | none picked; he typed his own, below |

His note, in Italian:

> Grazie per la prova. Disdico per questi motivi: nei giorni di forte calo gli
> strike dello storico non seguono il prezzo (es. NDX 0DTE del 25/11), lo
> storico è diverso dai valori dell'API dal vivo, e 60 giorni di dettaglio per
> strike sono troppo pochi per i backtest.

In English: "Thanks for the trial. I'm canceling for these reasons: on days of
sharp declines, the strikes in the history don't follow the price (e.g., NDX
0DTE on 11/25), the history differs from the live API values, and 60 days of
per-strike detail is too few for backtests."

## The read

- **This is the guarantee working as designed, not a courtesy case.** He paid,
  tested Pro hard within the week, and refunded himself. The alert is the clean
  version ("A member used the 7-day money-back guarantee", no NEEDS DOING list),
  so the refund, the cancel and the records all went through. The courtesy
  rule in `docs/refund-requests.md` doesn't apply.
- **"60 days of per-strike detail is too few": a known limit, not a bug.** The
  Data Coverage help page says full option-chain snapshots, per-strike GEX and
  contract-level flow are kept for a rolling window of about 60 days.
- **"The history differs from the live API": not the old averaging bug.** Until
  early November, Daily Replay and the GEX Heatmap showed a strike's average
  across its expirations instead of its total (about a tenth of the live figure
  near the price). That was fixed by mid-November (the help page has said so
  since Nov 17), and he bought Pro on or after Nov 22 (the refund came within
  the 7-day window), so he saw something else. Possibly
  a real difference between how replay frames and the live API are computed.
  That code is in `zerogex-oa`, not this repo.
- **"On sharp down days the history's strikes don't follow the price (NDX 0DTE,
  Nov 25)": worth a look.** If the strikes stored for a past session don't
  re-center as the price moves, a big drop walks the price out of the strike
  band. Also `zerogex-oa`'s side.
- **So the reply asks where he saw the two data problems.** He wrote in detail,
  so he may well answer, and his specifics turn a hunch into a test case. No
  offer and no pitch: the refund is done, and these are product reasons.

## Check Nov 25 yourself (two minutes)

Open Daily Replay (zerogex.io/replay), pick NDX and Nov 25, set the expiry to
0DTE if the page offers it, and scrub through the drop. If the price runs off
the edge of the strikes shown, that's his first point confirmed.

## Draft (English)

Send it as a new email from your own inbox.

**Subject:** Your notes on the history and the API

Hi Massimiliano,

Thank you for writing out your reasons. That kind of detail is rare, and it's useful.

You're right about the 60 days: that's how long per-strike detail is kept today, and I understand it's too short for serious backtests.

The other two I want to look into. Could you tell me where you saw them? For NDX 0DTE on November 25: which page or API endpoint, and roughly what time of day? And for the history not matching the live API: which endpoint, and which values differed? A screenshot or a pasted response is plenty.

If I find a problem and fix it, I'll let you know.

Best,
Michael

## Draft (Italian)

The same email in Italian. Send this one if you'd rather answer in his
language.

**Oggetto:** Le tue note sullo storico e sull'API

Ciao Massimiliano,

grazie per aver spiegato i motivi in dettaglio. È raro, ed è molto utile.

Sui 60 giorni hai ragione: è il periodo per cui oggi conserviamo il dettaglio per strike, e capisco che per backtest seri sia troppo poco.

Gli altri due punti voglio verificarli. Mi diresti dove li hai visti? Per NDX 0DTE del 25 novembre: quale pagina o endpoint dell'API, e più o meno a che ora? E per lo storico diverso dall'API dal vivo: quale endpoint e quali valori erano diversi? Basta uno screenshot o una risposta copiata.

Se trovo un problema e lo correggo, ti scrivo.

Un saluto,
Michael

## If he replies

- **With specifics:** bring them here, and add `zerogex-oa` to the session so
  the replay and API code can be compared directly.
- **Nothing:** fine. The Nov 25 check above still tells you whether point one
  is real.
- **Wants to come back:** he has used his one refund, so a new plan has no
  guarantee. Say so before he pays.
