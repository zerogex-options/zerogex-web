import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getDb } from '@/core/db';
import { appendAuditEvent, getClientIp, requireSession, validateCsrf } from '@/core/serverAuth';
import { FOUNDING_LOCKIN_DEADLINE_ISO, isFoundingLockinOpen } from '@/core/foundingLockin';
import {
  getActivePromoCouponId,
  getAppUrl,
  getFoundingIntroCouponId,
  getFoundingPromoCode,
  getOpenSale,
  getStripe,
  getWinbackCouponId,
  isBillableTier,
  isBillingCadence,
  isPaidSignupDisabled,
  isSkuSellable,
  skuHasFreeTrial,
  skuHasMoneyBackGuarantee,
  skuToPriceId,
  type BillableTier,
  type BillingCadence,
} from '@/core/stripe';
import { MONEY_BACK_GUARANTEE_DAYS } from '@/core/billingPlans';
import { SALE_REFUSAL_MESSAGE, decideSaleCheckout, getSale, type SaleId } from '@/core/sale';
import { checkoutSubmitMessage, type CheckoutProtection } from '@/core/checkoutDisclosure';
import { normalizeLocale } from '@/core/i18n/locales';
import { getRefereeCouponId, isReferralProgramEnabled } from '@/core/referrals';
import { resolveRefereeBonusCoupon, splitRefereeBonus } from '@/core/refereeBonus';
import { shouldRestoreFoundingRate } from '@/core/foundingRestore';
import { hasEverPaid } from '@/core/paidHistory';
import { hasPriorMoneyBackRefund } from '@/core/moneyBackServer';
import {
  findCreatorByReferralCode,
  getPartnerAudienceCouponId,
  isCreatorPartnerProgramEnabled,
} from '@/core/creatorPartners';
import { getCampaignCouponId, normalizeCampaignCode } from '@/core/campaigns';
import { isUnstartedSubscriptionStatus, releaseUnstartedSubscription } from '@/core/billingUser';
import {
  NO_CARD_TRIAL_METADATA_KEY,
  NO_CARD_TRIAL_SETTINGS,
  inboxHadTrial,
  isNoCardTrialEnabled,
  qualifiesForNoCardTrial,
  type NoCardTrialSibling,
} from '@/core/noCardTrial';

// Stripe renders its own "I agree to the Terms of Service" checkbox when a
// session asks for it, and records the acceptance on the session
// (consent.terms_of_service) — a record held by the processor itself, which is
// the form of evidence an issuer actually weighs in a dispute. It is collected
// here as well as at signup because checkout is the moment money is authorized,
// and because a member who signed up before the signup checkbox existed would
// otherwise reach a charge with nothing recorded anywhere.
//
// Stripe requires a Terms of service URL under Dashboard → Settings → Public
// business information before it will accept the parameter, and rejects the
// whole session-create call when it is missing. Checkout must not break over
// this, so the first such rejection latches the parameter off for the life of
// the process and the session is created again without it. Set the URL in the
// Dashboard and the parameter starts applying on the next deploy or restart,
// with no code change.
let tosConsentUnsupported = false;

function isTosConsentUnsupportedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { type?: string; param?: string; message?: string };
  if (candidate.type !== 'StripeInvalidRequestError') return false;
  const haystack = `${candidate.param ?? ''} ${candidate.message ?? ''}`.toLowerCase();
  return haystack.includes('consent_collection') || haystack.includes('terms of service');
}

// The same degrade-don't-fail rule for the terms line above the Subscribe
// button (custom_text.submit, see core/checkoutDisclosure.ts). The disclosure
// matters, but a checkout that cannot open costs the sale outright, so if
// Stripe ever refuses the parameter the session is created without it and the
// log says so loudly. The pricing page and the post-checkout email carry the
// same terms, so the customer is still told.
let customTextUnsupported = false;

function isCustomTextUnsupportedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { type?: string; param?: string; message?: string };
  if (candidate.type !== 'StripeInvalidRequestError') return false;
  const haystack = `${candidate.param ?? ''} ${candidate.message ?? ''}`.toLowerCase();
  return haystack.includes('custom_text');
}

// Card is collected at checkout (Stripe subscription mode defaults
// payment_method_collection to 'always'); tier is granted immediately
// because the webhook treats 'trialing' as active. Once-per-account: a
// churned member resubscribing has paid_welcome_email_sent_at set, so the
// trial is suppressed below — no farming a fresh free week on every cycle.
// Only the plans BILLING_TRIAL_PLANS names (default: Basic monthly) trial at
// all; every other plan is paid up front under the money-back guarantee — see
// core/billingPlans.ts.
const TRIAL_PERIOD_DAYS = 7;

// Extended trial granted to a verified-never-paid signup who returns through the
// ?reactivate=1 link in the second-touch reactivation email
// (scripts/send-reactivation.mts). That email's whole job is to change the offer
// this cohort already ignored — the standard 7-day trial — into a longer one, so
// the default sits well above TRIAL_PERIOD_DAYS. Operator-overridable via
// REACTIVATION_TRIAL_DAYS in .env.local; keep NEXT_PUBLIC_REACTIVATION_TRIAL_DAYS
// on the pricing client (Client.tsx) in sync so the page shows the same number
// the email promised. Clamped to [TRIAL_PERIOD_DAYS, 90] so a fat-fingered env
// can neither give away a year nor shorten it below the standard trial.
const REACTIVATION_TRIAL_DAYS_DEFAULT = 30;

// Every other account, deleted ones included, whose address could fold to this
// one's under canonicalEmail: the same domain, or either Gmail domain for a
// Gmail address. The exact match is made by core/noCardTrial.inboxHadTrial;
// this only narrows the rows it reads. Deleted accounts stay in on purpose, or
// deleting the old account would hand the inbox a fresh trial.
function siblingAccountsOnInbox(
  db: ReturnType<typeof getDb>,
  userId: string,
  email: string,
): NoCardTrialSibling[] {
  const at = email.lastIndexOf('@');
  if (at <= 0) return [];
  const domain = email.slice(at + 1).trim().toLowerCase();
  const domains = domain === 'gmail.com' || domain === 'googlemail.com' ? ['gmail.com', 'googlemail.com'] : [domain];
  return db
    .prepare(
      `SELECT email, paid_welcome_email_sent_at, subscription_lapsed FROM users
        WHERE id != ? AND lower(substr(email, instr(email, '@') + 1)) IN (${domains.map(() => '?').join(', ')})`,
    )
    .all(userId, ...domains) as NoCardTrialSibling[];
}
function getReactivationTrialDays(): number {
  const raw = Number(process.env.REACTIVATION_TRIAL_DAYS);
  if (!Number.isFinite(raw)) return REACTIVATION_TRIAL_DAYS_DEFAULT;
  return Math.max(TRIAL_PERIOD_DAYS, Math.min(90, Math.floor(raw)));
}

