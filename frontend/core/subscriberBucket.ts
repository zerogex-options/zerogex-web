// Which line of the admin "Total Subscribers" chart a single member is on.
//
// The counting itself is done in SQL (currentPayingCounts in core/monitoring.ts)
// because it's a GROUP BY over the whole users table; this is the same decision
// expressed for ONE row, so `make diagnose-user` can answer "why isn't this
// person in Trial Grace?" without anyone re-reading that SQL by hand. The two
// are kept in lockstep by tests/subscriberBucket.test.ts.
//
// Kept PURE (no imports) so it's unit-testable and usable from the standalone
// diagnostic scripts, which run outside Next's module resolution.

export type SubscriberBucketId =
  | 'fullSubscriber'
  | 'converting'
  | 'freeTrial'
  | 'trialGrace'
  | 'notCounted';

export type SubscriberBucketInput = {
  subscriptionStatus: string | null;
  // Tier as stored on the users row; legacy ids are folded here.
  tier: string | null;
  paymentGraceReason: string | null;
  cancelAtPeriodEnd?: boolean;
  // The subscription this member is on right now (users.stripe_subscription_id)
  // and the pair recording which subscription last had an invoice paid on it
  // (users.last_paid_subscription_id / users.last_paid_invoice_at).
  //
  // Together these separate Full Subscriber from Converting: Stripe flips a
  // subscription to `active` when the post-trial invoice is CREATED, about an
  // hour before the charge is attempted, so `active` on its own is evidence of
  // an invoice, not of money.
  //
  // Taken RAW rather than pre-reduced to one "has paid" date on purpose. The
  // reduction is the part that has to agree with the chart's SQL, so it lives
  // exactly once, in subscriptionPaidAt below, instead of at each call site.
  // The account-scoped users.first_payment_at deliberately has no say: it is
  // stamped once per ACCOUNT, so a returning member carries it into every later
  // subscription and it cannot answer "has THIS one been paid" — which is what
  // put a reactivated member on the Full Subscriber line an hour before their
  // card was charged. See core/db.ts.
  //
  // REQUIRED, with no default. An optional field quietly defaulting to "never
  // paid" is how that confusion survived: a caller which had never been taught
  // about these columns still compiled.
  stripeSubscriptionId: string | null;
  lastPaidSubscriptionId: string | null;
  lastPaidInvoiceAt: string | null;
  // The subscription whose FIRST billing period was free, if any
  // (users.free_first_period_subscription_id): it opened on a $0 invoice with
  // no trial, because a discount covered the whole first period — the
  // refer-a-friend "first month free" on a plan paid up front, or a 100%-off
  // promotion code typed at checkout. Stamped by the Stripe webhook, and once by
  // the migration in core/db.ts for subscriptions that predate it.
  //
  // Such a member has access and an `active` subscription, has paid nothing,
  // and has no charge in flight either: the first real charge is a whole period
  // away. That is a free trial in all but Stripe's name, so until an invoice
  // clears on the subscription they count on the Free Trial line, and a decline
  // of that first real charge reads as Trial Grace. Left on Converting, they
  // sat there for the whole free month and the ledger's fallback window then
  // promoted them to Full Subscriber two days in, with no money ever taken.
  //
  // A POINTER, compared with stripeSubscriptionId like the pair above, so it
  // speaks only for the subscription the member is on now. REQUIRED, with no
  // default, for the same reason.
  freeFirstPeriodSubscriptionId: string | null;
};

export type SubscriberBucketVerdict = {
  bucket: SubscriberBucketId;
  label: string;
  // Plain-language reason, written to be read by a human debugging one account.
  why: string;
};

const LABELS: Record<SubscriberBucketId, string> = {
  fullSubscriber: 'Full Subscriber',
  converting: 'Converting',
  freeTrial: 'Free Trial',
  trialGrace: 'Trial Grace',
  notCounted: 'NOT COUNTED',
};

export function normalizeBucketTier(tier: string | null): string | null {
  if (tier === 'starter') return 'basic';
  if (tier === 'elite') return 'pro';
  return tier;
}

/**
 * When an invoice was paid ON THE SUBSCRIPTION THIS MEMBER IS CURRENTLY ON, or
 * null if none has been.
 *
 * The recorded pointer has to NAME that subscription. A member returning on a
 * new subscription still carries the record of their previous one, and that is
 * evidence about a subscription they are no longer on — counting it is what made
 * the Full Subscriber line tick up before the money arrived.
 *
 * Mirrored exactly by the CASE in currentPayingCounts (core/monitoring.ts);
 * tests/subscriberBucket.test.ts reproduces that SQL as an oracle and holds the
 * two in lockstep, so a change here without a change there fails the suite.
 */
export function subscriptionPaidAt(input: {
  stripeSubscriptionId: string | null;
  lastPaidSubscriptionId: string | null;
  lastPaidInvoiceAt: string | null;
}): string | null {
  if (!input.stripeSubscriptionId || !input.lastPaidSubscriptionId) return null;
  if (input.stripeSubscriptionId !== input.lastPaidSubscriptionId) return null;
  // Pointer set with no date is a half-written row; treat it as unpaid, which
  // is the direction that cannot promote someone who has not been charged.
  return input.lastPaidInvoiceAt;
}

/**
 * Whether the member is inside a free first period that has not ended in a
 * payment: the subscription they are on opened with a $0 invoice and no trial
 * (see SubscriberBucketInput.freeFirstPeriodSubscriptionId), and no invoice has
 * cleared on it since. Once one does, they are an ordinary paying member and
 * this never speaks for them again.
 *
 * Mirrored by the CASE in currentPayingCounts (core/monitoring.ts), held in
 * lockstep by the same oracle in tests/subscriberBucket.test.ts.
 */
export function inUnpaidFreeFirstPeriod(input: {
  stripeSubscriptionId: string | null;
  lastPaidSubscriptionId: string | null;
  lastPaidInvoiceAt: string | null;
  freeFirstPeriodSubscriptionId: string | null;
}): boolean {
  if (!input.stripeSubscriptionId) return false;
  if (input.freeFirstPeriodSubscriptionId !== input.stripeSubscriptionId) return false;
  return !subscriptionPaidAt(input);
}

