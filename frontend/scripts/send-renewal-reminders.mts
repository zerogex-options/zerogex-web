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
// A plan whose first quarter or year was free (a 100%-off promotion code; the
// subscription opened on a $0 invoice and nothing has been paid on it since,
// core/subscriberBucket.ts inUnpaidFreeFirstPeriod) gets the same notice in the
// words that are true for it: the free period ends and the FIRST payment is
// charged, not a renewal of a period already paid for. If the subscription was
// sold under the 7-day money-back guarantee (Stripe metadata money_back=1, read
// live), it says this first payment is covered. This is the only reminder
// these members get before that charge: the 48h one in send-trial-reminders.mts
// leaves quarterly and annual plans to this job.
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
const { inUnpaidFreeFirstPeriod } = await import('../core/subscriberBucket.ts');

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
  // Whether this period is a free first one (see the header).
  last_paid_subscription_id: string | null;
  last_paid_invoice_at: string | null;
  free_first_period_subscription_id: string | null;
};

const db = getDb();
const nowMs = Date.now();
const candidates = db
  .prepare(
    `SELECT id, email, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_status,
            current_period_end, cancel_at_period_end, renewal_reminder_sent_for,
            last_paid_subscription_id, last_paid_invoice_at, free_first_period_subscription_id
       FROM users
      WHERE deleted_at IS NULL
        AND stripe_subscription_id IS NOT NULL
        AND subscription_status = 'active'
        AND cancel_at_period_end = 0
        AND current_period_end IS NOT NULL`,
  )
  .all() as Candidate[];

const TIER_LABEL = { basic: 'Basic', pro: 'Pro' } as const;
// The coming charge is the member's first payment: the subscription opened free
// and nothing has cleared on it since.
const isFreeFirstPeriod = (user: Candidate) =>
  inUnpaidFreeFirstPeriod({
    stripeSubscriptionId: user.stripe_subscription_id,
    lastPaidSubscriptionId: user.last_paid_subscription_id,
    lastPaidInvoiceAt: user.last_paid_invoice_at,
    freeFirstPeriodSubscriptionId: user.free_first_period_subscription_id,
  });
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

console.log(`Renewal reminders: ${due.length} due of ${candidates.length} active subscription(s).`);
for (const { user, sku } of due) {
  console.log(
    `  • ${user.email}  ${sku?.tier}/${sku?.cadence}  renews ${user.current_period_end}${
      isFreeFirstPeriod(user) ? '  (free first period: this is their first payment)' : ''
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

async function amountFor(user: Candidate): Promise<string | null> {
  if (!stripe) return null;
  try {
    const preview = await previewNextInvoice(stripe, {
      subscription: user.stripe_subscription_id,
      customer: user.stripe_customer_id,
    });
    if (typeof preview.amount_due !== 'number' || preview.amount_due <= 0 || !preview.currency) return null;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: preview.currency.toUpperCase() }).format(
      preview.amount_due / 100,
    );
  } catch {
    return null;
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
for (const { user, sku } of due) {
  if (!sku || !user.current_period_end) continue;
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
  const freeFirst = isFreeFirstPeriod(user);
  try {
    await sendRenewalReminderEmail(user.email, {
      planLabel,
      renewalIso: user.current_period_end,
      amountFormatted: await amountFor(user),
      freeFirstPeriod: freeFirst ? { cadence: sku.cadence, moneyBack: await soldWithMoneyBack(user) } : null,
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
        freeFirst ? '; first payment after a free first period' : ''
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

console.log(`Done: ${sent} sent, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