// Stripe rejects a trial_end that's effectively now; require at least a
// 48h cushion so timezone slop / clock skew can't push it past the cutoff
// between this branch and the API call.
const MIN_TRIAL_END_BUFFER_MS = 48 * 60 * 60 * 1000;

type UserBillingRow = {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  founding_eligible: number;
  // Proof this account actually redeemed the founding offer (vs merely being
  // invited to). Drives founding-rate restoration for a lapsed founder — see
  // core/foundingRestore.ts for why this column, and not founding_eligible.
  founding_member_started_at: string | null;
  email_verified_at: string | null;
  referred_by_code: string | null;
  paid_welcome_email_sent_at: string | null;
  subscription_lapsed: number;
  winback_email_sent_at: string | null;
  reactivation_email_sent_at: string | null;
  first_payment_at: string | null;
};

// A bank debit (or another delayed method) keeps the subscription `incomplete`
// for days while the money is on its way. That is a payment, not a decline, so
// it counts as live.
function firstPaymentInFlight(subscription: Stripe.Subscription): boolean {
  const invoice = subscription.latest_invoice;
  if (!invoice || typeof invoice === 'string') return false;
  const intent = invoice.payment_intent;
  return !!intent && typeof intent !== 'string' && intent.status === 'processing';
}

// Retires the never-started subscription a declined first payment left on the
// member's row (core/billingUser.ts isUnstartedSubscriptionStatus), so their
// next try opens a fresh Checkout instead of being refused. Stripe is the
// authority: a subscription that turns out to be live after all (paid from the
// emailed invoice link with the webhook still on its way, or a bank payment
// still clearing) is left alone and reported 'live'.
//
// Closing the Checkout page that created the subscription is how Stripe ends
// it: the subscription goes straight to incomplete_expired (and Stripe refuses
// to cancel it while that page is open). Every open Checkout page on the
// customer is closed, since the member is starting over and a page left open
// could still be paid alongside the new one. Only a subscription that is still
// incomplete after that, one no open page created, is canceled outright, and
// its row is then left for the webhook's deletion handler, which releases it
// without counting it as churn. Releasing it here first would read to that
// handler as a member who left.
async function retireUnstartedSubscription(input: {
  userId: string;
  email: string;
  ip: string;
  customerId: string | null;
  subscriptionId: string;
}): Promise<'retired' | 'live' | 'error'> {
  const stripe = getStripe();
  let finalStatus = 'canceled';
  let canceledHere = false;
  try {
    let subscription: Stripe.Subscription | null = null;
    try {
      subscription = await stripe.subscriptions.retrieve(input.subscriptionId, {
        expand: ['latest_invoice.payment_intent'],
      });
    } catch (err) {
      if ((err as { code?: string } | undefined)?.code !== 'resource_missing') throw err;
    }
    if (subscription) {
      if (
        (subscription.status !== 'canceled' && !isUnstartedSubscriptionStatus(subscription.status)) ||
        firstPaymentInFlight(subscription)
      ) {
        return 'live';
      }
      finalStatus = subscription.status;
      if (subscription.status === 'incomplete') {
        if (input.customerId) {
          const open = await stripe.checkout.sessions.list({
            customer: input.customerId,
            status: 'open',
            limit: 100,
          });
          for (const session of open.data) {
            await stripe.checkout.sessions.expire(session.id);
          }
        }
        const after = await stripe.subscriptions.retrieve(subscription.id);
        finalStatus = after.status;
        if (after.status === 'incomplete') {
          finalStatus = (await stripe.subscriptions.cancel(subscription.id)).status;
          canceledHere = true;
        } else if (after.status !== 'canceled' && !isUnstartedSubscriptionStatus(after.status)) {
          // Paid in the moment between the two reads.
          return 'live';
        }
      }
    }
  } catch (err) {
    appendAuditEvent({
      type: 'billing_unstarted_subscription_retire_error',
      userId: input.userId,
      email: input.email,
      ip: input.ip,
      message: `Could not retire never-started subscription ${input.subscriptionId}: ${err instanceof Error ? err.message : 'unknown error'}`,
    });
    return 'error';
  }

  if (!canceledHere) {
    releaseUnstartedSubscription({
      userId: input.userId,
      subscriptionId: input.subscriptionId,
      status: finalStatus,
      nowIso: new Date().toISOString(),
    });
  }
  appendAuditEvent({
    type: 'billing_unstarted_subscription_retired',
    userId: input.userId,
    email: input.email,
    ip: input.ip,
    message: `Retired never-started subscription ${input.subscriptionId} (now ${finalStatus}) so a fresh checkout can open`,
  });
  return 'retired';
}

