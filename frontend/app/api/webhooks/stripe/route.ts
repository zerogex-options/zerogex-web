import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getDb } from '@/core/db';
import { isApiKeyEligibleTier, normalizeTier, TierId } from '@/core/auth';
import { revokeApiKeysIfTierDropped } from '@/core/apiKeys';
import { resolveInvoicePaymentMethodId, resolveSubscriptionCard } from '@/core/stripeCard';
import { decideRepointOnPayment } from '@/core/paymentMethodDrift';
import {
  sendCancellationEmail,
  sendFoundingWelcomeEmail,
  sendPaidWelcomeEmail,
  sendPaymentFailedEmail,
  sendPaymentRecoveredEmail,
  sendTrialConversionFailedEmail,
  sendTrialConvertedEmail,
  sendWelcomeBackEmail,
} from '@/core/mailer';
import {
  getActivePromoCouponIds,
  getCurrentPeriodEndUnix,
  getFoundingLifetimeCouponId,
  getAppUrl,
  getOrphanPaymentRecoveryEnabled,
  getPaymentGraceDays,
  getTrialGraceEnabled,
  getStripe,
  priceIdToSku,
  priceIdToTier,
} from '@/core/stripe';
import { decidePaymentGrace, graceWindowEndIso } from '@/core/paymentGrace';
import { isPaymentFailedStatus } from '@/core/pastDueCancel';
import { decideStaleInvoice, hoursOfValueRemaining } from '@/core/staleInvoice';
// The customer lookup and its soft-delete guard, and the row clears when a
// subscription ends or never starts, live in core/ so they are unit-testable
// against a real schema — see tests/billingUser.test.ts.
import {
  findUserByCustomerId,
  findUserByCustomerIdIncludingDeleted,
  isStaleIncompleteSnapshot,
  isUnstartedSubscriptionStatus,
  markSubscriptionEnded,
  releaseUnstartedSubscription,
  type BillingUserRow as UserRow,
} from '@/core/billingUser';
import {
  buildRecoverySubscriptionParams,
  couldBeOrphaned,
  decideDiscountCarryOver,
  decideOrphanPayment,
  readSubscriptionDiscounts,
  RECOVERED_FROM_INVOICE_KEY,
} from '@/core/orphanPayment';
import {
  decideLateDiscountFix,
  readInvoiceChargeId,
  readInvoiceCouponIds,
  readInvoicePaidAtUnix,
  readInvoicePaymentIntentId,
  readInvoicePeriodEndUnix,
  readInvoicePeriodStartUnix,
  readInvoicePriceId,
  readInvoiceRefundedAmount,
  readInvoiceSubscriptionId,
} from '@/core/stripeInvoice';
import { classifyDecline, type DeclineCategory } from '@/core/declineReason';
import { planSwitchDiscounts } from '@/core/switchDiscounts';
import {
  attachedCouponIds,
  describeDiscountsParam,
  discountsParam,
  readAttachedDiscounts,
  type AttachedDiscount,
} from '@/core/subscriptionDiscounts';
import { MONEY_BACK_GUARANTEE_DAYS } from '@/core/billingPlans';
import { lookupInvoiceDecline } from '@/core/stripeDeclineLookup';
import { lookupChargeInvoice, refundAuditMessage } from '@/core/chargeInvoice';
import { recordCourtesyRefundForCharge } from '@/core/courtesyRefunds';
import {
  collectPaymentFailureDiagnostics,
  describeDiagnosticProblems,
  type PaymentFailureDiagnostics,
} from '@/core/paymentFailureDiagnostics';
import {
  markDeclinesLostForInvoice,
  markDeclinesLostForSubscription,
  recordPaymentDecline,
  resolveDeclinesForInvoice,
} from '@/core/paymentDeclinesServer';
import {
  hasConversionChargeInFlight,
  isTrialConversionFailure,
  isTrialConversionInvoice,
  isWithinTrialConversionWindow,
} from '@/core/trialDunning';
import { subscriptionPaidAt } from '@/core/subscriberBucket';
import {
  acceptsSubscriptionPaymentStamp,
  hasPaidInvoiceAfterOpening,
  invoiceCoveredBy,
  isFreeFirstPeriodInvoice,
  isNothingOwedInvoice,
  startsFreePeriodBeforeFirstPayment,
} from '@/core/subscriptionPayments';
import { derivePauseState } from '@/core/subscriptionPause';
import { classifyPaymentSetup, paymentSetupGateApplies } from '@/core/paymentSetup';
import { formatCancellationReasonSuffix } from '@/core/cancellationReason';
import { handleCancelAckTransition, type CancelAckTransition } from '@/core/cancelAck';
import { buildSaveUrl } from '@/core/retentionToken';
import { buildPayUrl } from '@/core/payLink';
import {
  backAttributeReferral,
  getRefereeCouponId,
  redeemBankedReferralCredit,
  rewardReferrerForConvertedReferee,
} from '@/core/referrals';
import {
  accrueMissedInvoicesForReferee,
  findCreatorByUserId,
  isCreatorPartnerProgramEnabled,
  maybeAccruePartnerCommission,
  reversePartnerCommissionsForInvoice,
} from '@/core/creatorPartners';
import { startedWithoutCard } from '@/core/noCardTrial';
import { captureServer } from '@/core/telemetry/posthog-server';
import { captureTwitterConversion } from '@/core/telemetry/twitter-server';
import { TelemetryEvent } from '@/core/telemetry/events';
import { TwitterEvent } from '@/core/telemetry/twitter-events';

export const runtime = 'nodejs';


// `past_due` is intentionally NOT active: once a payment fails Stripe moves
// the subscription to past_due and emits customer.subscription.updated, so
// excluding it here downgrades the user to 'public' immediately instead of
// granting weeks of free premium through Stripe's dunning window. A
// recovered payment flips the subscription back to 'active' and re-promotes.
const ACTIVE_STATUSES = new Set<Stripe.Subscription.Status>(['active', 'trialing']);

// Subscription-state events whose ordering matters: applying a stale one
// (e.g. an old 'active' redelivered after 'deleted') would re-promote a
// canceled user. Guarded by event.created vs the newest processed event
// for the same subscription.
const LIFECYCLE_EVENT_TYPES = new Set<string>([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.resumed',
  'customer.subscription.paused',
  'customer.subscription.deleted',
]);

// Same set as a stable list + its SQL placeholders, for the ordering guard's
// `type IN (...)` filter below.
const LIFECYCLE_EVENT_TYPE_LIST = [...LIFECYCLE_EVENT_TYPES];
const LIFECYCLE_EVENT_TYPE_PLACEHOLDERS = LIFECYCLE_EVENT_TYPE_LIST.map(() => '?').join(', ');

// 11 months chosen so the lifetime coupon is on the subscription before the
// post-intro renewal invoice is generated. The intro coupon exhausts after
// 12 invoices, so applying at month 11 lets the cycle-13 invoice pick up the
// 25% lifetime instead of charging full rack rate once.
const FOUNDING_LIFETIME_ELIGIBLE_AFTER_MONTHS = 11;

function extractSubscriptionId(event: Stripe.Event): string | null {
  const obj = event.data.object as unknown as Record<string, unknown>;
  if (event.type === 'checkout.session.completed') {
    const sub = (obj as { subscription?: string | { id?: string } | null }).subscription;
    if (typeof sub === 'string') return sub;
    return sub?.id ?? null;
  }
  if (event.type.startsWith('customer.subscription.')) {
    const id = (obj as { id?: string }).id;
    return typeof id === 'string' ? id : null;
  }
  if (event.type.startsWith('invoice.')) {
    // Version-tolerant: `invoice.subscription` only exists up to acacia — basil
    // moved it under `parent.subscription_details`. Reading just the flat field
    // would leave subscription_id NULL on every invoice row, blinding the
    // stale-ordering guard above.
    return readInvoiceSubscriptionId(obj);
  }
  return null;
}

function nowIso() {
  return new Date().toISOString();
}

// Returns a short label like "first 6 months" or "first year" when the
// subscription carries one of the active limited-time promo coupons,
// otherwise null. The webhook hands this to the welcome email so the copy
// can mention the intro window without hardcoding tier/cadence specifics.
function describePromoIfPresent(subscription: Stripe.Subscription): string | null {
  const activePromoIds = new Set(getActivePromoCouponIds());
  if (activePromoIds.size === 0) return null;

  // Subscription discounts can be expanded objects or just IDs depending on
  // the source — the webhook payload often gives us coupon objects directly.
  type SubDiscount = {
    coupon?: { id?: string; duration?: string; duration_in_months?: number | null } | string | null;
  };
  // Cast through unknown so we don't pin to a moving Stripe.Subscription.Discount shape.
  const rawDiscounts = ((subscription as unknown as { discounts?: SubDiscount[] }).discounts ?? []) as SubDiscount[];

  let matchedCoupon: { id?: string; duration?: string; duration_in_months?: number | null } | null = null;
  for (const d of rawDiscounts) {
    const coupon = d?.coupon;
    if (!coupon) continue;
    const couponId = typeof coupon === 'string' ? coupon : coupon.id;
    if (!couponId || !activePromoIds.has(couponId)) continue;
    matchedCoupon = typeof coupon === 'string' ? { id: couponId } : coupon;
    break;
  }
  if (!matchedCoupon) return null;

  // Prefer a derived "first N months" / "first year" label from the coupon
  // shape (which is the source of truth for how long the discount lasts).
  // Falls back to a generic label if duration isn't expanded on the object.
  if (matchedCoupon.duration === 'repeating' && matchedCoupon.duration_in_months) {
    return `first ${matchedCoupon.duration_in_months} months`;
  }
  if (matchedCoupon.duration === 'once') {
    return 'first year';
  }
  return 'introductory period';
}

function formatInvoiceAmount(
  invoice: Stripe.Invoice,
  // Which side of the invoice to quote. Dunning names what was DUE (the charge
  // that just failed); the trial-conversion receipt names what was actually
  // PAID, which an account credit can drive below amount_due — quoting the due
  // amount there would tell a member they were charged money they weren't.
  field: 'amount_due' | 'amount_paid' = 'amount_due',
): string | null {
  const amount = invoice[field];
  if (typeof amount !== 'number') return null;
  if (typeof invoice.currency !== 'string') return null;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: invoice.currency.toUpperCase(),
    }).format(amount / 100);
  } catch {
    return null;
  }
}


function logAudit(input: { type: string; userId?: string; email?: string; message: string }) {
  getDb()
    .prepare(
      `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `audit_${randomBytes(12).toString('hex')}`,
      input.type,
      input.userId ?? null,
      null,
      input.email ?? null,
      'stripe-webhook',
      input.message,
      nowIso(),
    );
}

// Write down WHY a charge was declined, while the reason still exists.
//
// Stripe hands the decline code to the webhook exactly once, on the charge the
// attempt produced — it is not on the invoice, not on the subscription, and not
// replayable in bulk afterwards. Miss it here and the only way to answer "how
// much revenue am I losing to insufficient funds versus to issuer blocks" is to
// open Stripe invoice by invoice.
//
// Everything about this is best-effort on purpose: the lookup swallows its own
// Stripe errors (core/stripeDeclineLookup.ts) and the write swallows its own DB
// errors (core/paymentDeclinesServer.ts). Reporting must never be able to fail
// the webhook — a 500 here makes Stripe retry the event, which re-sends the
// member's dunning email.
//
// The diagnostics (core/paymentFailureDiagnostics.ts) — whether the charge ever
// reached the issuer, Radar's verdict, the advice codes — ride along in their
// own columns. They are read AFTER the decline and never touch the category
// returned below, so the dunning email reads exactly what it did before. When a
// Stripe read fails, what was obtained is still written and the failure goes to
// the audit log as payment_decline_diagnostic_error.
async function recordInvoiceDecline(input: {
  invoice: Stripe.Invoice;
  invoiceSub: string | null;
  user: UserRow | null;
  customerId: string | null;
  // Order-independent trial-conversion answer from the subscription's trial_end,
  // or null when it could not be resolved. Decides whether this counts as a lost
  // CONVERSION or a lost RENEWAL, which are different failures.
  trialConversion: boolean | null;
  graceUntilIso: string | null;
  // What core/declineReason.ts made of the issuer's answer, returned so the
  // dunning email can say something TRUE about why the charge failed rather
  // than telling every member to update a card that may be perfectly fine.
}): Promise<DeclineCategory | null> {
  const { invoice } = input;
  if (!invoice.id) return null;
  try {
    const stripe = getStripe();
    const lookup = await lookupInvoiceDecline(stripe, invoice);
    let diagnostics: PaymentFailureDiagnostics | null = null;
    try {
      diagnostics = await collectPaymentFailureDiagnostics(stripe, invoice, {
        paymentIntentId: lookup.paymentIntentId,
        chargeId: lookup.chargeId,
      });
    } catch {
      // It does not throw; this is only the belt to its braces.
    }
    const diagnosticError = describeDiagnosticProblems({ lookupError: lookup.error, diagnostics });
    const attemptCount = typeof invoice.attempt_count === 'number' ? invoice.attempt_count : 1;
    // The card fields fall back to the diagnostics' read of the same charge
    // when the decline lookup came back without one. Only the admin report
    // reads these columns.
    const method = diagnostics?.method ?? null;
    recordPaymentDecline({
      invoiceId: invoice.id,
      attemptCount,
      chargeId: lookup.chargeId ?? diagnostics?.chargeId ?? null,
      userId: input.user?.id ?? null,
      email: input.user?.email ?? null,
      customerId: input.customerId,
      subscriptionId: input.invoiceSub,
      priceId: readInvoicePriceId(invoice) ?? input.user?.stripe_price_id ?? null,
      billingReason: invoice.billing_reason ?? null,
      // What Stripe was trying to collect — the money actually at risk.
      amountDue: typeof invoice.amount_due === 'number' ? invoice.amount_due : 0,
      currency: invoice.currency ?? null,
      decline: lookup.decline,
      // The card that was ACTUALLY charged, off the charge itself, rather than
      // the subscription's current default: on a retry after a card swap those
      // are different cards, and the one that declined is the one to report.
      methodType: lookup.card?.type ?? method?.type ?? null,
      cardBrand: lookup.card?.brand ?? method?.brand ?? null,
      cardLast4: lookup.card?.last4 ?? method?.last4 ?? null,
      cardFunding: lookup.card?.funding ?? method?.funding ?? null,
      cardCountry: lookup.card?.country ?? method?.country ?? null,
      nextAttemptAt:
        typeof invoice.next_payment_attempt === 'number'
          ? new Date(invoice.next_payment_attempt * 1000).toISOString()
          : null,
      graceUntil: input.graceUntilIso,
      // Where the invoice actually stands, straight from Stripe. Without these
      // an unpaid invoice can only be reported as "still open", which reads as
      // "Stripe is still trying" whether or not it is.
      collectionMethod: invoice.collection_method ?? null,
      invoiceStatus: invoice.status ?? null,
      trialConversion: input.trialConversion,
      source: 'webhook',
      diagnostics,
      diagnosticError,
    });
    if (diagnosticError) {
      // After the row, and guarded: an audit write that fails must not cost
      // the decline record or the email's category.
      try {
        logAudit({
          type: 'payment_decline_diagnostic_error',
          userId: input.user?.id,
          email: input.user?.email,
          message:
            `Invoice ${invoice.id} attempt ${attemptCount}: could not read the full failure from Stripe ` +
            `(payment_intent ${diagnostics?.paymentIntentId ?? lookup.paymentIntentId ?? 'unknown'}, ` +
            `charge ${diagnostics?.chargeId ?? lookup.chargeId ?? 'unknown'}). Recorded what was obtained. ${diagnosticError}`,
        });
      } catch {
        // Nothing further to do; the row carries the same text in diagnostic_error.
      }
    }
    return lookup.decline ? classifyDecline(lookup.decline) : null;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'decline capture failed';
    logAudit({
      type: 'payment_decline_record_error',
      userId: input.user?.id,
      email: input.user?.email,
      message: `Could not record the decline on invoice ${invoice.id}: ${message}`,
    });
    // Capture is best-effort and must never fail the webhook; with no
    // classification the email falls back to its neutral wording.
    return null;
  }
}

// Money arrived against an account the person asked us to delete. Every branch
// under invoice.paid correctly no-ops on it now — findUserByCustomerId skips
// deleted rows — but silence is the wrong outcome. A deleted account keeps its
// still-open invoices, and their Stripe-hosted payment pages stay live
// indefinitely, so a payment landing here is most likely one we owe back. This
// is the only thing in the system that would ever surface it. Audit-only, by
// design: it deliberately restores nothing.
function auditPaymentOnDeletedAccount(invoice: Stripe.Invoice): void {
  const customerId =
    typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer?.id ?? null);
  if (!customerId) return;
  const user = findUserByCustomerIdIncludingDeleted(customerId);
  if (!user?.deleted_at) return;
  logAudit({
    type: 'stripe_paid_invoice_on_deleted_account',
    userId: user.id,
    email: user.email,
    message: `Invoice ${invoice.id} was paid on an account deleted at ${user.deleted_at}. Nothing was granted or emailed — review for a refund.`,
  });
}

// Best-effort auto-revoke of a member's personal API keys when their tier
// drops out of Pro. Fully swallows failures (logging them to the audit trail)
// so a hiccup reaching the key service can never unwind the tier sync or
// trigger Stripe webhook retries. A no-op unless this is an actual drop out of
// eligibility.
async function maybeRevokeApiKeysOnTierDrop(
  user: { id: string; email: string },
  previousTier: TierId,
  nextTier: TierId,
): Promise<void> {
  try {
    const result = await revokeApiKeysIfTierDropped(user.email, previousTier, nextTier);
    if (result.status === 'revoked' && result.revoked > 0) {
      logAudit({
        type: 'api_key_auto_revoked',
        userId: user.id,
        email: user.email,
        message: `Revoked ${result.revoked} API key(s): tier dropped ${previousTier} → ${nextTier}`,
      });
    } else if (result.status === 'unconfigured') {
      // The member just lost Pro and we could NOT deprovision their keys,
      // because this deploy has no ZEROGEX_ADMIN_TOKEN. Their key keeps
      // authenticating against the backend, which does not re-derive tier per
      // request. Nothing else notices, so say it here or it is invisible —
      // exactly how two keys from June 2026 outlived their subscriptions.
      logAudit({
        type: 'api_key_revoke_skipped_unconfigured',
        userId: user.id,
        email: user.email,
        message:
          `API keys NOT revoked on tier drop ${previousTier} → ${nextTier}: key administration ` +
          `is not configured (ZEROGEX_API_TOKEN / ZEROGEX_ADMIN_TOKEN). Any key this member ` +
          `holds is still live — set both, then audit with make api-keys-list.`,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'revoke failed';
    logAudit({
      type: 'api_key_auto_revoke_error',
      userId: user.id,
      email: user.email,
      message: `API key auto-revoke failed on tier drop ${previousTier} → ${nextTier}: ${message}`,
    });
  }
}

function shouldApplyFoundingLifetime(user: UserRow): boolean {
  if (!user.founding_member_started_at) return false;
  if (user.founding_lifetime_applied_at) return false;
  const start = new Date(user.founding_member_started_at);
  if (Number.isNaN(start.getTime())) return false;
  const eligibleAt = new Date(start);
  eligibleAt.setMonth(eligibleAt.getMonth() + FOUNDING_LIFETIME_ELIGIBLE_AFTER_MONTHS);
  return eligibleAt.getTime() <= Date.now();
}

async function maybeApplyFoundingLifetime(
  subscriptionId: string,
  user: UserRow,
): Promise<void> {
  if (!shouldApplyFoundingLifetime(user)) return;
  const couponId = getFoundingLifetimeCouponId();
  if (!couponId) {
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Founding lifetime due for sub ${subscriptionId} but STRIPE_COUPON_FOUNDING_LIFETIME is unset`,
    });
    return;
  }
  try {
    await getStripe().subscriptions.update(subscriptionId, {
      discounts: [{ coupon: couponId }],
    });
    const stamp = nowIso();
    getDb()
      .prepare('UPDATE users SET founding_lifetime_applied_at = ?, updated_at = ? WHERE id = ?')
      .run(stamp, stamp, user.id);
    logAudit({
      type: 'stripe_founding_lifetime_applied',
      userId: user.id,
      email: user.email,
      message: `Lifetime 25% coupon ${couponId} applied to sub ${subscriptionId}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'apply lifetime failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Apply founding lifetime to sub ${subscriptionId} failed: ${message}`,
    });
    // Swallow — the tier sync above already succeeded; retry on next sub event.
  }
}

