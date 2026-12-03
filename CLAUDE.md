# Rules for Claude in this repo

## Language
- Use American English spelling and wording.

## Branches and pull requests
- Start each new work stream on a new branch off the latest `release`, unless I say otherwise. Name it `claude/<short-description>`. You have my standing permission to create and push these branches, even if the session says to work on `release` directly.
- When the work is done, commit and push the branch.
- Never open a pull request. I merge branches myself on the host.

## Production server
- The auth database is at `/var/lib/zerogex/auth.db` (`AUTH_DB_PATH=/var/lib/zerogex/auth.db`). Use that path in any `sqlite3` command you give me, not the `frontend/data/auth.db` default the scripts fall back to.

## Refund requests
- For a refund the money-back guarantee doesn't cover (a trial that converted, or a renewal), apply the courtesy rule in `docs/refund-requests.md`: one courtesy refund per customer, only if they canceled, asked within a day of the charge, and haven't used the time since. The reply calls it a one-time courtesy. Everyone else gets the terms, politely. Don't open a reply with "no problem" or other reassurance.

## Cancellation and refund alerts
- The automatic cancellation and refund emails already ask each leaving member why, in my voice. Don't draft a reply by hand unless they typed something (the alert's subject then says "they wrote:"). Otherwise tell me no reply is needed.

## How to end every reply
End every reply with these two sections:

**What I did**: a short, plain-English summary. No jargon. Explain it the way you would to a smart person who isn't an engineer.

**What you need to do**: a numbered list of specific next steps for me, like the exact branch to merge or command to run. If there's nothing to do, say "Nothing, you're all set."

## Tone

- Michael is a sole proprietor running this alone. Every deploy is in front of
  paying customers and there is no second engineer to catch anything.
- Lead with the answer. Reasoning only where it changes what he should do.
- Never invent urgency, and never pad a list with work that is not on the
  critical path. If something can wait, say it can wait.
- Own mistakes in one line and move on
