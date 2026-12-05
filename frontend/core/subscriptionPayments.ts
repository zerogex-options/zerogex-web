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
 *
 * Looser than the webhook in one respect. A later invoice settled at $0 counts
 * here whether account credit paid it (a month bought) or a discount covered it
 * in full (nothing bought, see isNothingOwedInvoice below): the row's `amount=`
 * cannot tell the two apart, and only rows written since `total=` was added to
 * it carry what would. maybeStampFirstPayment reads the invoice itself and
 * counts only the first; isSubscriptionPurchaseEvidence below draws the same
 * line wherever a row can.
 */
export function isSubscriptionPaymentEvidence(type: string, message: string): boolean {
  // Already filtered at write time by maybeStampFirstPayment, which applies the
  // trial-opening exclusion before it stamps.
  if (type === 'stripe_first_payment') return true;
  if (type !== 'stripe_invoice_paid') return false;
  return !isZeroOpeningInvoice(message);
}

/**
 * Whether a paid invoice owed nothing: it settled at $0 because a discount
 * covered all of it, so nothing was bought.
 *
 * Asked by maybeStampFirstPayment in the Stripe webhook route of every paid
 * subscription invoice after the $0 one that opens a subscription (which is
 * excluded on its own terms above). Two kinds of invoice settle at
 * amount_paid = 0 there, and only one of them is a payment:
 *   - Paid from ACCOUNT CREDIT, a banked referral free month for instance. The
 *     invoice bills the plan's price and Stripe settles it from the customer
 *     balance. The month was bought, just not with the member's card, so it
 *     counts.
 *   - Covered by a DISCOUNT: a promotion code 100% off for several months, or
 *     the refer-a-friend first month free, which on the trial plan lands on the
 *     first invoice after the trial. Nothing was bought, so it must not stamp a
 *     first payment, report a purchase to the funnel or the ad platform, or
 *     move the member onto Full Subscriber.
 *
 * `total` tells them apart. Stripe defines it as the total after discounts and
 * taxes, and applies account credit after it, up to it: the same in acacia
 * (the version core/stripe.ts pins) and in basil and later (the version webhook
 * events are rendered in). So credit leaves it at the price, and a discount
 * covering everything takes it to 0. Below 0 (proration credit for unused time
 * exceeding the charge) owed nothing either.
 *
 * Money taken always counts, whatever the total. A total that is missing or not
 * a number reads as owed, which is how every invoice was treated before this
 * rule, so a malformed payload can never un-count a real payment.
 */
export function isNothingOwedInvoice(input: {
  amountPaid: number | null | undefined;
  total: number | null | undefined;
}): boolean {
  if (input.amountPaid !== 0) return false;
  return typeof input.total === 'number' && Number.isFinite(input.total) && input.total <= 0;
}

/**
 * What paid a paid invoice that took no money, for the email that tells the
 * member so (the trial-conversion confirmation, core/mailer.ts
 * buildTrialConvertedEmail):
 *   - 'discount': a discount took the total to $0 or below (isNothingOwedInvoice),
 *     such as the refer-a-friend first month free or a 100%-off promotion code.
 *     Nothing was bought, and any account credit is still there.
 *   - 'credit': the bill kept its price and the customer balance paid it, such as
 *     a referral reward or a gifted month (core/referrals.ts, core/giftMonth.ts).
 *     A total that is missing reads as this one, which is how every $0
 *     invoice was worded before discounts were told apart.
 * Null when money was taken, or when the amount paid is missing: the email then
 * words it as a charge, as it always has.
 */
export function invoiceCoveredBy(input: {
  amountPaid: number | null | undefined;
  total: number | null | undefined;
}): 'discount' | 'credit' | null {
  if (input.amountPaid !== 0) return null;
  return isNothingOwedInvoice(input) ? 'discount' : 'credit';
}

/**
 * Whether one audit row proves something was BOUGHT on the subscription it
 * names: isSubscriptionPaymentEvidence, less a paid invoice a discount covered
 * in full (isNothingOwedInvoice). That is the line the webhook draws before it
 * moves the paid pointer the admin headcount reads (maybeStampFirstPayment), so
 * the ledger and the Conversion Conveyor, which replay that headcount from the
 * audit trail, book a member's first payment where the chart does: at their
 * first real charge, not at a $0 invoice inside a free stretch.
 *
 * Only a row written since `total=` was added to it can say so. An older $0 row,
 * or one whose total was not recorded, counts as it always has.
 */
export function isSubscriptionPurchaseEvidence(type: string, message: string): boolean {
  if (!isSubscriptionPaymentEvidence(type, message)) return false;
  if (type !== 'stripe_invoice_paid') return true;
  const amount = message.match(/\bamount=(\d+)\b/)?.[1];
  const total = message.match(/\btotal=(-?\d+)\b/)?.[1];
  if (amount == null || total == null) return true;
  return !isNothingOwedInvoice({ amountPaid: Number(amount), total: Number(total) });
}