// The subscription with its discounts expanded. Event payloads (and plain
// retrieves) list discounts as bare 'di_' ids, and a coupon reconcile that
// cannot see the coupons on the subscription overwrites them blind — see
// core/subscriptionDiscounts.ts. Returns the payload itself when it already
// carries them, a fresh read otherwise, and null when that read fails (callers
// then leave the discounts alone; a later event retries).
async function withExpandedDiscounts(subscription: Stripe.Subscription): Promise<Stripe.Subscription | null> {
  if (readAttachedDiscounts(subscription) !== null) return subscription;
  try {
    return await getStripe().subscriptions.retrieve(subscription.id, { expand: ['discounts'] });
  } catch {
    return null;
  }
}

// When a member switches plan/cadence in the customer portal, Stripe changes the
// price but LEAVES any existing coupon on the subscription. Our founding/promo
// coupons are cadence-specific, so the old coupon is wrong for the new line item
// on a monthly<->annual switch: e.g. the monthly promo ($20 off, repeating for 6
// months) keeps discounting an ANNUAL invoice instead of the annual promo ($49
// off, once). Reconcile the subscription's discounts to what's correct for the
// NEW (tier, cadence).
//
// Reconciliation, not just carry-forward — this is the crux of the fix:
//   1. Resolve the correct cadence-specific coupon for the NEW price (may be
//      null — window closed, or that coupon isn't configured).
//   2. Strip any coupon we manage (getManagedCadenceCouponIds: promo + founding
//      intro, every tier/cadence) that ISN'T the correct one. This is what stops
//      a stale monthly coupon from riding along on an annual invoice EVEN WHEN
//      there's no replacement to grant — the previous version returned early in
//      that case and left the wrong coupon applied.
//   3. Ensure the correct coupon (if any) is present.
// Coupons we don't manage (founding lifetime — not cadence-specific — plus
// win-back / referral one-shots) are preserved untouched.
//
// Precedence mirrors checkout's resolveDiscount, derived from the account's
// persistent entitlements (there's no request context here):
//   • Founding member: founding-managed rate, and an EXCLUSIVE branch — never
//     fall through to the public promo. Once the 25%-forever lifetime coupon is
//     applied (~month 12) it persists on its own, so leave the subscription's
//     discounts entirely untouched. Before that, the correct coupon is the
//     founding intro for the NEW (tier, cadence).
//   • Campaign member (the business card): also exclusive. Their campaign
//     coupon stays as it is and the public promo is never added on top of it.
//   • Everyone else: the correct coupon is the ACTIVE public promo for the NEW
//     (tier, cadence), or null once the window has closed (in which case the
//     stale coupon is stripped and the member renews at rack rate).
//
// Fires only on an actual switch — a prior synced price that differs from the
// new one — of an active/trialing sub. It never fires on initial signup or
// resubscribe (null oldPriceId), where checkout already applied the correct
// discount. No-ops when there's nothing stale to strip and the correct coupon is
// already present, so webhook redeliveries and the follow-up
// customer.subscription.updated our own update triggers can't reset a repeating
// coupon's clock or loop. Runs BEFORE maybeApplyFoundingLifetime so a lifetime
// coupon coming due in the same sync takes final precedence.
async function maybeReconcileDiscountOnPlanSwitch(
  subscription: Stripe.Subscription,
  user: UserRow,
  oldPriceId: string | null,
  newPriceId: string | null,
): Promise<void> {
  if (!ACTIVE_STATUSES.has(subscription.status)) return;
  // Require a prior synced price: a null oldPriceId is the first sync of a new or
  // resubscribed subscription, where checkout already set the discount.
  if (!oldPriceId || !newPriceId || oldPriceId === newPriceId) return; // only real switches
  const newSku = priceIdToSku(newPriceId);
  if (!newSku) return;

  const live = await withExpandedDiscounts(subscription);
  const attached = live ? readAttachedDiscounts(live) : null;
  if (!live || !attached) {
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Reconcile discount on sub ${subscription.id} after switch skipped: could not read its current discounts. Left unchanged; a later event retries.`,
    });
    return;
  }
  // Another plan change landed after this event; the event for it reconciles.
  if (live.items?.data?.[0]?.price?.id !== newPriceId) return;

  // Which coupons are correct for the NEW plan and which of ours are stale —
  // shared with the in-app trial upgrade (core/switchDiscounts.ts), which has to
  // apply the same answer on the very update that charges the first invoice.
  const plan = planSwitchDiscounts({
    currentCouponIds: attachedCouponIds(attached),
    newSku,
    foundingMemberStartedAt: user.founding_member_started_at,
    foundingLifetimeAppliedAt: user.founding_lifetime_applied_at,
  });
  // A founding member whose lifetime coupon is on: it isn't cadence-specific
  // and validly persists across any switch, so the discounts are left alone.
  if (!plan) return;
  // Nothing to do: nothing stale to strip and every correct coupon already present.
  if (!plan.changed) return;
  const { keep, stale, managed } = plan;
  const correctSet = new Set(plan.correct);
  const param = discountsParam(keep, attached);

  try {
    await getStripe().subscriptions.update(subscription.id, { discounts: param });
    logAudit({
      type: 'billing_discount_reconciled_on_switch',
      userId: user.id,
      email: user.email,
      message:
        `Reconciled discounts on sub ${subscription.id} after switch to ${newSku.tier}/${newSku.cadence} ` +
        `(price ${newPriceId}): stripped [${stale.join(', ') || 'none'}], applied [${[...correctSet].join(', ') || 'none'}], ` +
        `now [${describeDiscountsParam(param, attached)}]`,
    });
    // The SUBSCRIPTION now carries the right coupons. When the switch took
    // effect at a period boundary, that is one invoice too late — see below.
    await reconcileDiscountOnOpenInvoice(live, user, keep, managed, attached);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'reconcile discount failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Reconcile discount on sub ${subscription.id} after switch failed: ${message}`,
    });
    // Swallow — the tier sync already succeeded; a later sub event can retry.
  }
}

// Apply the reconciled coupon set to the invoice the switch landed on.
//
// `subscriptions.update({discounts})` binds the NEXT cycle. That is fine for a
// switch made mid-trial that keeps the trial (a portal switch, or the in-app
// trial-to-trial upgrade), so its coupon is in place long before the trial-end
// invoice is drawn. (The in-app upgrade that ENDS the trial onto a paid plan
// sets the reconciled discounts on that same update, so its first invoice is
// already right and this finds nothing to fix.) It is NOT fine for a switch
// that takes effect at the period boundary itself:
//
//   • The billing portal schedules every downgrade at period end
//     (schedule_at_period_end, conditions decreasing_item_amount /
//     shortening_interval — see scripts/setup-billing-portal.mts), and for a
//     trialing member period end IS trial end.
//   • Stripe flips the subscription to `active` when the post-trial invoice is
//     CREATED, about an hour before it attempts the charge. syncSubscriptionToUser
//     already depends on that fact for the conversion event.
//
// So this handler runs with the first invoice at the new price ALREADY drawn,
// carrying whatever discounts existed a moment earlier. Reconciling the
// subscription alone leaves the member charged the wrong amount for one cycle:
// too much when the incoming plan's promo never lands, too little when the
// outgoing plan's promo rides along. This is the ordinary path for a trial
// downgrade, not a rare race.
//
// Stripe holds that invoice in `draft` for roughly an hour, which is the window
// in which the amount can still be changed. Past it the money has moved and the
// correction is a credit note, so that case is recorded as an audit row support
// can find instead of being silently dropped.
async function reconcileDiscountOnOpenInvoice(
  subscription: Stripe.Subscription,
  user: UserRow,
  keep: string[],
  managed: string[],
  attached: readonly AttachedDiscount[],
): Promise<void> {
  // A switch applied while still `trialing` lands before the boundary invoice
  // exists — nothing drawn yet, so nothing to correct.
  if (subscription.status !== 'active') return;

  // Its own try/catch, not the caller's: the subscription update has already
  // succeeded and written its audit row by this point, so letting a failure here
  // land in that catch would file an "after switch failed" error directly under a
  // "reconciled" success and leave support unable to tell which half went wrong.
  try {
    const stripe = getStripe();
    const list = await stripe.invoices.list({
      subscription: subscription.id,
      limit: 1,
      expand: ['data.discounts'],
    });
    const invoice = list.data[0];
    if (!invoice?.id) return;

    // Only the invoice this switch actually raced. `limit: 1` is the newest
    // invoice, which at a period boundary is the one drawn seconds ago — but for
    // a MID-CYCLE switch (a paid member upgrading with proration) it is the
    // previous cycle's invoice, long finalized and correctly priced for the plan
    // in force when it was drawn. Without this guard that invoice matches the
    // newly-intended coupons badly and gets filed as needing a credit it does
    // not need. Two hours is far wider than the seconds this path really takes,
    // and still excludes every prior cycle.
    const drawnAgoSec = Math.floor(Date.now() / 1000) - invoice.created;
    if (drawnAgoSec > 2 * 60 * 60) return;

    const decision = decideLateDiscountFix({
      invoiceStatus: invoice.status,
      invoiceCouponIds: readInvoiceCouponIds(invoice),
      intendedCouponIds: keep,
      managedCouponIds: managed,
    });
    if (decision.action === 'none') return;

    const amount = `${(invoice.total / 100).toFixed(2)} ${(invoice.currency || '').toUpperCase()}`.trim();
    const delta =
      `missing [${decision.missing.join(', ') || 'none'}], stale [${decision.stale.join(', ') || 'none'}]`;

    if (decision.action === 'too_late') {
      logAudit({
        type: 'billing_discount_reconcile_too_late',
        userId: user.id,
        email: user.email,
        message:
          `Invoice ${invoice.id} on sub ${subscription.id} was already ${invoice.status} when the plan ` +
          `switch reconciled (${decision.reason}): ${delta}. Charged ${amount}. Needs a manual credit — ` +
          `list the cohort with scripts/scan-late-discount-reconcile.mts.`,
      });
      return;
    }

    await stripe.invoices.update(invoice.id, { discounts: discountsParam(keep, attached) });
    logAudit({
      type: 'billing_discount_applied_to_open_invoice',
      userId: user.id,
      email: user.email,
      message:
        `Rewrote draft invoice ${invoice.id} on sub ${subscription.id} to the reconciled discount set ` +
        `[${keep.join(', ') || 'none'}] (was ${amount} before the rewrite): ${delta}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'open-invoice discount fix failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message:
        `Applying the reconciled discount set to the open invoice on sub ${subscription.id} failed: ` +
        `${message}. The subscription itself reconciled; the current invoice may be mispriced.`,
    });
  }
}

// Stack a SECOND coupon — the standard referee referral bonus — onto the
// subscription, on top of the promo coupon Checkout already attached. Stripe
// Checkout Sessions accept only one discount, so a referred user who also
// qualifies for the public promo has the promo on the session and the referee
// coupon carried in subscription.metadata.stack_coupon (set by the checkout
// route); this applies it.
//
// Two windows, depending on how the subscription started:
//
//   • A TRIAL (the trial plan, Basic monthly): gated on `trialing`, because the
//     discount set must be finalized BEFORE the first invoice. A referee coupon
//     is duration:once, so adding it after the first (trial-end) invoice would
//     discount a later cycle instead. Idempotent: a no-op once the coupon is
//     already present, so redeliveries and the self-triggered
//     subscription.updated from our own update don't loop.
//
//   • PAID UP FRONT (every other plan, since the trial was narrowed to one
//     plan): there is no pre-invoice window at all — the first invoice was
//     charged at checkout, with the promo. Dropping the bonus would silently
//     break the "a friend referred you" promise, so it is stacked as soon as the
//     subscription is `active` and lands on the NEXT invoice instead (the
//     second month free rather than the first).
//
// Either way the discounts already on the subscription (the promo) are written
// back by their existing discount ids, so they survive with their end dates,
// and the same update clears `stack_coupon` from the metadata — the latch that
// makes this run exactly once. (Presence alone cannot be the latch: a
// once-coupon disappears after it applies.)
//
// Best-effort: a failure never unwinds the tier sync.
async function maybeStackReferralCoupon(
  subscription: Stripe.Subscription,
  user: UserRow,
): Promise<void> {
  const stackCoupon = (subscription.metadata ?? {})['stack_coupon'];
  if (!stackCoupon) return;
  const neverTrialed = subscription.trial_end == null;
  const paidUpFrontWindow = neverTrialed && subscription.status === 'active';
  if (subscription.status !== 'trialing' && !paidUpFrontWindow) return;

  // Only stack if the coupon still matches the sub's CURRENT cadence. If the
  // member switched plans mid-trial, the reconciler swaps the referee coupon to
  // the correct cadence; re-adding the original (e.g. a 100%-off-monthly coupon
  // onto an annual line) would reintroduce the free-year hole. This also stops
  // us fighting the reconciler on the self-triggered subscription.updated.
  const priceId = subscription.items?.data?.[0]?.price?.id ?? null;
  const sku = priceId ? priceIdToSku(priceId) : null;
  const cadenceCorrectReferee = sku ? getRefereeCouponId(sku.cadence) : null;
  if (!cadenceCorrectReferee || stackCoupon !== cadenceCorrectReferee) return;

  const live = await withExpandedDiscounts(subscription);
  const attached = live ? readAttachedDiscounts(live) : null;
  if (!live || !attached) {
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Stack referee coupon ${stackCoupon} onto sub ${subscription.id} skipped: could not read its current discounts. A later event retries.`,
    });
    return;
  }
  // A concurrent delivery already applied it and cleared the latch.
  if ((live.metadata ?? {})['stack_coupon'] !== stackCoupon) return;
  const current = attachedCouponIds(attached);
  const alreadyOn = current.includes(stackCoupon);

  try {
    await getStripe().subscriptions.update(subscription.id, {
      ...(alreadyOn ? {} : { discounts: discountsParam([...current, stackCoupon], attached) }),
      // Clear the latch in the same write (an empty string deletes a metadata
      // key) so the bonus is applied exactly once.
      metadata: { stack_coupon: '' },
    });
    logAudit({
      type: 'referral_coupon_stacked',
      userId: user.id,
      email: user.email,
      message: paidUpFrontWindow
        ? `Stacked referee coupon ${stackCoupon} onto paid-up-front sub ${subscription.id} on top of [${current.join(', ') || 'none'}]; applies to the next invoice`
        : `Stacked referee coupon ${stackCoupon} onto sub ${subscription.id} on top of [${current.join(', ') || 'none'}]`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'stack referral coupon failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Stack referee coupon ${stackCoupon} onto sub ${subscription.id} failed: ${message}`,
    });
    // Swallow — tier sync already succeeded; a later trialing sub event retries.
  }
}

