# Wall Alerts

*Get an alert when price hits, breaks or bounces off a call or put wall: in the app, by email, or in your own Discord or Slack channel.*

---

## What wall alerts do

Pick a symbol and its call wall, put wall or both, and ZeroGEX tells you when price gets there. You choose what to hear about: price hitting the wall, the wall breaking, or the wall holding after a hit.

An alert is set on the wall, not on a fixed price. It follows that day's wall, so you set it once and it keeps working from one session to the next.

Wall alerts come with every paid plan, Basic and Pro. On the free plan, the alerts page shows what they do and links to the plans. They're a separate feature from [signal triggers](/help/platform/alerts), which show only in the app.

Wall alerts cover the call and put walls only. There's no ZeroGEX alert for the gamma flip, max pain or a price you pick yourself. Several of the charting tools on the [Integrations](/integrations) page can alert you on your own platform when price reaches one of the levels they draw.

## Set one up

1. Open [Wall alerts](/account/alerts). You can also get there from the bell in the site header, the **Wall alerts** section of your [Account](/account) page, or the small bell on the **Call Wall** and **Put Wall** cards in the key-levels strip (on the Main Dashboard, the Gamma Terminal and other pages). That bell opens the editor with the symbol and the wall already picked.
2. Click **New alert**, or **Alert me** next to a wall under **Today's walls**.
3. Choose the **Symbol**, then the **Wall**: **Call wall**, **Put wall** or **Both**.
4. Under **Alert me when**, tick the events you want.
5. Set the **Minimum wall strength** and the **Noise filter**, and the **Touch tolerance** if you like (all explained below). **Balanced** is a good place to start.
6. Under **Deliver to**, leave **In the app** on, and add **Email** or **Discord or Slack** if you want alerts away from the screen.
7. Under **Runs**, choose **Every day** or **Today only**, then click **Save alert**.

While you edit, the **Right now** box shows that symbol's wall today, how strong it is, and whether this alert would fire on it. If you have no alerts yet, the page offers three to start from: the SPX put wall for strong walls only, SPY call and put walls on Balanced, and QQQ walls for breaks only.

The **Symbol** menu lists every symbol alerts run on, including SPX, SPY, NDX and QQQ. Trading ES or NQ? Set the alert on SPX or NDX: the futures walls are implied from the index options. The bell on an ES or NQ wall card does this for you.

## How each event fires

**Price hits the wall.** Price reaches the wall, or comes within your touch tolerance, after approaching it. Price chopping around a wall is one alert, not one per tick: the wall re-arms only after price backs clearly away, and that distance scales with how fast the market is moving. When price comes back for another test later in the day, the alert says which test it is.

**The wall breaks.** A break needs several straight 1-minute closes beyond the wall, by a buffer that scales with volatility, so a wick or a failed breakout doesn't count. How many closes depends on the noise filter. A broken wall stays quiet for the rest of the day, and a break is never held back by a cooldown.

**The wall holds.** After a hit, price closes back off the wall by a clear margin. A hold is sent only after a hit you were alerted to.

## Filters that keep it quiet

### Minimum wall strength

Each wall is ranked by its dollar gamma against the same symbol's walls over the last 30 days at the same time of day, so *Strong* means the same thing on SPY as on NDX. Set the slider to the smallest wall you want to hear about:

| Setting | Alerts on walls at or above |
| --- | --- |
| Any wall | No minimum |
| Moderate or stronger | The 25th percentile |
| Above typical or stronger | The 50th percentile |
| Strong or stronger | The 75th percentile (the top quarter) |
| Very strong or stronger | The 90th percentile |

A wall whose strength isn't rated yet shows as *Not rated*, and any setting above **Any wall** won't alert on it.

### Noise filter

| Noise filter | What it does |
| --- | --- |
| Responsive | Earliest warning. Alerts as price closes in; breaks confirm on 3 closes. More alerts. |
| Balanced | Recommended. Price must reach the wall; breaks confirm on 5 closes; 20-minute cooldown. |
| Conservative | Fewest alerts. Price must back well off before a wall can alert again; breaks need 10 closes. |

