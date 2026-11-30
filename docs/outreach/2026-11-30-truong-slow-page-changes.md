# Slow page changes: Truong (2026-11-30)

American English, and each paragraph in the draft is a single line, so it
pastes straight into a mail client.

> **Status (2026-11-30, about 9 AM ET):** server check run; our server was
> fast for them, so the draft now includes that sentence. One follow-up reads
> the saved copy (any time) and shows their device, which decides item 2 of the
> draft. Send after that.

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
- **Their screenshots will settle it.** They offered network timings. The
  Timing tab of a single page change shows where the time goes, and a minute on
  a different connection tells their own network apart from the route to us.
  The draft
  asks for both, plus Cloudflare's one-page summary of their connection.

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

- **A.** `Windows` or `Macintosh` with Chrome or Edge: send the draft as is.
  `Android` or `iPhone`: they can't open the developer tools on a phone, so
  replace item 2 of the draft with the phone version under the draft.
- **B.** Which requests their browser gave up on. If the top ones are the
  chart's history (`strike-profile-timeseries`, `historical`, `technicals`),
  the Dashboard's heavy first load is what isn't getting through.
- **C.** A page change leaves our server as a `?_rsc=` request, and the page
  reports itself open with a page-view beacon once it's on screen. The gap
  between the two is the page's trip to their browser, its code files from
  Cloudflare, and the beacon's trip back, with no server time in it. It's
  counted in whole seconds. Everyone else's should be 0 to 1 s. If Truong's
  are several seconds, that's the 10 seconds, and it's their connection or the
  route, not our server.
- **D.** The detail behind C for two stretches: the 6:46 to 6:47 Dashboard
  visits, and the Dashboard, About and Account clicks at 6:55. Paste the output
  to Claude to read.

## Draft

**Subject:** Re: Laggy platform

Hi Truong,

Thanks for the clear write-up. Short answers: it isn't a known issue, I'm looking into your case specifically, and I'll be able to give you a timeline once I know where the time goes. The details you offered are exactly what will tell me.

On my end the servers are running normally. When I test, a page change finishes in under a second, even when I simulate a long-distance connection. I also checked our server records for your visits today, and our servers answered almost all of your requests in a fraction of a second. So something is adding time between our servers and your screen, and I'd like to find it.

Could you send me these?

1. Open zerogex.io/cdn-cgi/trace in the browser where it's slow and paste what the page shows. It's a short summary from Cloudflare, the network our site runs through, of how your browser reaches us. Please also tell me your browser and device, whether you're on home Wi-Fi, an office network or mobile data, and whether a VPN or an antivirus that scans web traffic is running.
2. In Chrome, press F12 and open the Network tab. Right-click any column header and turn on "Protocol". Then click a page in the left menu, such as the Dashboard, and once it has loaded, take a screenshot of the list. Then click the row whose name contains "_rsc" and take a screenshot of its Timing tab.
3. If you can, try a few page changes on a different connection, for example your phone's mobile data instead of Wi-Fi. If they're fast there, the cause is most likely your usual connection. If they're still slow, it's more likely the route between you and our servers, and that's on me to look into.

I'll reply the same day I hear back with what I found and what I'm doing about it.

Best,
Michael
Founder, ZeroGEX

**Phone version of item 2**, if follow-up A shows `Android` or `iPhone`:

2. If you have a computer handy, try the same page changes on it, on the same connection, and tell me whether they're just as slow.

## If they reply

- **Trace page.** `loc` is their country. `colo` is the Cloudflare site they
  reach us through, as an airport code: `SGN` or `HAN` is in Vietnam, `SIN` or
  `HKG` is nearby, and `LAX` or `SJC` means their traffic crosses the Pacific
  before it even reaches Cloudflare. `http=http/1.1` usually means security
  software is scanning their HTTPS. `warp=on` means Cloudflare's VPN app.
- **Long "Queueing" or "Stalled".** Their browser is holding requests back,
  usually because of `http/1.1` in the Protocol column. Ask them to pause the
  HTTPS scanning in their antivirus for a few minutes and try again.
- **Long "Waiting for server response" on the `_rsc` row, with check 2 fast.**
  The time is lost on the route. If mobile data is just as slow, it's the route
  rather than their home network. The one lever on our side is Cloudflare's
  paid Argo Smart Routing, which carries traffic from their nearby Cloudflare
  site to our server over Cloudflare's own network. Not worth buying for one
  report. Worth a trial if more members in that region report the same.
- **Long "Content Download".** Their bandwidth. Ask whether a light page, such
  as an education article, is also slow. If it isn't, the data-heavy pages are
  the problem, and that's worth a look on our side.
- **Long "Waiting for server response" with check 2 slow.** Ours. Paste both to
  Claude before replying.
- **Fast on the other connection.** Their usual network or provider. Nothing
  to fix on our side. Say so plainly, and offer to recheck if it changes.

## Worth knowing (can wait)

- **Show a click right away.** A loading state for page changes would make a
  click visibly do something at once: a `loading.tsx` for member routes, or the
  sidebar's internal entries as `<Link>`s with `useLinkStatus`, which
  `app/scorecard/SessionCard.tsx` already uses. It doesn't make a slow
  connection faster. It stops a slow one from looking broken. Worth doing if
  Truong's timings show the page request itself is the slow part, or if more
  members abroad report this. It changes every page, so test it before it
  ships.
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
