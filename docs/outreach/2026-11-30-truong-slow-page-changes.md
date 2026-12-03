# Slow page changes: Truong (2026-11-30)

American English, and each paragraph in the draft is a single line, so it
pastes straight into a mail client.

> **Status (Wed Dec 2, about 1 PM ET):** free month applied (access through
> Jan 2, 9:29 AM ET, no bill) and the reply sent. Waiting on his 9 PM ping. The
> open slowdown turned out to be capacity: see the next section. It is its own
> job now, in zerogex-oa, and no longer part of this thread.

## The open slowdown is capacity (breakdown run Wed Dec 2)

- **Everything slows together.** From 9:30 to 10:30 almost every endpoint's
  slowest 5% took 2 to 3 s, the simplest included: a price check, 34 ms at the
  95th before the open, took 2.3 s after. No single endpoint is the cause. The
  busiest were the price check (110,605 requests in the hour, about 30 a
  second) and chart history (103,332), the one-second polls of every open
  chart.
- **The server is nearly full from the open to at least noon, both days.**
  CPU averaged 37 to 49% from 6 to 9 AM, then 78 to 79% in the 9 o'clock hour
  and 88 to 94% from 10 to noon, with peaks of 94 to 98%. It's an 8-core box
  (the nginx comments that say 2 vCPU are out of date).
- **The 30- and 40-minute requests are the wall-alerts live stream**, which
  stays open by design. The real outliers are strike-profile requests taking
  28 to 57 s after 10 AM.
- **Read:** the engines and the API share 8 cores, and their CPU caps already
  add up to more than that (zerogex-oa `docs/runbooks/engine_box_split.md`).
  When every chart opens at 9:30 they compete, and every request queues. In
  October the same symptom went away with two more API workers; that only
  works while cores are free, and they no longer are.
- **Likely fix, already written up:** the engine-box split in that runbook,
  done on a Saturday with no customer impact. Check first that the box, not the
  database, is the limit: RDS was at 97 to 100% CPU in November afternoons
  (zerogex-oa `docs/latest_cache_parity_2026-11-16.md`), and both boxes would
  share it.

To confirm, during market hours (a snapshot, changes nothing):

```bash
echo "== Cores"; nproc
echo "== The whole box over 5 seconds (us = programs, id = idle, st = taken by the host)"
vmstat 5 2 | sed -n '2p;4p'
echo "== What's using the CPU right now (100% = one core)"
top -b -c -w 200 -n 2 -d 5 -o %CPU | awk '/^top -/{n++} n==2' | sed -n '3p;7,24p' | cut -c1-170
```

And the database: AWS console, RDS, the instance, Monitoring, CPUUtilization
for today 9:30 to 11:00 ET (14:30 to 16:00 UTC).

**Snapshot, Thu Dec 3 during the open (one 5-second reading):** 8 cores, 92%
busy (`us` 88, `sy` 4, `id` 8), 11 processes ready to run for 8 cores, no
steal, no disk wait. It's real demand, not the host throttling. By process
(100% = one core):

| What | Processes | Cores in use |
|---|---|---|
| Ingestion engines | 6 (one per symbol) | about 2.9 |
| API workers | 4 | about 2.1 |
| Website (`next-server`) | 1 | about 0.8 |
| Analytics engines | 2 in view | about 0.2 |
| nginx, journald | several | about 0.1 |

The engines use more CPU than the API at the open, and the box has no room
left, so the API waits its turn. That is the case the engine-box split was
written for, provided RDS has headroom (its graph is the last check).

One to watch after a split, not before: the website is a single Node process
(`ecosystem.config.js`: `instances: 1`). Every member data request passes
through it, and at about 0.8 of a core it's close to the most one process
can use. Freed cores won't help it past one core.

**RDS, Thu Dec 3 (console, 5-minute averages, last 5 days):** about 40 to 50%
through today's open, peaking near 50%. It has room, so the database is not
the limit at the open; the box is. **Decision: do the engine-box split**, per
zerogex-oa `docs/runbooks/engine_box_split.md` (its code is already in
`release`): baseline and `make pull` on a weekday, prepare the engine box any
day, cut over on Saturday Dec 5.

The same graph shows RDS at 77 to 87% through Monday Nov 30's session and about
40 to 53% in each session since. It dropped sharply around 8 PM ET Monday. The
only change to member traffic that shipped in between was the preload change
(`claude/prewarm-on-screen-symbol`), deployed that evening: nothing merged in
zerogex-oa from Monday morning to Tuesday 5 PM. So it very likely halved the
database's load in market hours. That's not proven from one graph, and the
earlier days aren't on it.

**Baseline, Thu Dec 3, 4:08 PM ET** (`make capacity-check LABEL=pre-split`,
saved as `~/monitoring/capacity/2026-12-03-1608-pre-split.json`). It ran after
the close, so it judged only memory, box and CPU: rerun it Friday between 10:00
and 15:30 ET for the session gates. Even then the box's load was 7.85 on 8
CPUs.

