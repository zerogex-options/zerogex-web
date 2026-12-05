// Which audit rows are evidence that a SUBSCRIPTION's own invoice was PAID.
//
// The Subscriber Ledger's Converting -> Full Subscriber step and the Conversion
// Conveyor's conversion confirmation both need to know that money actually moved
// on a given subscription. Nothing about the subscription itself changes when
// its invoice is paid, so the `stripe_subscription_sync` stream those views are
// built on cannot see it — this is the only record.
//
// Kept PURE (no imports) so the rule is unit-testable; core/monitoring.ts does
// the SQL and the sub-id parsing around it.

// The two audit types that can carry that evidence. NEITHER alone covers
// everyone:
//
//   stripe_first_payment  is stamped at most once per ACCOUNT — maybeStampFirstPayment
//                         in the Stripe webhook route short-circuits on a non-null
//                         users.first_payment_at — so a returning member's SECOND
//                         subscription never produces one. Both views key on the
//                         SUBSCRIPTION, so on this stream alone a reactivated
//                         member's conversion is invisible to them: they enter
//                         Converting when the trial ends and never leave, until
//                         the fallback confirmation window eventually promotes
//                         them two days late under the wrong explanation.
//
//   stripe_invoice_paid   is written for EVERY paid subscription invoice, but only
//                         since that event type shipped (see the stripe_invoice_history
//                         note in core/db.ts). Conversions older than it have a
//                         stripe_first_payment row and nothing else.
//
// Reading both and letting each consumer keep the FIRST hit per subscription
// covers the whole history without double-counting: the ledger already ignores
// every payment after a subscription's first, and the conveyor only asks whether
// a subscription appears at all.
export const SUBSCRIPTION_PAYMENT_AUDIT_TYPES = [
  'stripe_first_payment',
  'stripe_invoice_paid',
] as const;

// The $0 invoice that OPENS a subscription. Stripe raises and settles one the
// instant a trial starts, and a plan paid up front opens on one too when a
// discount covers its whole first period (the refer-a-friend first month free,
// a 100%-off promotion code). Either way it is a genuinely paid invoice on the
// subscription, but no money moved and nothing has converted, so it must never
// count as that subscription's first payment. Getting this wrong is not
// cosmetic:
//   • the ledger would see every trial as paid on day one, classify the
//     trial->paid step straight to Full Subscriber, and the Converting band
//     would disappear from it entirely — reinstating the sawtooth that band
//     exists to prevent;
//   • the conveyor would treat the conversion as CONFIRMED at boarding, making a
//     charge that later declines unrevokable and inflating the conversion rate.
// Same rule and same reason as maybeStampFirstPayment in the Stripe webhook
// route, which excludes it before ever writing a stripe_first_payment row.
//
// The audit row carries no subtotal, so it cannot say which of the two opened
// the subscription; whether the subscription ever synced `trialing` does (see
// freeFirstPeriodsFromAudit). An amount that does not parse is deliberately NOT
// excluded: under-reporting a real payment parks a paying member on Converting,
// which is the worse of the two failures.
function isZeroOpeningInvoice(message: string): boolean {
  if (!/\bbilling_reason=subscription_create\b/.test(message)) return false;
  const amount = message.match(/\bamount=(\d+)\b/)?.[1];
  return amount != null && Number(amount) === 0;
}

/**
 * Whether one audit row proves a payment cleared on the subscription it names.
 * Anything outside SUBSCRIPTION_PAYMENT_AUDIT_TYPES is not payment evidence, so
 * a widened query can never smuggle another event type in.
 */
export function isSubscriptionPaymentEvidence(type: string, message: string): boolean {
  // Already filtered at write time by maybeStampFirstPayment, which applies the
  // trial-opening exclusion before it stamps.
  if (type === 'stripe_first_payment') return true;
  if (type !== 'stripe_invoice_paid') return false;
  return !isZeroOpeningInvoice(message);
}

/**
 * Whether a paid invoice opens a FREE FIRST PERIOD: a subscription's first
 * invoice, settled at $0 although it billed the plan's price, because a discount
 * (the refer-a-friend first month free on a plan paid up front, a 100%-off
 * promotion code) or an account credit covered all of it.
 *
 * Told apart from the $0 invoice that opens a TRIAL by its subtotal: a trial's
 * opening invoice bills a $0 trial line, so its subtotal is zero too. Nothing
 * was paid in either case (isSubscriptionPaymentEvidence agrees); what this
 * decides is where the member is counted until something is — see
 * freeFirstPeriodSubscriptionId in core/subscriberBucket.ts. A subtotal that is
 * missing reads as no, which leaves the member on Converting as before.
 */
export function isFreeFirstPeriodInvoice(input: {
  billingReason: string | null;
  amountPaid: number | null | undefined;
  subtotal: number | null | undefined;
}): boolean {
  if (input.billingReason !== 'subscription_create') return false;
  if (input.amountPaid !== 0) return false;
  return typeof input.subtotal === 'number' && input.subtotal > 0;
}

/**
 * Whether a paid invoice BILLED NOTHING: its total came to $0 or less, so
 * nothing was charged to a card and nothing was paid out of account credit
 * either. A 100%-off promotion code produces one at every renewal inside its
 * free months, the refer-a-friend first month free lands one on a trial's first
 * real bill, and a plan change can prorate to one. Stripe still marks such an
 * invoice paid, but no money moved and nothing was bought, so it is never an
 * account's first payment and never a purchase to report (see
 * maybeStampFirstPayment in the Stripe webhook route).
 *
 * Told apart from a bill that ACCOUNT CREDIT paid (a banked referral free month,
 * a gifted month) by the total: Stripe takes discounts off before the total and
 * applies the customer's credit after it, so a credit-paid invoice keeps a total
 * above $0 and only its amount_paid is 0. That one does count: the month was
 * bought, just not with the member's card. A total that is missing reads as
 * "billed something", which is how every invoice was counted before this rule.
 */