export function classifySubscriberBucket(input: SubscriberBucketInput): SubscriberBucketVerdict {
  const status = input.subscriptionStatus;
  const tier = normalizeBucketTier(input.tier);
  const tierIsPaid = tier === 'pro' || tier === 'basic';
  const verdict = (bucket: SubscriberBucketId, why: string): SubscriberBucketVerdict => ({
    bucket,
    label: LABELS[bucket],
    why,
  });

  // ACCESS GATE, first and for every line. The tier the webhook last synced is
  // the single source of truth for "does this member have access right now": it
  // holds pro/basic through active, trialing, and grace, and flips to `public`
  // exactly when access is revoked. Two live-status states are NOT subscribers
  // and are caught only here:
  //   • a PAUSED subscription — Stripe leaves the status `active` while
  //     pause_collection is set, but the webhook grants no tier, so the member
  //     is paying nothing and getting nothing;
  //   • a trial held at the PAYMENT-SETUP GATE — `trialing` whose SetupIntent
  //     hasn't succeeded, so access was deliberately withheld.
  // Gating on the tier here is also what keeps this reconciled with the
  // subscription-flow chart, which books adds and losses off exactly these
  // paid<->public transitions (core/subscriptionFlow.ts).
  if (!tierIsPaid) {
    return verdict(
      'notCounted',
      status === 'active'
        ? "status 'active' but the tier is 'public' — a paused subscription: billing and access are both on hold"
        : status === 'trialing'
          ? "trialing but the tier is 'public' — access withheld because the card's payment setup hasn't succeeded"
          : status === 'past_due'
            ? 'past_due AND the tier has already dropped to public — no grace window is protecting this member'
            : `no paid tier on file (tier '${input.tier ?? 'null'}')`,
    );
  }

  // Free Trial is decided by STATUS, exactly as the chart's SQL does — a
  // trialer who has already clicked Cancel keeps their access to the end of the
  // trial, so they stay on this line until the trial actually lapses. (The one
  // other way onto this line is a free first period, below: `active` in
  // Stripe's terms, a trial in every way the chart cares about.)
  if (status === 'trialing') {
    return verdict(
      'freeTrial',
      input.cancelAtPeriodEnd
        ? 'trialing with a cancel already scheduled — still counted here until the trial ends'
        : 'trialing',
    );
  }

  // Trial Grace: the trial lapsed, the FIRST charge was declined, and a recovery
  // window is holding their paid tier.
  if (status === 'past_due' && input.paymentGraceReason === 'trial') {
    return verdict(
      'trialGrace',
      'past_due, the first charge after the trial was declined, still inside the recovery window',
    );
  }

  // The same failure after a free first period. The webhook reads the grace
  // reason off trial_end, which a free first period does not have, so it opens
  // a 'renewal' window — and the renewal rule below would then count a member
  // who has never paid anything as a Full Subscriber. The payment record says
  // what the reason cannot: nothing has ever cleared on this subscription.
  const freeFirstPeriod = inUnpaidFreeFirstPeriod(input);
  if (status === 'past_due' && freeFirstPeriod) {
    return verdict(
      'trialGrace',
      'past_due, the first real charge after a free first period was declined (nothing has ever cleared ' +
        'on this subscription), still inside the recovery window',
    );
  }

  if (status === 'active') {
    // The trial→paid step, split by whether money has actually moved. Stripe
    // creates the post-trial invoice and flips the subscription to `active`
    // roughly an hour BEFORE it attempts the charge, so an `active` with no
    // recorded payment is a charge in flight, not a customer. Counting it as a
    // Full Subscriber is what used to make the line tick up and then back down
    // an hour later when the card declined.
    const paidAt = subscriptionPaidAt(input);
    if (paidAt) {
      return verdict('fullSubscriber', `active, an invoice has cleared on this subscription (${paidAt})`);
    }
    // Active with nothing paid, but nothing in flight either: the first period
    // was free, and the first real charge comes when it renews.
    if (freeFirstPeriod) {
      return verdict(
        'freeTrial',
        'active, but its first period was free: it opened on a $0 invoice with no trial (a referral month ' +
          'or a 100%-off code), so nothing has been charged yet — the first real charge comes when the ' +
          'period renews',
      );
    }
    // Naming the stale pointer matters here: "active but never paid" reads as a
    // brand-new member, and for a returning one that is the wrong investigation.
    return verdict(
      'converting',
      input.lastPaidSubscriptionId
        ? `active, but the last paid invoice was on ${input.lastPaidSubscriptionId}, not the current ` +
          `subscription — this subscription's charge is still in flight`
        : 'active but no invoice has ever cleared — the post-trial invoice exists and the charge is still in flight',
    );
  }

  // A renewal-failure grace window (or one opened before the reason column
  // existed) counts as a full subscriber: an established payer whose access has
  // not actually dropped. They reached a renewal, so they have paid by
  // definition — no firstPaymentAt gate here, which also keeps rows predating
  // the column on the line they have always been on.
  if (status === 'past_due') {
    return verdict(
      'fullSubscriber',
      `past_due inside a '${input.paymentGraceReason ?? 'unattributed'}' grace window — ` +
        'renewal grace counts as a full subscriber because access never dropped',
    );
  }

  return verdict('notCounted', `status '${status ?? 'null'}' is outside the chart entirely`);
}

// ── The ledger ─────────────────────────────────────────────────────────────
// Every change to the subscriber headcount, in order, with the member it
// happened to, why, and what it did to each line of the chart.
//
// The charts answer "how many"; this answers "who, and what just moved the
// number". Without it a Full Subscriber count ticking 105 -> 104 is a mystery
// that costs a `make diagnose-user` guess to solve, and a scheduled
// cancellation silently becomes a surprise a month later when it takes effect.
//
// Driven off the `stripe_subscription_sync` audit stream because that IS what
// moves the headcount: the webhook writes a row on every subscription state
// change carrying the status, the tier it granted, and the cancel flag — the
// exact inputs the buckets above are computed from. Walking that stream per
// subscription and emitting a row whenever the derived bucket (or the cancel
// flag) actually changes reproduces the headcount's history by construction,
// and skips the many no-op re-syncs Stripe sends in between.
//
// A payment stream is merged in alongside it, because the Converting -> Full
// Subscriber step is the one transition the sync stream cannot see: nothing
// about the subscription changes when its invoice is paid. Which audit rows
// count as a payment ON A SUBSCRIPTION — and why the account-scoped
// `stripe_first_payment` stamp is not enough on its own — is
// core/subscriptionPayments.ts.
//
// It lives in this file rather than its own so there is exactly ONE bucket
// rule: the ledger classifies with classifySubscriberBucket above, so a change
// to the chart's buckets moves the ledger with it automatically.

// How long an `active` with no observed payment stays in Converting before the
// ledger accepts it as paid, in days. This is a FALLBACK for history the
// payment stream doesn't cover — subscriptions that converted before either
// payment audit event was being written, which are exactly the rows the
// users.first_payment_at backfill marks as paid. A real payment event promotes
// immediately and is always preferred. Mirrors CONVERSION_CONFIRM_DAYS in
// core/trialConveyor and the window in core/trialDunning, for the same reason.
const CONVERSION_CONFIRM_DAYS = 2;

// How soon after a subscription turns `active` its first payment must be on
// record for the charge to count as taken at once. Paying up front at checkout,
// or switching off a trial onto a paid plan, charges in the same moment; only
// the arrival order of the webhooks separates the two rows. A trial that runs
// its course is charged about an hour after it turns `active`, well outside.
const CHARGED_AT_ONCE_MS = 10 * 60_000;

