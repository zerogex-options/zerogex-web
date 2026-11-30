/**
 * Mounts an invisible pre-warm for the unified `/api/technicals` cache, for
 * the symbol on screen: the member's selected symbol in TimeframeContext,
 * which is the one the chart and the Technicals page read. Without this the
 * cache would only start filling once one of those pages subscribed.
 *
 * Pre-warming kicks off the seed fetch and the 5-minute background reload,
 * mirroring the lifecycle that `useMarketHistorical` already provides for the
 * underlying-price cache. Once started, the background reload runs for the
 * lifetime of the tab. Switching symbols warms the new one the same way, and
 * a symbol that is already warm costs nothing.
 *
 * Only the symbol on screen. This used to warm SPY, SPX, QQQ and NDX on every
 * full page load, for pages the member might never open. On a slow connection
 * every one of those downloads competes with the page the member is actually
 * looking at: in a 2026-11-30 report from Vietnam, the Dashboard's data was
 * still arriving 19 s after it opened, with a preloaded option chain
 * (OptionChainPrewarm) stuck in the queue beside it.
 *
 * Deferred to browser idle time so the fetch starts after the page's first
 * render work. Idle means the main thread, not the network, so on a slow
 * connection it can still overlap the page's own data; one symbol keeps that
 * small.
 */

'use client';

import { useEffect } from 'react';
import { prewarmTechnicals } from '@/hooks/useTechnicals';
import { scheduleIdle } from '@/core/scheduleIdle';
import { useTimeframe } from '@/core/TimeframeContext';

export default function TechnicalSnapshotPrewarm() {
  const { symbol } = useTimeframe();
  useEffect(() => scheduleIdle(() => prewarmTechnicals(symbol)), [symbol]);
  return null;
}