**It found ingestion's CPU cap at 3 cores on the box, against 1.5 in the
repo.** The repo's 1.5 is deliberate (zerogex-oa
`setup/systemd/zerogex-oa-ingestion.service`, `docs/runbooks/mag7_rollout.md`):
measured as enough on Nov 6, and kept low so ingestion doesn't crowd the box or
the database. At 3 cores, ingestion used about 2.9 at Thursday's open, close to
the 1.5 cores the API was short of. So unless it was raised on purpose,
restoring 1.5 may fix much of the open slowdown at no cost. The tool's preview
is `make service-limits-install UNIT=ingestion`; `CONFIRM=yes` applies it live,
with no restart, and it can be undone. Judge it at Friday's open, with option
row age, GEX every minute and the live price from the rerun, before deciding on
Saturday.

**The engine box installs units from the repo** (`deploy/engine_box.sh` copies
`setup/systemd/*.service`), so after a split ingestion runs the file's 1.5
cores whatever this box runs. If 3 is wanted, change the file before preparing
the engine box.

## Result of the 9 AM check (Wed Dec 2, about 12:30 PM ET)

**Our API gets slower for everyone after the open.** Server time per request,
everyone, by half hour (ET), from `~/incident-2026-12-02-truong-9am`:

| Half hour | Requests | Median | 95% under | Slowest |
|---|---|---|---|---|
| 07:00 | 78,294 | 6 ms | 94 ms | 10 s |
| 08:00 | 173,670 | 6 ms | 137 ms | 17 s |
| 08:30 | 219,686 | 6 ms | 130 ms | 15 s |
| 09:00 | 311,657 | 8 ms | 292 ms | 55 s |
| 09:30 | 338,994 | 32 ms | 2,343 ms | 40 min |
| 10:00 | 326,258 | 52 ms | 2,774 ms | 32 min |

From 9:30 one request in twenty takes more than 2.3 s, against about 0.1 s
before 8:30, while traffic is roughly four times the 7 AM level. A page makes
dozens of requests, so at the open most page loads now wait on at least one
slow one. That's every member, at the hour that matters most. The 30- and
40-minute requests are probably long-lived streams; the breakdown below lists
them. The window ended at 10:30, so how long it lasts isn't known yet.

**Truong this morning.** No member requests from him (section 2 empty, no
page views): he wasn't signed in. His last signed-in visit was Dec 1, 9:34 PM
ET (Dec 2, 9:34 AM in Hanoi) from 222.253.53.166, a VNPT address rather than
Viettel: Dashboard for 5 s, Account for 8 s, then logout.

**The 64 KB stall is a long-distance thing, not our server.** From 8:30 to
10:00, downloads cut off at exactly 65,536 bytes: his PC's address
(171.243.48.5) 53, then five other addresses with 1 to 9 each, mostly what look
like Indian mobile ranges. No US addresses. Viettel shares IPv4 addresses
between customers, so a few of those 53 could be someone else, but he was on it
at 9:07.

**From `make diagnose-user`:** the plan ended at 9:30:35 AM ET (tier now
`public`). On Monday at 6:43 AM ET he first **accepted the in-app save offer**
(25% off for a year) and then canceled anyway at 6:56: the slowness outweighed
the discount. That discount went with the old subscription. If he keeps the
plan after the free month, it renews at the full $39, so don't quote him a
price without checking.

### The open slowdown: where the time goes (any time)

Reads the copy saved this morning; nothing on the box changes.

```bash
cd ~/incident-2026-12-02-truong-9am
kv='{delete f; for(i=1;i<=NF;i++){n=index($i,"="); if(n) f[substr($i,1,n-1)]=substr($i,n+1)}}'
echo "== A. Where the server's time went after the open (9:30-10:30 ET), by endpoint, with 8:00-9:00 for comparison (requests over 60 s left out; see B)"
zcat api.txt.gz | awk "$kv"'{t=substr($1,12,5); w=""; if(t>="08:00" && t<"09:00") w="B"; else if(t>="09:30" && t<"10:30") w="A"; if(w!="" && f["duration_ms"]+0 <= 60000) print w, f["path"], f["duration_ms"]}' | sort -k1,1 -k2,2 -k3,3g | awk '{k=$1 SUBSEP $2; c[k]++; v[k,c[k]]=$3; s[k]+=$3; if($1=="A") tot+=$3; paths[$2]=1} END{for(p in paths){ka="A" SUBSEP p; kb="B" SUBSEP p; na=c[ka]+0; nb=c[kb]+0; if(na==0) continue; pa=int(na*0.95); if(pa<na*0.95)pa++; if(pa<1)pa=1; pb=int(nb*0.95); if(pb<nb*0.95)pb++; if(pb<1)pb=1; printf "  %5.1f%% of time  %7d req  median %6.0f ms  95%% %7.0f ms  | before: median %6s  95%% %7s  %s\n", 100*s[ka]/tot, na, v[ka,int((na+1)/2)], v[ka,pa], (nb? sprintf("%.0f",v[kb,int((nb+1)/2)]) : "-"), (nb? sprintf("%.0f",v[kb,pb]) : "-"), p}}' | sort -k1,1gr | head -15
echo "== B. The 10 longest requests after the open"
zcat api.txt.gz | awk "$kv"'{t=substr($1,12,8); if(t>="09:30:00") printf "  %9.0f ms  ended %s ET  %-8s %s\n", f["duration_ms"], t, f["caller_kind"], f["path"]}' | sort -gr | head -10
echo "== C. Server CPU by hour (ET), yesterday and today"
jq -r '.hourly[] | select(((.bucket_start|startswith("2026-12-01T")) or (.bucket_start|startswith("2026-12-02T"))) and .bucket_start[11:13] >= "06" and .bucket_start[11:13] <= "11") | "  \(.bucket_start[0:10]) \(.bucket_start[11:16]) ET  cpu avg \((.metrics.cpu_pct.avg // 0) | floor)%  max \((.metrics.cpu_pct.max // 0) | floor)%"' ~/monitoring/state.json
```

