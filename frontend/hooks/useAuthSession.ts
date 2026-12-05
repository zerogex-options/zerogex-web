'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { hasTierAccess, TierId } from '@/core/auth';
import type { SaleOffer } from '@/core/sale';

type SessionUser = {
  id: string;
  email: string;
  tier: TierId;
  // True iff the user has a Stripe subscription on file (stripe_subscription_id
  // is non-null). Distinct from `tier` so the UI can tell grandfathered users
  // (tier=basic|pro without a Stripe sub) apart from real subscribers, and used
  // to route between the billing portal (change an existing plan) and checkout
  // (start one). NOT the gate for portal ACCESS — see hasBillingAccount.
  hasActiveSubscription?: boolean;
  // True iff Stripe holds a customer record for this account
  // (stripe_customer_id is non-null), which is all /api/billing/portal needs.
  // Outlives any single subscription, so a lapsed member can still open the
  // portal to update the card that got declined.
  hasBillingAccount?: boolean;
  // True iff this account redeemed the founding offer. Survives a lapse, so the
  // account page can tell a churned founder their locked-in rate is preserved
  // and will be re-applied when they resubscribe (core/foundingRestore.ts).
  foundingMember?: boolean;
  // True iff the account has ever held a paid subscription. Checkout suppresses
  // the free trial for these users, so the pricing UI shows "Subscribe" copy
  // rather than promising a trial they won't get.
  hasPriorPaid?: boolean;
  // The sale that is on, while it's on and this member is someone it's for;
  // null/absent otherwise. Decided server-side per request (core/serverAuth.ts).
  // Drives components/SaleBar.tsx.
  sale?: SaleOffer | null;
  // True iff users.email_verified_at is set. Gates /api/billing/checkout
  // server-side; the pricing/founding clients show a "verify your email"
  // banner when false so the user can resend the link.
  emailVerified?: boolean;
  disclaimerAcknowledgedAt?: string | null;
  disclaimerVersionAcknowledged?: string | null;
  foundingEligible?: boolean;
  foundingLockinDismissedAt?: string | null;
  // ISO timestamp the one-time "Welcome to Pro" onboarding modal was seen/
  // dismissed. NULL/absent = never shown, so a freshly-subscribed Pro member is
  // greeted once on their first landing back from Stripe checkout.
  proWelcomeSeenAt?: string | null;
  // The same for the Basic version of that welcome (core/proWelcome.ts).
  basicWelcomeSeenAt?: string | null;
  // When the account first held a paid subscription; NULL if never. Drives the
  // first-two-weeks onboarding defaults (core/newMember.ts).
  memberSince?: string | null;
  // Recorded acceptance of the Terms of Service and Privacy Policy. ClientLayout
  // gates the app on termsVersionAccepted matching the published TERMS_VERSION,
  // so a NULL (an account created before the signup checkbox, or through the
  // Google/Apple callback, which has no checkbox to read) surfaces the
  // acceptance modal rather than persisting unnoticed forever.
  termsAcceptedAt?: string | null;
  termsVersionAccepted?: string | null;
};

type SessionResponse = {
  authenticated: boolean;
  user?: SessionUser;
  expiresAt?: string;
  // For a visitor who isn't signed in: the sale that is on, unless they arrived
  // through a campaign link (core/serverAuth.ts saleOfferForVisitor). A signed-in
  // member's is user.sale.
  sale?: SaleOffer | null;
};

// ── Shared session store ─────────────────────────────────────────────────────
// One module-level cache backs every useAuthSession() consumer. A page that
// renders the header, nav, layout, and a gated body used to fire one
// /api/auth/session request PER hook instance (3–4 identical requests on every
// load); now they share a SINGLE request. And because state is shared, a
// refresh() after an auth transition (login, logout, checkout return)
// propagates to every consumer at once instead of updating one component's
// private copy.
//
// SSR-safe via useSyncExternalStore (server snapshot is a stable "loading"
// value) so there's no hydration mismatch and no synchronous setState-in-effect.

type SessionSnapshot = { data: SessionResponse | null; loading: boolean };

