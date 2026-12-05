import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DAY, at, auditCount, column, createBusyDb, type Fixture, type RunOptions } from './support/busyDb.ts';

// scripts/send-renewal-reminders.mts run for real against a copy of the auth
// schema: an annual plan whose first year a 100%-off code made free gets its
// reminder worded as the first payment it is, with the money-back guarantee
// when the subscription was sold under it, while an ordinary renewal keeps the
// renewal wording. Resend is replaced by the email-audit stub and Stripe by
// tests/support/stub-http.mts. The wording itself is unit-tested in
// tests/renewalReminder.test.ts. The job opens the database through core/db.ts
// (node:sqlite), so unlike the sqlite3-CLI jobs these never skip.

const { fixture, member, audit, run } = await createBusyDb('renewal-reminder');

const PRICES = { STRIPE_PRICE_PRO_ANNUAL: 'price_pro_annual', STRIPE_PRICE_PRO_MONTHLY: 'price_pro_monthly' };

// An annual Pro member 20 days from the end of their period: inside the
// 30-day lead. `columns` makes it a free first year or an ordinary renewal.
function annualMember(f: Fixture, email: string, subscription: string, columns: Record<string, string | number | null>): string {
  return member(f, email, {
    tier: 'pro',
    subscription_status: 'active',
    stripe_customer_id: subscription.replace(/^sub_/, 'cus_'),
    stripe_subscription_id: subscription,
    stripe_price_id: 'price_pro_annual',
    cancel_at_period_end: 0,
    current_period_end: at(20 * DAY),
    ...columns,
  });
}

// Opened on a $0 invoice, nothing paid since.
const FREE_FIRST_YEAR = { free_first_period_subscription_id: 'sub_free_year' };
// Paid a year ago on this subscription.
const PAID = { last_paid_subscription_id: 'sub_paid_year', last_paid_invoice_at: at(-345 * DAY) };

// The webhook's stripe_invoice_paid audit row for one paid invoice, verbatim.
const invoicePaid = (id: string, sub: string, amount: number, reason: string) =>
  `Invoice ${id} paid for sub ${sub} amount=${amount} billing_reason=${reason} period_end=1792064603 price=price_pro_annual`;

function stripeAnswers(opts: { moneyBack?: boolean; amountDue?: number } = {}): RunOptions {
  return {
    env: { ...PRICES, STRIPE_SECRET_KEY: 'sk_test_renewal' },
    routes: {
      'GET api.stripe.com/v1/subscriptions/sub_free_year': {
        id: 'sub_free_year',
        object: 'subscription',
        status: 'active',
        metadata: opts.moneyBack === false ? {} : { money_back: '1' },
      },
      'POST api.stripe.com/v1/invoices/create_preview': {
        object: 'invoice',
        amount_due: opts.amountDue ?? 29900,
        currency: 'usd',
      },
    },
  };
}

type Email = { to: string | string[]; subject: string; text: string };

function emailTo(f: Fixture, address: string): Email {
  const sent = fs.existsSync(f.capturePath)
    ? fs
        .readFileSync(f.capturePath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Email)
    : [];
  const found = sent.find((e) => [e.to].flat().includes(address));
  assert.ok(found, `no email to ${address}`);
  return found;
}