// Wire the card the customer set up at checkout as the EXPLICIT default payment
// method on both the subscription and the customer's invoice settings. Stripe's
// trial-end charge (and every renewal) consults subscription.default_payment_method,
// then customer.invoice_settings.default_payment_method, then falls back to "any
// PM on the customer" — leaving the first two empty is the "neither default set"
// gap (see scripts/diagnose-user.mts) where the auto-charge relied on Stripe
// guessing a method at invoice time. `pmId` is the payment method a succeeded
// SetupIntent authorized (supplied by the checkout.session.completed /
// setup_intent.succeeded handlers). Only fills a slot that is currently EMPTY, so
// it never overrides a default the member later chose in the portal, and it's
// idempotent across redeliveries and the self-triggered subscription.updated our
// own update emits. Best-effort: a failure is logged and never unwinds the sync.
async function maybeWireDefaultPaymentMethod(
  subscription: Stripe.Subscription,
  pmId: string | null,
  user: UserRow,
): Promise<void> {
  if (!pmId) return;
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  try {
    const subDefault =
      typeof subscription.default_payment_method === 'string'
        ? subscription.default_payment_method
        : subscription.default_payment_method?.id ?? null;
    let wroteSub = false;
    if (!subDefault) {
      await getStripe().subscriptions.update(subscription.id, { default_payment_method: pmId });
      wroteSub = true;
    }

    let wroteCustomer = false;
    const customer = await getStripe().customers.retrieve(customerId);
    if (!('deleted' in customer && customer.deleted)) {
      const cid = (customer as Stripe.Customer).invoice_settings?.default_payment_method;
      const custDefault = typeof cid === 'string' ? cid : cid?.id ?? null;
      if (!custDefault) {
        await getStripe().customers.update(customerId, {
          invoice_settings: { default_payment_method: pmId },
        });
        wroteCustomer = true;
      }
    }

    if (wroteSub || wroteCustomer) {
      logAudit({
        type: 'billing_default_pm_wired',
        userId: user.id,
        email: user.email,
        message: `Wired default PM ${pmId} on sub ${subscription.id}${wroteSub ? ' [subscription]' : ''}${wroteCustomer ? ' [customer]' : ''}`,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'wire default PM failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user.id,
      email: user.email,
      message: `Wire default PM ${pmId} on sub ${subscription.id} failed: ${message}`,
    });
    // Swallow — tier sync already succeeded; a later sub/setup event can retry.
  }
}

// Renew on the method that just paid. When a member rescues a failed invoice on
// Stripe's invoice page (where our /pay link sends them) with a NEW method,
// Stripe saves it as the CUSTOMER default but leaves the subscription pinned to
// the method that failed, so next month bills the failed method again. This
// pins the subscription to the method that paid, so the renewal goes to the
// money that worked. The same rule the orphan recovery already follows when it
// rebuilds a subscription (see resolveInvoicePaymentMethodId). When to act is
// core/paymentMethodDrift decideRepointOnPayment, unit-tested; this only reads
// Stripe and applies it. Our own subscriptions.update emits a
// customer.subscription.updated, whose sync is idempotent.
//
// Best-effort: the invoice is already paid and recorded, so a failure here is
// logged and never unwinds anything. scripts/scan-payment-method-drift finds any
// subscription this missed.
async function maybeRenewOnMethodThatPaid(
  invoice: Stripe.Invoice,
  user: { id: string; email: string } | null,
): Promise<void> {
  const subscriptionId = readInvoiceSubscriptionId(invoice);
  if (!subscriptionId || !(invoice.amount_paid > 0)) return;
  try {
    const stripe = getStripe();
    const paidWith = await resolveInvoicePaymentMethodId(stripe, invoice);
    if (!paidWith) return;

    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const pinned =
      typeof subscription.default_payment_method === 'string'
        ? subscription.default_payment_method
        : subscription.default_payment_method?.id ?? null;
    // The common case, a renewal charged to the pin: nothing to read further.
    if (pinned === paidWith) return;

    const customerId =
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
    const method = await stripe.paymentMethods.retrieve(paidWith);
    const owner = typeof method.customer === 'string' ? method.customer : method.customer?.id ?? null;

    // Stripe only falls back to the customer default when there is no pin, so
    // that is the only time it needs reading.
    let customerDefault: string | null = null;
    if (!pinned) {
      const customer = await stripe.customers.retrieve(customerId);
      if (!('deleted' in customer && customer.deleted)) {
        const cid = (customer as Stripe.Customer).invoice_settings?.default_payment_method;
        customerDefault = typeof cid === 'string' ? cid : cid?.id ?? null;
      }
    }

    const decision = decideRepointOnPayment({
      amountPaid: invoice.amount_paid,
      subscriptionStatus: subscription.status,
      customerId,
      pinnedPaymentMethodId: pinned,
      customerDefaultPaymentMethodId: customerDefault,
      paidWithPaymentMethodId: paidWith,
      paidWithOwnerCustomerId: owner,
    });
    if (!decision.repoint) return;

    await stripe.subscriptions.update(subscriptionId, { default_payment_method: paidWith });
    logAudit({
      type: 'billing_default_pm_repointed',
      userId: user?.id,
      email: user?.email,
      message: `Sub ${subscriptionId} now renews on ${paidWith} (${method.type}${method.card?.last4 ? ` ····${method.card.last4}` : ''}), which paid invoice ${invoice.id}; was ${pinned ?? 'no pin'}. ${decision.reason}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'renew-on-method-that-paid failed';
    logAudit({
      type: 'stripe_webhook_error',
      userId: user?.id,
      email: user?.email,
      message: `Re-point sub ${subscriptionId} to the method that paid invoice ${invoice.id} failed: ${message}`,
    });
    // Swallow — the payment is recorded; the drift scan will surface this one.
  }
}

async function syncSubscriptionToUser(
  subscription: Stripe.Subscription,
  opts: { setupPaymentMethodId?: string | null } = {},
) {
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  const user = findUserByCustomerId(customerId);
  if (!user) {
    logAudit({
      type: 'stripe_webhook_orphan',
      message: `No local user for stripe customer ${customerId} (sub ${subscription.id})`,
    });
    return;
  }

  // A subscription whose first payment never went through (see
  // isUnstartedSubscriptionStatus) never displaces another subscription on the
  // row. Checkout retires a stuck one before opening a fresh attempt, and the
  // retired one's own events can land after the new subscription's (Stripe
  // retrying an event that failed during a deploy restart). The ordering guard
  // compares events per subscription, so without this a late event would put
  // the dead subscription back on a paying member's row and drop them to public.
  if (isUnstartedSubscriptionStatus(subscription.status)) {
    // The same subscription, already past its first payment on the row: an
    // incomplete snapshot of it is older news (see isStaleIncompleteSnapshot).
    if (
      isStaleIncompleteSnapshot({
        snapshotStatus: subscription.status,
        snapshotSubscriptionId: subscription.id,
        rowSubscriptionId: user.stripe_subscription_id,
        rowStatus: user.subscription_status,
      })
    ) {
      logAudit({
        type: 'stripe_subscription_stale_incomplete_skipped',
        userId: user.id,
        email: user.email,
        message: `Skipped an incomplete snapshot of ${subscription.id}; the row already has it ${user.subscription_status}, and Stripe never moves a subscription back to incomplete`,
      });
      return;
    }
    if (user.stripe_subscription_id && user.stripe_subscription_id !== subscription.id) {
      logAudit({
        type: 'stripe_subscription_unstarted_superseded',
        userId: user.id,
        email: user.email,
        message: `Subscription ${subscription.id} status=${subscription.status} never started; the member is on ${user.stripe_subscription_id}, which was left untouched`,
      });
      return;
    }
    // Stripe gave up on the first payment after 23 hours. Take the subscription
    // off the row so the member is no longer treated as subscribed.
    if (subscription.status === 'incomplete_expired') {
      releaseUnstartedSubscription({
        userId: user.id,
        subscriptionId: subscription.id,
        status: subscription.status,
        nowIso: nowIso(),
      });
      logAudit({
        type: 'stripe_subscription_unstarted_released',
        userId: user.id,
        email: user.email,
        message: `Subscription ${subscription.id} expired before its first payment; released so the member can check out again`,
      });
      return;
    }
  }

  // Last-synced status, read before the UPDATE below overwrites it. Used to
  // emit funnel events only on the actual transition (so trial_started and
  // subscription_paid each fire once, not on every poll/redelivery).
  const previousStatus = user.subscription_status;
  const previousTier = normalizeTier(user.tier);
  const previousCancelAtPeriodEnd = user.cancel_at_period_end ? 1 : 0;
  const nextCancelAtPeriodEnd = subscription.cancel_at_period_end ? 1 : 0;

  const item = subscription.items.data[0];
  const priceId = item?.price.id ?? null;
  const mappedTier = priceId ? priceIdToTier(priceId) : null;
  const isActive = ACTIVE_STATUSES.has(subscription.status);

  // Payment-setup gate — the trial-access correctness fix. A $0-due trial is
  // created `trialing` with a pending SetupIntent that authorizes the card for
  // the future off-session (post-trial) charge. Until that SetupIntent is
  // `succeeded` the card is not confirmed usable, so we must NOT grant the trial
  // tier on `trialing` alone — an abandoned-3DS or failed-at-setup card would
  // otherwise get premium on an unusable payment method. Only trials carry a
  // pending SetupIntent; an `active` sub has already been charged, so it is
  // always ready. classifyPaymentSetup reads the (possibly unexpanded) field;
  // when it's a bare id we resolve it against Stripe and treat any lookup failure
  // as not-ready, so access is never granted on an unknown — a later
  // setup_intent.succeeded (or the checkout.session.completed retrieve, which
  // expands pending_setup_intent) re-syncs and grants once setup is confirmed.
  //
  // A trial that started without a card is not gated (paymentSetupGateApplies
  // explains why): it already grants access with no card, so a pending
  // SetupIntent that appears once a card is added must not take access away.
  let setupReady = true;
  const startedNoCard = startedWithoutCard(
    (subscription.metadata ?? {}) as Record<string, string | undefined>,
  );
  if (
    paymentSetupGateApplies({ status: subscription.status, startedWithoutCard: startedNoCard })
  ) {
    const readiness = classifyPaymentSetup(subscription);
    if (readiness === 'unresolved-id') {
      const psiId = subscription.pending_setup_intent as string;
      try {
        const si = await getStripe().setupIntents.retrieve(psiId);
        setupReady = si.status === 'succeeded';
      } catch {
        setupReady = false;
      }
    } else {
      setupReady = readiness === 'ready';
    }
  } else if (subscription.status === 'trialing' && classifyPaymentSetup(subscription) !== 'ready') {
    // Only a no-card trial reaches here. Say so, so `make diagnose-user` shows
    // why a trial with a pending SetupIntent still has access.
    logAudit({
      type: 'billing_trial_setup_gate_skipped_no_card',
      userId: user.id,
      email: user.email,
      message: `No-card trial sub ${subscription.id} carries a pending_setup_intent; access kept without checking it (a no-card trial is not gated on card setup)`,
    });
  }

  // Bounded payment-recovery grace. When an ESTABLISHED (previously `active`)
  // subscription's renewal charge fails, Stripe moves it to `past_due`. Instead
  // of revoking access on that first failure, keep the member on their paid tier
  // for a short, configurable window while Smart Retries work the card — this is
  // the involuntary-churn fix. `payment_grace_started_at` anchors the window;
  // decidePaymentGrace opens it on the first past_due sync of a previously-active
  // sub, enforces the bound on subsequent past_due syncs, and closes it the
  // moment the sub leaves past_due. When trial grace is enabled
  // (getTrialGraceEnabled), a trial-conversion failure also opens a window with
  // the same bounded length, so a recoverable first-charge decline doesn't drop
  // the member the instant the trial ends; with it disabled, trials downgrade
  // immediately as before. Which failure it IS comes from trial_end, not from
  // previousStatus — see the trialConversion argument below.
  // Decision logic is unit-tested in tests/paymentGrace.test.ts.
  const graceDays = getPaymentGraceDays();
  const { graceStartedAt, graceReason, inGrace } = decidePaymentGrace({
    status: subscription.status,
    previousStatus,
    graceStartedAt: user.payment_grace_started_at,
    graceReason:
      user.payment_grace_reason === 'renewal' || user.payment_grace_reason === 'trial'
        ? user.payment_grace_reason
        : null,
    graceDays,
    nowMs: Date.now(),
    trialGrace: getTrialGraceEnabled(),
    // Order-independent trial-conversion signal. previousStatus can't carry this
    // on its own: at trial end Stripe moves the sub to `active` when the cycle
    // invoice is created and only to `past_due` once that invoice finalizes and
    // the charge is declined, so the trial-end `active` sync has already
    // overwritten `trialing` by the time the failure arrives. Reading trial_end
    // (pinned to when the trial actually ended) instead is what keeps a genuine
    // first-charge failure out of the renewal cohort — and what makes admin
    // monitoring's Trial Grace bucket non-zero.
    trialConversion: isWithinTrialConversionWindow(
      typeof subscription.trial_end === 'number' ? subscription.trial_end : null,
      Date.now(),
    ),
    // A trial we withheld access from (its setup never succeeded, so the
    // previous synced tier stayed `public`) must not be handed the recovery
    // window when its first charge fails — that would grant premium to exactly
    // the unvalidated-card cohort. previousTier is the pre-UPDATE snapshot.
    previousTierGranted: previousTier !== 'public',
  });

  // Pause-instead-of-cancel: a paused subscription (pause_collection set — e.g.
  // via the retention flow) keeps its Stripe sub alive but grants NO access while
  // paused, and is NOT churn (its id is retained and subscription_lapsed stays 0),
  // so it auto-resumes cleanly. Derived pure in core/subscriptionPause. Stripe
  // leaves the status `active` during a pause, so without this gate a paused sub
  // would keep full access for free.
  const { paused: isPaused, resumesAtIso: pausedUntilIso } = derivePauseState(
    subscription.pause_collection
      ? {
          behavior: subscription.pause_collection.behavior ?? null,
          resumesAt: subscription.pause_collection.resumes_at ?? null,
        }
      : null,
  );

  // `trialing` grants the tier only once the payment setup is confirmed ready
  // (the setupReady gate above); `active` always grants (setupReady defaults
  // true and is untouched for non-trials); a bounded grace window keeps an
  // established payer through a recoverable renewal decline; a paused sub grants
  // nothing regardless.
  const grantsTier = ((isActive && setupReady) || inGrace) && !isPaused;
  const nextTier: TierId = grantsTier && mappedTier ? mappedTier : 'public';

  const periodEndUnix = getCurrentPeriodEndUnix(subscription);
  const periodEndIso = periodEndUnix ? new Date(periodEndUnix * 1000).toISOString() : null;

  // Founding redemption is signaled by subscription.metadata.founding='1',
  // set at checkout time. First sync after redemption stamps the column;
  // COALESCE keeps the original timestamp on subsequent syncs.
  const subMetadata = (subscription.metadata ?? {}) as Record<string, string | undefined>;
  const stampFoundingStart =
    subMetadata.founding === '1' && !user.founding_member_started_at;
  const newlyStampedAt = stampFoundingStart ? nowIso() : null;

  // The trial without a card (core/noCardTrial.ts). Checkout stamps the
  // subscription's metadata; this copies it onto the row so the account page,
  // the dashboard banner and the trial-end reminder can tell, without a Stripe
  // call, that the member still has to add a card to keep the plan. A card
  // added during that trial arrives here from setup_intent.succeeded with its
  // payment method (maybeWireDefaultPaymentMethod below makes it the default,
  // so the trial converts); stamp when, once.
  const noCardTrialSubId = startedWithoutCard(subMetadata) ? subscription.id : null;
  const noCardCardAddedAt =
    noCardTrialSubId &&
    opts.setupPaymentMethodId &&
    subscription.status === 'trialing' &&
    !user.no_card_trial_card_added_at
      ? nowIso()
      : null;

  getDb()
    .prepare(
      `UPDATE users SET
         tier = ?,
         stripe_subscription_id = ?,
         stripe_price_id = ?,
         subscription_status = ?,
         current_period_end = ?,
         cancel_at_period_end = ?,
         payment_grace_started_at = ?,
         payment_grace_reason = ?,
         paused_until = ?,
         founding_member_started_at = COALESCE(founding_member_started_at, ?),
         no_card_trial_subscription_id = COALESCE(no_card_trial_subscription_id, ?),
         no_card_trial_card_added_at = COALESCE(no_card_trial_card_added_at, ?),
         updated_at = ?
       WHERE id = ?`,
    )
    .run(
      nextTier,
      subscription.id,
      priceId,
      subscription.status,
      periodEndIso,
      subscription.cancel_at_period_end ? 1 : 0,
      graceStartedAt,
      graceReason,
      pausedUntilIso,
      newlyStampedAt,
      noCardTrialSubId,
      noCardCardAddedAt,
      nowIso(),
      user.id,
    );

  if (noCardCardAddedAt) {
    logAudit({
      type: 'no_card_trial_card_added',
      userId: user.id,
      email: user.email,
      message: `Card ${opts.setupPaymentMethodId} added to no-card trial sub ${subscription.id}`,
    });
  }

  if (stampFoundingStart) {
    user.founding_member_started_at = newlyStampedAt;
    logAudit({
      type: 'stripe_founding_redeemed',
      userId: user.id,
      email: user.email,
      message: `Founding redemption recorded for sub ${subscription.id}`,
    });
  }

  logAudit({
    type: 'stripe_subscription_sync',
    userId: user.id,
    email: user.email,
    message: `Subscription ${subscription.id} status=${subscription.status} tier=${nextTier} cancelAtPeriodEnd=${subscription.cancel_at_period_end}`,
  });

  // Pause transition observability: compares the pre-UPDATE snapshot to the
  // derived state so a pause / resume is auditable (and distinguishable from a
  // real cancellation, which it is NOT).
  const wasPaused = user.paused_until != null;
  if (isPaused && !wasPaused) {
    logAudit({
      type: 'billing_subscription_paused',
      userId: user.id,
      email: user.email,
      message: `Subscription ${subscription.id} paused${pausedUntilIso ? ` until ${pausedUntilIso}` : ' (indefinite)'}; access held to public`,
    });
  } else if (!isPaused && wasPaused) {
    logAudit({
      type: 'billing_subscription_resumed',
      userId: user.id,
      email: user.email,
      message: `Subscription ${subscription.id} resumed from pause; access restored to tier=${nextTier}`,
    });
  }

  // Observability for the payment-setup gate: a trial held at `public` because
  // its SetupIntent hasn't succeeded yet. Distinguishes "withheld pending setup"
  // from a normal grant so the trial-access fix is auditable (and so a spike in
  // these — e.g. widespread 3DS abandonment — is visible in webhook-health).
  if (subscription.status === 'trialing' && !setupReady) {
    logAudit({
      type: 'billing_trial_setup_pending',
      userId: user.id,
      email: user.email,
      message: `Trial sub ${subscription.id} access withheld: payment setup not yet succeeded → tier=${nextTier}`,
    });
  }

  // Observability for the grace window: distinguishes "held through a recoverable
  // decline" from "downgraded" so the involuntary-churn saves are auditable.
  //
  // Both branches name WHICH failure they are describing, because the two are
  // read side by side in `make diagnose-user` and the reason is the first thing
  // you need. Hardcoding "Renewal" here predated trial grace and mislabeled every
  // trial-conversion hold as a renewal — including in the audit trail of a member
  // whose users.payment_grace_reason plainly read 'trial'.
  if (subscription.status === 'past_due') {
    const failureLabel = graceReason === 'trial' ? 'Trial-conversion' : 'Renewal';
    logAudit({
      type: inGrace ? 'billing_payment_grace_active' : 'billing_payment_grace_ended',
      userId: user.id,
      email: user.email,
      message: inGrace
        ? `${failureLabel} past_due on sub ${subscription.id}; holding tier=${nextTier} through grace (reason=${graceReason}, opened ${graceStartedAt}, ${graceDays}d window)`
        : `past_due on sub ${subscription.id}; ${graceDays > 0 ? 'no grace window (ineligible failure — withheld-card trial, or trial grace off — or window elapsed)' : 'grace disabled'} → tier=${nextTier}`,
    });
  }

  // If this sync dropped the member out of Pro (e.g. downgrade to Basic, or a
  // lapse to public), deprovision their personal API keys at the backend.
  await maybeRevokeApiKeysOnTierDrop(user, previousTier, nextTier);

  // Funnel analytics (server-side conversion truth). Keyed to transitions off
  // the previous status so each event fires exactly once. Best-effort.
  const founding = subMetadata.founding === '1';
  if (previousStatus !== 'trialing' && subscription.status === 'trialing') {
    const trialEndIso =
      typeof subscription.trial_end === 'number'
        ? new Date(subscription.trial_end * 1000).toISOString()
        : null;
    await captureServer(user.id, TelemetryEvent.TrialStarted, {
      tier: nextTier,
      founding,
      trial_end: trialEndIso,
      // Split trial starts by whether a card was asked for (core/noCardTrial.ts).
      no_card: noCardTrialSubId !== null,
    });
    // Report the trial start to X via the Conversions API (server-side truth,
    // survives ad-blockers). Keyed to the subscription id for dedup.
    await captureTwitterConversion({
      eventId: TwitterEvent.trialStart,
      conversionId: subscription.id,
      email: user.email,
    });
    // Re-arm the trial nudges (both the day-~2 value nudge and the ~48h
    // reminder) for this new trial window. Without this, a user who cancels
    // mid-trial and resubscribes never gets them because the latches stay set
    // from their first trial.
    getDb()
      .prepare(
        'UPDATE users SET trial_reminder_email_sent_at = NULL, trial_midpoint_email_sent_at = NULL, updated_at = ? WHERE id = ?',
      )
      .run(nowIso(), user.id);
  }
  // NOTE: the paid-conversion funnel event and the ad-platform purchase
  // conversion deliberately do NOT fire on this transition. Stripe moves a
  // subscription to `active` when the post-trial invoice is CREATED, an hour or
  // so before it attempts the charge, so firing here reports every trial whose
  // card then declines as a purchase. They fire from maybeStampFirstPayment on
  // invoice.paid instead, keyed to the subscription id exactly as before so the
  // ad platform's own dedup is unaffected.

  // Reconcile the member's founding/promo rate across a plan or cadence switch
  // (portal monthly<->annual or tier change): swap in the cadence-correct coupon
  // and strip any stale one Stripe carried over. Runs before the lifetime step so
  // a lifetime coupon coming due in the same sync wins. `user.stripe_price_id` is
  // the pre-UPDATE snapshot (old price); `priceId` is the new one.
  await maybeReconcileDiscountOnPlanSwitch(subscription, user, user.stripe_price_id, priceId);

  // Stack the referee referral bonus on top of the promo (metadata-driven,
  // trialing-only, idempotent). Runs after reconcile so both coupons are on the
  // sub before the first post-trial invoice.
  await maybeStackReferralCoupon(subscription, user);

  await maybeApplyFoundingLifetime(subscription.id, user);

  // Wire the collected card as the explicit default PM when a succeeded
  // SetupIntent handed us one (from checkout.session.completed or
  // setup_intent.succeeded). Fills only empty slots, so it closes the
  // "neither default set" gap without overriding a portal-chosen default.
  await maybeWireDefaultPaymentMethod(subscription, opts.setupPaymentMethodId ?? null, user);

  // Gate the welcome on the ACTUAL grant, not raw isActive: a `trialing` sub
  // whose setup isn't ready is withheld (grantsTier false), so it must not get a
  // welcome until setup succeeds and a re-sync grants it. maybeSendPaidWelcomeEmail
  // still guards on ACTIVE_STATUSES internally, so a past_due-in-grace grant
  // (grantsTier true, status past_due) no-ops there as before.
  if (grantsTier) {
    await maybeSendPaidWelcomeEmail(user, subscription, nextTier);
  }

  // Referral rewards must reflect a REAL paid conversion, not a trial start.
  // `trialing` counts as active for tier/access above, but a trial that never
  // converts must not reward the referrer or consume the subscriber's banked
  // credit — so gate referral processing on the paid `active` status only,
  // never on `trialing`. This fires on the trialing→active transition (and on
  // a no-trial signup that lands straight in `active`); the latches inside
  // core/referrals keep it idempotent across renewals and webhook redeliveries.
  if (subscription.status === 'active') {
    await maybeProcessReferral(user, subscription);
  }

  await maybeHandleCancelAckTransition(user, {
    previous: previousCancelAtPeriodEnd,
    next: nextCancelAtPeriodEnd,
    periodEndIso,
    subscriptionId: subscription.id,
    trialing: subscription.status === 'trialing',
    // The plan's billing period, so a yearly member's save offer is worded
    // about their renewal, not about access they already paid for. Null when
    // the price maps to no plan: the email keeps its general wording.
    cadence: priceId ? (priceIdToSku(priceId)?.cadence ?? null) : null,
    // Did they cancel after their trial expired but before Stripe finalized the
    // draft cycle invoice? Then a charge lands on them within the hour and the
    // acknowledgment has to say so — `user` is still the PRE-UPDATE row here,
    // which is what we want: the payment record as it stood when they canceled.
    conversionChargePending: conversionChargeInFlight(user, subscription),
    // Stripe attaches the portal cancellation survey (feedback + free-text
    // comment) here; captured into the audit message so the "why" is queryable.
    cancellationDetails: subscription.cancellation_details,
    // A cancel scheduled after the payment had already failed. The in-app flow
    // ends such a subscription on the spot instead (core/pastDueCancel.ts), so
    // this one came from outside the app; core/cancelAck.ts withholds the email,
    // which would promise access the grace cutoff has taken, and flags it.
    paymentFailed: isPaymentFailedStatus(subscription.status),
  });

  // Arm/fire the payment-recovered confirmation off the subscription's status:
  // past_due arms it, a return to active fires it. Runs last so the tier sync
  // (which already re-promoted the member on the recovery) is committed first.
  await maybeHandlePaymentRecovery(user, {
    newStatus: subscription.status,
    subscriptionId: subscription.id,
  });
}

// Is the trial-conversion charge on `subscription` still in flight as this
// member cancels? The cancellation acknowledgment has to disclose one up front
// (hasConversionChargeInFlight in core/trialDunning.ts).
//
// Per-SUBSCRIPTION, asked about the subscription being canceled. Reading the
// account-scoped first_payment_at here silently disarmed this for every
// returning member: they carry a non-null value in from an earlier
// subscription, so a reactivated member canceling inside the conversion hour
// was told "nothing changes yet on your end" and then charged.
//
// The pointer records an invoice that BOUGHT something, which is not quite the
// question. When a discount covers a trial's first invoice in full (the
// refer-a-friend first month free lands exactly there), that invoice settles at
// $0 and leaves the pointer alone (maybeStampFirstPayment), yet nothing is in
// flight, and "the payment ... will go through shortly" would be false. So when
// the pointer alone says in flight, the member's paid-invoice audit rows get the
// last word (hasPaidInvoiceAfterOpening). That is rare (active, within two days
// of the trial's end, nothing bought yet), so an ordinary sync never reads the
// audit table. If the read fails the answer stays "in flight": disclosing a
// charge that turns out to be $0 is the cheaper of the two mistakes.
function conversionChargeInFlight(user: UserRow, subscription: Stripe.Subscription): boolean {
  const inFlight = hasConversionChargeInFlight({
    status: subscription.status,
    trialEndUnix: typeof subscription.trial_end === 'number' ? subscription.trial_end : null,
    subscriptionPaidAtIso: subscriptionPaidAt({
      stripeSubscriptionId: subscription.id,
      lastPaidSubscriptionId: user.last_paid_subscription_id,
      lastPaidInvoiceAt: user.last_paid_invoice_at,
    }),
    nowMs: Date.now(),
  });
  if (!inFlight) return false;
  try {
    const rows = getDb()
      .prepare(`SELECT message FROM audit_events WHERE type = 'stripe_invoice_paid' AND user_id = ?`)
      .all(user.id) as Array<{ message: string }>;
    return !hasPaidInvoiceAfterOpening(
      subscription.id,
      rows.map((row) => row.message),
    );
  } catch {
    return true;
  }
}

// Fires the cancellation acknowledgment email on the 0→1 transition of
// cancel_at_period_end (the moment the customer clicks Cancel), and clears
// the send-latch on the reverse 1→0 (reactivation) so a future re-cancel
// can re-fire. Idempotent via CAS-claim on cancel_ack_email_sent_at, so
// webhook redeliveries can't double-send. Best-effort: failures never
// unwind the tier sync. The logic, and the latch's full lifecycle, live in
// core/cancelAck.ts.
async function maybeHandleCancelAckTransition(
  user: UserRow,
  transition: CancelAckTransition,
): Promise<void> {
  await handleCancelAckTransition(user, transition, {
    send: sendCancellationEmail,
    buildSaveUrl: (userId, offer) => buildSaveUrl(getAppUrl(), userId, offer),
    audit: logAudit,
    nowIso,
  });
}

// Fires the payment-recovered confirmation email — the bookend to the
// payment-failed nudge — on the past_due → active recovery. The
// payment_recovery_pending flag is the persistent memory of "a failure
// happened," which makes this robust to WHICH event carries the recovery
// (the auto-retry's invoice.paid-driven subscription.updated, or the member
// updating their card) and, crucially, means it never fires on an ordinary
// active → active renewal — only after a real dunning failure.
//
//   • Arm: entering `past_due` (the state the tier sync just used to drop the
//     member to 'public') sets the flag 0 → 1. The `= 0` guard makes it a
//     one-write transition, so repeated past_due syncs during Stripe's retry
//     window don't churn the row.
//   • Fire: the next sync that lands back on `active` CAS-claims the flag
//     1 → 0 and sends. The atomic claim guarantees exactly one send even if
//     concurrent/redelivered events race here.
//
// Best-effort like the other webhook emails: the flag is cleared before the
// send, so a Resend failure is logged (for manual recovery) rather than left
// to re-fire on a Stripe retry, and never 500s the webhook.
async function maybeHandlePaymentRecovery(
  user: UserRow,
  opts: { newStatus: Stripe.Subscription.Status; subscriptionId: string },
): Promise<void> {
  if (opts.newStatus === 'past_due') {
    getDb()
      .prepare(
        `UPDATE users SET payment_recovery_pending = 1, updated_at = ?
         WHERE id = ? AND payment_recovery_pending = 0`,
      )
      .run(nowIso(), user.id);
    return;
  }

  if (opts.newStatus === 'active') {
    const claim = getDb()
      .prepare(
        `UPDATE users SET payment_recovery_pending = 0, updated_at = ?
         WHERE id = ? AND payment_recovery_pending = 1`,
      )
      .run(nowIso(), user.id) as { changes: number | bigint };

    if (Number(claim.changes) === 0) return;

    try {
      await sendPaymentRecoveredEmail(user.email);
      logAudit({
        type: 'payment_recovered_email_sent',
        userId: user.id,
        email: user.email,
        message: `Sent payment-recovered email for sub ${opts.subscriptionId}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'payment-recovered email send failed';
      logAudit({
        type: 'payment_recovered_email_error',
        userId: user.id,
        email: user.email,
        message: `Payment-recovered email send failed for sub ${opts.subscriptionId}: ${message}`,
      });
      // Swallow — the flag is already cleared (a retry would no-op, not
      // re-send); the audit row records the miss. A transient Resend error
      // must not 500 the webhook and make Stripe retry the whole event.
    }
  }
}

// Referral side-effects, run once the subscription is active (first paid
// invoice). Two independent concerns:
//   1. If THIS user was referred, reward their referrer with a free month.
//   2. If THIS user is a referrer with banked free months, cash them into a
//      balance credit now that they have a priceable subscription.
// All latched inside core/referrals so webhook retries can't double-apply, and
// all best-effort: a failure here must never unwind the tier sync above.
async function maybeProcessReferral(user: UserRow, subscription: Stripe.Subscription): Promise<void> {
  try {
    // The referrer's month is for a referee who PAID. Stripe moves a trial to
    // `active` when it draws the conversion invoice, about an hour before the
    // charge, so rewarding on that transition paid out (a $59 balance credit)
    // for every referred trial whose card then declined, with nothing to undo
    // it: a self-referral farm on prepaid cards. Here it runs only once this
    // subscription has a paid invoice on record; otherwise invoice.paid runs
    // it when the charge clears (maybeRewardReferrerOnPaidInvoice). An invoice
    // a discount covered in full is not on that record (maybeStampFirstPayment),
    // so a referee whose trial ends into their own free month earns the
    // referrer nothing until their first real charge.
    const paid = subscriptionPaidAt({
      stripeSubscriptionId: subscription.id,
      lastPaidSubscriptionId: user.last_paid_subscription_id,
      lastPaidInvoiceAt: user.last_paid_invoice_at,
    });
    if (paid) await maybeRewardReferrer(user);

    if (user.referral_credit_months > 0) {
      const redeemed = await redeemBankedReferralCredit(user, subscription);
      if (redeemed) {
        logAudit({
          type: 'referral_credit_redeemed',
          userId: user.id,
          email: user.email,
          message: `Banked referral credit redeemed: ${redeemed.amount} ${redeemed.currency}`,
        });
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'referral processing error';
    logAudit({
      type: 'referral_processing_error',
      userId: user.id,
      email: user.email,
      message: `Referral processing for ${user.id} failed: ${message}`,
    });
  }
}

// invoice.paid: a real charge on a subscription just cleared, so a referred
// member has converted for money and their referrer earns the month. Latched
// in core/referrals (the referral row moves off 'pending' once), so renewals
// and redeliveries are no-ops. A $0 invoice (the trial opening, a 100%-off
// period) moved no money and earns nothing.
async function maybeRewardReferrerOnPaidInvoice(invoice: Stripe.Invoice): Promise<void> {
  try {
    if (!(invoice.amount_paid > 0)) return;
    if (!readInvoiceSubscriptionId(invoice)) return;
    const customerId =
      typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
    if (!customerId) return;
    const user = findUserByCustomerId(customerId);
    if (!user) return;
    await maybeRewardReferrer(user);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'referral processing error';
    logAudit({
      type: 'referral_processing_error',
      message: `Referral reward on paid invoice ${invoice.id} failed: ${message}`,
    });
  }
}

async function maybeRewardReferrer(user: UserRow): Promise<void> {
  if (!user.referred_by_code) return;
  const outcome = await rewardReferrerForConvertedReferee(user.id);
  if (outcome.kind === 'credited') {
    logAudit({
      type: 'referral_reward_credited',
      userId: user.id,
      email: user.email,
      message: `Referee ${user.id} converted; referrer credited ${outcome.amount} ${outcome.currency}`,
    });
  } else if (outcome.kind === 'banked') {
    logAudit({
      type: 'referral_reward_banked',
      userId: user.id,
      email: user.email,
      message: `Referee ${user.id} converted; referrer free month banked (no active sub)`,
    });
  } else if (outcome.kind === 'error') {
    logAudit({
      type: 'referral_reward_error',
      userId: user.id,
      email: user.email,
      message: `Crediting referrer for referee ${user.id} failed (banked as fallback): ${outcome.message}`,
    });
  }
}

// Called from syncSubscriptionToUser whenever a subscription has just been
// observed in an active+paid state. Three branches, all decided race-safely
// via atomic CAS UPDATEs — no pre-state snapshot is read, so concurrent
// customer.subscription.* events for the same signup flow can't influence
// the outcome:
//
//   1. First-time paid signup → CAS-claim paid_welcome_email_sent_at
//      (NULL → stamp). The single event that wins sends paid (or founding,
//      based on subscription.metadata.founding) and also clears
//      subscription_lapsed in the same UPDATE so a stale-but-still-set
//      lapse flag from before this column existed can't double-fire.
//   2. Welcome-back after a prior cancel → CAS-claim subscription_lapsed
//      (1 → 0). Only set to 1 by clearSubscriptionFromUser on
//      customer.subscription.deleted, which is a different event from the
//      welcome triggers, so the flag is never raced.
//   3. Pure upgrade (paid → paid, no intervening cancel) → both CAS
//      UPDATEs no-op and the function returns silently.
//
// Webhook-level idempotency in stripe_webhook_events plus the two CAS
// claims together guarantee at most one welcome / welcome-back per
// signup, regardless of redelivery, retries, or which lifecycle event
// arrives first.
// Whether the invoice that started this subscription charged anything — the
// latest invoice, read at the first welcome sync. False when it was $0 or could
// not be read (the welcome then quotes no refund deadline, never a wrong one).
async function firstInvoiceTookMoney(subscription: Stripe.Subscription): Promise<boolean> {
  const latest = subscription.latest_invoice;
  try {
    const invoice =
      typeof latest === 'string' ? await getStripe().invoices.retrieve(latest) : (latest ?? null);
    return !!invoice && invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0;
  } catch {
    return false;
  }
}

async function maybeSendPaidWelcomeEmail(
  user: UserRow,
  subscription: Stripe.Subscription,
  // The tier this sync grants. Decides whether the email's API-key paragraph
  // applies (keys are Pro-only).
  tier: TierId,
): Promise<void> {
  if (!ACTIVE_STATUSES.has(subscription.status)) return;
  const apiKeyEligible = isApiKeyEligibleTier(tier);

  const stamp = nowIso();

  const firstTimeClaim = getDb()
    .prepare(
      `UPDATE users SET paid_welcome_email_sent_at = ?, subscription_lapsed = 0, updated_at = ?
       WHERE id = ? AND paid_welcome_email_sent_at IS NULL`,
    )
    .run(stamp, stamp, user.id) as { changes: number | bigint };

  if (Number(firstTimeClaim.changes) > 0) {
    const subMetadata = (subscription.metadata ?? {}) as Record<string, string | undefined>;
    const isFounding = subMetadata.founding === '1';
    const trialStartUnix =
      typeof subscription.trial_start === 'number' ? subscription.trial_start : null;
    const trialEndUnix =
      typeof subscription.trial_end === 'number' ? subscription.trial_end : null;
    // Derive the trial-end date the email mentions from the real Stripe
    // trial_end so the copy can't drift from what Stripe will actually
    // charge. Only meaningful while still in 'trialing' — if the sub
    // already activated past the trial (no trial set, or trial elapsed),
    // emit the no-trial copy.
    const trialEndIso =
      subscription.status === 'trialing' && trialEndUnix !== null
        ? new Date(trialEndUnix * 1000).toISOString()
        : null;
    // Length of THIS trial, measured off Stripe's own window rather than
    // assumed to be the standard TRIAL_PERIOD_DAYS: a cold signup returning
    // through the reactivation email's ?reactivate=1 link checks out with the
    // extended REACTIVATION_TRIAL_DAYS (default 30), so hard-coded "7-day" copy
    // would promise that member a charge three weeks before the date named in
    // the very next sentence. Null when Stripe reports no trial start, which
    // makes the welcome name no day count at all — see describeTrialLength.
    const trialDays =
      trialEndIso !== null && trialStartUnix !== null && trialEndUnix !== null
        ? (trialEndUnix - trialStartUnix) / 86_400
        : null;
    // Promo only meaningful on the non-founding path — founding has its own
    // (richer) intro discount and that email already speaks to it.
    // The payload lists discounts as bare ids; read them expanded so the promo
    // (and its duration) is actually visible.
    const promoIntroLabel = isFounding
      ? null
      : describePromoIfPresent((await withExpandedDiscounts(subscription)) ?? subscription);
    // A plan paid up front under the 7-day money-back guarantee (stamped by
    // checkout): the welcome restates it with the exact deadline. Anchored on
    // the subscription's start, which for a no-trial purchase is the moment it
    // was bought — a few seconds before the payment cleared, so the date quoted
    // can only ever be marginally earlier than the one the refund flow honors,
    // never later. Only when that purchase actually took money: after a free
    // first period (a referral month, a 100%-off code) the window runs from
    // the first real charge instead, so no date is quoted at all.
    const moneyBackUntilIso =
      trialEndIso === null &&
      subMetadata.money_back === '1' &&
      subscription.status === 'active' &&
      (await firstInvoiceTookMoney(subscription))
        ? new Date(
            ((typeof subscription.start_date === 'number' ? subscription.start_date * 1000 : Date.now()) +
              MONEY_BACK_GUARANTEE_DAYS * 86_400_000),
          ).toISOString()
        : null;
    // A trial that started without a card (core/noCardTrial.ts) is told how to
    // keep the plan instead of when it will be charged.
    const noCardTrial = trialEndIso !== null && startedWithoutCard(subMetadata);
    try {
      if (isFounding) {
        await sendFoundingWelcomeEmail(user.email, { trialEndIso, apiKeyEligible });
      } else {
        await sendPaidWelcomeEmail(user.email, {
          trialEndIso,
          trialDays,
          promoIntroLabel,
          moneyBackUntilIso,
          apiKeyEligible,
          noCardTrial,
        });
      }
      logAudit({
        type: 'paid_welcome_email_sent',
        userId: user.id,
        email: user.email,
        message: isFounding
          ? `Sent founding welcome email for sub ${subscription.id}`
          : `Sent paid welcome email for sub ${subscription.id}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'welcome email send failed';
      logAudit({
        type: 'paid_welcome_email_error',
        userId: user.id,
        email: user.email,
        message: `Welcome email send failed for sub ${subscription.id}: ${message}`,
      });
      // Swallow — the stamp is set, so a webhook retry will no-op rather
      // than re-send. Manual recovery via scripts/send-welcome-email.mts.
    }
    return;
  }

  const welcomeBackClaim = getDb()
    .prepare(
      // Clearing winback_email_sent_at on the same 1 → 0 transition re-arms the
      // ~1-month win-back campaign (scripts/send-winback.mts) for this account:
      // if the returning customer churns again later, they qualify for a fresh
      // win-back instead of being permanently latched out by their first one.
      `UPDATE users SET subscription_lapsed = 0, winback_email_sent_at = NULL, updated_at = ?
       WHERE id = ? AND subscription_lapsed = 1`,
    )
    .run(stamp, user.id) as { changes: number | bigint };

  if (Number(welcomeBackClaim.changes) === 0) return;

  try {
    await sendWelcomeBackEmail(user.email, { apiKeyEligible });
    logAudit({
      type: 'paid_welcome_back_email_sent',
      userId: user.id,
      email: user.email,
      message: `Sent welcome-back email for sub ${subscription.id}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'welcome-back email send failed';
    logAudit({
      type: 'paid_welcome_email_error',
      userId: user.id,
      email: user.email,
      message: `Welcome-back email send failed for sub ${subscription.id}: ${message}`,
    });
  }
}

// Point users.last_paid_subscription_id at the subscription this invoice was
// paid on. Unlike first_payment_at there is no at-most-once gate: every paid
// invoice that bought something re-points it (maybeStampFirstPayment decides
// which do), so a member moving to a new subscription is carried across by
// their first payment on it rather than by a separate clearing step.
//
// Not clearing is the whole design. `invoice.paid` and
// `customer.subscription.created` arrive in no guaranteed order, so a scheme
// that cleared the stamp whenever stripe_subscription_id changed would drop it
// whenever the payment landed first — routine for a no-trial signup, and it
// would park a brand-new paying member on Converting indefinitely. Comparing
// two columns at read time is order-independent instead.
//
// Which writes are accepted, and why, is acceptsSubscriptionPaymentStamp in
// core/subscriptionPayments.ts — kept there, and decided here in JS off the
// pre-UPDATE row rather than encoded in the WHERE clause, so the rule is
// unit-tested instead of resting on a SQL expression nothing can exercise.
// Webhook events are processed serially inside a PM2 process, so the row read
// above is still current; and unlike the account stamp this write is naturally
// idempotent, so it needs no exactly-once CAS.
//
// `paidAtIso` overrides the recorded date for the case where the payment did not
// just happen: an orphan recovery honors an invoice paid days or weeks earlier,
// and dating that stamp "now" would tell whoever reads `make diagnose-user` the
// money arrived today. Defaults to the wall clock, which is right for the
// ordinary invoice.paid caller.
function stampSubscriptionPayment(
  user: UserRow,
  subId: string,
  paidAtIso?: string | null,
): void {
  if (
    !acceptsSubscriptionPaymentStamp({
      lastPaidSubscriptionId: user.last_paid_subscription_id,
      currentSubscriptionId: user.stripe_subscription_id,
      invoiceSubscriptionId: subId,
    })
  ) {
    return;
  }
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE users
          SET last_paid_subscription_id = ?, last_paid_invoice_at = ?, updated_at = ?
        WHERE id = ?`,
    )
    .run(subId, paidAtIso || now, now, user.id);
}

// A subscription that opened on a $0 invoice WITHOUT a trial: a discount covered
// its whole first period — the refer-a-friend first month free on a plan paid up
// front, or a 100%-off promotion code. Pointed at by
// users.free_first_period_subscription_id, so the admin headcount
// (core/subscriberBucket) counts the member with the free trials until a real
// charge clears, rather than on Converting — a charge in flight — for the whole
// free month, and then on Full Subscriber with no money ever taken.
//
// Told apart from a trial's opening invoice by the subtotal
// (isFreeFirstPeriodInvoice). Order-independent like last_paid_subscription_id:
// a pointer compared at read time, so it does not matter whether this lands
// before customer.subscription.created does. Monitoring only — nothing in
// billing or access reads it — so a failure is logged and swallowed rather than
// allowed to fail the webhook.
function recordFreeFirstPeriod(invoice: Stripe.Invoice, customerId: string, subId: string): void {
  if (
    !isFreeFirstPeriodInvoice({
      billingReason: invoice.billing_reason ?? null,
      amountPaid: invoice.amount_paid,
      subtotal: invoice.subtotal,
    })
  ) {
    return;
  }
  try {
    const user = findUserByCustomerId(customerId);
    if (!user) return;
    const now = nowIso();
    getDb()
      .prepare(`UPDATE users SET free_first_period_subscription_id = ?, updated_at = ? WHERE id = ?`)
      .run(subId, now, user.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'free first period stamp failed';
    logAudit({
      type: 'free_first_period_stamp_error',
      message: `Free first period on sub ${subId} (invoice ${invoice.id}) not recorded: ${message}`,
    });
  }
}

// The same marker for a subscription that turns free after a trial rather than
// opening free: a trial whose first invoice a discount covered in full. The
// refer-a-friend first month free lands exactly there on the trial plan: on the
// renewal that ends the trial, or on the plan change's invoice when the member
// ends the trial early by switching plans in it.
// Unmarked, that member sat on Converting (a charge in flight) for the whole
// free month, and a decline of their first real charge counted them as a Full
// Subscriber. Marked, they count on Free Trial, that decline as Trial Grace, and
// the free-period reminder (scripts/send-trial-reminders.mts) gives them notice
// before the first real charge. Which invoices qualify is
// startsFreePeriodBeforeFirstPayment: never one on a subscription something has
// already been bought on. Logged and swallowed on failure, like the stamp above.
function recordFreePeriodBeforeFirstPayment(invoice: Stripe.Invoice, customerId: string, subId: string): void {
  try {
    const user = findUserByCustomerId(customerId);
    if (!user) return;
    if (
      !startsFreePeriodBeforeFirstPayment({
        billingReason: invoice.billing_reason ?? null,
        amountPaid: invoice.amount_paid,
        subtotal: invoice.subtotal,
        total: invoice.total,
        invoiceSubscriptionId: subId,
        currentSubscriptionId: user.stripe_subscription_id,
        lastPaidSubscriptionId: user.last_paid_subscription_id,
      })
    ) {
      return;
    }
    const now = nowIso();
    getDb()
      .prepare(`UPDATE users SET free_first_period_subscription_id = ?, updated_at = ? WHERE id = ?`)
      .run(subId, now, user.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'free period stamp failed';
    logAudit({
      type: 'free_first_period_stamp_error',
      message: `Free period on sub ${subId} (invoice ${invoice.id}) not recorded: ${message}`,
    });
  }
}

// Stamp the instant this member's FIRST subscription invoice was actually paid,
// and report the conversion to the funnel from there.
//
// This is the moment `subscription_status` cannot give us. At trial end Stripe
// raises the cycle invoice and moves the subscription `trialing` -> `active`
// about an hour BEFORE it attempts the charge, so `active` means an invoice
// exists, not that money moved. Everything downstream that wants "is this a
// paying customer" — the admin Full Subscriber headcount (core/subscriberBucket),
// the funnel event, the ad-platform purchase conversion — has to key off a paid
// invoice instead, or it counts the trials that are about to decline.
//
// Which invoices count: any paid SUBSCRIPTION invoice that bought something,
// with real money or with account credit. Two kinds do not:
//   - A $0 invoice that OPENS the subscription. That is the invoice Stripe
//     raises to open a trial, and also the first invoice of a plan paid up front
//     when a discount covers the whole first period (the refer-a-friend first
//     month free, a 100%-off code): no money moved on either, and the second is
//     recorded separately as a free first period (recordFreeFirstPeriod above).
//   - A later invoice a discount covered in full, so $0 was owed: each renewal
//     inside a promotion code that is 100% off for several months, or a trial's
//     first invoice when the refer-a-friend first month free lands on it. The
//     member has still paid nothing. Counting it reported a purchase to the ad
//     platform and the funnel and moved the member onto Full Subscriber, with
//     no money taken. The first real charge after it is the one that counts.
//     Until then, a member who has bought nothing on the subscription counts
//     with the free trials (recordFreePeriodBeforeFirstPayment above).
// A conversion invoice fully covered by a banked referral credit also settles
// at $0, but it still counts: it bills the plan's price and the credit pays it,
// so the month was bought, just not with the member's card. The invoice's total
// is what separates the two (isNothingOwedInvoice, core/subscriptionPayments.ts).
//
// The CAS UPDATE (NULL -> stamp) makes this exactly-once per account no matter
// how many renewals land or how often Stripe redelivers, which is also what
// keeps the funnel event and the ad conversion from firing twice.
async function maybeStampFirstPayment(invoice: Stripe.Invoice): Promise<void> {
  const customerId =
    typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  if (!customerId) return;

  const subId = readInvoiceSubscriptionId(invoice);
  if (!subId) return; // a one-off invoice, not a subscription payment

  const billingReason = invoice.billing_reason ?? null;
  if (billingReason === 'subscription_create' && invoice.amount_paid === 0) {
    recordFreeFirstPeriod(invoice, customerId, subId);
    return;
  }

  // Covered in full by a discount: nothing was bought, so nothing below
  // applies, the per-subscription pointer included. The pointer is what puts a
  // member on Full Subscriber, so moving it here is what promoted someone in
  // the middle of a free stretch. What it can start is a free period, when
  // nothing has been bought on the subscription yet: a trial ending into its
  // free month. The cancellation acknowledgment, which needs to know the invoice
  // SETTLED rather than that money moved, reads the stripe_invoice_paid row the
  // invoice.paid case writes for every paid invoice instead
  // (conversionChargeInFlight).
  if (isNothingOwedInvoice({ amountPaid: invoice.amount_paid, total: invoice.total })) {
    recordFreePeriodBeforeFirstPayment(invoice, customerId, subId);
    return;
  }

  const user = findUserByCustomerId(customerId);
  if (!user) return;

  // Per-SUBSCRIPTION record, written FIRST and deliberately above the
  // once-per-account short-circuit below — a returning member's second
  // subscription never reaches that line, which is exactly the case this
  // exists for. Same invoice, same two exclusions above, different question:
  // "has THIS subscription been charged", which decides Full Subscriber vs
  // Converting on the admin chart.
  stampSubscriptionPayment(user, subId);

  // Cheap short-circuit — every renewal after the first exits here. The CAS
  // below is what actually makes the stamp at-most-once.
  if (user.first_payment_at != null) return;

  const stamp = nowIso();
  const claim = getDb()
    .prepare(
      `UPDATE users SET first_payment_at = ?, updated_at = ?
       WHERE id = ? AND first_payment_at IS NULL`,
    )
    .run(stamp, stamp, user.id) as { changes: number | bigint };
  if (Number(claim.changes) === 0) return;

  // The audit row is what lets the admin ledger and the Conversion Conveyor
  // reconstruct this transition historically: nothing about the SUBSCRIPTION
  // changes when its invoice is paid, so the subscription-sync stream those
  // views read cannot see it. The `sub_...` id is embedded for
  // parseSubIdFromMessage (core/monitoring.ts).
  logAudit({
    type: 'stripe_first_payment',
    userId: user.id,
    email: user.email,
    message: `First payment cleared on sub ${subId} (invoice ${invoice.id}, ${invoice.amount_paid} ${invoice.currency})`,
  });

  // Funnel + ad-platform conversion, fired HERE rather than on the
  // trialing->active transition: that transition happens before the charge, so
  // reporting it there books every declined trial conversion as a purchase.
  const founding =
    user.founding_member_started_at != null && user.founding_lifetime_applied_at == null;
  const periodEndUnix = readInvoicePeriodEndUnix(invoice);
  await captureServer(user.id, TelemetryEvent.SubscriptionPaid, {
    tier: normalizeTier(user.tier),
    founding,
    subscription_id: subId,
    period_end: periodEndUnix != null ? new Date(periodEndUnix * 1000).toISOString() : null,
  });
  await captureTwitterConversion({
    eventId: TwitterEvent.purchase,
    conversionId: subId,
    email: user.email,
  });
}

// The success bookend to the invoice.payment_failed dunning branch: a trial's
// FIRST real charge just cleared, which is the single moment a member goes from
// trying ZeroGEX to paying for it. Called from invoice.paid — which also fires
// on every renewal — so the classification carries the whole load:
//
//   1. `billing_reason` pre-gate. Rejects renewals, prorations and the $0
//      trial-create invoice before spending a Stripe call on them (the common
//      case by far). Mirrors isTrialConversionInvoice's own rule exactly,
//      null included ("unknown, allow"), so it can only skip what the predicate
//      would have rejected anyway.
//   2. isTrialConversionInvoice — the same order-independent predicate the
//      failure branch uses, so a conversion charge that clears and one that
//      declines can never be classified differently. Deliberately NOT the
//      member's live DB status: that races customer.subscription.updated, and
//      losing the race here would mean silence on a real conversion.
//   3. CAS-claim of trial_converted_email_sent_at (NULL → stamp) — at most one
//      confirmation per account no matter what Stripe redelivers, the same
//      claim-then-send shape as maybeSendPaidWelcomeEmail above.
//
// The charge is read off the INVOICE, not the subscription price: amount_paid
// is what actually left the member's card, net of any banked referral credit.
async function maybeSendTrialConvertedEmail(
  invoice: Stripe.Invoice,
  opts?: { suppressedBy?: string },
): Promise<void> {
  const customerId =
    typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  if (!customerId) return;

  const billingReason = invoice.billing_reason ?? null;
  if (billingReason != null && billingReason !== 'subscription_cycle') return;

  const user = findUserByCustomerId(customerId);
  if (!user) return;

  // Cheap short-circuit, not the guard: once a member's confirmation has gone
  // out, every later renewal of theirs exits here instead of spending a Stripe
  // call to re-derive "this is a renewal". Two concurrent invoice.paid events
  // can both read NULL and get past this — the CAS UPDATE below is what makes
  // the send at-most-once.
  if (user.trial_converted_email_sent_at != null) return;

  const invoiceSub = readInvoiceSubscriptionId(invoice);
  if (!invoiceSub) return;

  // trial_end lives on the subscription, not the invoice, so this lookup is
  // what makes the conversion/renewal call possible at all.
  let subscription: Stripe.Subscription;
  try {
    subscription = await getStripe().subscriptions.retrieve(invoiceSub);
  } catch (err) {
    // Unclassifiable → stay silent. Sending on an invoice we couldn't classify
    // would congratulate an established member on "converting" at some ordinary
    // renewal, which is a worse failure than missing one confirmation.
    const message = err instanceof Error ? err.message : 'subscription lookup failed';
    logAudit({
      type: 'trial_converted_email_error',
      userId: user.id,
      email: user.email,
      message: `Could not classify invoice ${invoice.id} for sub ${invoiceSub} (no email sent): ${message}`,
    });
    return;
  }

  const isConversion = isTrialConversionInvoice({
    trialEndUnix: typeof subscription.trial_end === 'number' ? subscription.trial_end : null,
    invoiceCreatedUnix: typeof invoice.created === 'number' ? invoice.created : null,
    billingReason,
  });
  if (!isConversion) return;

  const stamp = nowIso();
  const claim = getDb()
    .prepare(
      `UPDATE users SET trial_converted_email_sent_at = ?, updated_at = ?
       WHERE id = ? AND trial_converted_email_sent_at IS NULL`,
    )
    .run(stamp, stamp, user.id) as { changes: number | bigint };
  if (Number(claim.changes) === 0) return;

  // Suppressed — but only AFTER claiming the latch, deliberately. Spending the
  // one-shot here is what stops this confirmation surfacing weeks later on some
  // other invoice that also classifies as a conversion. The reason is recorded
  // because an operator reading this account should see that the email was
  // decided against, not that it silently failed.
  if (opts?.suppressedBy) {
    logAudit({
      type: 'trial_converted_email_suppressed',
      userId: user.id,
      email: user.email,
      message: `Suppressed trial-conversion confirmation for invoice ${invoice.id} on sub ${invoiceSub}: ${opts.suppressedBy}`,
    });
    return;
  }

  // Best-effort enrichment: name the exact card that was charged. A Stripe
  // hiccup here must never cost the member their confirmation, so any failure
  // falls back to the neutral "payment method on file" phrasing.
  let card: { brand: string | null; last4: string } | null = null;
  try {
    card = await resolveSubscriptionCard(getStripe(), invoiceSub, customerId);
  } catch {
    // Non-fatal — the confirmation still sends without naming the card.
  }

  const periodEndUnix = readInvoicePeriodEndUnix(invoice);

  try {
    await sendTrialConvertedEmail(user.email, {
      amountFormatted: formatInvoiceAmount(invoice, 'amount_paid'),
      cardBrand: card?.brand ?? null,
      cardLast4: card?.last4 ?? null,
      nextChargeIso:
        periodEndUnix != null ? new Date(periodEndUnix * 1000).toISOString() : null,
      // A conversion invoice that took no money names what covered it: a
      // discount that took it to $0 (the refer-a-friend first month free, a
      // 100%-off code) or account credit that paid it (a referral reward). The
      // copy must not claim a payment was taken when none was, nor a credit
      // used when a discount covered the bill.
      coveredBy: invoiceCoveredBy({ amountPaid: invoice.amount_paid, total: invoice.total }),
      // Read off the subscription we just retrieved from Stripe — authoritative
      // and current as of this send, so it cannot lose the race against
      // customer.subscription.updated the way the local mirror would. A member
      // who canceled inside the draft-invoice window gets a receipt for a final
      // charge instead of a welcome that claims the plan renews.
      alreadyCanceled: subscription.cancel_at_period_end === true,
    });
    logAudit({
      type: 'trial_converted_email_sent',
      userId: user.id,
      email: user.email,
      message: `Sent trial-conversion confirmation for invoice ${invoice.id} on sub ${invoiceSub}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'trial-converted email send failed';
    logAudit({
      type: 'trial_converted_email_error',
      userId: user.id,
      email: user.email,
      message: `Trial-conversion confirmation failed for invoice ${invoice.id}: ${message}`,
    });
    // Swallow — the stamp is already claimed, so a webhook retry no-ops rather
    // than re-sending, and a transient Resend error must not 500 the webhook
    // (Stripe would retry the whole handler and double-apply everything else).
  }
}

// Creates the recovery subscription, dropping OPTIONAL params one at a time if
// Stripe rejects them and reporting what it had to drop.
//
// Only `billing_cycle_anchor` + `proration_behavior: 'none'` actually deliver the
// grant. `backdate_start_date` is cosmetic (it lines the subscription's start up
// with the period paid for, and Stripe constrains how far back it may reach) and
// `discounts` re-applies a carried-over forever coupon, which some coupon states
// refuse. Neither is worth failing over: a member who paid must not be left on
// 'public' because an optional param was rejected. What was dropped comes back
// to the caller so the audit row says so — a lost discount is a real overcharge
// and must never pass silently.
const OPTIONAL_RECOVERY_PARAMS = ['backdate_start_date', 'discounts'] as const;

async function createRecoverySubscription(
  params: Record<string, unknown>,
): Promise<{ subscription: Stripe.Subscription; dropped: string[] }> {
  const attempt = { ...params };
  const dropped: string[] = [];
  for (;;) {
    try {
      const subscription = await getStripe().subscriptions.create(
        attempt as unknown as Stripe.SubscriptionCreateParams,
      );
      return { subscription, dropped };
    } catch (err) {
      const next = OPTIONAL_RECOVERY_PARAMS.find((key) => key in attempt);
      if (!next) throw err;
      delete attempt[next];
      dropped.push(next);
    }
  }
}

// How much of this invoice has been refunded, in the smallest currency unit —
// read LIVE, and null when that cannot be established.
//
// Live is the whole point. A refund is issued AFTER the payment, so the
// invoice.paid body was rendered before it existed and can never show one. The
// case that matters is a redelivered or late-processed invoice.paid for a
// payment that has since been handed back, and only a fresh read sees that.
//
// Three reads, narrowing: the invoice with its charge expanded, then the charge
// by id (valid in every API version, unlike the expand path), then the payment
// intent's latest charge. Null is returned when all of them fail, and
// decideOrphanPayment then refuses to act rather than assuming nothing was
// refunded. An invoice carrying no payment object at all is a real zero rather
// than unknown — readInvoiceRefundedAmount draws that line, so this and
// scripts/recover-orphan-payment.mts reach the same verdict.
//
// Reached only for invoices that passed couldBeOrphaned, so these calls stay off
// the ordinary renewal path.
async function resolveRefundedAmount(invoice: Stripe.Invoice): Promise<number | null> {
  const invoiceId = invoice.id;
  if (!invoiceId) return null;

  // The expansion is an optimization, not a requirement: `charge` is expandable
  // on the acacia version core/stripe.ts pins, but basil moved the field, and a
  // rejected expand param throws. Falling back to a plain retrieve keeps this
  // working across that change instead of quietly reporting every orphan as
  // unreadable and stalling automatic recovery.
  const retrieve = async (): Promise<Stripe.Invoice | null> => {
    for (const params of [{ expand: ['charge', 'payment_intent'] }, undefined]) {
      try {
        return await getStripe().invoices.retrieve(invoiceId, params);
      } catch {
        // Try the next, plainer shape.
      }
    }
    return null;
  };

  const fresh = await retrieve();
  // Read the freshest object available, but never fall back to the event body
  // for the ANSWER — it predates any refund, so it can only say "not refunded".
  if (!fresh) return null;

  const fromInvoice = readInvoiceRefundedAmount(fresh);
  if (fromInvoice != null) return fromInvoice;

  // No charge object came back expanded. Retrieving the charge by id works in
  // every API version, so this is the version-proof path.
  try {
    const chargeId = readInvoiceChargeId(fresh) ?? readInvoiceChargeId(invoice);
    if (chargeId) {
      const charge = await getStripe().charges.retrieve(chargeId);
      return typeof charge.amount_refunded === 'number' ? charge.amount_refunded : null;
    }
    const intentId = readInvoicePaymentIntentId(fresh) ?? readInvoicePaymentIntentId(invoice);
    if (intentId) {
      const intent = await getStripe().paymentIntents.retrieve(intentId, {
        expand: ['latest_charge'],
      });
      const latest = intent.latest_charge;
      if (latest && typeof latest !== 'string' && typeof latest.amount_refunded === 'number') {
        return latest.amount_refunded;
      }
    }
  } catch {
    return null;
  }
  // A payment intent whose charge could not be read. Something settled this
  // invoice and we cannot see whether it was reversed, so this is unknown —
  // NOT zero. (An invoice with no payment object at all never reaches here:
  // readInvoiceRefundedAmount answers that case with a real zero.)
  return null;
}

// Restores a member whose payment was ORPHANED: Stripe canceled their
// subscription for nonpayment, they then paid the still-open invoice from one of
// Stripe's dunning emails, and — because Stripe never resurrects a canceled
// subscription when its final invoice is paid out of band — no
// customer.subscription.* event exists to give their tier back. Money in, no
// entitlement, and (before this) nothing that noticed.
//
// Runs on invoice.paid. The decision is core/orphanPayment.ts; everything here
// is the I/O around it. Recovery re-creates the SAME plan with billing anchored
// at the end of the period just paid for, so the member gets exactly what they
// bought and is not charged twice. Never throws — a recovery failure must not
// 500 the webhook and unwind the commission accrual that ran before it; the
// audit row is what an operator (or `make recover-orphan-payment`) picks up.
async function maybeRecoverOrphanPayment(invoice: Stripe.Invoice): Promise<boolean> {
  const invoiceId = invoice.id;
  const customerId =
    typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? null;
  if (!invoiceId || !customerId) return false;
  const user = findUserByCustomerId(customerId);
  if (!user) return false;

  // Cheap local gate first. decideOrphanPayment would answer 'none' for every
  // one of these anyway, and stopping here keeps the two live Stripe reads below
  // — the subscription status and the refund state — off the ordinary renewal
  // path, which is nearly all of this stream.
  if (
    !couldBeOrphaned({
      invoiceStatus: invoice.status ?? null,
      amountPaid: invoice.amount_paid ?? 0,
      localTier: normalizeTier(user.tier),
      localSubscriptionId: user.stripe_subscription_id,
    })
  ) {
    return false;
  }

  const subscriptionId = readInvoiceSubscriptionId(invoice);

  // The subscription's LIVE status, not the one in the event body: the event was
  // rendered when the payment landed, and for the ordinary recovery cases Stripe
  // has already moved the subscription on. A subscription that no longer exists
  // reads as `resource_missing`.
  //
  // Any OTHER Stripe error must abort: treating a transient failure as "the
  // subscription is gone" would create a second subscription alongside a live
  // one and bill the member twice. Silence is the safe failure here — the
  // invoice is still paid, and the manual script can recover it.
  let subscriptionStatus: string | null = null;
  let canceledSubscription: Stripe.Subscription | null = null;
  if (subscriptionId) {
    try {
      // Expand the coupons so their `duration` is readable — that field is what
      // decides whether a discount follows the member onto the new subscription.
      const sub = await getStripe().subscriptions.retrieve(subscriptionId, {
        expand: ['discounts.coupon'],
      });
      subscriptionStatus = sub.status;
      canceledSubscription = sub;
    } catch (err) {
      const code = (err as { code?: string; statusCode?: number }).code;
      const statusCode = (err as { statusCode?: number }).statusCode;
      const missing = code === 'resource_missing' || statusCode === 404;
      if (!missing) {
        logAudit({
          type: 'billing_orphan_payment_check_error',
          userId: user.id,
          email: user.email,
          message: `Could not read subscription ${subscriptionId} for paid invoice ${invoiceId}; skipped orphan check`,
        });
        return false;
      }
    }
  }

  const priceId = readInvoicePriceId(invoice);
  const periodEndUnix = readInvoicePeriodEndUnix(invoice);
  const decision = decideOrphanPayment({
    amountPaid: invoice.amount_paid ?? 0,
    amountRefunded: await resolveRefundedAmount(invoice),
    invoiceStatus: invoice.status ?? null,
    billingReason: invoice.billing_reason ?? null,
    subscriptionId,
    subscriptionStatus,
    localTier: normalizeTier(user.tier),
    localSubscriptionId: user.stripe_subscription_id,
    priceId,
    priceMapsToPaidTier: priceId ? priceIdToTier(priceId) !== null : false,
    coveredPeriodEndUnix: periodEndUnix,
    nowUnix: Math.floor(Date.now() / 1000),
    // A guarantee refund cancels on purpose; its leftover payment is a refund
    // to finish, never a plan to restore.
    moneyBackRequested: subscriptionId
      ? !!getDb().prepare('SELECT 1 AS hit FROM money_back_refunds WHERE subscription_id = ? LIMIT 1').get(subscriptionId)
      : false,
  });

  if (decision.kind === 'none') return false;

  logAudit({
    type: 'billing_orphan_payment_detected',
    userId: user.id,
    email: user.email,
    message:
      `Paid invoice ${invoiceId} left no entitlement (${decision.reason}); ` +
      `sub=${subscriptionId ?? 'none'} status=${subscriptionStatus ?? 'gone'} ` +
      `amount_paid=${invoice.amount_paid ?? 0} tier=${normalizeTier(user.tier)}` +
      (decision.recoverable ? '' : ' — needs a human'),
  });

  if (!decision.recoverable) return false;
  if (!getOrphanPaymentRecoveryEnabled()) {
    logAudit({
      type: 'billing_orphan_payment_skipped',
      userId: user.id,
      email: user.email,
      message: `Automatic recovery disabled (BILLING_ORPHAN_RECOVERY_ENABLED=0); invoice ${invoiceId} awaits \`make recover-orphan-payment EMAIL=${user.email}\``,
    });
    return false;
  }

  // Idempotency + last-line double-charge guard, both read from Stripe rather
  // than from our mirror: a live subscription anywhere on this customer means
  // there is nothing to restore (our row can lag a webhook), and a subscription
  // already stamped with this invoice id means a previous run — the webhook's,
  // or the manual script's — already recovered it.
  try {
    const existing = await getStripe().subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 100,
    });
    const live = existing.data.find((sub) =>
      ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'].includes(sub.status),
    );
    if (live) {
      logAudit({
        type: 'billing_orphan_payment_skipped',
        userId: user.id,
        email: user.email,
        message: `Invoice ${invoiceId}: customer already has live subscription ${live.id} (${live.status}); no recovery`,
      });
      return false;
    }
    const already = existing.data.find(
      (sub) => sub.metadata?.[RECOVERED_FROM_INVOICE_KEY] === invoiceId,
    );
    if (already) {
      logAudit({
        type: 'billing_orphan_payment_skipped',
        userId: user.id,
        email: user.email,
        message: `Invoice ${invoiceId} was already recovered as subscription ${already.id}`,
      });
      return false;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'subscription list failed';
    logAudit({
      type: 'billing_orphan_payment_error',
      userId: user.id,
      email: user.email,
      message: `Invoice ${invoiceId}: could not list existing subscriptions (${message}); no recovery attempted`,
    });
    return false;
  }

  // Renew on the card that actually settled this invoice, not the one that
  // failed. The payload, then its PaymentIntent, then nothing — and with no
  // explicit default Stripe falls back to a method on the customer.
  //
  // This used to hand-roll the fallback and read only the acacia
  // `invoice.payment_intent`, so on a basil-rendered event it had no id to
  // retrieve with and gave up — which is how a real recovery came back with no
  // default payment method on either the subscription or the customer, leaving
  // Stripe to guess at renewal. readInvoicePaymentIntentId already knew both
  // shapes; this path simply wasn't using it. Now shared with
  // scripts/recover-orphan-payment, which had no fallback at all.
  const paymentMethodId = await resolveInvoicePaymentMethodId(getStripe(), invoice);

  // A brand-new subscription starts with no discounts. Carry the canceled one's
  // FOREVER coupons across (a founding lifetime rate, a forever winback price);
  // anything spent or partly spent is flagged for a human instead of being
  // re-applied, which would discount a period the member never bought.
  const carryOver = decideDiscountCarryOver(readSubscriptionDiscounts(canceledSubscription));

  const params = buildRecoverySubscriptionParams({
    customerId,
    priceId: decision.priceId,
    billingCycleAnchorUnix: decision.billingCycleAnchorUnix,
    invoiceId,
    periodStartUnix: readInvoicePeriodStartUnix(invoice),
    defaultPaymentMethodId: paymentMethodId,
    carryCouponIds: carryOver.carry,
  });

  let created: Stripe.Subscription;
  let droppedParams: string[] = [];
  try {
    const result = await createRecoverySubscription(params);
    created = result.subscription;
    droppedParams = result.dropped;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'subscription create failed';
    logAudit({
      type: 'billing_orphan_payment_error',
      userId: user.id,
      email: user.email,
      message: `Invoice ${invoiceId}: recovery subscription create failed (${message}); member is still public having paid`,
    });
    return false;
  }

  // Name each carried coupon with its duration, and say outright when one has
  // restarted its clock — a repeating promo re-applied in full grants the
  // months already used a second time, which an operator reading this row
  // months later must not have to infer.
  const carriedSuffix = carryOver.carried.length
    ? `; carried coupon(s) ${carryOver.carried
        .map(
          (c) =>
            `${c.couponId} (duration=${c.duration}${c.restartsClock ? ', clock restarted — re-grants any months already used' : ''})`,
        )
        .join(', ')}`
    : '';
  const droppedSuffix = droppedParams.length
    ? `; Stripe rejected ${droppedParams.join(', ')} — recreated without them`
    : '';
  logAudit({
    type: 'billing_orphan_payment_recovered',
    userId: user.id,
    email: user.email,
    message:
      `Invoice ${invoiceId} recovered as subscription ${created.id} on price ${decision.priceId}; ` +
      `paid period honored through ${new Date(decision.billingCycleAnchorUnix * 1000).toISOString()} (first renewal charge)` +
      carriedSuffix +
      droppedSuffix,
  });

  // A discount whose remaining value is unclear gets its own row rather than a
  // clause in the one above: renewals now bill at a different rate and somebody
  // should confirm that is intended. A fully-spent `once` intro coupon is NOT
  // one of these — the member agreed to "intro price first year, then list", so
  // its expiry is the designed outcome and logging it as needing review would
  // bury the cases that do.
  const unresolvedDiscounts = [
    ...carryOver.flagged
      .filter((f) => f.needsReview)
      .map((f) => `${f.couponId} (duration=${f.duration})`),
    ...(droppedParams.includes('discounts')
      ? carryOver.carry.map((id) => `${id} (rejected by Stripe)`)
      : []),
  ];
  if (unresolvedDiscounts.length > 0) {
    logAudit({
      type: 'billing_orphan_payment_discount_review',
      userId: user.id,
      email: user.email,
      message:
        `Subscription ${created.id} (recovered from ${invoiceId}) does NOT carry: ${unresolvedDiscounts.join('; ')}. ` +
        `Renewal will bill at the undiscounted rate for price ${decision.priceId} — confirm that is intended.`,
    });
  }

  // Grant the tier now rather than waiting on our own customer.subscription.created
  // to come back round. That event still lands and re-syncs to the same values —
  // the sync is idempotent — this just closes the window in which the member has
  // paid, has a subscription, and still sees 'public'.
  try {
    await syncSubscriptionToUser(created);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'sync failed';
    logAudit({
      type: 'billing_orphan_payment_error',
      userId: user.id,
      email: user.email,
      message: `Invoice ${invoiceId}: recovery sub ${created.id} created but immediate sync failed (${message}); the subscription.created event should reconcile it`,
    });
  }

  // Point users.last_paid_subscription_id at the RECOVERY subscription, dated
  // with the day the recovered invoice actually cleared.
  //
  // Without this the member sits on the admin Converting line — "an invoice
  // exists and the charge is still in flight" — until their first renewal,
  // because that is how classifySubscriberBucket reads an `active` subscription
  // no invoice has cleared on (core/subscriberBucket.ts). For a recovery that is
  // never a few minutes: the whole design is to create the subscription with NO
  // invoice, billing anchored at the end of the period already paid for, so
  // there is nothing to clear on it until the renewal weeks later.
  //
  // Stamping it is the honest reading, not a workaround. The recovery
  // subscription IS the continuation of the period that invoice bought — that
  // premise is what sets its billing anchor — so "has this subscription been
  // paid for" is genuinely yes. The invoice itself belongs to the predecessor
  // subscription, which is exactly why the date recorded is its original
  // paid-at rather than today's.
  //
  // Re-read the row: the sync above has just rewritten stripe_subscription_id,
  // and acceptsSubscriptionPaymentStamp compares against it.
  const recoveredUser = findUserByCustomerId(customerId) ?? user;
  const paidAtUnix = readInvoicePaidAtUnix(invoice);
  stampSubscriptionPayment(
    recoveredUser,
    created.id,
    paidAtUnix != null ? new Date(paidAtUnix * 1000).toISOString() : null,
  );

  // Recovered. The caller suppresses the trial-conversion confirmation on the
  // strength of this: the welcome-back that syncSubscriptionToUser just sent is
  // the right email for a member whose subscription came back from the dead.
  return true;
}

// The final invoice of a subscription Stripe just killed for nonpayment stays
// OPEN and payable forever, with a live hosted payment page. That is deliberate
// on Stripe's part and mostly right: for the rest of the period the invoice
// covers, paying it buys back real access and core/orphanPayment.ts re-creates
// the plan to grant it.
//
// Past the end of that period it inverts. Stripe will not accept a billing
// anchor in the past, so decideOrphanPayment returns `period_already_elapsed`,
// the money lands with no entitlement, and it sits until a human notices. The
// invoice has become a way to take a member's money for nothing.
//
// So at cancellation we do the two things nothing was doing: void any open
// invoice that is ALREADY past its period (a subscription cancelled long after
// its period ended), and — for the far more common case, one still inside its
// period — write down the exact moment it stops being worth paying, so no
// campaign has to re-derive that cliff and no operator has to guess it.
//
// Best-effort throughout: a Stripe failure here must never 500 the webhook,
// because that would trigger redelivery of the whole deletion event.
async function reconcileOpenInvoicesOnCancel(
  subscription: Stripe.Subscription,
  user: { id: string; email: string },
): Promise<void> {
  try {
    const nowUnix = Math.floor(Date.now() / 1000);
    const list = await getStripe().invoices.list({
      subscription: subscription.id,
      status: 'open',
      limit: 100,
    });

    for (const invoice of list.data) {
      const periodEndUnix = readInvoicePeriodEndUnix(invoice);
      const decision = decideStaleInvoice({
        invoiceStatus: invoice.status ?? null,
        amountDue: invoice.amount_due ?? 0,
        periodEndUnix,
        // The subscription is being deleted; by definition nothing live remains.
        subscriptionStatus: null,
        // Only a nonpayment kill leaves a period the member never got. A
        // voluntary cancel's unpaid invoice is a debt, and not ours to forgive
        // automatically — see core/staleInvoice.ts.
        cancellationReason: subscription.cancellation_details?.reason ?? null,
        nowUnix,
      });

      if (decision.kind === 'void') {
        if (!invoice.id) continue;
        await getStripe().invoices.voidInvoice(invoice.id);
        logAudit({
          type: 'billing_stale_invoice_voided',
          userId: user.id,
          email: user.email,
          message:
            `Voided open invoice ${invoice.id} (${invoice.amount_due ?? 0} ${invoice.currency}) on ` +
            `deleted sub ${subscription.id}: ${decision.reason}. It could no longer buy access.`,
        });
        continue;
      }

      const hours = hoursOfValueRemaining({ periodEndUnix, nowUnix });
      logAudit({
        type: 'billing_open_invoice_left_payable',
        userId: user.id,
        email: user.email,
        message:
          `Invoice ${invoice.id ?? 'unknown'} (${invoice.amount_due ?? 0} ${invoice.currency}) left OPEN on ` +
          `deleted sub ${subscription.id} (${decision.reason}); buys access until ` +
          `${periodEndUnix == null ? 'unknown' : new Date(periodEndUnix * 1000).toISOString()}` +
          `${hours == null ? '' : ` (~${hours}h)`}. After that, paying it grants NOTHING — ` +
          'void it rather than soliciting payment.',
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invoice reconciliation failed';
    logAudit({
      type: 'billing_stale_invoice_check_error',
      userId: user.id,
      email: user.email,
      message: `Could not reconcile open invoices for deleted sub ${subscription.id}: ${message}`,
    });
  }
}

async function clearSubscriptionFromUser(subscription: Stripe.Subscription) {
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  // Includes deleted accounts on purpose: this only CLEARS state (tier to
  // public, subscription ids nulled, grace anchor released). A self-delete
  // cancels the subscription, so this branch runs for deleted users routinely,
  // and skipping it would strand a retained row still claiming a live paid
  // subscription. It grants nothing and sends nothing.
  const user = findUserByCustomerIdIncludingDeleted(customerId);
  if (!user) return;

  // A subscription that never got past its first payment ending is not a member
  // leaving (see isUnstartedSubscriptionStatus). Checkout cancels one this way
  // when a member starts over, and so does an operator from the Dashboard.
  // Releasing it rather than marking it ended keeps the member's free trial and
  // keeps them off the churn lists and win-back mail. Read off the row, which
  // still points at it: the payload's own status says only 'canceled'.
  if (
    user.stripe_subscription_id === subscription.id &&
    isUnstartedSubscriptionStatus(user.subscription_status)
  ) {
    releaseUnstartedSubscription({
      userId: user.id,
      subscriptionId: subscription.id,
      status: subscription.status,
      nowIso: nowIso(),
    });
    logAudit({
      type: 'stripe_subscription_unstarted_released',
      userId: user.id,
      email: user.email,
      message: `Subscription ${subscription.id} ended before its first payment; released so the member can check out again`,
    });
    await reconcileOpenInvoicesOnCancel(subscription, user);
    return;
  }

  // What this clears, and why each piece, is documented on markSubscriptionEnded.
  // It changes nothing, and returns false, when the row has since moved on to a
  // different subscription: a late deletion must not clear the new one.
  const cleared = markSubscriptionEnded({
    userId: user.id,
    subscriptionId: subscription.id,
    status: subscription.status,
    nowIso: nowIso(),
  });
  if (!cleared) {
    logAudit({
      type: 'stripe_subscription_deleted_superseded',
      userId: user.id,
      email: user.email,
      message: `Subscription ${subscription.id} ended, but the member is now on ${user.stripe_subscription_id}; their current subscription was left untouched`,
    });
    // The old subscription's leftover invoices are still its own business.
    await reconcileOpenInvoicesOnCancel(subscription, user);
    return;
  }

  // Carry the cancellation survey (if any) onto the terminal churn row too, so a
  // sub that lapses without a preceding cancel-click still records its "why".
  const reasonSuffix = formatCancellationReasonSuffix(subscription.cancellation_details);
  logAudit({
    type: 'stripe_subscription_deleted',
    userId: user.id,
    email: user.email,
    message: `Subscription ${subscription.id} ended; tier reset to public${reasonSuffix}`,
  });

  // Deal with whatever Stripe left payable behind it.
  await reconcileOpenInvoicesOnCancel(subscription, user);

  // The member just churned to public — deprovision any personal API keys.
  await maybeRevokeApiKeysOnTierDrop(user, normalizeTier(user.tier), 'public');

  // Funnel: churn. Best-effort server-side event.
  await captureServer(user.id, TelemetryEvent.SubscriptionCancelled, {
    subscription_id: subscription.id,
    status: subscription.status,
  });
}

// Best-effort back-attribution for an audience member who skipped the
// `?ref=` link entirely and typed the partner's promo code at Stripe's
// checkout form. The session itself carries the applied promo code; we
// resolve it to the partner via `promotion_code.metadata.partner_user_id`
// (stamped by scripts/grant-partner-pro.mts when the code was created) and
// stamp `referred_by_code` on the referee row.
//
// CAS-guarded in core/referrals so re-runs can't overwrite a referee who
// already attributed via the link path. Errors are swallowed: a transient
// Stripe lookup failure must not 500 the webhook (which would re-trigger
// retries and double-fire the welcome path that runs after this).
async function maybeBackAttributeFromCheckoutSession(
  session: Stripe.Checkout.Session,
): Promise<void> {
  if (!isCreatorPartnerProgramEnabled()) return;
  const refereeUserId = session.client_reference_id;
  if (!refereeUserId) return;

  // session.discounts is not expanded by default on webhook payloads. Re-fetch
  // when the field is empty so we don't miss a promotion_code that's actually
  // present — but only if there's a session id to fetch by.
  let discounts: Stripe.Checkout.Session.Discount[] = session.discounts ?? [];
  if (discounts.length === 0 && session.id) {
    try {
      const full = await getStripe().checkout.sessions.retrieve(session.id, {
        expand: ['discounts'],
      });
      discounts = full.discounts ?? [];
    } catch {
      return;
    }
  }

  for (const d of discounts) {
    const promoCodeId =
      typeof d.promotion_code === 'string' ? d.promotion_code : d.promotion_code?.id ?? null;
    if (!promoCodeId) continue;
    try {
      const promo = await getStripe().promotionCodes.retrieve(promoCodeId);
      const partnerUserId = promo.metadata?.partner_user_id;
      if (!partnerUserId) continue;
      const partner = findCreatorByUserId(partnerUserId);
      if (!partner || !partner.referral_code) continue;

      const attributed = backAttributeReferral(
        refereeUserId,
        partner.id,
        partner.referral_code,
      );
      if (attributed) {
        logAudit({
          type: 'partner_back_attributed',
          userId: refereeUserId,
          message: `Back-attributed to partner ${partner.id} via promo code ${promoCodeId} on session ${session.id}`,
        });
        // Race defense: invoice.paid can arrive BEFORE checkout.session.completed
        // (Stripe orders events best-effort). Any already-paid invoice for this
        // referee was dropped as 'organic' at accrual time; now that
        // referred_by_code is stamped, retroactively accrue anything we missed.
        // Best-effort: a Stripe list failure just means the operator recovers
        // via scripts/list-partner-commissions later, or we catch it on the next
        // invoice.
        const backfilled = await accrueMissedInvoicesForReferee(refereeUserId);
        for (const inv of backfilled) {
          logAudit({
            type: 'partner_commission_accrued',
            userId: refereeUserId,
            message: `Backfilled accrual for invoice ${inv.id} after back-attribution (session ${session.id})`,
          });
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'promo code lookup failed';
      logAudit({
        type: 'partner_back_attribute_error',
        userId: refereeUserId,
        message: `Promo code ${promoCodeId} on session ${session.id}: ${message}`,
      });
    }
  }
}

export async function POST(request: NextRequest) {
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing Stripe-Signature header' }, { status: 400 });
  }

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invalid signature';
    return NextResponse.json({ error: `Signature verification failed: ${message}` }, { status: 400 });
  }

  // --- Idempotency + ordering -------------------------------------------
  // Stripe retries any non-2xx and can deliver events out of order. Without
  // these guards a retried event double-applies and an out-of-order replay
  // (old 'active' after 'deleted') silently re-grants premium to a
  // canceled user.
  const db = getDb();
  const subscriptionId = extractSubscriptionId(event);

  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO stripe_webhook_events (id, type, subscription_id, created, processed_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(event.id, event.type, subscriptionId, event.created, nowIso()) as {
    changes: number | bigint;
  };
  if (Number(inserted.changes) === 0) {
    // Already recorded → this is a redelivery/retry of a handled event.
    return NextResponse.json({ received: true, duplicate: true });
  }

  if (subscriptionId && LIFECYCLE_EVENT_TYPES.has(event.type)) {
    // Compare only against other LIFECYCLE events. Invoice events also record a
    // subscription_id (they carry one, and ops queries want it), but an
    // invoice.paid stamped a second later than the customer.subscription.updated
    // it accompanies says nothing about which subscription STATE we last
    // applied — counting it here would drop that update as 'stale' and leave a
    // recovered member on 'public', which is the exact failure this guard is
    // meant to prevent.
    const newest = db
      .prepare(
        `SELECT MAX(created) AS m FROM stripe_webhook_events
         WHERE subscription_id = ? AND id <> ?
           AND type IN (${LIFECYCLE_EVENT_TYPE_PLACEHOLDERS})`,
      )
      .get(subscriptionId, event.id, ...LIFECYCLE_EVENT_TYPE_LIST) as
      | { m: number | null }
      | undefined;
    if (newest?.m != null && newest.m > event.created) {
      logAudit({
        type: 'stripe_webhook_stale_skipped',
        message: `Skipped stale ${event.type} (created=${event.created}) for sub ${subscriptionId}; a newer event (created=${newest.m}) was already processed`,
      });
      return NextResponse.json({ received: true, stale: true });
    }
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        // Stamp partner attribution from a typed-in promo code BEFORE the
        // subscription sync runs — syncSubscriptionToUser snapshots the user
        // row once at its top, so the referred_by_code we set here is what
        // its referral-processing branch reads.
        await maybeBackAttributeFromCheckoutSession(session);
        const subscriptionId =
          typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
        if (subscriptionId) {
          // Expand pending_setup_intent so syncSubscriptionToUser can decide the
          // payment-setup gate without a second Stripe call. By the time this
          // event fires, hosted Checkout has confirmed the SetupIntent, so it is
          // typically cleared to null (→ ready) here.
          const subscription = await getStripe().subscriptions.retrieve(subscriptionId, {
            expand: ['pending_setup_intent'],
          });
          // Resolve the card the trial's SetupIntent authorized so the sync can
          // wire it as the explicit default PM. Only trials carry a session-level
          // setup_intent; a no-trial checkout has a payment_intent instead and
          // Stripe sets the default from the payment, so this is null there.
          // Best-effort: on any lookup failure fall back to Stripe's native wiring.
          let setupPaymentMethodId: string | null = null;
          const siRef = session.setup_intent;
          const siId = typeof siRef === 'string' ? siRef : siRef?.id ?? null;
          if (siId) {
            try {
              const si = await getStripe().setupIntents.retrieve(siId);
              setupPaymentMethodId =
                typeof si.payment_method === 'string'
                  ? si.payment_method
                  : si.payment_method?.id ?? null;
            } catch {
              // Non-fatal — the sync still runs; the default just isn't force-wired.
            }
          }
          // syncSubscriptionToUser drives the welcome internally via the
          // CAS-based maybeSendPaidWelcomeEmail, so this handler no longer
          // needs to pre-snapshot any state.
          await syncSubscriptionToUser(subscription, { setupPaymentMethodId });
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.resumed':
      case 'customer.subscription.paused': {
        await syncSubscriptionToUser(event.data.object as Stripe.Subscription);
        break;
      }
      case 'customer.subscription.deleted': {
        const deleted = event.data.object as Stripe.Subscription;
        await clearSubscriptionFromUser(deleted);
        // Whatever was still being retried on this subscription is not coming
        // back. This is the event that turns "Stripe is still trying" into
        // revenue actually lost, and without it every open decline on a
        // cancelled subscription would sit in the report as recoverable forever.
        const lostToCancel = markDeclinesLostForSubscription(deleted.id, 'canceled');
        if (lostToCancel > 0) {
          logAudit({
            type: 'payment_decline_lost',
            message: `Subscription ${deleted.id} ended with ${lostToCancel} declined attempt(s) unpaid`,
          });
        }
        break;
      }
      case 'invoice.paid': {
        // Creator Partner commission accrual (Phase 3). Every paid invoice
        // whose customer was referred by a creator partner earns a
        // commission ledger row via UNIQUE(stripe_invoice_id) — retries
        // and out-of-order deliveries are safe.
        const invoice = event.data.object as Stripe.Invoice;
        // Append-only economic-retention ledger. Unlike first_payment_at, this
        // records every successful subscription invoice so reporting can count
        // real renewals rather than infer them from remaining entitlement.
        const paidCustomerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
        const paidUser = paidCustomerId ? findUserByCustomerIdIncludingDeleted(paidCustomerId) : null;
        const paidSubId = readInvoiceSubscriptionId(invoice);
        if (paidUser && paidSubId) {
          const periodEnd = readInvoicePeriodEndUnix(invoice);
          // `total` (after discounts, before account credit) goes LAST, after
          // every field the readers already parse. It is what tells a $0
          // invoice a discount covered from one account credit paid
          // (isNothingOwedInvoice in core/subscriptionPayments.ts), which
          // `amount=` alone cannot.
          logAudit({
            type: 'stripe_invoice_paid',
            userId: paidUser.id,
            email: paidUser.email,
            message: `Invoice ${invoice.id} paid for sub ${paidSubId} amount=${invoice.amount_paid} billing_reason=${invoice.billing_reason ?? 'unknown'} period_end=${periodEnd ?? 'unknown'} price=${paidUser.stripe_price_id ?? 'unknown'} total=${invoice.total ?? 'unknown'}`,
          });
        }
        // The money arrived after all: close out every declined attempt on this
        // invoice. Runs for EVERY paid invoice and is a no-op for the
        // overwhelming majority, which never declined — that is cheaper than
        // trying to guess which ones did, and it is the only thing that
        // distinguishes revenue recovered from revenue lost.
        if (invoice.id) {
          const closedDeclines = resolveDeclinesForInvoice(invoice.id, {
            recoveredAmount: typeof invoice.amount_paid === 'number' ? invoice.amount_paid : null,
          });
          if (closedDeclines > 0) {
            logAudit({
              type: 'payment_decline_recovered',
              userId: paidUser?.id,
              email: paidUser?.email,
              message: `Invoice ${invoice.id} paid after ${closedDeclines} declined attempt(s)`,
            });
          }
        }
        // Flag a payment on a deleted account before anything else runs. The
        // branches below all no-op for one; this is what stops that no-op from
        // being invisible. Partner commission still accrues either way — the
        // partner earned it, and that ledger is about them, not the customer.
        auditPaymentOnDeletedAccount(invoice);
        const outcome = await maybeAccruePartnerCommission(invoice);
        if (outcome.kind === 'accrued') {
          logAudit({
            type: 'partner_commission_accrued',
            message: `Invoice ${invoice.id}: accrued ${outcome.commissionAmount} on billed ${outcome.billedAmount} ${outcome.currency}`,
          });
        }
        // Orphaned-payment recovery. A paid invoice normally arrives alongside a
        // customer.subscription.* event that decides the tier — but when Stripe
        // has already canceled the subscription for nonpayment, paying its
        // still-open invoice emits NOTHING else. Without this the member stays
        // on 'public' having paid in full.
        const recovered = await maybeRecoverOrphanPayment(invoice);
        // A member who rescued this invoice with a new method renews on it from
        // now on, instead of on the method that failed. A no-op for a renewal
        // charged to the subscription's own card, and for an orphan recovery,
        // whose old subscription is canceled and whose new one is already built
        // on the paying card.
        await maybeRenewOnMethodThatPaid(invoice, paidUser);
        // Record that money actually moved. Runs before the email below because
        // it is the stamp the admin headcount reads: it promotes the member off
        // the Converting line and onto Full Subscriber.
        await maybeStampFirstPayment(invoice);
        // A referred member's charge cleared: reward their referrer now, not
        // when the trial flipped to active an hour before the charge.
        await maybeRewardReferrerOnPaidInvoice(invoice);
        // Trial-conversion confirmation — the success bookend to the
        // trial-conversion dunning email in invoice.payment_failed below.
        // Self-classifying and CAS-latched, so it no-ops on the renewals and
        // prorations that also land here.
        //
        // Suppressed on a recovery. The invoice that gets orphan-recovered IS
        // usually the trial-conversion one, so this would fire — and land
        // beside the welcome-back the recovery's own sync just sent, 0.4s
        // apart. Two emails is the smaller problem: "your trial just became a
        // full membership" is simply the wrong story for someone whose
        // subscription was cancelled and rebuilt days later, and the
        // welcome-back is the one that tells them to regenerate the API key the
        // tier drop revoked.
        await maybeSendTrialConvertedEmail(
          invoice,
          recovered
            ? { suppressedBy: 'orphan recovery sent the welcome-back email instead' }
            : undefined,
        );
        break;
      }
      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        // Which invoice this charge paid. Not `charge.invoice`: the event is
        // rendered in the webhook endpoint's API version, and basil removed
        // that field from the Charge, so reading it alone logged every
        // subscription refund as a one-off charge and skipped the commission
        // reversal below. The lookup re-reads the charge through our pinned
        // client when the payload can't say, and never throws.
        const paidInvoice = await lookupChargeInvoice(getStripe(), charge);
        const invoiceId = paidInvoice.kind === 'invoice' ? paidInvoice.invoiceId : null;

        // Record the refund itself, unconditionally. Stripe leaves a refunded
        // invoice's status as 'paid' (the refund lives on the charge), so
        // without this row a refund is invisible to scripts/diagnose-user.mts:
        // the operator reading an account sees the money leave with nothing
        // explaining it. Logged BEFORE the commission work below, and
        // independent of it — most refunds have no referrer to reverse, and
        // the refund is a fact even if that lookup throws.
        const customerId =
          typeof charge.customer === 'string' ? charge.customer : charge.customer?.id ?? null;
        // Includes deleted accounts: this is an audit row, not an entitlement.
        // A refund to someone who has since deleted their account is exactly
        // when the operator most needs the row attributed to a name rather than
        // a bare customer id.
        const refundedUser = customerId
          ? findUserByCustomerIdIncludingDeleted(customerId)
          : null;
        logAudit({
          type: 'refund_issued',
          userId: refundedUser?.id,
          email: refundedUser?.email,
          // Names the invoice, or says why it couldn't. Read back by
          // scripts/repair-refund-commissions.mts.
          message: refundAuditMessage(charge, paidInvoice),
        });

        // A full refund the customer asked for, given outside the money-back
        // flow, is a courtesy refund (docs/refund-requests.md): their one
        // refund. Recorded where the guarantee's one-refund limit looks
        // (core/courtesyRefunds.ts), so they can't get a second through it.
        // Best-effort, like the row above: a miss is caught by
        // scripts/backfill-courtesy-refunds.mts, which re-reads Stripe.
        try {
          const courtesy = await recordCourtesyRefundForCharge(getStripe(), charge, {
            invoice: paidInvoice,
            user: refundedUser ? { id: refundedUser.id, email: refundedUser.email } : null,
            nowIso: nowIso(),
          });
          if (courtesy.state === 'recorded') {
            logAudit({
              type: 'courtesy_refund_recorded',
              userId: refundedUser?.id,
              email: refundedUser?.email,
              message:
                `Charge ${charge.id} refunded in full at the customer's request, outside the money-back ` +
                'guarantee: their one refund. The guarantee is off for this account, email and card.',
            });
          }
        } catch (err) {
          logAudit({
            type: 'courtesy_refund_record_failed',
            userId: refundedUser?.id,
            email: refundedUser?.email,
            message:
              `Could not check the refund on charge ${charge.id} for a courtesy refund: ` +
              `${err instanceof Error ? err.message : String(err)}. ` +
              'Run make backfill-courtesy-refunds (a dry run), then YES=1, to record it.',
          });
        }

        // Any refund on a paid invoice reverses that invoice's accrued
        // commission. Partial vs full refund is treated identically —
        // the whole commission flips to 'reversed'. Anything already
        // marked 'paid' (out the door) needs a manual clawback.
        if (invoiceId) {
          const reversed = reversePartnerCommissionsForInvoice(invoiceId);
          if (reversed > 0) {
            logAudit({
              type: 'partner_commission_reversed',
              message: `Charge ${charge.id} refunded on invoice ${invoiceId}; ${reversed} commission(s) reversed`,
            });
          }
        }
        break;
      }
      case 'charge.dispute.created': {
        // A chargeback usually means Stripe pulls the money back. Reverse
        // proactively so we don't pay out a commission we're about to lose.
        // If the dispute is later WON (`charge.dispute.closed` with
        // status=won), operator can restore via a manual UPDATE — most
        // disputes on trading-tool subs are lost, so revert is the right
        // default.
        const dispute = event.data.object as Stripe.Dispute;
        const chargeId =
          typeof dispute.charge === 'string' ? dispute.charge : dispute.charge?.id ?? null;
        if (chargeId) {
          try {
            const charge = await getStripe().charges.retrieve(chargeId);
            const invoiceId =
              typeof charge.invoice === 'string' ? charge.invoice : charge.invoice?.id ?? null;
            if (invoiceId) {
              const reversed = reversePartnerCommissionsForInvoice(invoiceId);
              if (reversed > 0) {
                logAudit({
                  type: 'partner_commission_reversed',
                  message: `Dispute ${dispute.id} opened on invoice ${invoiceId}; ${reversed} commission(s) reversed`,
                });
              }
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : 'charge lookup failed';
            logAudit({
              type: 'partner_commission_reverse_error',
              message: `Dispute ${dispute.id} charge lookup failed: ${message}`,
            });
          }
        }
        break;
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
        const user = customerId ? findUserByCustomerId(customerId) : null;
        // Version-tolerant read — see core/stripeInvoice.ts. Getting this
        // wrong is not cosmetic: a null here silently skipped the
        // trial-conversion branch below, so every trialer whose first charge
        // declined got the renewal-framed dunning email.
        const invoiceSub = readInvoiceSubscriptionId(invoice);

        // Trial-conversion failures need different copy than renewal failures: a
        // trialer never "subscribed", so the renewal-framed nudge confuses (and
        // can alarm) them. Detected order-independently from the sub's trial_end
        // vs this invoice (core/trialDunning). Resolved ONCE here rather than
        // inside the email branch because the decline record below needs the same
        // answer — a declined first charge is a lost CONVERSION, a declined
        // renewal is a customer walking out, and the report keeps them apart.
        // Best-effort: null means "could not tell", and both consumers degrade
        // to the renewal reading rather than guessing.
        let trialConversion: boolean | null = null;
        try {
          if (invoiceSub) {
            const sub = await getStripe().subscriptions.retrieve(invoiceSub);
            trialConversion = isTrialConversionFailure({
              trialEndUnix: typeof sub.trial_end === 'number' ? sub.trial_end : null,
              invoiceCreatedUnix: typeof invoice.created === 'number' ? invoice.created : null,
              billingReason: invoice.billing_reason ?? null,
            });
          }
        } catch {
          // Non-fatal — the email falls back to the renewal frame, the decline
          // record falls back to inferring the kind from invoice history.
        }

        // If a payment-recovery grace window is currently open for this account
        // (set by the past_due subscription sync for an established renewal
        // failure), tell the member their access is retained until it ends rather
        // than implying an immediate downgrade. Null when no window is open —
        // including the race where the subscription.updated sync hasn't landed
        // yet, in which case the email falls back to tense-neutral wording (never
        // a false downgrade claim).
        const graceUntilIso = user
          ? graceWindowEndIso(user.payment_grace_started_at, getPaymentGraceDays(), Date.now())
          : null;

        // Capture the reason BEFORE anything that can fail, and regardless of
        // whether the customer maps to a live account: an unattributed decline is
        // still money that did not arrive.
        const declineCategory = await recordInvoiceDecline({
          invoice,
          invoiceSub,
          user,
          customerId: customerId ?? null,
          trialConversion,
          graceUntilIso,
        });

        if (user) {
          logAudit({
            type: 'stripe_payment_failed',
            userId: user.id,
            email: user.email,
            message: invoiceSub
              ? `Invoice ${invoice.id} payment failed for sub ${invoiceSub} (attempt ${invoice.attempt_count})`
              : `Invoice ${invoice.id} payment failed (attempt ${invoice.attempt_count})`,
          });

          // Only email on the first failure for this invoice. Smart Retries
          // emit additional invoice.payment_failed events with attempt_count
          // 2, 3, ... — re-sending on each would spam the customer.
          if (invoice.attempt_count === 1) {
            const amountFormatted = formatInvoiceAmount(invoice);
            // Best-effort: name the exact card that just failed and give Stripe's
            // next automatic-retry date so the nudge is specific. A Stripe hiccup
            // resolving the card must never block the email, so fall back to
            // neutral phrasing (null) on any error.
            let card: { brand: string | null; last4: string } | null = null;
            try {
              card = await resolveSubscriptionCard(getStripe(), invoiceSub, customerId ?? null);
            } catch {
              // Non-fatal — the nudge still sends without naming the card.
            }
            const nextAttemptIso =
              typeof invoice.next_payment_attempt === 'number'
                ? new Date(invoice.next_payment_attempt * 1000).toISOString()
                : null;
            // An unresolved trial check (null) sends the renewal-framed email —
            // the same fallback this branch had before the check was hoisted.
            const trialConversionEmail = trialConversion === true;

            // Our signed /pay link for this invoice (core/payLink.ts): one click
            // to Stripe's payment page without a Stripe URL in the email, which
            // is what spam filters read as phishing. A missing signing secret
            // must not cost the member the email, so it falls back to the
            // account page, whose billing portal lists the same invoice.
            let payUrl: string | null = null;
            try {
              payUrl = invoice.id ? buildPayUrl(getAppUrl(), invoice.id) : null;
            } catch {
              payUrl = null;
            }

            const failedEmailArgs = {
              amountFormatted,
              cardBrand: card?.brand ?? null,
              cardLast4: card?.last4 ?? null,
              nextAttemptIso,
              graceUntilIso,
              // The category is what stops us telling a member with an empty
              // account to fix a card that works.
              declineCategory,
              payUrl,
            };
            try {
              if (trialConversionEmail) {
                await sendTrialConversionFailedEmail(user.email, failedEmailArgs);
              } else {
                await sendPaymentFailedEmail(user.email, failedEmailArgs);
              }
              logAudit({
                type: 'payment_failed_email_sent',
                userId: user.id,
                email: user.email,
                message: `Sent ${trialConversionEmail ? 'trial-conversion ' : ''}payment-failed email for invoice ${invoice.id}`,
              });
            } catch (err) {
              const message = err instanceof Error ? err.message : 'payment-failed email send failed';
              logAudit({
                type: 'payment_failed_email_error',
                userId: user.id,
                email: user.email,
                message: `Payment-failed email send failed for invoice ${invoice.id}: ${message}`,
              });
              // Swallow — the audit row above records the underlying failure;
              // the email is a courtesy nudge on top of Stripe's own dunning
              // emails, so a transient Resend error must not 500 the webhook
              // (which would make Stripe retry and double-log).
            }
          }
        }
        break;
      }
      case 'invoice.marked_uncollectible':
      case 'invoice.voided': {
        // The invoice itself died. Observability only — nothing is granted or
        // revoked here (the subscription events do that) — but it is the moment
        // a declined charge stops being recoverable, and the decline report
        // would otherwise carry it as still in flight.
        const dead = event.data.object as Stripe.Invoice;
        if (dead.id) {
          const closed = markDeclinesLostForInvoice(
            dead.id,
            event.type === 'invoice.voided' ? 'voided' : 'uncollectible',
          );
          if (closed > 0) {
            logAudit({
              type: 'payment_decline_lost',
              message: `Invoice ${dead.id} ${event.type === 'invoice.voided' ? 'voided' : 'written off'} with ${closed} declined attempt(s) unpaid`,
            });
          }
        }
        break;
      }
      case 'setup_intent.succeeded': {
        // A trial's future-payment setup just completed — including a 3DS step-up
        // the customer finished after leaving Checkout, or an async confirmation.
        // Re-sync the subscription so the payment-setup gate re-evaluates and
        // grants the tier now that the card is authorized. We re-read the LIVE
        // subscription (with pending_setup_intent expanded), so this is correct
        // regardless of event ordering: if the sub is meanwhile past_due/canceled
        // it grants nothing. If we haven't recorded the subscription yet, the
        // forthcoming customer.subscription.* event will grant it (setup is now
        // succeeded, so its pending_setup_intent is cleared → ready).
        const si = event.data.object as Stripe.SetupIntent;
        const customerId =
          typeof si.customer === 'string' ? si.customer : si.customer?.id ?? null;
        const user = customerId ? findUserByCustomerId(customerId) : null;
        if (user?.stripe_subscription_id) {
          const subscription = await getStripe().subscriptions.retrieve(
            user.stripe_subscription_id,
            { expand: ['pending_setup_intent'] },
          );
          const pmId =
            typeof si.payment_method === 'string'
              ? si.payment_method
              : si.payment_method?.id ?? null;
          await syncSubscriptionToUser(subscription, { setupPaymentMethodId: pmId });
        }
        break;
      }
      case 'setup_intent.setup_failed': {
        // The future-payment setup failed (bad card, failed 3DS, Radar block).
        // There's nothing to revoke — an unready trial was never granted access —
        // so this is observability only; Stripe's own dunning/customer emails
        // prompt the card fix, and a later setup_intent.succeeded re-syncs.
        const si = event.data.object as Stripe.SetupIntent;
        const customerId =
          typeof si.customer === 'string' ? si.customer : si.customer?.id ?? null;
        // Includes deleted accounts: audit attribution only, same as the refund
        // row above. Nothing here grants or sends.
        const user = customerId ? findUserByCustomerIdIncludingDeleted(customerId) : null;
        const reason =
          si.last_setup_error?.decline_code || si.last_setup_error?.code || 'unknown';
        logAudit({
          type: 'stripe_setup_intent_failed',
          userId: user?.id,
          email: user?.email,
          message: `SetupIntent ${si.id} failed for customer ${customerId ?? 'unknown'} (${reason})`,
        });
        break;
      }
      default:
        // Unhandled event types are acknowledged; Stripe will not retry.
        break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'webhook handler error';
    // Handling failed — drop the idempotency row so Stripe's retry is
    // actually reprocessed instead of being skipped as a duplicate.
    try {
      db.prepare('DELETE FROM stripe_webhook_events WHERE id = ?').run(event.id);
    } catch {
      /* best effort; a stuck row only blocks retries of this one event */
    }
    logAudit({ type: 'stripe_webhook_error', message: `${event.type}: ${message}` });
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