// How far back a declined charge still explains a subscription ending, in days.
// The same window core/cohortRetention uses to call a loss involuntary, so the
// ledger and the Growth tab attribute an ending to nonpayment by one rule.
const DECLINE_EVIDENCE_DAYS = 35;

// Length of the free trial that starts without a card, in days. Only the
// standard trial is offered without one (qualifiesForNoCardTrial in
// core/noCardTrial.ts), so this mirrors TRIAL_PERIOD_DAYS in
// app/api/billing/checkout/route.ts.
const NO_CARD_TRIAL_DAYS = 7;

// How early before that length an ending still counts as the trial's own end.
// The trial is measured from its first `trialing` sync, which lands seconds
// after Stripe starts the clock, so an hour is generous; anything earlier was
// ended for another reason (an account deletion, an operator's cancel).
const NO_CARD_TRIAL_END_SLACK_MS = 60 * 60_000;

const DAY_MS = 86_400_000;

export type LedgerEventKind =
  | 'trialStarted'
  | 'freePeriodStarted'
  | 'conversionPending'
  | 'converted'
  | 'orphanRecovered'
  | 'trialChargeDeclined'
  | 'renewalFailed'
  | 'recovered'
  | 'cancelScheduledTrial'
  | 'cancelScheduledPaid'
  | 'cancelReverted'
  | 'paused'
  | 'resumed'
  | 'accessEnded';

export type LedgerRow = {
  at: string;
  email: string | null;
  userId: string | null;
  // The Stripe subscription the row happened to. The growth-rate card pairs a
  // payment failure with the `recovered` row that later settles it by this id.
  subId: string;
  kind: LedgerEventKind;
  // What this did to each line of the Total Subscribers chart. Summing the
  // deltas over a window reproduces that line's movement across it, which is
  // what makes "why did Full Subscribers drop" answerable by reading one row.
  fullSubscriberDelta: number;
  convertingDelta: number;
  freeTrialDelta: number;
  trialGraceDelta: number;
  // True on the ONE row where a payment failure first hit a subscription on the
  // chart: a declined trial charge, a renewal gone into dunning, or a
  // subscription that lost access because a charge failed. The Forward-Looking
  // Growth Rate counts these rows as its failures, less the ones a later
  // `recovered` row on the same subscription settles (core/growthLosses.ts),
  // so every failure on that card is a named member here. The rest of the same
  // episode (the grace window running out, Stripe's final cancel) is that
  // failure playing out, not a new one.
  //
  // A decline that changed no subscription is never flagged: a card refused at
  // checkout before anyone was counted, a trial member's refused switch to paid
  // (the trial carries on untouched), or another try at a bill that had already
  // failed. Those are in Stripe → Payment Declines, which counts every attempt.
  paymentFailure: boolean;
  // Plain-language explanation, written for someone scanning the ledger.
  detail: string;
};

export type LedgerSyncEvent = {
  subId: string;
  userId: string | null;
  email: string | null;
  at: string;
  status: string | null;
  // Tier the webhook granted on this sync ('pro' | 'basic' | 'public').
  tier: string | null;
  cancelAtPeriodEnd: boolean;
};

// A subscription invoice that actually got PAID. Only the first one per
// subscription matters here (it's what promotes Converting -> Full Subscriber);
// later renewals are no-ops.
export type LedgerPaymentEvent = {
  subId: string;
  userId: string | null;
  email: string | null;
  at: string;
  // Stripe's billing_reason for the invoice, when the row names one. The first
  // paid invoice says how a subscription started paying:
  //   subscription_create  paid up front at checkout (the $0 invoice that opens
  //                        a trial is never a payment, see subscriptionPayments)
  //   subscription_update  a trial member switched to a paid plan, which ends
  //                        the trial and charges at once
  //   subscription_cycle   the trial ran its course and the first period billed
  billingReason?: string | null;
  // The invoice billed nothing: a discount took its whole amount off (the
  // renewals inside a 100%-off code's free months). On a subscription that
  // opened on a free first period it is not a payment at all — see
  // buildSubscriberLedger.
  billedNothing?: boolean;
};

// A subscription created by ORPHAN RECOVERY to honor an invoice that was paid
// after Stripe had already canceled the subscription it belonged to
// (core/orphanPayment.ts). The `billing_orphan_payment_recovered` audit row.
//
// The ledger needs this because such a subscription is, by design, created with
// NO invoice of its own: billing is anchored at the end of the period the
// recovered invoice already paid for. So no payment can ever clear on it before
// its first renewal, and on the sync stream alone it is indistinguishable from a
// trial whose conversion charge is still in flight — which is how a member who
// had already paid came to sit on Converting for a fortnight, then get promoted
// by the fallback window under the explanation "the conversion charge was never
// reported as failed".
export type LedgerRecoveryEvent = {
  subId: string;
  userId: string | null;
  email: string | null;
  at: string;
  // The invoice whose payment this subscription re-homes, when the audit row
  // named one. Reported in the ledger row so the money is traceable.
  invoiceId: string | null;
  // Why this subscription already covers a paid period:
  //   recovered — orphan recovery re-homed a payment we had collected and kept
  //               (billing_orphan_payment_recovered).
  //   comped    — the payment was REFUNDED and the period reinstated as
  //               goodwill, so no money is held against it at all
  //               (billing_paid_period_reinstated).
  // Both belong on the paying line rather than on Converting — no charge is in
  // flight on either — but they are different facts, and a ledger that called a
  // refunded comp a "new paying subscriber" would be the same class of lie the
  // Converting band exists to prevent.
  kind: 'recovered' | 'comped';
};

export type LedgerDeleteEvent = {
  subId: string | null;
  userId: string | null;
  email: string | null;
  at: string;
  // Cancellation-survey reason carried on the terminal row, when Stripe sent one.
  reason?: string | null;
};

// A declined charge on a subscription (the `stripe_payment_failed` audit row).
// Evidence only: it never makes a row of its own. What it settles is the one
// ending the sync stream cannot explain. Stripe does not retry a declined
// non-card payment such as Cash App Pay, so it cancels the subscription in the
// same instant the charge fails and the subscription never passes through
// past_due. Without the decline, that reads like any other ending.
export type LedgerDeclineEvent = {
  subId: string;
  at: string;
};

// A money-back refund on a subscription (`money_back_refund_issued`, or
// `_incomplete` for one that finished on a re-run). Evidence only, like a
// decline: the refund cancels the subscription on the spot, and this is what
// lets the row for that ending say it was a refund rather than a plain ending.
// Read as set membership rather than on the timeline, because the refund's row
// is written after the cancel it triggers and can land either side of the
// deletion.
export type LedgerRefundEvent = {
  subId: string;
  at: string;
};

// A trial member who switched to a paid plan in the app, which ends the trial
// and charges at once (`billing_plan_switch_in_app`, "Trial ended for paid
// switch …"). A switch made in the billing portal needs no row of its own: its
// first invoice is an update invoice, which the payment stream already carries.
export type LedgerTrialSwitchEvent = {
  subId: string;
  at: string;
};

