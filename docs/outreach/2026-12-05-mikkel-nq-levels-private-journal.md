# Mikkel Vestergaard: free NQ levels in his private trading journal (2026-12-05)

American English, and each paragraph in the draft is a single line with no hard
wrapping, so it can be pasted straight into a mail client.

**Inbound.** Sat Dec 5, 02:04, to support. A private futures trader in
Denmark with a trading journal web app that only he uses (no other users,
nothing sold). He's adding the free NQ embed with its credit link, and asks
permission for three more things, because the Terms say to ask:

1. Fetch the free, delayed NQ levels (regime, gamma flip, call wall, put
   wall) from the MCP server about 2 to 4 times per trading day.
2. Store those readings privately, behind his own login, to compare with his
   own trades later.
3. Show the readings on his own journal page, with credit and a link.

He offers to change the attribution, call less often, or use only the embed.

> **Status:** sent Sat Dec 5. Nothing owed. Next move is his, if any; see
> "If he replies".

## The read

- **Say yes. You're not giving away anything new.** The MCP server is already
  public, free, with no key and no account, and it was built for exactly this
  kind of use (`frontend/app/mcp/route.ts`, `help/platform/mcp-server.md`).
  The levels he wants are the same ones on the public NQ page and in the embed
  he's already adding.
- **The load is nothing.** The server answers from the same cache as the
  public pages and refreshes about once a minute. Two to four calls a day is
  less than one person reloading the NQ page.
- **His use already fits the Terms.** Section 7 licenses "personal or
  internal business use". Section 6 needs written permission to "redistribute
  content". A journal only he can log into isn't redistribution. The draft
  gives the permission in writing anyway, since he asked, and sets one limit:
  if the journal ever gets other users, goes public or is sold, he asks again.
- **It doesn't eat into Pro.** Pro sells real-time levels and 1-minute history
  (`/api/gex/historical`, NQ from July 24, 2026). Two to four delayed
  snapshots a day don't replace either. If his journal shows him the levels
  matter, the gap between a few snapshots and the minute of each trade is the
  natural reason to want Pro. The draft says that once, in one line, as
  information.
- **Two details that will save his comparison:**
  - **Store `as_of`, not the time he fetched.** Every reading is at least 15
    minutes old. If he stamps it with fetch time, every level looks earlier
    than it was when he lines it up against fills. `as_of` is in every
    `get_gamma_levels` result (`structuredSnapshot` in
    `frontend/core/mcp/levels.ts`).
  - **No basis offset.** NQ levels come from the NDX chain and are already on
    the NQ price axis. A futures trader's habit is to adjust for basis; doing
    it here puts every level in the wrong place. The tool result says this
    too, but a script reading only the numbers won't see it.
  - Also: a missing flip comes back as null and should stay null, not 0.
- **Credit.** Behind his own login only he sees it, so it's a courtesy. His
  proposal is fine. The draft suggests a short line that also marks the delay,
  linking to the NQ page.

## Draft

Reply in the same thread.

```
Hi Mikkel,

Thanks for asking first. Yes to all three: fetching the free NQ levels from the MCP server, storing them privately behind your login, and showing them on your own journal page with credit and a link.

Two to four calls a trading day is completely fine. There's no need to call less. The server refreshes about once a minute, so that's well within normal use.

For the credit, something like this works well: "Levels: ZeroGEX (15-minute delayed)", linking to https://zerogex.io/nq-gamma-levels. Feel free to word it your own way.

The one limit: this is for your own private use. If the journal ever gets other users, becomes public, or is sold, please write to me again first and we'll sort it out.

A few things that will make the comparison with your trades more accurate:

1. Store the as_of timestamp that comes with each reading, not the time you fetched it. Every reading is at least 15 minutes old, so fetch time will make the levels look earlier than they were.
2. The NQ levels are worked out from the NDX options chain and are already on the NQ price axis. Don't apply a basis offset.
3. When there's no gamma flip near price, the field comes back empty (null). Keep it empty rather than storing it as 0.

If you ever want the levels at the exact minute of each trade instead of a few snapshots a day, that history is in the Pro API, going back to July 24, 2026 for NQ. Nothing you've described needs it.

Good luck with the journal.

Best,
Michael
Founder, ZeroGEX
```

## If he replies

- **He asks for real-time levels or more frequent calls.** More calls are
  fine but return the same snapshot within a minute, and the data stays at
  least 15 minutes old. Real-time is the Pro API. Say so in one line.
- **He asks for other symbols (ES, SPX, etc.).** Same answer as NQ. The MCP
  server covers SPX, SPY, QQQ, NDX, ES and NQ on the same terms.
- **The journal opens to other people or becomes a product.** That's the
  case the draft reserves. Treat it as a new request, like Maxim's
  publishing terms (`2026-11-26-maxim-research-wall-history.md`).
- **He asks for older readings to backfill.** That's the Pro history, not a
  hand export. Same reasoning as Maxim's thread.
