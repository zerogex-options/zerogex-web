# Slow page changes: Truong (2026-11-30)

American English, and each paragraph in the draft is a single line, so it
pastes straight into a mail client.

> **Status (2026-11-30):** read done, draft ready. The server check below is
> optional. If you want it, run it today: the logs from their last visit roll
> off within hours.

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
- **Where they are is a guess so far.** The name is Vietnamese, which is where
  the Southeast Asia numbers come from. Check 1 below and item 1 in the draft
  show where they actually connect from.
- **Our part: a click looks like it did nothing.** The sidebar's internal
  entries are buttons that call `router.push` (`components/Navigation.tsx`),
  so the sidebar loads nothing ahead of the click, and none of its pages has a
  `loading.tsx` (only two replay permalink routes do).
  Until the server's answer arrives, the old page just sits there with no sign
  the click registered. That doesn't cause 10 s, but on a slow connection it
  makes every second of the wait look like a frozen site. See "Worth knowing".
- **Their screenshots will settle it.** They offered network timings. The
  Timing tab of a single page change shows where the time goes, and a minute on
  mobile data tells their own network apart from the route to us. The draft
  asks for both, plus Cloudflare's one-page summary of their connection.

## Check our side (optional, today)

Run on the box. It only reads. It saves a few MB to your home folder and
changes nothing else. The API journal holds roughly half a day and nginx about
eight hours, so this only covers a recent visit.

```bash
EMAIL=abcdxyzdkmm@gmail.com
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
  draft without the optional sentence.
- **1.** Their address, and the country and network if `whois` is installed. If
  it isn't Southeast Asia, the distance numbers above don't apply. The draft
  still works.
- **2. Median in the tens of milliseconds and the slowest under about 2 s:**
  our server was fast for them. Add the optional sentence to the draft. **A
  median of a second or more, or many requests over 5 s:** that would hit other
  members too. Don't send the optional sentence. Paste the output to Claude.
- **3.** The page asks for the price about once a second for each symbol on
  screen, and a poll waits for its answer before asking again. Around 60 price
  checks a minute while they were on means their round trips took under a
  second. Far fewer means each one took several seconds to get to us and back.
  A few 499s are normal, because a page change cancels the old page's
  requests. Dozens a minute are worth pasting to Claude.
- **4.** When they were on and which pages they opened. The seconds column is
  time on the page, not load time.

The page changes themselves are served by the website and never reach the
API's log, and nginx records no timing, so nothing on the box shows how long a
page change took. Check 2 covers the data requests that follow each one.

## Draft

**Subject:** Re: Laggy platform

Hi Truong,

Thanks for the clear write-up. Short answers: it isn't a known issue, I'm looking into your case specifically, and I'll be able to give you a timeline once I know where the time goes. The details you offered are exactly what will tell me.

On my end the servers are running normally. When I test, a page change finishes in under a second, even when I simulate a long-distance connection. [Optional, only if check 2 came back fast: I also checked our server records for your recent visits, and our servers answered your requests in a fraction of a second.] So something is adding time between our servers and your screen, and I'd like to find it.

Could you send me these?

1. Open zerogex.io/cdn-cgi/trace in the browser where it's slow and paste what the page shows. It's a short summary from Cloudflare, the network our site runs through, of how your browser reaches us. Please also tell me your browser and device, whether you're on home Wi-Fi, an office network or mobile data, and whether a VPN or an antivirus that scans web traffic is running.
2. In Chrome, press F12 and open the Network tab. Right-click any column header and turn on "Protocol". Then click a page in the left menu, such as the Dashboard, and once it has loaded, take a screenshot of the list. Then click the row whose name contains "_rsc" and take a screenshot of its Timing tab.
3. If you can, try a few page changes over your phone's mobile data. If they're fast there, the cause is most likely your home network. If they're still slow, it's more likely the route between you and our servers, and that's on me to look into.

I'll reply the same day your screenshots arrive with what I found and what I'm doing about it.

Best,
Michael
Founder, ZeroGEX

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
- **Fast on mobile data.** Their home network or provider. Nothing to fix on
  our side. Say so plainly, and offer to recheck if it changes.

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