// A subscription that started as a free trial WITHOUT a card (core/noCardTrial.ts),
// from the users row's no_card_trial_subscription_id / no_card_trial_card_added_at
// pair. Evidence only, read as set membership like a refund: it explains the
// ending Stripe gives such a trial when it reaches its end with no card on file,
// which is a cancellation (trial_settings.end_behavior.missing_payment_method
// 'cancel') arriving as an ordinary deletion with nothing else to say why.
export type LedgerNoCardTrial = {
  subId: string;
  // When a card was added during the trial, or null if none ever was.
  cardAddedAt: string | null;
};

// The streams that never make a row of their own and only explain one.
export type LedgerEvidence = {
  declines?: LedgerDeclineEvent[];
  refunds?: LedgerRefundEvent[];
  trialSwitches?: LedgerTrialSwitchEvent[];
  noCardTrials?: LedgerNoCardTrial[];
  // Subscriptions whose first period was free (users.free_first_period_subscription_id,
  // the same pointer the chart reads): they opened on a $0 invoice with no trial.
  // Read as set membership, like a refund: it is a fact about how the
  // subscription began, and it decides what its `active` means — a free period
  // with nothing paid and nothing in flight, not a charge pending.
  freeFirstPeriods?: string[];
};

// The ending of a no-card trial that reached its end without a card.
const NO_CARD_TRIAL_ENDED_DETAIL =
  'The free trial ended with no card on file, so Stripe canceled it — nothing was charged';

// The arrival of a subscription whose first period is free. Says what was free
// and why, because "active, nothing paid" is otherwise exactly what a charge in
// flight looks like.
const FREE_PERIOD_STARTED_DETAIL =
  'Signed up with the first period free (a referral month or a 100%-off code) — card on file, nothing ' +
  'charged until the first renewal';

const KIND_LABELS: Record<LedgerEventKind, string> = {
  trialStarted: 'Trial started',
  freePeriodStarted: 'First period free',
  conversionPending: 'Conversion charge pending',
  converted: 'Converted to paying',
  orphanRecovered: 'Paid period restored',
  trialChargeDeclined: 'First charge declined',
  renewalFailed: 'Renewal payment failed',
  recovered: 'Payment recovered',
  cancelScheduledTrial: 'Cancellation scheduled: trial',
  cancelScheduledPaid: 'Cancellation scheduled: paid subscription',
  cancelReverted: 'Cancellation reversed',
  paused: 'Subscription paused',
  resumed: 'Subscription resumed',
  accessEnded: 'Access ended',
};

export function ledgerKindLabel(kind: LedgerEventKind): string {
  return KIND_LABELS[kind];
}

// Headcount deltas implied by moving between two chart buckets. `notCounted`
// covers both "not on the chart yet" and "left the chart", so a member's first
// appearance and their departure are both expressed here.
function bucketDeltas(
  from: SubscriberBucketId | null,
  to: SubscriberBucketId,
): Pick<LedgerRow, 'fullSubscriberDelta' | 'convertingDelta' | 'freeTrialDelta' | 'trialGraceDelta'> {
  const score = (b: SubscriberBucketId | null) => ({
    full: b === 'fullSubscriber' ? 1 : 0,
    converting: b === 'converting' ? 1 : 0,
    trial: b === 'freeTrial' ? 1 : 0,
    grace: b === 'trialGrace' ? 1 : 0,
  });
  const a = score(from);
  const b = score(to);
  return {
    fullSubscriberDelta: b.full - a.full,
    convertingDelta: b.converting - a.converting,
    freeTrialDelta: b.trial - a.trial,
    trialGraceDelta: b.grace - a.grace,
  };
}

type SubState = {
  subId: string;
  bucket: SubscriberBucketId | null;
  // Last identity seen on this subscription, so a row the walk synthesizes
  // (a conversion settled by the fallback window) still names the member.
  email: string | null;
  userId: string | null;
  cancelAtPeriodEnd: boolean;
  // An established payer is currently in dunning (past_due with access kept).
  dunning: boolean;
  // Stripe status on the last sync, so a decline can be read against it.
  status: string | null;
  // When a charge was last declined while the subscription was billing
  // (`active` or `past_due`). Cleared once money clears or the subscription
  // comes back out of past_due. A decline while still `trialing` is ignored: it
  // is a refused switch to paid, and the trial carries on untouched.
  declinedAtMs: number | null;
  sawTrial: boolean;
  // Timestamp (ms) of the first `trialing` sync: when the trial started, as far
  // as the stream can tell. Used to recognize a no-card trial's ending as the
  // trial running out rather than something cutting it short.
  trialStartedMs: number | null;
  // Timestamp (ms) of the first `active` sync, used to tell a trial still at its
  // first charge from an established payer whose renewal failed.
  firstActiveMs: number | null;
  // Set once a payment of theirs has cleared (a real event, the fallback window
  // below elapsing, or an orphan recovery having already honored a paid period
  // onto this subscription). Feeds classifySubscriberBucket's paid-subscription
  // pointer.
  paidAt: string | null;
  // The invoice whose paid period this subscription carries, when it carries
  // one. Reported in the row so the money stays traceable.
  recoveredFromInvoice: string | null;
  // Whether that period was recovered (payment kept) or comped (refunded).
  recoveredKind: 'recovered' | 'comped' | null;
  // A recovery was recorded for this subscription at all, even with no invoice
  // id parsed out of the audit row.
  recovered: boolean;
  // Currently dropped out of the chart by a pause rather than a lapse, so the
  // return trip can be reported as a resume instead of a new subscription.
  paused: boolean;
  // Has been on the chart at some point. A plan paid up front first syncs as
  // `incomplete` (not counted) until its charge clears, and its arrival must
  // not read as a member coming back.
  everCounted: boolean;
  // Turned `active` with its first payment moments away (see
  // CHARGED_AT_ONCE_MS). No pending row is written for it; the payment books
  // the arrival as one row.
  chargingAtOnce: boolean;
  ended: boolean;
};

// Whether a past_due on this sub is the trial's FIRST charge failing rather than
// an established renewal. True when the sub had a trial and has not yet held
// `active` for longer than the confirmation window — the order-independent test,
// since Stripe's trial-end `active` sync lands before the charge is attempted.
function isTrialPhase(s: SubState, nowMs: number): boolean {
  if (!s.sawTrial) return false;
  if (s.firstActiveMs == null) return true;
  return nowMs - s.firstActiveMs <= CONVERSION_CONFIRM_DAYS * DAY_MS;
}

// A payment failure on this subscription is already counted and still playing
// out: a declined trial charge sitting in Trial Grace, or an established payer
// in dunning. Whatever ends it is that same failure, not a second one.
function isFailureOpen(s: SubState): boolean {
  return s.dunning || s.bucket === 'trialGrace';
}