export async function POST(request: NextRequest) {
  if (!validateCsrf(request)) {
    return NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403 });
  }

  if (isPaidSignupDisabled()) {
    return NextResponse.json(
      { error: 'Subscriptions are temporarily unavailable. Please try again later.' },
      { status: 503 },
    );
  }

  const actor = await requireSession();
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  if (actor.user.tier === 'admin') {
    return NextResponse.json({ error: 'Admin accounts cannot subscribe.' }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    tier?: unknown;
    cadence?: unknown;
    foundingCode?: unknown;
    winback?: unknown;
    reactivate?: unknown;
    sale?: unknown;
    blackFriday?: unknown;
  };

  if (!isBillableTier(body.tier)) {
    return NextResponse.json({ error: 'tier must be one of basic, pro' }, { status: 400 });
  }
  if (!isBillingCadence(body.cadence)) {
    return NextResponse.json(
      { error: 'cadence must be one of monthly, quarterly, annual' },
      { status: 400 },
    );
  }
  const tier: BillableTier = body.tier;
  const cadence = body.cadence;
  // A cadence whose Stripe prices aren't configured yet (quarterly, before its
  // STRIPE_PRICE_*_QUARTERLY keys are set) is refused here, before a Stripe
  // customer is touched, rather than failing deep in the session create.
  if (!isSkuSellable({ tier, cadence })) {
    return NextResponse.json(
      { error: 'That plan is not available right now. Please choose another billing period.' },
      { status: 400 },
    );
  }
  const foundingCode =
    typeof body.foundingCode === 'string' && body.foundingCode.length > 0
      ? body.foundingCode
      : null;
  // Intent flag from the ?winback=1 link in the win-back email. It only signals
  // "the user came back through the win-back offer" — the actual entitlement is
  // re-derived server-side below from the account's churn state, never trusted
  // from the client.
  const winbackRequested = body.winback === true || body.winback === '1';
  // Intent flag from the ?reactivate=1 link in the second-touch reactivation
  // email. Same discipline as winback: it only marks "came back through the
  // reactivation offer"; the extended-trial entitlement is re-derived
  // server-side below from reactivation_email_sent_at + trial eligibility, never
  // trusted from the client.
  const reactivationRequested = body.reactivate === true || body.reactivate === '1';
  // The sale the member picked on the pricing page (its id, core/sale.ts). Like
  // the two flags above it grants nothing alone: decideSaleCheckout below
  // re-derives the entitlement from the sale window and the account. What it
  // adds is the member's choice on Basic monthly (the sale price today instead
  // of the free trial), and a refusal, rather than a different price, if that
  // sale closed after the page was loaded. A page from before the sales were
  // generalized sent blackFriday: true; it still asks for the Black Friday sale,
  // which is over, so it is refused rather than sold another sale's price. An
  // id that names no sale is refused the same way.
  const requestedSaleId: string | null =
    typeof body.sale === 'string' && body.sale.length > 0
      ? body.sale
      : body.blackFriday === true
        ? ('black_friday_2026' satisfies SaleId)
        : null;
  const saleRequested = requestedSaleId !== null;

  const db = getDb();
  const row = db
    .prepare(
      'SELECT stripe_customer_id, stripe_subscription_id, subscription_status, founding_eligible, founding_member_started_at, email_verified_at, referred_by_code, paid_welcome_email_sent_at, subscription_lapsed, winback_email_sent_at, reactivation_email_sent_at, first_payment_at FROM users WHERE id = ?',
    )
    .get(actor.user.id) as UserBillingRow | undefined;

  if (row?.stripe_subscription_id) {
    // A subscription whose first payment never went through is not one the
    // member has: retire it and carry on to a fresh checkout. Before this, a
    // declined card left the member refused here for good.
    const outcome = isUnstartedSubscriptionStatus(row.subscription_status)
      ? await retireUnstartedSubscription({
          userId: actor.user.id,
          email: actor.user.email,
          ip: getClientIp(request),
          customerId: row.stripe_customer_id,
          subscriptionId: row.stripe_subscription_id,
        })
      : 'live';
    if (outcome === 'error') {
      return NextResponse.json(
        { error: "Couldn't reach billing just now. Please try again in a minute." },
        { status: 502 },
      );
    }
    if (outcome === 'live') {
      return NextResponse.json(
        { error: 'You already have an active subscription. Use the billing portal to change plans.' },
        { status: 409 },
      );
    }
    row.stripe_subscription_id = null;
  }

  // Verification gate. The migration backfilled every pre-cutover account, so
  // this only blocks brand-new self-signups who haven't clicked the link yet.
  // The stable `code` lets the pricing client distinguish this from generic
  // failures and surface the "verify your email" banner inline instead of a
  // red error toast.
  if (!row?.email_verified_at) {
    return NextResponse.json(
      {
        error: 'EMAIL_NOT_VERIFIED',
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your email before subscribing.',
      },
      { status: 403 },
    );
  }

  // Win-back entitlement is server-authoritative: the discount only attaches to
  // an account that actually churned (subscription_lapsed=1) AND was sent a
  // win-back email (winback_email_sent_at set by scripts/send-winback.mts).
  // Both conditions together mean this is a genuine ~1-month churner we invited
  // back — not someone who appended ?winback=1 to farm a discount. Once they
  // resubscribe, the webhook flips subscription_lapsed→0 and clears the stamp,
  // so the offer naturally closes after one use.
  const winbackEligible =
    winbackRequested &&
    (row?.subscription_lapsed ?? 0) === 1 &&
    row?.winback_email_sent_at != null;

  // Whether this account has ever held a subscription of ANY kind — including a
  // trial that never converted. The welcome stamp lands on `trialing` and the
  // churn flag lands when Stripe cancels for nonpayment, so both are true of a
  // member who paid nothing. That is the right test for what it gates, and the
  // wrong thing to call "paid": see core/paidHistory.ts.
  //
  // Drives BOTH the trial gate further down AND the referee-coupon gate: the
  // referral bonus is a NEW-customer incentive, so a returning account doesn't
  // get it. Because only first-time users get a trial, gating the referee
  // coupon this way also guarantees the stack-coupon webhook step always has
  // its pre-first-invoice (trialing) window.
  const hasHeldSubscriptionBefore =
    row?.paid_welcome_email_sent_at != null || (row?.subscription_lapsed ?? 0) === 1;

  // Whether money has ever actually cleared. NOT interchangeable with the flag
  // above and never used to gate the trial — loosening that gate to "has paid"
  // would hand a fresh free week to every trialer who lets one lapse. It exists
  // so the audit trail, and the operator tooling reading it, can tell a
  // never-converted trialer apart from a returning payer instead of calling
  // both "prior paid subscription".
  const everPaid = hasEverPaid(db, actor.user.id, row?.first_payment_at ?? null);

  // Founding-rate restoration for a member who redeemed the founding offer and
  // later lapsed — typically involuntarily, when a stolen or expired card ran out
  // Stripe's dunning retries and the subscription was deleted. Server-authoritative
  // and derived purely from persisted account state: there is no request flag to
  // forge, because the entitlement is the founding redemption itself. See
  // core/foundingRestore.ts for why this is not gated on the founding deadline.
  const foundingRestore = shouldRestoreFoundingRate({
    foundingMemberStartedAt: row?.founding_member_started_at ?? null,
    hasActiveSubscription: row?.stripe_subscription_id != null,
  });

  // Resolve any discount before talking to Stripe so we can fail fast on
  // misconfiguration (e.g. founding code accepted but coupon env unset)
  // without leaving a half-created customer behind on retries.
  const resolvedDiscount = resolveDiscount({
    tier,
    cadence,
    foundingCode,
    foundingEligible: (row?.founding_eligible ?? 0) === 1,
    foundingRestore,
    referredByCode: row?.referred_by_code ?? null,
    winbackEligible,
    hasPriorPaid: hasHeldSubscriptionBefore,
  });
  if (!resolvedDiscount.ok) {
    return NextResponse.json({ error: resolvedDiscount.error }, { status: resolvedDiscount.status });
  }

  // Reactivation entitlement is server-authoritative, exactly like win-back
  // above: the extended trial only attaches to an account we actually sent the
  // second-touch reactivation email (reactivation_email_sent_at set by
  // scripts/send-reactivation.mts) AND that is still trial-eligible (no prior
  // paid sub). Both together mean this is a genuine invited-back inactive
  // signup — not someone who appended ?reactivate=1 to farm a longer trial. A
  // returning ex-subscriber (hasHeldSubscriptionBefore) gets no trial at all, so
  // the flag is inert for them.
  const reactivationEligible =
    reactivationRequested &&
    !hasHeldSubscriptionBefore &&
    row?.reactivation_email_sent_at != null;

  // Once-per-account trial gate. Anyone who has previously held a subscription
  // on this account — paid OR a trial that lapsed (computed above as
  // hasHeldSubscriptionBefore) — is ineligible for any trial. Deliberately NOT
  // gated on whether money cleared: a trialer who lets one lapse would
  // otherwise farm a fresh free week every cycle.
  //
  // First-timers get the standard 7-day trial on a TRIAL plan only (Basic
  // monthly by default — skuHasFreeTrial); every other plan is paid up front
  // under the money-back guarantee instead.
  //
  // The one exception is the reactivation offer. That email has already told
  // its recipients, in so many words, "I extended your ZeroGEX free trial" with
  // full access, before the trial was narrowed to one plan — so an invited,
  // verified-eligible member gets the extended trial on whichever plan they pick
  // rather than a promise broken at the checkout page. The cohort is small
  // (never-paid signups the reactivation drip reached) and the entitlement is
  // re-derived server-side exactly as before.
  const planHasTrial = skuHasFreeTrial({ tier, cadence });
  const trialDaysWithoutSale = hasHeldSubscriptionBefore
    ? null
    : reactivationEligible
      ? getReactivationTrialDays()
      : planHasTrial
        ? TRIAL_PERIOD_DAYS
        : null;

  // The sale that is on, if any (core/sale.ts: Black Friday, the holiday
  // sale): its percentage off the first year for a first-time member who pays
  // today. It never comes with a free trial: on a plan that would trial (Basic
  // monthly, or any plan for a reactivation invitee) it applies only when the
  // member picked the sale price, and then the trial is dropped and the payment
  // taken today. It is exclusive, so it replaces whatever resolveDiscount found
  // (a referral bonus, a partner rate) instead of stacking with it, except a
  // campaign rate: an account that signed up through a campaign code keeps it
  // and is never sold the sale (the business card's 50% off the first year is
  // at least as good). Founding and win-back rates never meet it: both belong
  // to accounts that have held a subscription, and the sale is for first-timers
  // only.
  const openSale = getOpenSale();
  const saleDecision = decideSaleCheckout({
    saleOpen:
      openSale !== null && (requestedSaleId === null || openSale.sale.id === getSale(requestedSaleId)?.id),
    firstTime: !hasHeldSubscriptionBefore,
    campaignMember: normalizeCampaignCode(row?.referred_by_code ?? null) !== null,
    trialOtherwise: trialDaysWithoutSale !== null,
    saleRequested,
  });
  if (saleDecision.kind === 'refuse') {
    return NextResponse.json(
      {
        error: SALE_REFUSAL_MESSAGE[saleDecision.reason],
        code: saleDecision.reason === 'closed' ? 'SALE_CLOSED' : 'SALE_NOT_ELIGIBLE',
      },
      { status: saleDecision.reason === 'closed' ? 410 : 403 },
    );
  }
  // A 'sale' decision needs an open sale, and getOpenSale only returns one with
  // its coupon set; the null checks only keep the types honest.
  const appliedSale = saleDecision.kind === 'sale' ? openSale : null;
  const saleCouponId = appliedSale?.couponId ?? null;
  const saleApplied = saleCouponId !== null;
  const discountResult = saleCouponId !== null ? saleDiscount(saleCouponId) : resolvedDiscount;
  const trialDays = saleApplied ? null : trialDaysWithoutSale;

  // Founding members get the deferral-to-July-1 trial instead of the 7-day
  // one. Absolute trial_end (not a day count) so every founding member
  // converges on the same first-charge date regardless of when they
  // activate. Intentionally NOT gated by hasHeldSubscriptionBefore: the
  // deferral is a fixed-deadline founder offer (no recurring-trial-farming
  // risk) and the founding cohort is small and vetted, so a returning
  // founder gets the deferral too. Falls back to trialDays above if the
  // deadline is <48h out or already passed (Stripe would reject the
  // near/past trial_end).
  const foundingDeadlineMs = Date.parse(FOUNDING_LOCKIN_DEADLINE_ISO);
  const foundingTrialEndUnix =
    discountResult.foundingApplied &&
    Number.isFinite(foundingDeadlineMs) &&
    foundingDeadlineMs - Date.now() >= MIN_TRIAL_END_BUFFER_MS
      ? Math.floor(foundingDeadlineMs / 1000)
      : null;

  // The trial without a card (core/noCardTrial.ts): with BILLING_NO_CARD_TRIAL
  // on, a first-time standard trial starts with no card form, and Stripe cancels
  // it at trial end unless the member has added one. Not the founding deferral,
  // not the reactivation trial (its email promises the card at activation), and
  // not an inbox that has had a trial under another address: a card made that
  // pointless to farm, and no card would make it free. Those keep the
  // card-first trial. The sibling lookup only runs when it could matter.
  const noCardEnabled = isNoCardTrialEnabled();
  const couldBeNoCard =
    noCardEnabled && trialDays === TRIAL_PERIOD_DAYS && !foundingTrialEndUnix && !reactivationEligible;
  const siblingHadTrial = couldBeNoCard
    ? inboxHadTrial(actor.user.email, siblingAccountsOnInbox(db, actor.user.id, actor.user.email))
    : false;
  const noCardTrial = qualifiesForNoCardTrial({
    enabled: noCardEnabled,
    trialDays,
    standardTrialDays: TRIAL_PERIOD_DAYS,
    foundingDeferred: foundingTrialEndUnix !== null,
    reactivationTrial: reactivationEligible,
    inboxHadTrial: siblingHadTrial,
  });

  // Paid up front on a plan sold under the money-back guarantee. Never true for
  // a checkout that grants any trial: a plan carries one protection or the
  // other, never both. A returning member buying the trial plan gets neither —
  // they have had their trial — and is simply billed. Nor for a customer who
  // has already used their one refund (this account or this email address;
  // the card is only known once they pay, so that match is made at refund
  // time): the terms line, the banner and the stamp all leave it out rather
  // than promise a refund the Account page would then refuse.
  //
  // A purchase at a sale price (Black Friday, the holiday sale) is never
  // covered, on any plan: sale prices are final. The Black Friday 2026 sale
  // covered them at first; the founder dropped that after several sale buyers
  // refunded within the week. The Terms exclude sale purchases from the
  // guarantee, the pricing page and Stripe's terms line say so before payment
  // ('sale_final' below), and leaving off the money_back stamp is all the
  // refund flow needs: it reads only the stamp (core/moneyBackGuarantee.ts
  // isCoveredStart).
  const guaranteeUsed = hasPriorMoneyBackRefund({
    userId: actor.user.id,
    email: actor.user.email,
    cardFingerprint: null,
    subscriptionId: '',
  });
  const moneyBackCovered =
    !foundingTrialEndUnix &&
    !trialDays &&
    !guaranteeUsed &&
    !saleApplied &&
    skuHasMoneyBackGuarantee({ tier, cadence });

  // What the post-checkout banner should say, decided here because this is the
  // only place that knows what was actually granted — the member lands on the
  // dashboard before the webhook has synced anything to read. Mirrors the
  // subscription_data precedence below exactly: founding deferral, else a day
  // count, else the guarantee, else nothing. Consumed by resolveTrialStartedCopy
  // in app/dashboard/trialStartedCopy.ts.
  const trialParam = foundingTrialEndUnix
    ? 'deferred'
    : trialDays
      ? String(trialDays)
      : moneyBackCovered
        ? 'money_back'
        : 'none';

  // The terms line Stripe prints above the Subscribe button, in the language
  // the member is browsing in (the same `lang` cookie the site renders from).
  const protection: CheckoutProtection = foundingTrialEndUnix
    ? {
        kind: 'trial',
        days: Math.max(1, Math.ceil((foundingTrialEndUnix * 1000 - Date.now()) / 86_400_000)),
      }
    : trialDays
      ? { kind: noCardTrial ? 'trial_no_card' : 'trial', days: trialDays }
      : moneyBackCovered
        ? { kind: 'money_back', days: MONEY_BACK_GUARANTEE_DAYS }
        : saleApplied
          ? { kind: 'sale_final', days: MONEY_BACK_GUARANTEE_DAYS }
          : { kind: 'none' };
  const submitMessage = checkoutSubmitMessage({
    locale: normalizeLocale(request.cookies.get('lang')?.value ?? null),
    cadence,
    protection,
  });

  const stripe = getStripe();
  const appUrl = getAppUrl();

  let customerId = row?.stripe_customer_id ?? null;
  if (customerId) {
    // Verify the cached customer still exists on Stripe before reusing it.
    // Customers can vanish from under us: test-mode artifacts from a
    // previous Stripe env, dashboard deletes, the 5-year inactivity sweep.
    // Without this probe, the next sessions.create blows up with "No such
    // customer" and the user sees the generic "Billing request failed"
    // toast. resource_missing → null the cached id and fall through to
    // re-provision; any other error is real and should propagate.
    try {
      await stripe.customers.retrieve(customerId);
    } catch (err) {
      const code = (err as { code?: string } | undefined)?.code;
      if (code === 'resource_missing') {
        appendAuditEvent({
          type: 'billing_customer_reprovisioned',
          userId: actor.user.id,
          email: actor.user.email,
          ip: getClientIp(request),
          message: `Stripe customer ${customerId} returned resource_missing; provisioning a fresh customer`,
        });
        customerId = null;
      } else {
        throw err;
      }
    }
  }
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: actor.user.email,
      metadata: { user_id: actor.user.id },
    });
    customerId = customer.id;
    db.prepare('UPDATE users SET stripe_customer_id = ?, updated_at = ? WHERE id = ?').run(
      customerId,
      new Date().toISOString(),
      actor.user.id,
    );
  }

  // Race guard against duplicate subscriptions. The stripe_subscription_id check
  // at the top of this route only catches a sub we've already SYNCED locally;
  // between a completed Checkout and its webhook landing that column is still
  // null, so a fast second checkout could mint a SECOND live subscription on the
  // same customer (the zombie/duplicate artifacts scripts/clear-zombie-customers
  // and scripts/dedupe-payment-methods exist to clean up). Stripe is the source
  // of truth, so probe it directly and refuse if the customer already has a
  // non-terminal subscription. Canceled / incomplete_expired subs are NOT
  // blocking — a churned member must be able to resubscribe. Runs only when no
  // sub is synced locally (else the top guard already 409'd), so it adds one
  // list call to genuine first-time / race-window checkouts only.
  const BLOCKING_SUB_STATUSES = new Set<Stripe.Subscription.Status>([
    'trialing',
    'active',
    'past_due',
    'unpaid',
    'paused',
  ]);
  const existingSubs = await stripe.subscriptions.list({
    customer: customerId,
    status: 'all',
    limit: 100,
  });
  if (existingSubs.data.some((s) => BLOCKING_SUB_STATUSES.has(s.status))) {
    appendAuditEvent({
      type: 'billing_checkout_duplicate_blocked',
      userId: actor.user.id,
      email: actor.user.email,
      ip: getClientIp(request),
      message: `Refused new checkout for customer ${customerId}: a non-terminal subscription already exists`,
    });
    return NextResponse.json(
      { error: 'You already have an active subscription. Use the billing portal to change plans.' },
      { status: 409 },
    );
  }

  const sessionParams: Stripe.Checkout.SessionCreateParams = {
    mode: 'subscription',
    customer: customerId,
    client_reference_id: actor.user.id,
    line_items: [{ price: skuToPriceId({ tier, cadence }), quantity: 1 }],
    // Land the just-converted trialer straight in the product they unlocked.
    // The webhook grants the (trialing) tier; ?trial_started=1 both marks the
    // funnel step and tells the middleware to let them through during the brief
    // window before the webhook syncs (see proxy.ts) — it stays set on every
    // path, including the no-trial one, so a resubscriber isn't bounced. The
    // separate ?trial= says WHICH trial (if any) this checkout granted, so the
    // welcome banner can't promise a 7-day window to someone on a 30-day
    // reactivation trial or a charge-free week to someone billed just now.
    // Cancels return to the trial-context pricing page — never the free gamma
    // page — with a friendly "trial hasn't started yet" notice.
    // &card=0 tells the welcome banner the trial started without a card, so it
    // asks for one instead of promising a charge (app/dashboard/trialStartedCopy).
    success_url: `${appUrl}/dashboard?trial_started=1&trial=${trialParam}${noCardTrial ? '&card=0' : ''}`,
    cancel_url: `${appUrl}/pricing?trial=1&checkout_cancelled=1`,
    // Stripe Tax: enabled so the Tax engine evaluates every session. Today
    // we have no tax registrations, so Stripe calculates $0 tax for every
    // jurisdiction and nothing changes on the customer's bill. When we
    // register in a state later (Stripe Dashboard → Tax → Registrations),
    // tax automatically starts being charged for customers in that state
    // without a code redeploy.
    //
    // customer_update.address/name is required when automatic_tax is on
    // with an existing customer: Stripe needs explicit permission to write
    // the address it collects during checkout back to the customer object
    // (otherwise the API errors at session-create time).
    automatic_tax: { enabled: true },
    customer_update: { address: 'auto', name: 'auto' },
    // See isTosConsentUnsupportedError above: omitted once Stripe has told us
    // the Dashboard URL it needs is not set, so a missing setting degrades to
    // the previous behaviour instead of failing checkout.
    ...(tosConsentUnsupported ? {} : { consent_collection: { terms_of_service: 'required' as const } }),
    ...(customTextUnsupported ? {} : { custom_text: { submit: { message: submitMessage } } }),
    // A trial is $0 due today, so 'if_required' means Checkout shows no card
    // form. The subscription's trial_settings below decide what happens at the
    // end if none was added.
    ...(noCardTrial ? { payment_method_collection: 'if_required' as const } : {}),
    subscription_data: {
      metadata: {
        user_id: actor.user.id,
        tier,
        cadence,
        // Sold under the 7-day money-back guarantee. The refund flow reads this
        // (core/moneyBackGuarantee.ts); the payment date is read live from the
        // subscription's invoices, never from here.
        ...(moneyBackCovered ? { money_back: '1' } : {}),
        ...(discountResult.foundingApplied ? { founding: '1' } : {}),
        ...(discountResult.partnerApplied ? { partner_referred: '1' } : {}),
        ...(discountResult.winbackApplied ? { winback: '1' } : {}),
        // Marks a subscription that started from the extended reactivation trial
        // (no discount — the longer trial IS the offer). Observability only.
        ...(reactivationEligible ? { reactivation: '1' } : {}),
        // Second coupon to stack onto the subscription (referee bonus on top of
        // the promo). The webhook applies it while the sub is still trialing,
        // before the first invoice. Checkout can only carry one coupon itself.
        ...(discountResult.stackCouponId ? { stack_coupon: discountResult.stackCouponId } : {}),
        ...(discountResult.campaignApplied && discountResult.campaignCode
          ? { campaign_code: discountResult.campaignCode }
          : {}),
        // Bought at a sale price, and which sale (core/sale.ts). Observability:
        // lets each sale's signups be counted in Stripe (search subscriptions
        // by metadata, e.g. sale:'holiday_2026'). Black Friday signups carry
        // black_friday: '1' instead, from before the sales were generalized.
        ...(appliedSale ? { sale: appliedSale.sale.id } : {}),
        // Started without a card. The webhook copies it onto the users row
        // (no_card_trial_subscription_id), and every trial email and page that
        // would otherwise promise a charge reads it from there.
        ...(noCardTrial ? { [NO_CARD_TRIAL_METADATA_KEY]: '1' } : {}),
      },
      // With no card at trial end, Stripe cancels the subscription: an
      // ordinary customer.subscription.deleted, and the member is back on the
      // free plan. A card added during the trial is wired as the default by
      // the webhook's setup_intent.succeeded path, and the trial converts.
      ...(noCardTrial ? { trial_settings: NO_CARD_TRIAL_SETTINGS } : {}),
      // Stripe accepts only one of trial_end / trial_period_days. Founding
      // members get the absolute July-1 trial_end; everyone else (first-time
      // only) gets the 7-day day-count trial.
      ...(foundingTrialEndUnix
        ? { trial_end: foundingTrialEndUnix }
        : trialDays
          ? { trial_period_days: trialDays }
          : {}),
    },
  };

  if (discountResult.couponId) {
    // Server-applied discount. Disallow Stripe's promo-code field so customers
    // can't stack a second discount on top of an auto-applied promo or a
    // founding rate.
    sessionParams.discounts = [{ coupon: discountResult.couponId }];
  } else {
    sessionParams.allow_promotion_codes = true;
  }

  let session: Stripe.Checkout.Session | null = null;
  // At most one retry per optional parameter (terms consent, the terms line),
  // so the loop is bounded at three attempts and anything else Stripe rejects
  // is rethrown on the first pass exactly as before.
  for (let attempt = 0; attempt < 3 && !session; attempt++) {
    try {
      session = await stripe.checkout.sessions.create(sessionParams);
    } catch (err) {
      // Keyed on what THIS request actually sent, not on the module latch: two
      // checkouts can be in flight when the first one latches, and the second
      // still carries the parameter Stripe is about to reject. Testing the latch
      // here would rethrow that one as a 500 instead of retrying it.
      if (sessionParams.consent_collection && isTosConsentUnsupportedError(err)) {
        // Latch it off so this costs one rejected call per process, not one per
        // checkout, and say plainly in the log what has to be configured — the
        // consent box silently not appearing is exactly the failure this whole
        // change exists to stop.
        tosConsentUnsupported = true;
        console.error(
          '[checkout] Stripe rejected consent_collection[terms_of_service] — set a Terms of service URL in ' +
            'Dashboard → Settings → Public business information to collect terms acceptance at checkout. ' +
            'Proceeding without it.',
          err,
        );
        delete sessionParams.consent_collection;
        continue;
      }
      if (sessionParams.custom_text && isCustomTextUnsupportedError(err)) {
        customTextUnsupported = true;
        console.error(
          '[checkout] Stripe rejected custom_text[submit] — the trial / money-back terms line will not ' +
            'show above the Subscribe button. Proceeding without it.',
          err,
        );
        delete sessionParams.custom_text;
        continue;
      }
      throw err;
    }
  }
  if (!session) {
    return NextResponse.json({ error: 'Stripe did not return a checkout session' }, { status: 502 });
  }

  if (!session.url) {
    return NextResponse.json({ error: 'Stripe did not return a checkout URL' }, { status: 502 });
  }

  // Funnel marker. The webhook later logs stripe_subscription_sync on
  // payment-complete; pairing the two lets us count "started checkout but
  // didn't pay" without scraping the Stripe dashboard.
  appendAuditEvent({
    type: 'billing_checkout_started',
    userId: actor.user.id,
    email: actor.user.email,
    ip: getClientIp(request),
    message: `tier=${tier} cadence=${cadence} heldBefore=${hasHeldSubscriptionBefore ? '1' : '0'} everPaid=${everPaid ? '1' : '0'} founding=${discountResult.foundingApplied ? '1' : '0'} foundingRestore=${foundingRestore ? '1' : '0'} referral=${discountResult.referralApplied ? '1' : '0'} partner=${discountResult.partnerApplied ? '1' : '0'} winback=${discountResult.winbackApplied ? '1' : '0'} reactivate=${reactivationEligible ? '1' : '0'} moneyBack=${moneyBackCovered ? '1' : guaranteeUsed ? 'used' : '0'} campaign=${discountResult.campaignApplied && discountResult.campaignCode ? discountResult.campaignCode : '0'} sale=${appliedSale ? `${appliedSale.sale.id}:${saleRequested ? 'chosen' : 'auto'}` : '0'} trial=${foundingTrialEndUnix ? 'founding_july1' : trialDays ? `${trialDays}d` : '0'} card=${trialDays || foundingTrialEndUnix ? (noCardTrial ? '0' : '1') : 'na'}${noCardEnabled && siblingHadTrial ? ' noCardRefused=inbox' : ''} session=${session.id}`,
  });

  return NextResponse.json({ url: session.url });
}

