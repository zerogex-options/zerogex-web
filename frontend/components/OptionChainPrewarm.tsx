/**
 * Mounts an invisible pre-warm for the /api/max-pain/current option chain,
 * for the symbol on screen: the member's selected symbol in TimeframeContext,
 * which is also the chain the Strategy Builder opens on. Without this, the
 * Strategy Builder pays the full chain fetch (1-3 s server-side) the first
 * time a member opens /options-calculator in a tab.
 *
 * The prewarm helper is fire-and-forget and de-duplicates by symbol, so
 * switching back to a symbol that is already cached, or one whose fetch is in
 * flight, fires nothing.
 *
 * Only the symbol on screen. This used to fetch the chains for SPY, SPX, QQQ
 * and NDX, 64 KB or more each, on every full page load, for a page the member
 * might never open. On a slow connection those downloads competed with the
 * page the member was actually looking at: in a 2026-11-30 report from
 * Vietnam, a preloaded chain was among the downloads still stuck 19 s after
 * the Dashboard opened, a page that doesn't use the chain at all.
 *
 * Deferred to browser idle time so the fetch starts after the page's first
 * render work. Idle means the main thread, not the network, so on a slow
 * connection it can still overlap the page's own data; one chain keeps that
 * small.
 */

'use client';

import { useEffect } from 'react';
import { prewarmOptionChain } from '@/core/optionChainCache';
import { scheduleIdle } from '@/core/scheduleIdle';
import { useTimeframe } from '@/core/TimeframeContext';

export default function OptionChainPrewarm() {
  const { symbol } = useTimeframe();
  useEffect(() => scheduleIdle(() => prewarmOptionChain(symbol)), [symbol]);
  return null;
}