function declinedRecently(s: SubState, atMs: number): boolean {
  return s.declinedAtMs != null && atMs - s.declinedAtMs <= DECLINE_EVIDENCE_DAYS * DAY_MS;
}

// Whether a scheduled cancellation is ending a PAID subscription rather than a
// free trial. Money having actually moved is the deciding fact, so an observed
// (or fallback-settled) first payment answers it outright; the Full Subscriber
// bucket is accepted alongside it because an established payer whose history
// predates the payment stream reaches that bucket without one. Everything else
// — trialing, the conversion charge still in flight, a first charge already
// declined — has never completed a payment, so it is a trial being called off.
function isPaidSubscription(s: SubState): boolean {
  if (s.paidAt != null) return true;
  if (s.bucket === 'fullSubscriber') return true;
  // `converting` on a subscription whose trial was never observed is an artifact
  // of the scan starting mid-life: an established payer's routine renewal sync
  // looks identical to a trial's first `active`, and only the absence of any
  // `trialing` sync tells them apart. Two days later settleDue promotes them to
  // Full Subscriber anyway; this just keeps a cancel clicked inside that window
  // from reading as a trial the member never had.
  return s.bucket === 'converting' && !s.sawTrial;
}

/**
 * Build the ledger from the audit streams. The timed ones are merged into a
 * single chronological walk, so none of them needs to arrive pre-sorted; the
 * returned rows are newest-first, ready to render. `nowMs` closes out the
 * fallback confirmation window for any conversion still pending at the end of
 * the scan.
 *
 * `recoveries` is deliberately NOT part of that walk. A recovery is a standing
 * fact about a subscription — that it was created to carry an already-paid
 * period — not a transition the headcount passes through, and the audit row and
 * the subscription sync it describes are written within the same second in
 * whichever order the webhook happens to deliver. Reading it as set membership
 * is what makes the result independent of that order, the same reasoning
 * stampSubscriptionPayment relies on for its two columns.
 *
 * `evidence` never makes a row either. Declines decide whether an ending was a
 * payment failure (see LedgerRow.paymentFailure); refunds say an ending was a
 * money-back refund; no-card trials say an ending was Stripe canceling a trial
 * that reached its end with no card to charge.
 */