type DiscountResolution =
  | {
      ok: true;
      // The single coupon attached to the Checkout Session. Stripe allows only
      // ONE discount per Checkout Session, so when two discounts apply (see
      // stackCouponId) this is the one shown at checkout; the other is added to
      // the subscription by the webhook before the first (post-trial) invoice.
      couponId: string | null;
      // A SECOND coupon to stack onto the subscription in addition to couponId.
      // Non-null only for a friend-referred new customer who ALSO qualifies for
      // another offer (the public promo, or the founding rate): the
      // refer-a-friend bonus is additive and stacks on top of it. Carried to
      // the webhook via subscription metadata and applied while the sub is
      // still trialing (before any charge). Null in every single-discount case.
      stackCouponId: string | null;
      foundingApplied: boolean;
      referralApplied: boolean;
      partnerApplied: boolean;
      winbackApplied: boolean;
      campaignApplied: boolean;
      campaignCode: string | null;
    }
  | { ok: false; status: number; error: string };

// The sale's coupon alone: the sale is exclusive, so no second coupon is
// stacked and none of the other offers' flags are set. Partner commission does
// not depend on these flags (it follows users.referred_by_code), so a partner
// still earns commission on a sale signup, on the sale price. A campaign signup
// never reaches here: checkout never sells it the sale.
function saleDiscount(couponId: string): Extract<DiscountResolution, { ok: true }> {
  return {
    ok: true,
    couponId,
    stackCouponId: null,
    foundingApplied: false,
    referralApplied: false,
    partnerApplied: false,
    winbackApplied: false,
    campaignApplied: false,
    campaignCode: null,
  };
}