The distances behind each filter scale with how fast the market is moving, so a quiet morning and a fast afternoon are judged fairly.

### Touch tolerance

How close price must come for a hit to count, so a rejection a few cents short of the wall still alerts. **Auto** follows the noise filter, or you can pick a fixed tolerance, shown as a percentage of the wall. Wider warns earlier and catches more near misses; tighter waits for a real touch. The editor shows what your setting means on today's wall: on a 7,700 SPX wall, 0.05% is about 3.9 points.

## Where alerts reach you

Under **Deliver to**, pick one or more:

- **In the app** - the bell in the site header shows your latest alerts with an unread count, and a pop-up appears while ZeroGEX is open. The **Recent alerts** list on the alerts page keeps them too.
- **Email** - needs a verified email address. Alerts that land in the same minute arrive as one email.
- **Discord or Slack** - posts to your own channel, one message per batch of alerts, worded as the email is. Connect the channel first (see [Connecting Discord or Slack](/help/platform/wall-alerts#connecting-discord-or-slack)).
- **Text message** - listed as *Coming soon*. It can't be selected yet.

**Desktop notifications** are a separate switch on the alerts page, set for each browser. With them on, an alert that arrives while ZeroGEX is open in a background tab also shows as a system notification. They only work while ZeroGEX is open in a browser tab; for alerts when it's closed, use email or Discord or Slack. If your browser blocks them, allow notifications for this site in its settings.

### Stopping alert emails

Every alert email has a **Stop wall-alert emails** link. Confirm, and email is switched off on all of your wall alerts; the alerts keep running in the app, and every other ZeroGEX email is unaffected. Your mail app's own Unsubscribe button does the same. To stop email on just one alert, edit it and untick **Email** instead.

### Connecting Discord or Slack

1. Copy a webhook address for the channel. In Discord: Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL. In Slack: create an app with Incoming Webhooks turned on, add a webhook to the channel, and copy its URL.
2. Paste it under **Discord & Slack** on the alerts page and click **Connect**. ZeroGEX sends a test message to the channel before saving it.
3. Tick **Discord or Slack** under **Deliver to** on each alert you want posted there.

One webhook is connected at a time: **Replace** swaps it, and **Send test** checks it whenever you like. If the webhook is deleted on the Discord or Slack side, posting pauses and the alerts page asks for a new address.

## What an alert tells you

An alert leads with the event, such as *SPX put wall 7,800 hit*, then what price did: on a hit, the price and how far it is from the wall. Under that come the wall's strength (for example *Wall strength: Strong · 88th percentile vs. the last 30 days at this time of day*) and, where it applies, which test of the day this is or, after a break, where the next wall now sits.

On a hit, where our research sample is large enough, a **History** line adds how often that symbol's call or put walls broke within a set time of a test, usually an hour. It's a base rate for the symbol, not a forecast for this wall. [How Often Do Gamma Walls Actually Break?](/education/how-often-do-gamma-walls-break) covers how often walls break and what did and didn't predict it.

Alerts are informational market data, not financial advice.

## When alerts run

Alerts run during the regular session only, 9:30 AM to 4:00 PM ET. If the data feed is delayed, alerts pause rather than send stale ones.

An alert set to **Every day** runs every trading day until you pause or delete it. **Today only** runs until that session closes, then switches itself off; turn it back on any day to run it again.

Each alert under **Your alerts** has a switch (**On** or **Paused**), plus **Edit** and **Delete**. If your plan lapses, your alerts are kept, and they resume on their own when it's active again.

## Wall alerts over the API (Pro)

On Pro, your own code can receive every wall alert the moment it fires, with your API key and no saved alert: `GET /api/alerts/walls/stream` pushes them as Server-Sent Events, and `GET /api/alerts/walls/events` serves them in pages if you'd rather poll. See [API Access & Keys](/help/platform/api-access#polling-vs-streaming).

## See also

- [Signal Alerts](/help/platform/alerts)
- [Email Preferences](/help/platform/email-preferences)
- [Using the Gamma Terminal](/help/platform/gamma-terminal)
- [API Access & Keys (Pro)](/help/platform/api-access)
