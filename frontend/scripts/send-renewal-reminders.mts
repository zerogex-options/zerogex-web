#!/usr/bin/env node
// Run from the frontend/ directory (nvm 22):
//   node --experimental-strip-types --no-warnings scripts/send-renewal-reminders.mts \
//     [--dry-run | --yes] [--preview-to <email>]
//
// Advance notice before a QUARTERLY or ANNUAL plan renews: 30 days ahead for
// annual, 7 for quarterly (core/renewalReminder.ts has the why). Monthly plans
// are not reminded. Driven daily by the zerogex-web-renewal-reminders systemd
// timer (deploy/steps/099.renewal-reminders); this is what the pricing page
// means by "before a quarterly or annual plan renews, we email you a reminder".
//
// Eligibility (all of):
//   - an active subscription on a quarterly or annual price (mapped through the
//     same STRIPE_PRICE_* table checkout uses), not scheduled to cancel;
//   - current_period_end inside the plan's lead window;
//   - users.renewal_reminder_sent_for is not already that period end (the
//     latch — re-arms by itself when the next period starts).
//
// Each reminder quotes the exact amount from Stripe's upcoming-invoice preview
// (every discount on the subscription applied). Best-effort: without
// STRIPE_SECRET_KEY, or on a per-member Stripe error, it says "at your plan's
// current rate" instead of guessing a figure.
//
// A plan whose first quarter or year was free (a 100%-off promotion code: the
// subscription opened on a $0 invoice, or, after a trial, its first renewal
// was settled at $0), and nothing on it has taken money since, however many $0
// renewals a longer code gave it (awaitingFirstCharge in
// core/freePeriodReminder.ts, read from the payment records), gets the same
// notice in the words that are true for it: the free period ends and the FIRST
// payment is charged, not a renewal of a period already paid for. If the
// subscription was sold under the 7-day money-back guarantee (Stripe metadata
// money_back=1, read live), it says this first payment is covered. When that
// member's next invoice is $0 as well (the code covers the next period too),
// nothing is charged, so nothing is sent and the latch is left alone; a later
// run sends the notice before the period whose invoice is real. This is the
// only reminder these members get before that charge: the 48h one in
// send-trial-reminders.mts leaves quarterly and annual plans to this job.
//
// Side effects on send: the email, users.renewal_reminder_sent_for (claimed
// BEFORE sending, so a crash mid-run cannot send twice), and a
// renewal_reminder_email_sent audit row.

import { randomBytes } from 'node:crypto';
import { loadEnvLocal, warnIfPricesUnconfigured } from './env-local.mts';

type Args = { dryRun: boolean; yes: boolean; previewTo: string | null; freePeriod: boolean; help: boolean };