- **A** shows whether a few heavy endpoints eat the server after the open or
  everything slows together. The "before" columns show what each one costs
  when the box is quiet.
- **B** shows whether the 30- and 40-minute requests are streams that are
  meant to stay open, or requests that hung.
- **C** shows whether the 2 CPUs are saturated at the open.

Paste the output to Claude. The fix would be its own job in zerogex-oa.

## Update Wed Dec 2: his trace, and "worst around 9 AM EST"

His reply came at 11:09 AM ET: the trace screenshot, "I'm on Wi-Fi no VPN
usage", and "the slowness is worst around 9:00 AM EST. That's when I notice it
the most." No mention of a free month.

**The trace**, taken 9:07 AM ET (9:07 PM in Hanoi, his worst time), from his
Windows PC in Brave (Chrome 158 engine), at 171.243.48.5, a Viettel address:

- `colo=SIN`: his requests reach Cloudflare in Singapore, not Hanoi or Ho Chi
  Minh City. Every request crosses from Vietnam to Singapore first. Data then
  goes on from Singapore to our US server; code files come from Cloudflare's
  copy in Singapore.
- `http=http/2`, `tls=TLSv1.3`, `warp=off`, `gateway=off`: normal, nothing in
  the way. HTTP/3 is still off, as intended.

**The preload change was live by then.** The site's code, checked Wed 12:08 PM
ET, preloads only the selected symbol. So 9:07 AM today was his worst hour with
the fix in place.

**"9 AM EST" is two things at once.** It's 9 PM in Vietnam, the evening peak
for home internet, and it's the half hour before the US open, our busiest. His
Monday session (6 to 7 PM in Hanoi) was slow while our server answered in 6 ms,
which points at the route. The check below settles 9 AM from this morning's
logs. nginx keeps about eight hours, so run it this afternoon.

### The 9 AM check (this afternoon)

```bash
D=~/incident-2026-12-02-truong-9am; mkdir -p "$D" && cd "$D"
U=user_48ae3ac66236bc16a00b3c8b
sudo journalctl -u zerogex-oa-api --since "2026-12-02 06:00:00" --until "2026-12-02 10:30:00" -o short-iso --no-pager | grep -F ' api_request ' | gzip > api.txt.gz
sudo zcat -f /var/log/nginx/access.log* | awk 'index($4,"[02/Dec/2026:")==1' | gzip > nginx.txt.gz
kv='{delete f; for(i=1;i<=NF;i++){n=index($i,"="); if(n) f[substr($i,1,n-1)]=substr($i,n+1)}}'
pct='{k=$1; c[k]++; v[k,c[k]]=$2} END{for(k in c){n=c[k]; p=int(n*0.95); if(p<n*0.95)p++; if(p<1)p=1; printf "  %s ET  %6d requests  median %5.0f ms  95%% under %6.0f ms  slowest %6.0f ms\n", k, n, v[k,int((n+1)/2)], v[k,p], v[k,n]}}'
echo "== 1. Our server, everyone, by half hour (ET)"
zcat api.txt.gz | awk "$kv"'{h=substr($1,12,2); m=substr($1,15,2)+0; print h ":" (m<30?"00":"30"), f["duration_ms"]}' | sort -k1,1 -k2,2g | awk "$pct" | sort
echo "== 2. Truong this morning, by 10 minutes (ET)"
zcat api.txt.gz | grep -F "end_user_id=$U " | awk "$kv"'{print substr($1,12,4) "0", f["duration_ms"]}' | sort -k1,1 -k2,2g | awk "$pct" | sort
IPS=$(zcat api.txt.gz | grep -F "end_user_id=$U " | awk "$kv"'{print f["client_ip"]}' | sort -u | tr '\n' ' ')
echo "== 3. His addresses: ${IPS:-none in the API log}"
echo "== 4. Downloads cut off at exactly 65,536 bytes, 8:30-10:00 AM ET, by address"
zcat nginx.txt.gz | awk '$4>="[02/Dec/2026:08:30" && $4<"[02/Dec/2026:10:00" && $10==65536 {print $1}' | sort | uniq -c | sort -rn | head -8
echo "== 5. His pages today (ET)"
sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT time(created_at,'-5 hours'), path, round(duration_ms/1000.0) FROM page_view_events WHERE user_id='$U' AND created_at >= '2026-12-02' ORDER BY created_at;"
```

What it means:

- **1.** If the 09:00 and 09:30 rows look like the rest (medians in the tens of
  milliseconds), our server isn't slower before the open, and the reply's
  server sentence stands. If they're clearly slower (a median of hundreds of
  ms, or a 95% figure in seconds), that hits every member at the open and
  matters more than this thread: drop the sentence and paste the output to
  Claude.
