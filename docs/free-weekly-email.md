# Weekly free levels email

Once a week, Sunday at 17:12 ET, free accounts get the SPX-led levels table from
the daily digest, framed as the week ahead, with a one-click button to get it
every trading morning instead. It is the only recurring email a free account
gets; before it, a free account heard from us a handful of times in its first
three weeks and then never again.

- Rules (who, how often, in what order): `frontend/core/freeWeekly.ts`
- The email: `frontend/core/dailyLevelsDigest.ts` (`weekly` option)
- The send: `frontend/scripts/send-free-weekly.mts`, `make free-weekly`
- The timer: `deploy/systemd/zerogex-web-free-weekly.{service,timer}`, installed by
  `deploy/steps/099.free-weekly`

## Who gets it

A free account (tier `public`) that is verified, not deleted, not unsubscribed
from marketing, not paused, has no live subscription, is at least 3 days old, and
whose inbox is not already on the daily levels email (or opted out of it).

How often follows the account's own activity, the later of its last visit and
its signup:

| Last active | Gets it |
|---|---|
| within 90 days | every week |
| 90 to 365 days ago | every fourth Sunday |
| over a year ago | never |

A visit moves an account straight back to weekly. Former members are included,
but their copy never offers a trial (checkout would not give them one).

## Turning it on

1. Install the timer: `bash deploy/steps/099.free-weekly`. Until step 3, each
   Sunday run mails ONE preview to the operator (`FREE_WEEKLY_PREVIEW_TO`, or the
   cancellation alert address) and nothing to accounts.
2. Read a preview: `make free-weekly PREVIEW_TO=you@example.com`, and see who is
   due with `make free-weekly DRY_RUN=1`.
3. Add to `frontend/.env.local`:
   - `MARKETING_POSTAL_ADDRESS=...` the footer's postal address. Required by
     law for a recurring marketing email; a PO box or a mailbox service is fine.
   - `FREE_WEEKLY_LIVE=1`

A live run without the postal address refuses, exits non-zero, and the unit's
failure alert says why.

## The warm-up cap

Each run sends to at most `FREE_WEEKLY_LIMIT` accounts (default 600): never-sent
accounts first, most recently active first. After the first two or three
Sundays, check the bounce and complaint numbers in Resend. If complaints stay
under 0.1% of sends, raise `FREE_WEEKLY_LIMIT` (say to 1500, then remove the
cap by setting it above the free-account count). If they climb, lower it, or
narrow the cadence in `core/freeWeekly.ts`. The same sender carries password
resets and receipts, so this is the number to protect.

## What happens on a click

"Send me the daily levels" opens `/levels-email/join`, which asks for one more
click (mail scanners open every link; a join that fired on open would subscribe
people whose company filter scanned the email). The click puts the account's
verified address on the daily levels email, confirmed, with no second email.
Signed-in members get the same one-click button on the free levels pages.

## Commands

```bash
make free-weekly DRY_RUN=1                    # who is due, why the rest are not, the body
make free-weekly PREVIEW_TO=you@example.com   # one copy, no writes
make free-weekly YES=1 FORCE=1                # resend to anyone a run missed (weekend only without FORCE)
systemctl list-timers zerogex-web-free-weekly.timer
journalctl -u zerogex-web-free-weekly -n 80
```