export function buildSubscriberLedger(
  syncs: LedgerSyncEvent[],
  deletes: LedgerDeleteEvent[],
  payments: LedgerPaymentEvent[] = [],
  recoveries: LedgerRecoveryEvent[] = [],
  nowMs: number = Date.now(),
  evidence: LedgerEvidence = {},
): LedgerRow[] {
  const rows: LedgerRow[] = [];
  const subs = new Map<string, SubState>();
  const declines = evidence.declines ?? [];
  const refundedSubs = new Set((evidence.refunds ?? []).map((ev) => ev.subId));
  const switchedSubs = new Set((evidence.trialSwitches ?? []).map((ev) => ev.subId));
  const noCardTrials = new Map<string, LedgerNoCardTrial>();
  for (const trial of evidence.noCardTrials ?? []) {
    if (trial.subId) noCardTrials.set(trial.subId, trial);
  }
  // Subscriptions that opened on a free first period. Fed to the classifier as
  // the same pointer the chart reads, so the two cannot disagree on a bucket.
  const freeFirstPeriodSubs = new Set(evidence.freeFirstPeriods ?? []);
  // For the wording only: a subscription that was ever `trialing` keeps the
  // trial's words whatever the pointer says. (Neither writer records a trial as
  // a free period; this is only so a bad pointer cannot make a row read wrong.)
  const onFreeFirstPeriod = (s: SubState): boolean =>
    freeFirstPeriodSubs.has(s.subId) && !s.sawTrial;
  // A bill that came to nothing on such a subscription is not a payment: the
  // free period runs on through it (the renewals inside a 100%-off code's free
  // months) until a bill takes money, exactly as the webhook leaves the chart's
  // paid pointer alone for it. Anywhere else it still settles the invoice and
  // stays, as the pointer does.
  const paidPayments = payments.filter(
    (ev) => !(ev.billedNothing && freeFirstPeriodSubs.has(ev.subId)),
  );

  // A no-card trial leaving the chart because it ran out with no card on file:
  // Stripe cancels it rather than charging anything. Only when no card was ever
  // added, and only when the ending lands at the trial's end; one cut short
  // earlier (an account deletion, an operator's cancel) ended for some other
  // reason and keeps the plain wording.
  const endedForWantOfCard = (s: SubState, atMs: number): boolean => {
    const trial = noCardTrials.get(s.subId);
    if (!trial || trial.cardAddedAt != null) return false;
    if (s.bucket !== 'freeTrial' || s.trialStartedMs == null) return false;
    return atMs >= s.trialStartedMs + NO_CARD_TRIAL_DAYS * DAY_MS - NO_CARD_TRIAL_END_SLACK_MS;
  };

  const recoveredSubs = new Map<string, LedgerRecoveryEvent>();
  for (const ev of recoveries) {
    // First recovery per subscription wins; a subscription is only ever created
    // by one, and a re-run is refused by the recovered_from_invoice stamp.
    if (ev.subId && !recoveredSubs.has(ev.subId)) recoveredSubs.set(ev.subId, ev);
  }

  // Each subscription's first payment on record: when it landed, and on which
  // kind of invoice. Read ahead of the walk because both decide how the moment a
  // subscription turns `active` reads, and the payment usually arrives a moment
  // after that sync.
  const firstPayment = new Map<string, { atMs: number; reason: string | null }>();
  const timedPayments = paidPayments
    .map((ev) => ({ ev, atMs: Date.parse(ev.at) }))
    .filter(({ ev, atMs }) => ev.subId && Number.isFinite(atMs))
    .sort((a, b) => a.atMs - b.atMs);
  for (const { ev, atMs } of timedPayments) {
    const first = firstPayment.get(ev.subId);
    if (!first) firstPayment.set(ev.subId, { atMs, reason: ev.billingReason ?? null });
    // The account-level first-payment stamp names no invoice type; the invoice
    // row for the same charge, a moment later, does.
    else if (first.reason == null && atMs - first.atMs <= CHARGED_AT_ONCE_MS) first.reason = ev.billingReason ?? null;
  }
  const firstReason = (subId: string) => firstPayment.get(subId)?.reason ?? null;
  const switchedOffTrial = (s: SubState, subId: string) =>
    s.sawTrial && (firstReason(subId) === 'subscription_update' || switchedSubs.has(subId));
  const paidUpFront = (s: SubState, subId: string) =>
    !s.sawTrial || firstReason(subId) === 'subscription_create';

  // The arrival of a subscription whose first charge was taken at once.
  const arrivalDetail = (s: SubState, subId: string, fallback: string): string =>
    switchedOffTrial(s, subId)
      ? 'Ended the free trial early by switching to a paid plan, and paid at once'
      : paidUpFront(s, subId) && firstReason(subId) != null
        ? 'Paid up front at checkout — a new paying subscriber'
        : fallback;

  const stateFor = (subId: string): SubState => {
    let s = subs.get(subId);
    if (!s) {
      const recovery = recoveredSubs.get(subId);
      s = {
        subId,
        bucket: null,
        email: recovery?.email ?? null,
        userId: recovery?.userId ?? null,
        cancelAtPeriodEnd: false,
        dunning: false,
        status: null,
        declinedAtMs: null,
        sawTrial: false,
        trialStartedMs: null,
        firstActiveMs: null,
        // A recovered subscription arrives already paid for. Seeding this from
        // the outset — rather than on reaching the recovery's own timestamp — is
        // what keeps the verdict the same whichever of the two rows lands first,
        // and it stops the fallback window ever firing on it.
        paidAt: recovery ? recovery.at : null,
        recoveredFromInvoice: recovery?.invoiceId ?? null,
        recoveredKind: recovery?.kind ?? null,
        recovered: recovery != null,
        paused: false,
        everCounted: false,
        chargingAtOnce: false,
        ended: false,
      };
      subs.set(subId, s);
    }
    return s;
  };

  const push = (
    ev: { at: string; email: string | null; userId: string | null },
    s: SubState,
    kind: LedgerEventKind,
    to: SubscriberBucketId,
    detail: string,
    paymentFailure = false,
  ) => {
    rows.push({
      at: ev.at,
      email: ev.email,
      userId: ev.userId,
      subId: s.subId,
      kind,
      ...bucketDeltas(s.bucket, to),
      paymentFailure,
      detail,
    });
    s.bucket = to;
    if (to !== 'notCounted') s.everCounted = true;
  };

  // Promote a subscription whose `active` has outlived the fallback window
  // without a payment event. Runs lazily against each event's own clock (and
  // once more at the end), so a conversion the payment stream never covered
  // still lands on the day it effectively became real rather than never.
  const settleDue = (atMs: number) => {
    for (const [subId, s] of subs) {
      if (s.bucket !== 'converting' || s.paidAt || s.ended) continue;
      if (s.firstActiveMs == null) continue;
      const dueMs = s.firstActiveMs + CONVERSION_CONFIRM_DAYS * DAY_MS;
      if (dueMs > atMs) continue;
      const at = new Date(dueMs).toISOString();
      s.paidAt = at;
      push(
        { at, email: s.email, userId: s.userId },
        s,
        'converted',
        'fullSubscriber',
        'The conversion charge was never reported as failed — counted as paid',
      );
      void subId;
    }
  };

  // ONE ordered timeline across all four streams. Every stream has to be walked
  // in real time together, because the fallback window above fires between
  // events: a trial whose charge fails an hour after `active` is deleted long
  // before its two days are up, and settling that conversion first would report
  // a member who never paid as having converted, then immediately churned.
  // Ties resolve sync -> payment -> decline -> delete, the order the states
  // depend on: a decline must be on record before the deletion it explains,
  // which Stripe can send in the same instant.
  type Step = {
    at: number;
    rank: number;
    sync?: LedgerSyncEvent;
    payment?: LedgerPaymentEvent;
    decline?: LedgerDeclineEvent;
    del?: LedgerDeleteEvent;
  };
  const steps: Step[] = [];
  for (const ev of syncs) {
    if (!ev.subId) continue;
    const at = Date.parse(ev.at);
    if (Number.isFinite(at)) steps.push({ at, rank: 0, sync: ev });
  }
  for (const ev of paidPayments) {
    if (!ev.subId) continue;
    const at = Date.parse(ev.at);
    if (Number.isFinite(at)) steps.push({ at, rank: 1, payment: ev });
  }
  for (const ev of declines) {
    if (!ev.subId) continue;
    const at = Date.parse(ev.at);
    if (Number.isFinite(at)) steps.push({ at, rank: 2, decline: ev });
  }
  for (const ev of deletes) {
    if (!ev.subId) continue;
    const at = Date.parse(ev.at);
    if (Number.isFinite(at)) steps.push({ at, rank: 3, del: ev });
  }
  steps.sort((a, b) => a.at - b.at || a.rank - b.rank);

  for (const step of steps) {
    settleDue(step.at);

    if (step.decline) {
      // Evidence only. A subscription never seen on the sync stream has nothing
      // to lose, and one still `trialing` is refusing a switch to paid.
      const s = subs.get(step.decline.subId);
      if (s && !s.ended && (s.status === 'active' || s.status === 'past_due')) {
        s.declinedAtMs = step.at;
      }
      continue;
    }

    if (step.payment) {
      const ev = step.payment;
      const s = stateFor(ev.subId);
      if (ev.email) s.email = ev.email;
      if (ev.userId) s.userId = ev.userId;
      // Money cleared, so no earlier decline can explain a later ending.
      s.declinedAtMs = null;
      if (s.paidAt) continue; // a renewal, not the first payment
      s.paidAt = ev.at;
      if (s.bucket === 'converting') {
        push(ev, s, 'converted', 'fullSubscriber', 'The first payment cleared — now a paying subscriber');
      } else if (s.chargingAtOnce) {
        s.chargingAtOnce = false;
        push(ev, s, 'converted', 'fullSubscriber',
          arrivalDetail(s, ev.subId, 'The trial ended and the first payment cleared at once — now a paying subscriber'));
      } else if (s.bucket === 'freeTrial' && s.status === 'active' && freeFirstPeriodSubs.has(ev.subId)) {
        // The free period's first real charge. Its renewal sync came an hour
        // earlier, when Stripe raised the invoice, and changed nothing (still
        // active, still unpaid), so this is the only row that can book it —
        // the next sync might be a month away.
        push(ev, s, 'converted', 'fullSubscriber',
          onFreeFirstPeriod(s)
            ? 'The first real payment after a free first period cleared — now a paying subscriber'
            : 'The first payment cleared — now a paying subscriber');
      } else if (s.bucket === 'trialGrace' && freeFirstPeriodSubs.has(ev.subId)) {
        // The declined first real charge went through on a retry. Booked here
        // rather than on the `active` sync because, after a free period, that
        // sync on its own reads as a return to the free period: whichever of the
        // two Stripe delivers first, this row is the one that says what happened.
        push(ev, s, 'recovered', 'fullSubscriber', 'The retry went through — now a paying subscriber');
      }
      continue;
    }

    // Terminal removals. Stripe deletes a subscription outright (with no
    // past_due at all) when a post-trial charge fails on a payment method it
    // won't retry, so this is a real departure path, not just the end of a
    // scheduled cancel.
    if (step.del) {
      const ev = step.del;
      const s = subs.get(ev.subId!);
      if (!s || s.ended) continue;
      s.ended = true;
      if (s.bucket === 'notCounted' || s.bucket === null) continue; // already off the chart
      const scheduled = s.cancelAtPeriodEnd;
      const refunded = refundedSubs.has(ev.subId!);
      const open = isFailureOpen(s);
      const trialPhase = isTrialPhase(s, step.at);
      // An ending nobody asked for is a payment failure when a charge was
      // declined on the way out. With no decline on record, ending a conversion
      // whose first charge was still pending says the same thing: that is the
      // moment Stripe cancels a trial whose charge it will not retry. A refund
      // was asked for, whatever else is on record.
      const failed =
        !refunded &&
        !scheduled &&
        !open &&
        (declinedRecently(s, step.at) || (s.bucket === 'converting' && trialPhase));
      const reason = ev.reason ? ` (${ev.reason})` : '';
      let detail = `Subscription ended${reason}`;
      if (refunded) detail = `Refunded under the money-back guarantee — access ended${reason}`;
      else if (scheduled) detail = `Scheduled cancellation took effect — access ended${reason}`;
      else if (failed && s.paidAt) detail = 'A charge was declined and Stripe canceled the subscription';
      else if (failed && trialPhase) detail = 'Trial ended, the first charge failed and Stripe canceled the subscription';
      else if (failed) detail = 'The first charge failed and Stripe canceled the subscription';
      else if (open) detail = 'Stripe canceled the subscription before the declined charge was paid';
      else if (endedForWantOfCard(s, step.at)) detail = NO_CARD_TRIAL_ENDED_DETAIL;
      rows.push({
        at: ev.at,
        email: ev.email,
        userId: ev.userId,
        subId: s.subId,
        kind: 'accessEnded',
        ...bucketDeltas(s.bucket, 'notCounted'),
        paymentFailure: failed,
        detail,
      });
      s.bucket = 'notCounted';
      continue;
    }

    const ev = step.sync!;
    const atMs = step.at;
    const s = stateFor(ev.subId);
    if (ev.email) s.email = ev.email;
    if (ev.userId) s.userId = ev.userId;
    // Back out of past_due means the declined bill was dealt with, so that
    // decline no longer explains anything that happens next.
    if (ev.status === 'active' && (s.status === 'past_due' || s.status === 'unpaid')) {
      s.declinedAtMs = null;
    }
    s.status = ev.status;

    if (ev.status === 'trialing') {
      s.sawTrial = true;
      if (s.trialStartedMs == null) s.trialStartedMs = atMs;
    }
    const trialPhase = isTrialPhase(s, atMs);
    if (ev.status === 'active' && s.firstActiveMs == null) s.firstActiveMs = atMs;

    // A past_due whose window was opened by a trial conversion belongs on the
    // Trial Grace line; an established payer's belongs with the full
    // subscribers. Derived rather than read from the row because the ledger
    // only has what the sync message carries. A window already open as Trial
    // Grace stays one until it resolves, as the webhook's own grace reason
    // does: a re-sync after the trial-phase clock has run out (the member
    // updating their card on day three, say) is the same unpaid first charge,
    // not a recovery followed by a failed renewal.
    const derivedGraceReason =
      ev.status === 'past_due' ? (trialPhase || s.bucket === 'trialGrace' ? 'trial' : 'renewal') : null;
    // The statuses Stripe gives a subscription whose charge failed, or an ending
    // with a decline on record that no cancel asked for. Only read where a row
    // takes the member off the chart.
    const paymentSignal =
      ev.status === 'past_due' ||
      ev.status === 'unpaid' ||
      (declinedRecently(s, atMs) && !s.cancelAtPeriodEnd && !ev.cancelAtPeriodEnd);
    const next = classifySubscriberBucket({
      subscriptionStatus: ev.status,
      tier: ev.tier,
      paymentGraceReason: derivedGraceReason,
      cancelAtPeriodEnd: ev.cancelAtPeriodEnd,
      // The walk is per-subscription, so the pointer is this sub whenever a
      // payment of its own has been seen. This is what makes the ledger and the
      // chart agree by construction rather than by coincidence.
      stripeSubscriptionId: ev.subId,
      lastPaidSubscriptionId: s.paidAt ? ev.subId : null,
      lastPaidInvoiceAt: s.paidAt,
      freeFirstPeriodSubscriptionId: freeFirstPeriodSubs.has(ev.subId) ? ev.subId : null,
    }).bucket;

    if (next !== s.bucket) {
      // First sighting of a subscription that isn't on the chart (a trial held
      // at the payment-setup gate, say) is not an event — it never arrived.
      if (s.bucket === null && next === 'notCounted') {
        s.bucket = next;
      } else if (next === 'freeTrial' && ev.status === 'active' && freeFirstPeriodSubs.has(ev.subId)) {
        // A free first period: `active` with nothing paid, which would otherwise
        // read as a conversion charge pending — and sit there, unresolved, for
        // the whole free period, until the fallback window called it paid.
        const first = firstPayment.get(ev.subId);
        if (
          s.bucket === 'trialGrace' &&
          first &&
          first.atMs >= atMs &&
          first.atMs - atMs <= CHARGED_AT_ONCE_MS
        ) {
          // The retry went through and this sync merely arrived ahead of its
          // payment, which books the recovery a moment later. No row: the
          // member never went back to the free period.
        } else if (s.paused) {
          s.paused = false;
          push(ev, s, 'resumed', next,
            'Pause ended — access restored, still inside the free first period with nothing paid');
        } else if (s.bucket === 'trialGrace') {
          push(ev, s, 'freePeriodStarted', next,
            'The declined first charge was settled without a payment — back on the free first period, still nothing paid');
        } else {
          push(ev, s, 'freePeriodStarted', next, FREE_PERIOD_STARTED_DETAIL);
        }
      } else if (next === 'freeTrial') {
        push(
          ev,
          s,
          'trialStarted',
          next,
          // A no-card trial has nothing on file to charge: saying "card on file"
          // promised a conversion Stripe was never going to attempt.
          noCardTrials.has(ev.subId)
            ? 'Free trial began without a card — nothing is charged unless they add one before it ends'
            : 'Free trial began — card on file, no charge yet',
        );
      } else if (next === 'converting') {
        const first = firstPayment.get(ev.subId);
        if (first && first.atMs >= atMs && first.atMs - atMs <= CHARGED_AT_ONCE_MS) {
          // Charged at once: paid up front at checkout, or a trial member
          // switching to a paid plan. Nothing was ever pending, so no row; the
          // payment moments later books the arrival.
          s.chargingAtOnce = true;
        } else {
          push(
            ev,
            s,
            'conversionPending',
            next,
            switchedOffTrial(s, ev.subId)
              ? 'Switched from the free trial to a paid plan — the charge has not cleared yet'
              : paidUpFront(s, ev.subId)
                ? 'Signed up on a paid plan — the first charge has not cleared yet'
                : `The ${normalizeBucketTier(ev.tier) === 'pro' ? 'Pro' : 'Basic'} free trial ended and Stripe raised ` +
                  'the first invoice — the charge has not been attempted yet',
          );
        }
      } else if (next === 'trialGrace') {
        push(
          ev,
          s,
          'trialChargeDeclined',
          next,
          onFreeFirstPeriod(s)
            ? 'The first real charge after a free first period was declined — Stripe is retrying, access retained for now'
            : 'The first charge after the trial was declined — Stripe is retrying, access retained for now',
          !isFailureOpen(s),
        );
      } else if (next === 'fullSubscriber') {
        if (s.recovered) {
          // Checked before the others because a recovery explains the arrival
          // whatever bucket preceded it: this member's access ended when Stripe
          // canceled the subscription their payment belonged to, so they reach
          // here from notCounted and would otherwise read as an ordinary
          // resubscribe — a new sale, which it is not. No money moved today.
          const onInvoice = s.recoveredFromInvoice ? ` on invoice ${s.recoveredFromInvoice}` : '';
          push(
            ev,
            s,
            'orphanRecovered',
            next,
            s.recoveredKind === 'comped'
              ? `A period already paid for${onInvoice} was reinstated as a comp after the ` +
                `payment was refunded — nothing is charged on this subscription`
              : `A payment stranded by a canceled subscription was re-homed onto this one — ` +
                `the period already paid for${onInvoice}, not a new charge`,
          );
        } else if (s.bucket === 'trialGrace') {
          push(ev, s, 'recovered', next, 'The retry went through — now a paying subscriber');
        } else if (s.paused) {
          s.paused = false;
          push(ev, s, 'resumed', next, 'Pause ended — billing restarted and access restored');
        } else if (s.bucket === 'notCounted' && s.everCounted) {
          push(ev, s, 'converted', next, 'Resubscribed — paying again');
        } else {
          // The payment landed before this `active` sync, so the charge was
          // taken at once; say how, when the invoice says.
          push(ev, s, 'converted', next, arrivalDetail(s, ev.subId, 'New paying subscriber'));
        }
      } else if (ev.status === 'active') {
        // Live subscription, no tier granted: Stripe keeps a paused sub
        // `active`, so this is the retention pause, not a departure.
        s.paused = true;
        push(ev, s, 'paused', next, 'Subscription paused — billing and access on hold; this is not churn');
      } else {
        const refunded = refundedSubs.has(ev.subId);
        const open = isFailureOpen(s);
        const failed = paymentSignal && !open && !refunded;
        let detail = 'Subscription lapsed — access removed';
        if (refunded) detail = 'Refunded under the money-back guarantee — access removed';
        else if (failed && s.paidAt) detail = 'A charge was declined — access removed';
        else if (failed) detail = 'The first charge was declined — access removed';
        else if (open) detail = 'The declined charge was not paid in time — access removed';
        else if (endedForWantOfCard(s, atMs)) detail = NO_CARD_TRIAL_ENDED_DETAIL;
        else if (s.bucket === 'freeTrial' && onFreeFirstPeriod(s)) {
          detail = 'Ended during the free first period, before anything was charged — access removed';
        } else if (s.bucket === 'freeTrial' && trialPhase) detail = 'Trial ended without a successful charge — access removed';
        else if (s.bucket === 'freeTrial') detail = 'Trial ended — access removed';
        push(ev, s, 'accessEnded', next, detail, failed);
      }
    }

    // Dunning on an ESTABLISHED payer moves no counts (access is retained
    // through the recovery window) so it produces no bucket change — but it is
    // exactly the kind of thing that must not stay invisible until it becomes a
    // departure, so it gets its own row, and so does the recovery.
    if (ev.status === 'past_due' && next === 'fullSubscriber' && !s.dunning) {
      s.dunning = true;
      rows.push({
        at: ev.at,
        email: ev.email,
        userId: ev.userId,
        subId: s.subId,
        kind: 'renewalFailed',
        fullSubscriberDelta: 0,
        convertingDelta: 0,
        freeTrialDelta: 0,
        trialGraceDelta: 0,
        // A new episode by construction: `!s.dunning` above.
        paymentFailure: true,
        detail: 'A renewal charge was declined — access retained while Stripe retries',
      });
    } else if (ev.status === 'active' && s.dunning) {
      s.dunning = false;
      rows.push({
        at: ev.at,
        email: ev.email,
        userId: ev.userId,
        subId: s.subId,
        kind: 'recovered',
        fullSubscriberDelta: 0,
        convertingDelta: 0,
        freeTrialDelta: 0,
        trialGraceDelta: 0,
        paymentFailure: false,
        detail: 'The declined renewal was paid — no longer at risk',
      });
    }

    // The cancel flag moves no counts (they keep access to period end) but it is
    // the single best early warning there is, so it always gets a row — split by
    // WHAT is being canceled, because the two cost completely different things.
    // A trial cancel forfeits a conversion that was never charged; a paid cancel
    // is revenue already in hand walking out at the end of the period.
    if (ev.cancelAtPeriodEnd !== s.cancelAtPeriodEnd && !s.ended) {
      s.cancelAtPeriodEnd = ev.cancelAtPeriodEnd;
      const paid = isPaidSubscription(s);
      rows.push({
        at: ev.at,
        email: ev.email,
        userId: ev.userId,
        subId: s.subId,
        kind: ev.cancelAtPeriodEnd
          ? paid
            ? 'cancelScheduledPaid'
            : 'cancelScheduledTrial'
          : 'cancelReverted',
        fullSubscriberDelta: 0,
        convertingDelta: 0,
        freeTrialDelta: 0,
        trialGraceDelta: 0,
        paymentFailure: false,
        detail: ev.cancelAtPeriodEnd
          ? paid
            ? 'Clicked Cancel on a paid subscription — keeps access until the paid period ends, then drops off'
            : onFreeFirstPeriod(s)
              ? s.bucket === 'freeTrial'
                ? 'Clicked Cancel during the free first period — keeps access until it ends, then leaves without ever being charged'
                : 'Clicked Cancel without ever having been charged — leaves at the end of the period'
              : 'Clicked Cancel during the free trial — keeps access until the trial ends, then leaves without ever being charged'
          : 'Cancellation reversed — staying on',
      });
    }
  }

  // Close out any conversion still inside its fallback window against the wall
  // clock, so a real one isn't withheld from the ledger just because no later
  // event happened to arrive.
  settleDue(nowMs);

  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// Net movement of each chart line across the rows, so a header can state "Full
// Subscribers moved -2 over this window" and the rows below account for it.
export function summarizeLedger(rows: LedgerRow[]): {
  fullSubscriber: number;
  converting: number;
  freeTrial: number;
  trialGrace: number;
} {
  return rows.reduce(
    (acc, r) => ({
      fullSubscriber: acc.fullSubscriber + r.fullSubscriberDelta,
      converting: acc.converting + r.convertingDelta,
      freeTrial: acc.freeTrial + r.freeTrialDelta,
      trialGrace: acc.trialGrace + r.trialGraceDelta,
    }),
    { fullSubscriber: 0, converting: 0, freeTrial: 0, trialGrace: 0 },
  );
}