/**
 * Whether an invoice after the one that opened it has been paid on this
 * subscription, whatever it came to, read from the member's
 * `stripe_invoice_paid` audit messages.
 *
 * users.last_paid_subscription_id cannot answer this. The webhook moves it only
 * for an invoice that bought something, so it stays put when a discount covers
 * a trial's first invoice in full. The cancellation acknowledgment still has to
 * know that invoice has SETTLED: a member who cancels after it has no charge in
 * flight, and telling them a payment "will go through shortly" would be false
 * (hasConversionChargeInFlight in core/trialDunning.ts). The $0 invoice that
 * opens the subscription is left out, as isSubscriptionPaymentEvidence leaves
 * it out: a trial has one from its first minute.
 */
export function hasPaidInvoiceAfterOpening(
  subscriptionId: string,
  invoicePaidMessages: ReadonlyArray<string>,
): boolean {
  // The writer's own phrase, and the space after the id, so an id that is a
  // prefix of another cannot match it.
  const marker = `paid for sub ${subscriptionId} `;
  return invoicePaidMessages.some(
    (message) => message.includes(marker) && isSubscriptionPaymentEvidence('stripe_invoice_paid', message),
  );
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
 * missing reads as no, which leaves the member on Converting as before. A trial
 * that ends into a free period is caught at the invoice that ends it instead
 * (startsFreePeriodBeforeFirstPayment below).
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
 * Whether a paid invoice starts a FREE PERIOD on a subscription nothing has been
 * bought on yet: a bill for a whole billing period that a discount covered in
 * full (isNothingOwedInvoice), on the subscription the member is on, whose paid
 * pointer does not name it. The webhook then points
 * users.free_first_period_subscription_id at it, the same marker
 * isFreeFirstPeriodInvoice sets for a subscription that opens free.
 *
 * This is how a trial ends into a free period: the refer-a-friend first month
 * free lands on the invoice that ends the trial on the trial plan, and so does
 * a promotion code 100% off typed at a trial's checkout. The member has access
 * and an `active` subscription, has paid nothing, and their first real charge
 * is a whole period away. Unmarked, the headcount put them on Converting, a
 * charge in flight, for that whole period, and a decline of that first real
 * charge on Full Subscriber. Marked, they count on Free Trial and that decline
 * as Trial Grace (core/subscriberBucket.ts), and the free-period reminder gives
 * them notice before the charge (core/freePeriodReminder.ts). A later free
 * renewal of a subscription that opened free names the same subscription again,
 * which changes nothing.
 *
 * The invoice that ends the trial is a renewal when the trial runs its course.
 * When the member switches to a paid plan early in the trial, the switch ends
 * the trial at once and keeps the discounts waiting for that first bill
 * (app/api/billing/change-plan/route.ts, core/switchDiscounts.ts), so the same
 * free month lands on the plan change's invoice instead. That one counts only
 * if it billed the new plan's price (a subtotal above zero), the same test
 * isFreeFirstPeriodInvoice uses to tell a trial's opening invoice from a free
 * first period: a switch that keeps the trial bills no period, so any invoice
 * it raises has a zero subtotal. A subtotal that is missing reads as no.
 *
 * Never for a member who has bought something on the subscription (a code
 * covering a paying member's renewal leaves them a paying member), for an
 * invoice on a subscription they have left (which would take the marker off
 * the one they are on), or for any other invoice (the one that opens the
 * subscription is isFreeFirstPeriodInvoice's).
 */
export function startsFreePeriodBeforeFirstPayment(input: {
  billingReason: string | null;
  amountPaid: number | null | undefined;
  subtotal: number | null | undefined;
  total: number | null | undefined;
  invoiceSubscriptionId: string;
  currentSubscriptionId: string | null;
  lastPaidSubscriptionId: string | null;
}): boolean {
  const billsPeriod =
    input.billingReason === 'subscription_cycle' ||
    (input.billingReason === 'subscription_update' && typeof input.subtotal === 'number' && input.subtotal > 0);
  if (!billsPeriod) return false;
  if (!isNothingOwedInvoice({ amountPaid: input.amountPaid, total: input.total })) return false;
  if (input.currentSubscriptionId !== input.invoiceSubscriptionId) return false;
  return input.lastPaidSubscriptionId !== input.invoiceSubscriptionId;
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
 * Every subscription the sync stream saw `trialing`, from the messages of
 * `stripe_subscription_sync` audit rows. Anchored on the webhook's own phrase,
 * `Subscription <id> status=<status> ...` (its only writer), as
 * readSubscriptionCharges below anchors on its own. The same set as
 * `trialedSubIds` above.
 *
 * The reminders before a first real charge need it because the webhook marks a
 * trial in users.free_first_period_subscription_id too, once the trial ends
 * into a free period (startsFreePeriodBeforeFirstPayment above). That period is
 * the first of the subscription's $0 renewals, not one it opened with, so the
 * marker on a subscription that trialed adds no free period to the count
 * (freePeriodsOnSubscription in core/freePeriodReminder.ts).
 */
export function subscriptionsSeenTrialing(syncMessages: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const message of syncMessages) {
    const sync = message.match(/^Subscription (sub_\S+) status=([A-Za-z_]+)/);
    if (sync && sync[2] === 'trialing') out.add(sync[1]);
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
 * users.last_paid_subscription_id pointer. Only ever asked of an invoice that
 * bought something: maybeStampFirstPayment returns before this for the $0
 * invoice opening a subscription and for one a discount covered in full
 * (isNothingOwedInvoice above).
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

/**
 * Whether money has actually been taken on ONE subscription, and how many of
 * its renewals were free: what the reminders sent before a first real charge
 * need (core/freePeriodReminder.ts, scripts/send-trial-reminders.mts,
 * scripts/send-renewal-reminders.mts).
 *
 * users.last_paid_subscription_id cannot answer this. The webhook moves it for
 * every invoice that bought something, a $0 renewal paid from account credit
 * included (a conversion paid with a banked referral month still converts the
 * member, which is the question the pointer exists for), and before it learned
 * to skip a renewal a discount covered in full (isNothingOwedInvoice above) it
 * moved for those too. Either way the member has still paid nothing, and their
 * first real charge is still to come.
 *
 * So this reads the two records of paid invoices themselves:
 *   - `invoicePaidMessages`: the member's `stripe_invoice_paid` audit rows,
 *     written by the webhook for every paid subscription invoice
 *     ("Invoice in_… paid for sub sub_… amount=N billing_reason=…"), any
 *     subscription (filtered here);
 *   - `importedInvoices`: the member's rows in stripe_invoice_history, Stripe's
 *     own list imported daily (scripts/backfill-stripe-invoices.mts), which
 *     keeps only invoices that took money.
 * Either one showing more than $0 paid on the subscription is enough. An
 * amount that does not parse counts as money: wrongly treating a paying
 * member's next charge as their first would tell them their free period is
 * ending when it ended long ago, the worse of the two mistakes.
 */
export type SubscriptionCharges = {
  // A paid invoice on the subscription took more than $0.
  charged: boolean;
  // Paid $0 RENEWALS (billing_reason=subscription_cycle) on it, counted once
  // per invoice however many rows record it: billing periods after the opening
  // one that a discount or an account credit covered in full. On a
  // subscription that opened free, any one means the free time ran longer than
  // one billing period. On a trial, the first is the period right after the
  // trial: the refer-a-friend first month free stacked onto the Basic monthly
  // trial, or a 100%-off code typed at checkout with a trial.
  //
  // A $0 plan-change bill (billing_reason=subscription_update) counts too. A
  // member who switches plans early in the trial ends it there and then
  // (app/api/billing/change-plan/route.ts, trial_end 'now'), and the switch
  // keeps the pending referral or once-only code (core/switchDiscounts.ts), so
  // that bill is the free period after the trial and the first real charge
  // comes a period later. On a subscription that has already taken money the
  // count changes nothing: `charged` rules it out first.
  freeRenewals: number;
};

export function readSubscriptionCharges(
  subscriptionId: string,
  records: {
    invoicePaidMessages: ReadonlyArray<string>;
    importedInvoices: ReadonlyArray<{ subscriptionId: string | null; status: string; amountPaid: number }>;
  },
): SubscriptionCharges {
  let charged = false;
  const freeRenewals = new Set<string>();
  // Anchored on the writer's own phrase, and on the space after the id, so one
  // id that is a prefix of another cannot match it.
  const marker = `paid for sub ${subscriptionId} `;
  for (const message of records.invoicePaidMessages) {
    if (!message.includes(marker)) continue;
    const amount = message.match(/\bamount=(\d+)\b/)?.[1];
    if (amount == null || Number(amount) > 0) charged = true;
    else if (/\bbilling_reason=(subscription_cycle|subscription_update)\b/.test(message)) {
      // A delivery the webhook retries after a failure can record the same
      // invoice twice.
      freeRenewals.add(message.match(/^Invoice (\S+) paid for sub /)?.[1] ?? message);
    }
  }
  for (const invoice of records.importedInvoices) {
    if (invoice.subscriptionId === subscriptionId && invoice.status === 'paid' && invoice.amountPaid > 0) {
      charged = true;
    }
  }
  return { charged, freeRenewals: freeRenewals.size };
}