- **2 and 3.** Our time for his requests this morning, and his addresses.
  Expect `171.243.48.5`, and probably an IPv6 one for his phone.
- **4.** The stall from Monday: a big download that stopped at 64 KB because
  the far end wasn't taking it. If his addresses lead the list and few others
  appear, the jam is on his route even with the preload fix. If many addresses
  show it, it's on our side.
- **5.** What he opened before the plan ended at 9:29.

### The free month

His plan ended at 9:29 AM ET, so the Monday offer (cancel off, then
`gift-month`) no longer applies. Give the month as access that ends on its own
and never bills, the same tool as Naif's lost month. In `~/zerogex-web`:

```bash
make diagnose-user EMAIL=quangduy21102003@gmail.com
```

```bash
make reinstate-paid-period EMAIL=quangduy21102003@gmail.com UNTIL=2027-01-02T14:29:00Z
```

```bash
make reinstate-paid-period EMAIL=quangduy21102003@gmail.com UNTIL=2027-01-02T14:29:00Z YES=1
```

- `diagnose-user` should show the subscription canceled, nothing live. If it
  shows a live plan, stop: something changed it, and the reply's "ended this
  morning" is wrong.
- The second command is the preview. Check it ends Jan 2, 9:29 AM ET, and that
  nothing bills. The third applies it. It sends no email.
- If he clicks **Keep my plan** later, it renews at the plan's full price on
  Jan 2. This tool carries no discount over, so check his old price in
  `diagnose-user` before you promise him anything about price. The draft
  doesn't mention one.
- The admin headcount counts him as paying until Jan 2. That's how this tool
  records a comp.

### Reply draft

**Subject:** Re: Laggy platform

Hi Truong,

Thank you, that's exactly what I needed, and the timing you mentioned is a real clue.

Your screenshot shows that your connection reaches our network in Singapore rather than in Vietnam, and from there it crosses to our servers in the US. Nothing else on it looks unusual: no VPN, and a modern connection type.

9:00 AM Eastern is 9:00 PM in Vietnam, usually the busiest time of day for home internet, and your route to us is a long one. I also found something on our side: our servers get slower for everyone in the first hour after the US market opens at 9:30 AM Eastern, which is 9:30 PM for you, and that adds to what you see. I'm looking into that, and I've already removed the background downloads that were competing with your pages, so the site now sends you less at once.

Your subscription ended this morning. I've added a free month of access so you can keep using ZeroGEX while I work on this. Nothing will be charged, and it simply ends on January 2 unless you choose to keep your plan from the Account page.

If you're up for one more test: tonight around 9 PM, when it's slow, open Command Prompt on your PC (press Windows+R, type cmd and press Enter), run ping -n 20 zerogex.io, and send me a screenshot. It shows whether the delay is on the way to Singapore or after it, which tells me whether a change on our side could help.

Best,
Michael
Founder, ZeroGEX

Send it only after the free month is applied. The server sentence changed
after the 9 AM check: check 1 was not clean, so it now says what we found.

### If he sends the ping

`ping zerogex.io` measures his round trip to Cloudflare in Singapore, nothing
further.

- **Steady and low (under about 80 ms), no lost packets, while pages crawl.**
  The slow leg is Singapore to our US server. Cloudflare's paid Argo Smart
  Routing carries that leg over Cloudflare's own network. It's priced by
  traffic, and the dashboards move a lot of it, so check the cost against the
  site's monthly traffic in Cloudflare before turning it on.
- **High, jumping around, or losing packets.** His route to Singapore is
  congested at his evening peak. Nothing we can change. Tell him plainly; the
  free month lets him judge the site at other hours.

## Win-back (he canceled; access ends Wed Dec 2, 9:29 AM ET)

From the cancellation alert: canceled Mon Nov 30, 6:56 AM ET, from the
Account page in the middle of the session above, survey reason "Low quality",
nothing typed. Basic, paying since Nov 2 (27 days). His plan would have
renewed Dec 2, 9:29 AM ET; it now ends then instead. The email came 22 minutes
after the cancel.

**Send the follow-up only once the preload change is live.** It says the fix
is done. If he answers the first reply before then, fold the offer into your
answer instead.