function resolveDiscount(input: {
  tier: BillableTier;
  cadence: BillingCadence;
  foundingCode: string | null;
  foundingEligible: boolean;
  // Decided by shouldRestoreFoundingRate (core/foundingRestore.ts): this account
  // already redeemed the founding offer and is resubscribing after a lapse.
  foundingRestore: boolean;
  referredByCode: string | null;
  winbackEligible: boolean;
  // True when the account has held a subscription before — INCLUDING a trial
  // that never converted. The name is legacy (it is `hasPriorPaid` in
  // core/refereeBonus.ts too) and says more than the value knows: it is fed
  // hasHeldSubscriptionBefore, which is not a claim about money. See
  // core/paidHistory.ts. The standard referee bonus (a new-customer incentive)
  // is withheld from any returning account, so this is the right input for it.
  hasPriorPaid: boolean;
}): DiscountResolution {
  // The refer-a-friend bonus, resolved FIRST and independently of every other
  // offer, because it is additive: a friend-referred new customer keeps it on
  // top of whatever rate they'd have gotten anyway (see core/refereeBonus).
  // Null for organic signups, returning customers, and when the program or the
  // cadence's coupon isn't configured. The creator-partner and campaign-code
  // branches below are separate programs carrying their own referee discount,
  // so they return before this is ever applied.
  const refereeCouponId = resolveRefereeBonusCoupon({
    cadence: input.cadence,
    referredByCode: input.referredByCode,
    programEnabled: isReferralProgramEnabled(),
    hasPriorPaid: input.hasPriorPaid,
    couponForCadence: getRefereeCouponId(input.cadence),
    monthlyCoupon: getRefereeCouponId('monthly'),
  });

  // Founding RESTORATION, resolved before every other offer — including the
  // founding-code branch below, which is an ACQUISITION path and permanently
  // closed after the deadline. A returning founder reaches checkout from
  // /pricing with no founding code at all (the /founding page 404s once the
  // deadline passes), so without this branch they would fall through to the
  // public-promo/rack-rate tail and be charged standard pricing for a rate that
  // cannot be re-acquired at any price.
  //
  // Exclusive, like the acquisition branch it mirrors: the founding rate is the
  // best offer on the board, so no win-back, partner, campaign or public promo
  // stacks on top of it. No refer-a-friend bonus rides along either — a
  // restoring founder necessarily has hasPriorPaid (i.e. has held a
  // subscription) true, which already made refereeCouponId null above.
  //
  // Attaching this coupon is only half the job: the session's
  // subscription_data.metadata.founding='1' below (stamped whenever
  // foundingApplied is true) is what makes the webhook treat the new
  // subscription as a real founding one, so the lifetime 25%-off coupon still
  // lands on schedule. The webhook COALESCEs founding_member_started_at, so the
  // ORIGINAL redemption date survives and the lifetime clock is not pushed back
  // by the lapse.
  if (input.foundingRestore) {
    const couponId = getFoundingIntroCouponId(input.tier, input.cadence);
    if (!couponId && input.cadence === 'quarterly') {
      // There is no quarterly founding rate (the offer closed before quarterly
      // billing existed). Point the founder at the periods that keep it rather
      // than at support.
      return {
        ok: false,
        status: 409,
        error:
          'Your founding-member rate applies to monthly and annual billing. Choose Monthly or Annual to keep it\u00a0- quarterly would be billed at standard pricing.',
      };
    }
    if (!couponId) {
      // Refuse rather than fall through. Falling through would silently sell a
      // founder standard pricing — the precise harm this branch exists to
      // prevent — and it is unrecoverable self-serve once the subscription
      // exists. A 409 sends them to support, who can restore the rate in place
      // with scripts/grant-founding-on-existing-sub.mts. Only reachable on
      // misconfiguration (the founding coupon for this tier/cadence not set in
      // env), never on a normal resubscribe.
      return {
        ok: false,
        status: 409,
        error:
          'Your founding-member rate cannot be applied to this plan automatically. Please contact support and we will restore it for you\u00a0- do not subscribe at standard pricing.',
      };
    }
    return {
      ok: true,
      couponId,
      stackCouponId: null,
      foundingApplied: true,
      referralApplied: false,
      partnerApplied: false,
      winbackApplied: false,
      campaignApplied: false,
      campaignCode: null,
    };
  }

  if (input.foundingCode) {
    const expected = getFoundingPromoCode();
    if (!expected || input.foundingCode !== expected) {
      return { ok: false, status: 400, error: 'Invalid founding-member code.' };
    }
    if (!input.foundingEligible) {
      return {
        ok: false,
        status: 403,
        error: 'This account is not eligible for the founding-member offer.',
      };
    }
    // Hard cutoff. A stale tab whose user clicked "Activate" after the
    // FOUNDING_LOCKIN_DEADLINE_ISO crossing would otherwise still get the
    // intro coupon attached — but the deferred-July-1 trial branch below
    // wouldn't fire (the deadline is in the past), so they'd be charged
    // immediately at the founding rate without warning, contradicting the
    // "no charge today" copy they clicked through. Refuse the code instead
    // and let the next request route them to standard /pricing.
    if (!isFoundingLockinOpen()) {
      return {
        ok: false,
        status: 410,
        error: 'The founding-member offer has closed. See /pricing for current plans.',
      };
    }
    // Founding intro is per-(tier, cadence). Monthly + annual coupons live in
    // separate env keys; getFoundingIntroCouponId returns null when the
    // matching coupon isn't configured (e.g. annual founding rolled out
    // without the annual coupons being created in Stripe yet).
    const couponId = getFoundingIntroCouponId(input.tier, input.cadence);
    if (!couponId) {
      return {
        ok: false,
        status: 500,
        error: `Founding-member discount is not configured for this plan (${input.tier}/${input.cadence}).`,
      };
    }
    // The founding rate is the primary (advertised) offer, but a founder who
    // also arrived through a friend's link keeps the refer-a-friend bonus on
    // top of it: the founding coupon rides the Checkout Session and the bonus
    // is stacked onto the subscription during the trial, before first charge.
    return {
      ok: true,
      ...splitRefereeBonus(couponId, refereeCouponId),
      foundingApplied: true,
      referralApplied: refereeCouponId != null,
      partnerApplied: false,
      winbackApplied: false,
      campaignApplied: false,
      campaignCode: null,
    };
  }

  // Win-back beats the generic public promo: it's the targeted, per-user offer
  // we invited this specific churner back with, and eligibility was already
  // proven server-side (subscription_lapsed=1 + a win-back email on record) at
  // the call site. If the coupon env for this (tier, cadence) isn't configured,
  // fall through to promo/none so a returning user is never blocked — they just
  // don't get the win-back rate. No refer-a-friend bonus rides along here: a
  // win-back-eligible account has subscription_lapsed=1, which makes
  // hasPriorPaid true, so refereeCouponId above is necessarily null — the bonus
  // is a new-customer incentive and a churner returning is not a new customer.
  if (input.winbackEligible) {
    const winbackCouponId = getWinbackCouponId({ tier: input.tier, cadence: input.cadence });
    if (winbackCouponId) {
      return {
        ok: true,
        couponId: winbackCouponId,
        stackCouponId: null,
        foundingApplied: false,
        referralApplied: false,
        partnerApplied: false,
        winbackApplied: true,
        campaignApplied: false,
        campaignCode: null,
      };
    }
  }

  // Creator-partner audience coupon is exclusive (like founding/winback): it's
  // the curated deal negotiated with the creator, and stacking the public promo
  // on top of it isn't intended. Resolve it first and return alone if present.
  if (input.referredByCode && isCreatorPartnerProgramEnabled()) {
    const partner = findCreatorByReferralCode(input.referredByCode);
    if (partner) {
      const partnerCoupon = getPartnerAudienceCouponId(partner);
      if (partnerCoupon) {
        return {
          ok: true,
          couponId: partnerCoupon,
          stackCouponId: null,
          foundingApplied: false,
          referralApplied: false,
          partnerApplied: true,
          winbackApplied: false,
          campaignApplied: false,
          campaignCode: null,
        };
      }
      // Partner resolved but no audience coupon configured — fall through to
      // the standard referee path so the referee still gets SOMETHING (and the
      // partner still gets attribution + commission via referred_by_code).
    }
  }

  // Campaign codes (e.g. the business-card QR's ?ref=TARGET). A campaign code is
  // attributed via referred_by_code but resolves straight to a configured
  // coupon, NOT a referrer — so it's handled here, terminally, and must never
  // reach the referee/promo logic below (which would otherwise hand a cardholder
  // the generic referee coupon). Checked before the site-wide active promo so
  // the cardholder gets their campaign rate. If the campaign has no coupon for
  // this cadence, fall back to the same treatment a normal buyer gets (active
  // promo, if any) — never the referral path.
  if (input.referredByCode) {
    const campaignCode = normalizeCampaignCode(input.referredByCode);
    if (campaignCode) {
      const campaignCoupon = getCampaignCouponId(campaignCode, input.cadence);
      if (campaignCoupon) {
        return {
          ok: true,
          couponId: campaignCoupon,
          stackCouponId: null,
          foundingApplied: false,
          referralApplied: false,
          partnerApplied: false,
          winbackApplied: false,
          campaignApplied: true,
          campaignCode,
        };
      }
      return {
        ok: true,
        couponId: getActivePromoCouponId({ tier: input.tier, cadence: input.cadence }),
        stackCouponId: null,
        foundingApplied: false,
        referralApplied: false,
        partnerApplied: false,
        winbackApplied: false,
        campaignApplied: false,
        campaignCode,
      };
    }
  }

  // The public promo is the primary offer for everyone else, and the
  // refer-a-friend bonus stacks on top of it. With both present the promo rides
  // the Checkout Session (it's the public-facing rate shown at checkout) and
  // the bonus is stacked onto the subscription by the webhook before the first
  // (post-trial) invoice, so both apply to that invoice. With only one — or
  // neither — present, splitRefereeBonus degrades to exactly that one (or no
  // discount at all).
  const promoCouponId = getActivePromoCouponId({ tier: input.tier, cadence: input.cadence });

  return {
    ok: true,
    ...splitRefereeBonus(promoCouponId, refereeCouponId),
    foundingApplied: false,
    referralApplied: refereeCouponId != null,
    partnerApplied: false,
    winbackApplied: false,
    campaignApplied: false,
    campaignCode: null,
  };
}