test('dry run marks the member whose coming charge is their first payment', (t) => {
  const f = fixture(t, 'dry-run');
  annualMember(f, 'free-year@example.com', 'sub_free_year', FREE_FIRST_YEAR);
  annualMember(f, 'paid-year@example.com', 'sub_paid_year', PAID);

  const result = run(f, 'send-renewal-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^Renewal reminders: 2 due/m);
  assert.match(result.stdout, /free-year@example\.com {2}pro\/annual {2}renews \S+ {2}\(free first period: this is their first payment\)$/m);
  assert.match(result.stdout, /paid-year@example\.com {2}pro\/annual {2}renews \S+$/m);
});

test('a free first year gets the first-payment wording and the guarantee; a paid year still renews', (t) => {
  const f = fixture(t, 'send');
  const freeId = annualMember(f, 'free-year@example.com', 'sub_free_year', FREE_FIRST_YEAR);
  const paidId = annualMember(f, 'paid-year@example.com', 'sub_paid_year', PAID);

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^Done: 2 sent, 0 failed\.$/m);

  const free = emailTo(f, 'free-year@example.com');
  assert.match(free.subject, /^Your free year of ZeroGEX ends on /);
  assert.match(free.text, /Your first payment, \$299\.00, will be charged automatically then/);
  assert.match(free.text, /any time before then and you won't be charged/);
  assert.match(free.text, /7-day money-back guarantee: request a full refund .* within 7 days of the charge\./);
  assert.doesNotMatch(free.text, /renew|already paid/i);

  const paid = emailTo(f, 'paid-year@example.com');
  assert.match(paid.subject, /^Your ZeroGEX Pro \(annual\) plan renews on /);
  assert.match(paid.text, /renews automatically on .*, and \$299\.00 will be charged/);
  assert.doesNotMatch(paid.text, /money-back|refund/i);

  // Latched and audited as before; the audit row says which wording went out.
  for (const id of [freeId, paidId]) {
    assert.equal(column(f, id, 'renewal_reminder_sent_for'), column(f, id, 'current_period_end'));
    assert.equal(auditCount(f, 'renewal_reminder_email_sent', id), 1);
  }
  const auditMessage = (id: string) =>
    (f.db.prepare("SELECT message FROM audit_events WHERE type = 'renewal_reminder_email_sent' AND user_id = ?").get(id) as {
      message: string;
    }).message;
  assert.match(auditMessage(freeId), /; first payment after a free first period$/);
  assert.doesNotMatch(auditMessage(paidId), /free first period/);
});

test('a free first year with money taken on it since is an ordinary renewal', (t) => {
  const f = fixture(t, 'second-year');
  // Opened free, then paid its first real charge: the second year renews.
  const id = annualMember(f, 'second-year@example.com', 'sub_free_year', {
    ...FREE_FIRST_YEAR,
    last_paid_subscription_id: 'sub_free_year',
    last_paid_invoice_at: at(-345 * DAY),
  });
  audit(f, id, 'stripe_invoice_paid', at(-710 * DAY), invoicePaid('in_open', 'sub_free_year', 0, 'subscription_create'));
  audit(f, id, 'stripe_invoice_paid', at(-345 * DAY), invoicePaid('in_y2', 'sub_free_year', 29900, 'subscription_cycle'));

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(emailTo(f, 'second-year@example.com').subject, /plan renews on /);
});

test('a code free for two years: after its $0 renewal, the first real charge is still the first payment', (t) => {
  const f = fixture(t, 'two-free-years');
  // The $0 renewal moved the admin's paid pointer onto this subscription
  // though nothing was taken; the email used to call this charge a renewal of
  // a year "already paid for".
  const id = annualMember(f, 'two-free@example.com', 'sub_free_year', {
    ...FREE_FIRST_YEAR,
    last_paid_subscription_id: 'sub_free_year',
    last_paid_invoice_at: at(-345 * DAY),
  });
  audit(f, id, 'stripe_invoice_paid', at(-710 * DAY), invoicePaid('in_open', 'sub_free_year', 0, 'subscription_create'));
  audit(f, id, 'stripe_invoice_paid', at(-345 * DAY), invoicePaid('in_y2', 'sub_free_year', 0, 'subscription_cycle'));

  const dry = run(f, 'send-renewal-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /two-free@example\.com {2}pro\/annual {2}renews \S+ {2}\(free for several periods: this is their first payment\)$/m);

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^Done: 1 sent, 0 failed\.$/m);
  const email = emailTo(f, 'two-free@example.com');
  assert.match(email.subject, /^Your free period of ZeroGEX ends on /);
  assert.match(email.text, /The free period on your ZeroGEX Pro \(annual\) subscription ends on .*\. Your first payment, \$299\.00, will be charged automatically then/);
  assert.match(email.text, /If you cancel, you keep access until your free period ends\./);
  assert.match(email.text, /7-day money-back guarantee/);
  assert.doesNotMatch(email.text, /renew|already paid|free year/i);
  const message = (
    f.db.prepare("SELECT message FROM audit_events WHERE type = 'renewal_reminder_email_sent' AND user_id = ?").get(id) as {
      message: string;
    }
  ).message;
  assert.match(message, /; first payment after several free billing periods$/);
});

test('after a trial, a first year a code made free is still the first payment', (t) => {
  const f = fixture(t, 'trial-free-year');
  // Started on a trial, and the first bill after it was $0, unmarked (as one
  // is whose free year began before the webhook marked them): the payment
  // records decide. A trial is never sold under the guarantee.
  const id = annualMember(f, 'trial-free-year@example.com', 'sub_free_year', {});
  audit(f, id, 'stripe_invoice_paid', at(-352 * DAY), `${invoicePaid('in_trial', 'sub_free_year', 0, 'subscription_create')} total=0`);
  audit(f, id, 'stripe_invoice_paid', at(-345 * DAY), `${invoicePaid('in_y1', 'sub_free_year', 0, 'subscription_cycle')} total=0`);
  // The same start with a real charge after the trial renews as usual.
  const paidId = annualMember(f, 'trial-paid-year@example.com', 'sub_paid_year', {});
  audit(f, paidId, 'stripe_invoice_paid', at(-352 * DAY), invoicePaid('in_trial2', 'sub_paid_year', 0, 'subscription_create'));
  audit(f, paidId, 'stripe_invoice_paid', at(-345 * DAY), invoicePaid('in_p1', 'sub_paid_year', 29900, 'subscription_cycle'));

  const dry = run(f, 'send-renewal-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /trial-free-year@example\.com {2}pro\/annual {2}renews \S+ {2}\(free first period: this is their first payment\)$/m);
  assert.match(dry.stdout, /trial-paid-year@example\.com {2}pro\/annual {2}renews \S+$/m);

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers({ moneyBack: false }));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const email = emailTo(f, 'trial-free-year@example.com');
  assert.match(email.subject, /^Your free year of ZeroGEX ends on /);
  assert.match(email.text, /Your first payment, \$299\.00, will be charged automatically then/);
  assert.doesNotMatch(email.text, /renew|already paid|money-back|refund/i);
  assert.match(emailTo(f, 'trial-paid-year@example.com').subject, /plan renews on /);
});

test('after a trial the webhook marked, the free year is still one free period', (t) => {
  const f = fixture(t, 'trial-free-year-marked');
  // The webhook marks a trial in free_first_period_subscription_id once it ends
  // into a free period, for the admin headcount. The sync stream saw it
  // trialing, so that year is the $0 renewal after the trial, not a second
  // free period before it.
  const id = annualMember(f, 'trial-free-year@example.com', 'sub_free_year', FREE_FIRST_YEAR);
  const sync = (status: string) => `Subscription sub_free_year status=${status} tier=pro cancelAtPeriodEnd=false`;
  audit(f, id, 'stripe_subscription_sync', at(-352 * DAY), sync('trialing'));
  audit(f, id, 'stripe_invoice_paid', at(-352 * DAY), `${invoicePaid('in_trial', 'sub_free_year', 0, 'subscription_create')} total=0`);
  audit(f, id, 'stripe_subscription_sync', at(-345 * DAY), sync('active'));
  audit(f, id, 'stripe_invoice_paid', at(-345 * DAY), `${invoicePaid('in_y1', 'sub_free_year', 0, 'subscription_cycle')} total=0`);

  const dry = run(f, 'send-renewal-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /trial-free-year@example\.com {2}pro\/annual {2}renews \S+ {2}\(free first period: this is their first payment\)$/m);

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers({ moneyBack: false }));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(emailTo(f, 'trial-free-year@example.com').subject, /^Your free year of ZeroGEX ends on /);
});

test('a free year whose next invoice is $0 too gets nothing yet, and its latch is left alone', (t) => {
  const f = fixture(t, 'still-free');
  const id = annualMember(f, 'still-free@example.com', 'sub_free_year', FREE_FIRST_YEAR);

  const result = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0 }));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /still-free@example\.com: the next invoice is \$0, so nothing is charged when this period ends; not sent/);
  assert.match(result.stdout, /^Done: 0 sent, 0 failed, 1 not sent \(\$0 next invoice\)\.$/m);
  assert.equal(fs.existsSync(f.capturePath) ? fs.readFileSync(f.capturePath, 'utf8').trim() : '', '', 'no email');
  assert.equal(column(f, id, 'renewal_reminder_sent_for'), null);
  assert.equal(auditCount(f, 'renewal_reminder_email_sent', id), 0);

  // A later run, once the invoice is real, sends the first-payment notice.
  const later = run(f, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(later.status, 0, later.stderr + later.stdout);
  assert.match(emailTo(f, 'still-free@example.com').subject, /^Your free year of ZeroGEX ends on /);
  assert.equal(column(f, id, 'renewal_reminder_sent_for'), column(f, id, 'current_period_end'));
});