// Live snapshot (reassigned to a NEW object on every change so useSyncExternalStore's
// Object.is check re-renders subscribers) and a stable server snapshot.
let snapshot: SessionSnapshot = { data: null, loading: true };
const SERVER_SNAPSHOT: SessionSnapshot = { data: null, loading: true };
let inflight: AbortController | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

async function runFetch(): Promise<void> {
  const controller = new AbortController();
  inflight = controller;
  try {
    // Don't short-circuit on NEXT_PUBLIC_AUTH_ENABLED here: that env var is
    // inlined into the client bundle at build time, so it can drift from the
    // server's runtime value. Always ask the server; if auth is disabled at
    // runtime the proxy 404s /api/auth/* and we fall through to unauthenticated.
    const response = await fetch('/api/auth/session', {
      credentials: 'include',
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const next: SessionResponse = response.ok
      ? ((await response.json()) as SessionResponse)
      : { authenticated: false };
    if (controller.signal.aborted) return;
    snapshot = { data: next, loading: false };
    emit();
  } catch (err) {
    if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      return;
    }
    snapshot = { data: { authenticated: false }, loading: false };
    emit();
  } finally {
    if (inflight === controller) inflight = null;
  }
}

// Deduped fetch: concurrent callers (header/nav/layout/page all mounting
// together) share one in-flight request instead of each firing their own.
// Intentionally does NOT flip `loading` back to true on a background refetch,
// so re-reads on navigation update `data` silently without a spinner flash.
function fetchDeduped(): void {
  if (inflight) return;
  void runFetch();
}

// Forced refresh: abort any in-flight request and fetch fresh. Used after an
// auth transition (login/logout) and the post-checkout poll, where piggybacking
// a request that started before the change would return stale state.
async function forceRefresh(): Promise<void> {
  if (inflight) inflight.abort();
  inflight = null;
  await runFetch();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // (Re)mount triggers a deduped refresh so navigation still reflects the
  // current session — matching the old per-instance fetch-on-mount, but shared.
  fetchDeduped();
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = (): SessionSnapshot => snapshot;
const getServerSnapshot = (): SessionSnapshot => SERVER_SNAPSHOT;

export function useAuthSession() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const refresh = useCallback(() => forceRefresh(), []);
  return { data: current.data, loading: current.loading, refresh };
}

/**
 * Entitlement plus the one bit `useHasTierAccess` deliberately throws away:
 * whether the session has resolved yet.
 *
 * `allowed` is false while the session is in flight — that fail-closed default
 * is correct for a GUARD and is exactly what useHasTierAccess exposes. It is
 * wrong for a LABEL: a Pro member would be told "upgrade for this" for as long
 * as /api/auth/session takes to answer, and permanently if it fails. Anything
 * that renders the reason a feature is unavailable needs to tell "not
 * entitled" apart from "don't know yet", so it reads `loading` too and shows a
 * neutral placeholder until the answer is real.
 *
 * Mirrors hasTierAccess's dev behavior — when auth is disabled everything is
 * allowed and nothing is ever pending.
 */
export function useTierAccessState(
  minimumTier: TierId,
): { allowed: boolean; loading: boolean } {
  const { data, loading } = useAuthSession();
  if (process.env.NEXT_PUBLIC_AUTH_ENABLED !== '1') return { allowed: true, loading: false };
  const tier = data?.user?.tier;
  return { allowed: tier ? hasTierAccess(tier, minimumTier) : false, loading };
}

/**
 * True only when the signed-in user's tier meets `minimumTier`. Returns false
 * while the session is still resolving and for anonymous / lower-tier users, so
 * it's safe as an `enabled` guard on tier-gated fetches: a non-entitled viewer
 * never fires the request (which the API would 403 anyway — pure wasted load),
 * and an entitled viewer starts fetching as soon as the session lands. Mirrors
 * hasTierAccess's dev behavior — when auth is disabled everything is allowed, so
 * local/CI without sessions keeps fetching exactly as before.
 *
 * Fail-closed on purpose, and load-bearing where it is used as a hard gate —
 * PlotOnNinjaTrader renders the locked state until the session actually
 * confirms Pro, so a prerendered page never ships a live download link. Use
 * useTierAccessState when you need to DESCRIBE the gate rather than enforce it.
 */
export function useHasTierAccess(minimumTier: TierId): boolean {
  return useTierAccessState(minimumTier).allowed;
}