export function billedNothing(input: {
  amountPaid: number | null | undefined;
  total: number | null | undefined;
}): boolean {
  if (input.amountPaid !== 0) return false;
  return typeof input.total === 'number' && input.total <= 0;
}

/**
 * The same question asked of a `stripe_invoice_paid` audit row, which records
 * the invoice's `amount=` and, from this rule on, its `total=`. A row written
 * before then has no total and reads as "billed something", as it always has:
 * history is left as it was recorded rather than guessed at.
 */
export function invoiceRowBilledNothing(message: string): boolean {
  const amount = message.match(/\bamount=(\d+)\b/)?.[1];
  const total = message.match(/\btotal=(-?\d+)\b/)?.[1];
  if (amount == null || total == null) return false;
  return billedNothing({ amountPaid: Number(amount), total: Number(total) });
}

/**
 * The same fact recovered from the audit trail, for subscriptions that opened
 * before the webhook recorded it: every subscription whose `stripe_invoice_paid`
 * rows include a $0 opening invoice and which never synced `trialing`, with the
 * member it belongs to. Oldest first, as the rows were given, so a caller
 * stamping one value per member leaves the latest in place.
 *
 * `trialedSubIds` is every subscription seen `trialing` on the sync stream: the
 * opening invoice of a trial looks exactly like a free first period's on the
 * audit trail, and that is what separates them.
 */
export function freeFirstPeriodsFromAudit(
  invoiceRows: ReadonlyArray<{ userId: string | null; type: string; message: string }>,
  trialedSubIds: ReadonlySet<string>,
): Array<{ userId: string; subId: string }> {
  const out: Array<{ userId: string; subId: string }> = [];
  for (const row of invoiceRows) {
    if (row.type !== 'stripe_invoice_paid' || !row.userId) continue;
    if (!isZeroOpeningInvoice(row.message)) continue;
    // Anchored on the writer's own phrase rather than the first sub_ token, the
    // same care parseRecoveredSubId takes in core/subscriberLedgerSource.ts.
    const subId = row.message.match(/\bpaid for sub (sub_[A-Za-z0-9]+)/)?.[1];
    if (!subId || trialedSubIds.has(subId)) continue;
    out.push({ userId: row.userId, subId });
  }
  return out;
}

/**
 * Whether a paid invoice is a signup paid up front at checkout: a subscription's
 * first invoice, settled for a real amount. Every plan but Basic monthly is sold
 * this way (docs/pricing-october-2026-runbook.md), and such a member never
 * boards the trial belt, so this is how the Conversion Conveyor counts them.
 * Neither trial path matches: a trial's first invoice is the $0 one above, its
 * first real charge is a later cycle invoice, and a trial member switching to a
 * paid plan mid-trial is billed on an update invoice. An amount that does not
 * parse is not counted, so nothing is claimed as a sale on a guess.
 */
export function isPaidUpFrontSignup(type: string, message: string): boolean {
  if (type !== 'stripe_invoice_paid') return false;
  if (!/\bbilling_reason=subscription_create\b/.test(message)) return false;
  const amount = message.match(/\bamount=(\d+)\b/)?.[1];
  return amount != null && Number(amount) > 0;
}

/**
 * Whether a paid invoice for `invoiceSubscriptionId` should move this member's
 * users.last_paid_subscription_id pointer.
 *
 * Almost always yes. The pointer is what tells Full Subscriber from Converting,
 * and it is deliberately NOT cleared when the subscription changes: `invoice.paid`
 * and `customer.subscription.created` arrive in no guaranteed order, so a
 * clear-on-change scheme would drop the stamp whenever the payment landed first
 * — routine for a no-trial signup, and it would park a brand-new paying member
 * on Converting indefinitely. Accepting the write whenever nothing is recorded
 * yet is what makes the pair order-independent.
 *
 * The one write to refuse is a LATE invoice on a subscription the member has
 * already moved off: paying an old invoice must not drag the pointer backwards
 * off the subscription they are actually on, which would read as an established
 * member falling back into Converting.
 */
export function acceptsSubscriptionPaymentStamp(input: {
  // users.last_paid_subscription_id as it stands now.
  lastPaidSubscriptionId: string | null;
  // users.stripe_subscription_id — the subscription the member is on.
  currentSubscriptionId: string | null;
  // The subscription the freshly-paid invoice belongs to.
  invoiceSubscriptionId: string;
}): boolean {
  const { lastPaidSubscriptionId, currentSubscriptionId, invoiceSubscriptionId } = input;
  // Nothing recorded yet — including the ordering case above, where the sync
  // that sets stripe_subscription_id has not landed.
  if (lastPaidSubscriptionId == null) return true;
  // The same subscription paying again: an ordinary renewal moving the date on.
  if (lastPaidSubscriptionId === invoiceSubscriptionId) return true;
  // The sync has not caught up, so we cannot tell this is stale. Accept — the
  // failure mode of refusing here (a paying member stuck on Converting) is worse
  // than of accepting (corrected by their next invoice).
  if (currentSubscriptionId == null) return true;
  // This IS the subscription they are on: a returning member's first payment on
  // their new subscription, which is exactly what has to move the pointer.
  return currentSubscriptionId === invoiceSubscriptionId;
}