function parseArgs(argv: string[]): Args {
  const args: Args = { dryRun: false, yes: false, previewTo: null, freePeriod: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--preview-to') args.previewTo = argv[++i] ?? null;
    else if (arg === '--free-period') args.freePeriod = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Error: unknown argument "${arg}".`);
      process.exit(1);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`Usage:
  node --experimental-strip-types --no-warnings scripts/send-renewal-reminders.mts \\
    [--dry-run | --yes] [--preview-to <email>]

  --dry-run            list who is due; send nothing, write nothing (the default)
  --yes                send and stamp the latch
  --preview-to <addr>  send ONE sample reminder to <addr>; no DB writes
  --free-period        with --preview-to: the wording for a plan whose first
                       year was free (the first payment, not a renewal)`);
  process.exit(0);
}
if ([args.dryRun, args.yes, !!args.previewTo].filter(Boolean).length > 1) {
  console.error('Error: --dry-run, --yes and --preview-to are mutually exclusive.');
  process.exit(1);
}

loadEnvLocal();
warnIfPricesUnconfigured();

const { buildRenewalReminderEmail, sendRenewalReminderEmail } = await import('../core/mailer.ts');

if (args.previewTo) {
  const sample = {
    planLabel: 'Pro (annual)',
    renewalIso: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    amountFormatted: '$299.00',
    // A free first year sold under the guarantee, when asked for.
    freeFirstPeriod: args.freePeriod ? { cadence: 'annual' as const, moneyBack: true } : null,
  };
  await sendRenewalReminderEmail(args.previewTo, sample);
  console.log(`Sent a sample renewal reminder to ${args.previewTo}:`);
  console.log(buildRenewalReminderEmail(sample).text);
  process.exit(0);
}

const { getDb } = await import('../core/db.ts');
const { priceIdToSku } = await import('../core/stripe.ts');
const { isRenewalReminderDue } = await import('../core/renewalReminder.ts');
const { previewNextInvoice } = await import('../core/stripeInvoicePreview.ts');
const { awaitingFirstCharge, severalFreePeriods } = await import('../core/freePeriodReminder.ts');
const { readSubscriptionCharges, subscriptionsSeenTrialing } = await import('../core/subscriptionPayments.ts');

type Candidate = {
  id: string;
  email: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string;
  stripe_price_id: string | null;
  subscription_status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: number;
  renewal_reminder_sent_for: string | null;
  // The subscription whose first billing period was free, if one was (see the
  // header): one that opened free, or a trial the webhook marked once it ended
  // into a free period.
  free_first_period_subscription_id: string | null;
};

const db = getDb();
const nowMs = Date.now();
const candidates = db
  .prepare(
    `SELECT id, email, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_status,
            current_period_end, cancel_at_period_end, renewal_reminder_sent_for,
            free_first_period_subscription_id
       FROM users
      WHERE deleted_at IS NULL
        AND stripe_subscription_id IS NOT NULL
        AND subscription_status = 'active'
        AND cancel_at_period_end = 0
        AND current_period_end IS NOT NULL`,
  )
  .all() as Candidate[];

const TIER_LABEL = { basic: 'Basic', pro: 'Pro' } as const;
const due = candidates
  .map((user) => ({ user, sku: user.stripe_price_id ? priceIdToSku(user.stripe_price_id) : null }))
  .filter(({ user, sku }) =>
    isRenewalReminderDue({
      cadence: sku?.cadence ?? null,
      status: user.subscription_status,
      cancelAtPeriodEnd: Number(user.cancel_at_period_end) === 1,
      periodEndIso: user.current_period_end,
      sentForIso: user.renewal_reminder_sent_for,
      nowMs,
    }),
  );

// The due members whose coming charge is their first payment (see the header),
// and whether more than one billing period was free. What has taken money is
// read from the payment records, not users.last_paid_subscription_id, which a
// $0 renewal can move too (readSubscriptionCharges in
// core/subscriptionPayments.ts has the why): the webhook's stripe_invoice_paid
// audit rows and the daily import into stripe_invoice_history. Read for every
// due member, not only those whose subscription is marked free: a trial whose
// free renewal came before the webhook marked one is on no column. Whether the
// subscription began with a trial comes from the sync stream's `trialing` rows
// (subscriptionsSeenTrialing in core/subscriptionPayments.ts): on a trial the
// marker names its first $0 bill after the trial (a renewal, or the plan change
// that ended it early), already counted, not a period it opened with.
const firstPayments = new Map<string, { severalPeriods: boolean }>();
const invoicePaidRows = db.prepare(`SELECT message FROM audit_events WHERE type = 'stripe_invoice_paid' AND user_id = ?`);
const trialingSyncRows = db.prepare(
  `SELECT message FROM audit_events
    WHERE type = 'stripe_subscription_sync' AND user_id = ? AND message LIKE '%status=trialing%'`,
);
const importedRows = db.prepare(
  `SELECT subscription_id, status, amount_paid FROM stripe_invoice_history
    WHERE user_id = ? AND status = 'paid' AND amount_paid > 0`,
);
for (const { user } of due) {
  const charges = readSubscriptionCharges(user.stripe_subscription_id, {
    invoicePaidMessages: (invoicePaidRows.all(user.id) as Array<{ message: string }>).map((row) => row.message),
    importedInvoices: (
      importedRows.all(user.id) as Array<{ subscription_id: string | null; status: string; amount_paid: number }>
    ).map((row) => ({ subscriptionId: row.subscription_id, status: row.status, amountPaid: Number(row.amount_paid) })),
  });
  const trialed = subscriptionsSeenTrialing(
    (trialingSyncRows.all(user.id) as Array<{ message: string }>).map((row) => row.message),
  );
  const freeTime = {
    stripeSubscriptionId: user.stripe_subscription_id,
    freeFirstPeriodSubscriptionId: user.free_first_period_subscription_id,
    trialedOnSubscription: trialed.has(user.stripe_subscription_id),
    chargedOnSubscription: charges.charged,
    freeRenewalsOnSubscription: charges.freeRenewals,
  };
  if (awaitingFirstCharge(freeTime)) firstPayments.set(user.id, { severalPeriods: severalFreePeriods(freeTime) });
}

console.log(`Renewal reminders: ${due.length} due of ${candidates.length} active subscription(s).`);
for (const { user, sku } of due) {
  const first = firstPayments.get(user.id);
  console.log(
    `  • ${user.email}  ${sku?.tier}/${sku?.cadence}  renews ${user.current_period_end}${
      !first
        ? ''
        : first.severalPeriods
          ? '  (free for several periods: this is their first payment)'
          : '  (free first period: this is their first payment)'
    }`,
  );
}
if (!args.yes) {
  console.log(due.length ? '\n[dry run] Nothing sent. Re-run with --yes to send.' : '');
  process.exit(0);
}
if (due.length === 0) process.exit(0);

let stripe: import('stripe').default | null = null;
if (process.env.STRIPE_SECRET_KEY) {
  const { getStripe } = await import('../core/stripe.ts');
  stripe = getStripe();
}

// The coming charge, from Stripe's upcoming-invoice preview: `amountDue` in
// minor units (null when it could not be read), and the figure the email
// quotes (null when there is none to quote: $0, or not read).
async function chargeFor(user: Candidate): Promise<{ amountDue: number | null; formatted: string | null }> {
  if (!stripe) return { amountDue: null, formatted: null };
  try {
    const preview = await previewNextInvoice(stripe, {
      subscription: user.stripe_subscription_id,
      customer: user.stripe_customer_id,
    });
    const amountDue = typeof preview.amount_due === 'number' ? preview.amount_due : null;
    if (amountDue === null || amountDue <= 0 || !preview.currency) return { amountDue, formatted: null };
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: preview.currency.toUpperCase(),
    }).format(amountDue / 100);
    return { amountDue, formatted };
  } catch {
    return { amountDue: null, formatted: null };
  }
}

// Whether the subscription was sold under the 7-day money-back guarantee: the
// stamp checkout leaves (metadata money_back=1), which the refund flow reads
// too. Asked only for a free first period, where this charge starts the
// guarantee. Unknown counts as no: the email then says nothing about refunds
// rather than promise one.
async function soldWithMoneyBack(user: Candidate): Promise<boolean> {
  if (!stripe) return false;
  try {
    const sub = await stripe.subscriptions.retrieve(user.stripe_subscription_id);
    return (sub.metadata ?? {}).money_back === '1';
  } catch {
    return false;
  }
}

let sent = 0;
let failed = 0;
// First payments that are not coming yet: the next invoice is $0 too.
let notCharged = 0;
for (const { user, sku } of due) {
  if (!sku || !user.current_period_end) continue;
  const first = firstPayments.get(user.id) ?? null;
  const charge = await chargeFor(user);
  // A longer free code covers the next period as well, so Stripe's next invoice
  // is $0 and nothing is charged: no notice, and the latch is left as it was.
  // The member stays a first payment, and a later run sends the notice before
  // the period whose invoice is real. (An ordinary renewal is unchanged.)
  if (first && charge.amountDue !== null && charge.amountDue <= 0) {
    notCharged += 1;
    console.log(`  – ${user.email}: the next invoice is $0, so nothing is charged when this period ends; not sent`);
    continue;
  }
  // Claim first: a concurrent or repeated run finds the latch set and skips.
  const claim = db
    .prepare(
      `UPDATE users SET renewal_reminder_sent_for = ?, updated_at = ?
        WHERE id = ? AND current_period_end = ?
          AND (renewal_reminder_sent_for IS NULL OR renewal_reminder_sent_for <> ?)`,
    )
    .run(user.current_period_end, new Date().toISOString(), user.id, user.current_period_end, user.current_period_end) as {
    changes: number | bigint;
  };
  if (Number(claim.changes) === 0) continue;

  const planLabel = `${TIER_LABEL[sku.tier]} (${sku.cadence})`;
  try {
    await sendRenewalReminderEmail(user.email, {
      planLabel,
      renewalIso: user.current_period_end,
      amountFormatted: charge.formatted,
      freeFirstPeriod: first
        ? { cadence: sku.cadence, moneyBack: await soldWithMoneyBack(user), severalPeriods: first.severalPeriods }
        : null,
    });
    sent += 1;
    db.prepare(
      `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
       VALUES (?, 'renewal_reminder_email_sent', ?, NULL, ?, 'renewal-reminders', ?, ?)`,
    ).run(
      `audit_${randomBytes(12).toString('hex')}`,
      user.id,
      user.email,
      `Renewal reminder sent for ${planLabel} renewing ${user.current_period_end} (sub ${user.stripe_subscription_id})${
        !first
          ? ''
          : first.severalPeriods
            ? '; first payment after several free billing periods'
            : '; first payment after a free first period'
      }`,
      new Date().toISOString(),
    );
    console.log(`  ✓ ${user.email}`);
  } catch (err) {
    failed += 1;
    // Release the latch so the next run retries this member.
    db.prepare('UPDATE users SET renewal_reminder_sent_for = NULL WHERE id = ? AND renewal_reminder_sent_for = ?').run(
      user.id,
      user.current_period_end,
    );
    console.error(`  ✗ ${user.email}: ${err instanceof Error ? err.message : 'send failed'}`);
  }
}

console.log(`Done: ${sent} sent, ${failed} failed${notCharged > 0 ? `, ${notCharged} not sent ($0 next invoice)` : ''}.`);
process.exit(failed > 0 ? 1 : 0);