test('no guarantee stamp, or no Stripe to ask, and the email says nothing about refunds', (t) => {
  const unstamped = fixture(t, 'unstamped');
  annualMember(unstamped, 'free-year@example.com', 'sub_free_year', FREE_FIRST_YEAR);
  const first = run(unstamped, 'send-renewal-reminders.mts', ['--yes'], stripeAnswers({ moneyBack: false }));
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const email = emailTo(unstamped, 'free-year@example.com');
  assert.match(email.text, /Your first payment, \$299\.00/);
  assert.doesNotMatch(email.text, /money-back|refund/i);

  const offline = fixture(t, 'no-stripe');
  annualMember(offline, 'free-year@example.com', 'sub_free_year', FREE_FIRST_YEAR);
  const second = run(offline, 'send-renewal-reminders.mts', ['--yes'], { env: PRICES });
  assert.equal(second.status, 0, second.stderr + second.stdout);
  const plain = emailTo(offline, 'free-year@example.com');
  assert.match(plain.subject, /^Your free year of ZeroGEX ends on /);
  assert.match(plain.text, /at your plan's current rate/);
  assert.doesNotMatch(plain.text, /money-back|refund/i);
});

test('--preview-to with --free-period sends one sample of the first-payment wording', (t) => {
  const f = fixture(t, 'preview');
  const result = run(f, 'send-renewal-reminders.mts', ['--preview-to', 'me@example.com', '--free-period'], { env: PRICES });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const email = emailTo(f, 'me@example.com');
  assert.match(email.subject, /^Your free year of ZeroGEX ends on /);
  assert.match(email.text, /7-day money-back guarantee/);
});