**The offer is a free month if he turns his plan back on.** `gift-month`
won't touch a plan that's set to cancel, and a credit on a plan that then
ends pays nothing (Naif's lost month, `2026-11-19-naif-free-month-expired.md`).
So the cancel comes off first, and only on his yes: with the cancel off he's
charged on Jan 2 unless he cancels again, and the email says so.

### Follow-up draft

**Subject:** Re: Laggy platform

Hi Truong,

A quick follow-up. I saw you canceled your subscription, and I understand why.

I found one part of the problem on our side and fixed it. Every time a page fully loaded, the site also downloaded data for symbols you weren't looking at, in the background. On a fast connection nobody notices, but on yours it competed with the page you were actually using. Now it only preloads the symbol you have selected.

It won't make a slow connection fast: the Dashboard and the Gamma Terminal still have a lot of data of their own to load. But far fewer background downloads are competing with them now.

If you'd like to give it another try, I'll switch your subscription back on and give you the next month free. Your December 2 renewal won't be charged, and your next payment would be on January 2. You can cancel any time before then from the Account page and you won't pay anything more. Just reply to this email by December 1 and I'll set it up.

If you can, the Cloudflare screenshot from my last email would still help me with the rest.

Best,
Michael
Founder, ZeroGEX

### If he says yes before Dec 2, 9:29 AM ET

In `~/zerogex-web` on the box. Preview each step, then apply it:

```bash
make set-cancellation EMAIL=quangduy21102003@gmail.com OFF=1 DRY_RUN=1
```

```bash
make set-cancellation EMAIL=quangduy21102003@gmail.com OFF=1 YES=1
```

```bash
make gift-month EMAIL=quangduy21102003@gmail.com NOTE="slow connection" DRY_RUN=1
```

```bash
make gift-month EMAIL=quangduy21102003@gmail.com NOTE="slow connection" YES=1
```

```bash
make diagnose-user EMAIL=quangduy21102003@gmail.com
```

The last one should show `Cancel at period end` as no, the credit under
Balance, and $0 for the Dec 2 upcoming invoice. Then reply:

Done. Your subscription is back on and your December 2 renewal is free, so your next payment is on January 2. If it's still slow for you, you can cancel any time before then from the Account page.

### If his yes comes after the plan has ended

The cancel and the gift no longer apply. Give him the month as access that
ends on its own instead (Jan 2, 9:29 AM ET), with no charge. Preview first,
then add `YES=1`:

```bash
make reinstate-paid-period EMAIL=quangduy21102003@gmail.com UNTIL=2027-01-02T14:29:00Z
```

Tell him it runs to January 2 and ends then unless he clicks **Keep my plan**
on the Account page.

### No, or no reply

Nothing to do. His access ends Dec 2, 9:29 AM ET, with no further charge.

## Follow-up result (run Mon Nov 30, late morning ET)

- **Device:** iPhone, mostly in Brave (1,599 requests), some in Safari (202).
  The two browsers have separate sign-ins, which fits the fresh Google sign-in
  at 6:55.
- **What happened at 6:46 (D, first stretch).** They tapped Dashboard at about
  6:46:33. Our server sent the page, and within about a second answered its
  first dozen data requests. After that, almost nothing got through:
  - Six requests (five signal cards and the session levels) were abandoned at
    6:46:40.
  - The first price check logged in the stretch came at 6:46:49, 15 seconds
    after the page opened, with 0 bytes delivered.
  - At 6:46:53 they reloaded. That cut off three big downloads that were
    still running 19 seconds after the page opened: the chart's history, the
    strike profile, and an option chain. Each had stopped at exactly 65,536
    bytes. That's what a stalled transfer looks like: our side had sent all it
    could and was waiting for the far end to take more.
  - The option chain isn't used on the Dashboard. It's one of the background
    preloads (`OptionChainPrewarm.tsx`).
- **Even tiny replies were held up while those downloads ran (6:55).** Our app
  recorded their page-view beacons for the Dashboard and About at 6:55:22 and
  6:55:32 (`page_view_events`), but nginx didn't finish those same requests
  until 6:55:27 and 6:55:35, so a reply with no content took 3 to 5 seconds to
  get out. Account, opened at 6:55:45 right after the stuck downloads were cut
  off, showed no lag: it loaded and reported in within the same second. The
  phone itself is quick when the line is clear.
- **499s (B)** are mostly the Dashboard's own data: session-closes 16, gamma
  summary 11, volatility 7, technicals 5.
- **C didn't work.** Background page preloads also show up as `?_rsc=`
  requests, so they muddle the pairing. Everyone else came out at a 1 s median
  with 90% within 16 s, and Truong looked the same. Ignore it; D is what shows
  the problem.

**The read:** our server answered in milliseconds, but data from it reaches
their phone very slowly. The Dashboard and the Gamma Terminal pull the most
data at once, so they're the slowest, and while those downloads run, every
other request waits behind them, including the next page. That's the "10
seconds on every page change". It's the same signature as Mircea in September,
whose strike profile trickled in at about 9 KB a second.

## Server check result (run Mon Nov 30, about 9 AM ET)

The account is `quangduy21102003@gmail.com` (`user_48ae3ac66236bc16a00b3c8b`),
not the address the email came from. The timing fits: it was on the site until
7:04 AM ET, 14 minutes before the email, and on Friday it spent most of its
time on the Gamma Terminal (`/chart`) and My Dashboard.

- **Where:** Viettel, Hanoi, Vietnam, over IPv6
  (`2401:d800:b2e:8979:74f5:c779:4a44:47b2`).
- **Our server was fast:** 338 data requests, median 6 ms, 95% under 0.14 s.
  The slowest was one strike-profile request at 2.5 s (06:47:05).
- **When:** 6:17 to 7:04 AM ET, which is 6:17 to 7:04 PM in Hanoi. Five
  Dashboard visits of 10 to 37 seconds each, plus Account, About, Search and
  Pricing.
- **Requests their browser gave up on (499s)** cluster in the minutes they had
  the Dashboard open: 24 at 6:18 to 6:19, 20 at 6:46 to 6:47, 34 at 6:55 to
  6:57. The follow-up shows which ones.
- **Price checks per minute (check 3) don't tell us anything here.** My reading
  guide below was wrong, and it's now corrected: while the live price feed is
  working, the page asks for the price only every 5 seconds
  (`LIVE_MODE_HEARTBEAT_MS` in `hooks/useApiData.ts`). That makes about 12 a
  minute normal, and their 0 to 13 a minute fits either a healthy or a slow
  connection.

So the 10 seconds is lost between Hanoi and our server, not in it. The
follow-up below measures how much of it each page change takes, compared with
everyone else's in the same hours.

## What they wrote

From Đinh Quốc Trường, who signs "Truong" (abcdxyzdkmm@gmail.com), subject
"Laggy platform", Mon Nov 30, 7:18 AM ET:

- Every page change takes about 10 seconds, for example opening the Dashboard
  or the Gamma Terminal. Every time, not now and then.
- Asks whether it's a known issue, what's being done, and roughly when load
  times will be normal.
- Offers browser, device and connection details, and screenshots of network
  timings.

## The read

- **No server problem that I can find.** I timed the live site on Monday
  morning with a real browser, signed out. A sidebar page change (an education
  article to the Gamma Terminal) switched in 0.8 s. With 0.15 s and then 0.3 s
  added to every request, which is roughly what a connection from Southeast
  Asia to a US server adds, it still switched in 0.8 s. From here, a page
  request (`?_rsc=`) came back in 0.25 to 0.4 s, trip included. HTTP/3, which
  was switched off on Oct 1 for the September case, is still off: there's no
  `alt-svc` header.
- **Distance alone doesn't add up to 10 seconds.** A member's page change takes
  two trips before the page appears: the page itself from our server, then its
  code files from Cloudflare's copy near the visitor. The data takes one or two
  more. The Dashboard waits for the gamma summary before it starts the chart,
  and the chart then loads its own history (`app/dashboard/page.tsx`,
  `awaitingFirstLoad`). At 0.3 s a trip, that's about 1.5 to 2.5 s. A steady
  10 s on every click means something on their route or their machine is
  multiplying the delay. That was the pattern in September
  (`2026-09-28-trial-cancel-slow-page-mircea.md`): our API answered in
  milliseconds while the member's connection held requests for seconds.
- **Where they are: Hanoi, on Viettel** (server check, above). So the
  Southeast Asia numbers apply.
- **Our part: a click looks like it did nothing.** The sidebar's internal
  entries are buttons that call `router.push` (`components/Navigation.tsx`),
  so the sidebar loads nothing ahead of the click, and none of its pages has a
  `loading.tsx` (only two replay permalink routes do).
  Until the server's answer arrives, the old page just sits there with no sign
  the click registered. That doesn't cause 10 s, but on a slow connection it
  makes every second of the wait look like a frozen site. See "Worth knowing".
- **What's left to find out** is which leg is slow: their connection, or the
  route from Vietnam to our server. They're on an iPhone, so there's no Timing
  tab. The draft asks for Cloudflare's one-page summary of their connection and
  a try on a different connection instead.

## Check our side (run Mon Nov 30; results above)

Run on the box. It only reads. It saves a few MB to your home folder and
changes nothing else. The API journal holds roughly half a day and nginx about
eight hours, so this only covers a recent visit. The account address is below;
the email came from a different one.

```bash
EMAIL=quangduy21102003@gmail.com
D=~/incident-2026-11-30-truong-slow-pages; mkdir -p "$D" && cd "$D"
U=$(sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT id FROM users WHERE email='$EMAIL';")
echo "== Account: ${U:-no account with that address; run make diagnose-user EMAIL=$EMAIL}"
sudo journalctl -u zerogex-oa-api --since "24 hours ago" -o short-iso --no-pager | grep -F ' api_request ' | grep -F "end_user_id=${U:-NO_SUCH_USER} " | gzip > customer-api.txt.gz
sudo zcat -f /var/log/nginx/access.log* | gzip > nginx.txt.gz
kv='{delete f; for(i=1;i<=NF;i++){n=index($i,"="); if(n) f[substr($i,1,n-1)]=substr($i,n+1)}}'
st='{a[NR]=$1} END{if(!NR){print "  none found"; exit} k=int(NR*0.95); if(k<NR*0.95)k++; printf "  %d requests: median %.0f ms, 95%% under %.0f ms, slowest %.0f ms\n",NR,a[int((NR+1)/2)],a[k],a[NR]}'
IP=$(zcat customer-api.txt.gz | awk "$kv"'{print f["client_ip"]}' | sort | uniq -c | sort -rn | awk 'NR==1{print $2}')
echo "== 1. Where they connect from"
echo "  ${IP:-no data requests from them in the API log}"
[ -n "$IP" ] && whois "$IP" 2>/dev/null | grep -iE '^(country|netname|descr):' | head -4
echo "== 2. How fast our server answered their data requests"
zcat customer-api.txt.gz | awk "$kv"'{print f["duration_ms"]}' | sort -g | awk "$st"
zcat customer-api.txt.gz | awk "$kv"'{printf "  %7.0f ms  %s ET  %s\n", f["duration_ms"], substr($1,1,10) " " substr($1,12,8), f["path"]}' | sort -gr | head -5
echo "== 3. Their requests at nginx per minute (ET): all, price checks, gave up (499)"
zcat nginx.txt.gz | awk -v ip="$IP" '$1==ip{m=substr($4,2,17); n[m]++; if($7 ~ /^\/api\/market\/quote/) q[m]++; if($9==499) c[m]++} END{for(m in n) printf "  %s  %5d requests  %3d price checks  %3d gave up\n", m, n[m], q[m]+0, c[m]+0}' | sort | tail -60
echo "== 4. Pages they opened (ET), newest first"
sqlite3 -readonly /var/lib/zerogex/auth.db "SELECT datetime(created_at,'-5 hours'), path, round(duration_ms/1000.0) FROM page_view_events WHERE user_id='${U:-NO_SUCH_USER}' ORDER BY created_at DESC LIMIT 30;"
```

What the results mean:

- **No account, or "none found" everywhere.** Either the account is under a
  different address or they haven't visited within the log window. Send the
  draft without its server-records sentence.
- **1.** Their address, and the country and network if `whois` is installed. If
  it isn't Southeast Asia, the distance numbers above don't apply. The draft
  still works.
- **2. Median in the tens of milliseconds and the slowest under about 2 s:**
  our server was fast for them. Keep the draft's server-records sentence. **A
  median of a second or more, or many requests over 5 s:** that would hit other
  members too. Drop that sentence and paste the output to Claude.
- **3.** Shows the minutes they were on and how many requests their browser
  gave up on (499). Don't read round-trip time from the price-check column. An
  earlier version of this note did, and it was wrong: while the live price
  feed is working, the page asks only every 5 seconds, so about 12 a minute is
  normal whatever the connection. With the feed down it asks every second. A
  few 499s are normal, because a page change cancels the old page's requests.
  Dozens a minute are worth pasting to Claude.
- **4.** When they were on and which pages they opened. The seconds column is
  time on the page, not load time.

The page changes themselves are served by the website and never reach the
API's log, and nginx records no timing. The follow-up below gets at it another
way.

## Follow-up check (any time; reads the saved copy)

The first check saved nginx's log in `~/incident-2026-11-30-truong-slow-pages`,
so this works after the live logs have rolled. It only reads.

```bash
cd ~/incident-2026-11-30-truong-slow-pages
IP=2401:d800:b2e:8979:74f5:c779:4a44:47b2
echo "== A. Their browser and device"
zcat nginx.txt.gz | awk -v ip="$IP" '$1==ip' | awk -F'"' '{print $6}' | sort | uniq -c | sort -rn | head -3
echo "== B. Their requests that gave up (499), by address"
zcat nginx.txt.gz | awk -v ip="$IP" '$1==ip && $9==499 {split($7,p,"?"); print p[1]}' | sort | uniq -c | sort -rn | head -8
echo "== C. Seconds from a page leaving our server to the browser reporting it open"
zcat nginx.txt.gz | awk 'index($4,"[30/Nov/2026:")==1 {split(substr($4,14,8),h,":"); s=h[1]*3600+h[2]*60+h[3]; if ($6=="\"GET" && index($7,"_rsc=")) last[$1]=s; else if ($6=="\"POST" && $7=="/api/analytics/page-view" && ($1 in last) && s>=last[$1] && s-last[$1]<=30) {print $1, s-last[$1]; delete last[$1]}}' > page-change-gaps.txt
echo "  Truong: $(awk -v ip="$IP" '$1==ip{printf "%s ", $2}' page-change-gaps.txt)"
awk -v ip="$IP" '$1!=ip{print $2}' page-change-gaps.txt | sort -g | awk '{a[NR]=$1} END{if(!NR){print "  everyone else: none"; exit} k=int(NR*0.9); if(k<NR*0.9)k++; printf "  everyone else: %d page changes, median %d s, 90%% within %d s\n", NR, a[int((NR+1)/2)], a[k]}'
echo "== D. Two stretches, second by second (first request to each address only)"
zcat nginx.txt.gz | awk -v ip="$IP" '$1==ip && index($4,"[30/Nov/2026:")==1 {print substr($4,14,8), $0}' | sort -s -k1,1 > customer-nginx.txt
for W in "06:46:20 06:47:15" "06:55:05 06:55:55"; do
  set -- $W
  echo "  -- $1 to $2 ET"
  awk -v a="$1" -v b="$2" '$1>=a && $1<=b {split($8,p,"?"); k=p[1]; if (index($8,"_rsc=")) k=k"?_rsc"; if (k ~ /_rsc|page-view|auth\/session|ws\/ticket/ || !seen[k]++) printf "  %s %-4s %s %7s  %s\n", $1, substr($7,2), $10, $11, k}' customer-nginx.txt
done
```

What the results mean:

- **A.** Their device. It came back iPhone, so the draft is written for a
  phone: there are no developer tools to ask about.
- **B.** Which requests their browser gave up on. If the top ones are the
  chart's history (`strike-profile-timeseries`, `historical`, `technicals`),
  the Dashboard's heavy first load is what isn't getting through.
- **C.** A page change leaves our server as a `?_rsc=` request, and the page
  reports itself open with a page-view beacon once it's on screen. The gap
  between the two is the page's trip to their browser, its code files from
  Cloudflare, and the beacon's trip back, with no server time in it. It's
  counted in whole seconds. Everyone else's should be 0 to 1 s. If Truong's
  are several seconds, that's the 10 seconds, and it's their connection or the
  route, not our server. **In practice this was too noisy to use** (see the
  follow-up result): background page preloads are `?_rsc=` requests too.
- **D.** The detail behind C for two stretches: the 6:46 to 6:47 Dashboard
  visits, and the Dashboard, About and Account clicks at 6:55. Paste the output
  to Claude to read.

## Draft (sent Mon Nov 30)

Final for a phone. One line is optional: keep it only if you decide to make the
change in "Worth knowing".

**Subject:** Re: Laggy platform

Hi Truong,

Thanks for the clear write-up. Short answers: it isn't a known issue, I've already found part of the cause, and I'll be able to give you a timeline once I know the rest.

I looked at our records for your recent visits. Our servers answered almost all of your requests in a fraction of a second, so the time isn't being spent on our side. What I can see is that the larger pieces of data, such as the chart history on the Dashboard, are reaching your phone very slowly: when you opened the Dashboard, some of it was still downloading almost 20 seconds later. While that downloads, everything else waits behind it, including the next page you tap, which is why every click feels slow.

Two things would help me find out where it's being slowed down:

1. Open zerogex.io/cdn-cgi/trace on your phone and send me a screenshot of the page. It's a short summary from Cloudflare, the network our site runs through, of how your phone reaches us. Please also tell me whether you're on Wi-Fi or mobile data, and whether a VPN is on.
2. If you can, try the Dashboard on a different connection, for example mobile data instead of Wi-Fi, or a computer on another network. If it's fast there, the cause is most likely your usual connection. If it's still slow, it's more likely the route between you and our servers, and that's on me to look into.

[Optional, only if you're making the change: I'm also changing the site so it downloads less in the background, which will help anyone on a slower connection.]

I'll reply the same day I hear back with what I found.

Best,
Michael
Founder, ZeroGEX

## If they reply

- **Trace page.** `loc` is their country. `colo` is the Cloudflare site they
  reach us through, as an airport code: `SGN` or `HAN` is in Vietnam, `SIN` or
  `HKG` is nearby, and `LAX` or `SJC` means their traffic crosses the Pacific
  before it even reaches Cloudflare. `warp=on` means Cloudflare's VPN app.
  `http=http/3` would mean HTTP/3 is back on for the site, which it shouldn't
  be.
- **Fast on the other connection.** Their usual network or provider. Say so
  plainly, and offer to recheck if it changes.
- **Just as slow everywhere, and `colo` is `HAN` or `SGN`.** The slow leg is
  Cloudflare's trip from Vietnam to our US server. The one lever there is
  Cloudflare's paid Argo Smart Routing, which carries that leg over
  Cloudflare's own network. Not worth buying for one report. Worth a trial if
  more members in Asia report the same.
- **Just as slow everywhere, and `colo` is far away** (`HKG`, `SIN`, `LAX`,
  `SJC`). Viettel's route to Cloudflare is the long leg. Nothing we can change
  there, and Argo wouldn't help it. Tell them honestly.
- **Fast on a computer, slow on the phone, same connection.** Something
  specific to the phone or browser. Ask them to try Safari if they were in
  Brave, or the reverse.

## Worth knowing (can wait)

- **Cut the background preloads. Built Mon Nov 30 on branch
  `claude/prewarm-on-screen-symbol`: only the symbol on screen.** On every
  full page load, a member's browser downloads option chains and technicals for
  SPY, SPX, QQQ and NDX (`OptionChainPrewarm.tsx`,
  `TechnicalSnapshotPrewarm.tsx`) for pages they may never open, and the
  technicals reload every 5 minutes for as long as the tab is open. They wait
  for the phone's processor to be idle, not for the page's data to arrive, so on
  a slow connection they start while the page's own data is still downloading.
  One of Truong's stuck downloads at 6:46 was one of these option chains. Each
  chain was at least 64 KB (it was cut off there), and each technicals answer
  is 22 to 31 KB, so the preloads add at least a third of a megabyte to every
  full page load. Cost: the Strategy Builder's first open in a tab gets 1 to 3 s
  slower for everyone, which is what the preload was added to avoid. A middle
  ground is to preload only the symbol on screen, or only after the page's own
  data has landed. Truong is the second member abroad with this signature, and
  the September note said to look at the first load if it happened again.
- **Show a click right away.** A loading state for page changes (a
  `loading.tsx` for member routes, or the sidebar's internal entries as
  `<Link>`s with `useLinkStatus`, as `app/scorecard/SessionCard.tsx` already
  does) would make a click visibly do something at once. It doesn't move data
  any faster, so it comes after the item above. It changes every page, so test
  it before it ships.
- **nginx still logs no request time** (open since September). With
  `$request_time` in the log format, the next "it's slow" could be answered
  from our side, including how long the page changes took.
- **Vietnam's international links have been patchy this year.** On Aug 25, two
  undersea cables (SJC2 and AAE-1) failed at once while a third (AAG) was still
  under repair, and some repairs were reported as running into November
  ([VTC News, Aug 28](https://vtcnews.vn/bon-tuyen-cap-quang-bien-ket-noi-internet-viet-nam-di-quoc-te-cung-gap-su-co-ar1036887.html),
  [VOV](https://english.vov.vn/en/society/four-undersea-cables-hit-faults-vietnams-international-internet-slows-locally-post1328208.vov)).
  I couldn't confirm the state this week, so it stays out of the reply. If
  Truong's results point at the route, it's a likely reason.
