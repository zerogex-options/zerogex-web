import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DAY,
  HOUR,
  at,
  auditCount,
  column,
  createBusyDb,
  httpCalls,
  sentTo,
  sqlite3Missing,
  type Fixture,
  type RunOptions,
} from './support/busyDb.ts';

// scripts/send-trial-reminders.mts run for real against a copy of the auth
// schema, for the members on a free billing period (the first one, or the
// first after a trial): a dry run lists them, --render and --yes produce copy that names the charge, the reminder is
// latched to the subscription so it goes out once, and the trial reminders in
// the same run are untouched. Resend is replaced by the email-audit stub and
// Stripe by tests/support/stub-http.mts. Who is due and what the email says
// are unit-tested in tests/freePeriodReminder.test.ts.

const { dir, fixture, member, audit, run, runWhileLocked } = await createBusyDb('free-period-reminder');

// The plan table core/stripe.ts builds from STRIPE_PRICE_*: how the job tells a
// monthly plan from a quarterly or annual one.
const PRICES = {
  STRIPE_PRICE_BASIC_MONTHLY: 'price_basic_monthly',
  STRIPE_PRICE_PRO_MONTHLY: 'price_pro_monthly',
  STRIPE_PRICE_PRO_QUARTERLY: 'price_pro_quarterly',
  STRIPE_PRICE_PRO_ANNUAL: 'price_pro_annual',
};

// A Pro monthly member whose first month a referral or a 100%-off code made
// free: Stripe has had them `active` on sub_free from day one, and the first
// real charge is due in 48 hours. `columns` changes one thing.
function freeMonthMember(f: Fixture, email: string, columns: Record<string, string | number | null> = {}): string {
  const subscription = String(columns.stripe_subscription_id ?? 'sub_free');
  return member(f, email, {
    tier: 'pro',
    subscription_status: 'active',
    // One customer per member: the column is unique.
    stripe_customer_id: subscription.replace(/^sub_/, 'cus_'),
    stripe_subscription_id: subscription,
    stripe_price_id: 'price_pro_monthly',
    free_first_period_subscription_id: subscription,
    current_period_end: at(48 * HOUR),
    created_at: at(-28 * DAY),
    ...columns,
  });
}

function trialer(f: Fixture): string {
  return member(f, 'trialing@example.com', {
    tier: 'basic',
    subscription_status: 'trialing',
    stripe_subscription_id: 'sub_trial',
    current_period_end: at(47 * HOUR),
    created_at: at(-5 * DAY),
  });
}

// What Stripe says about sub_free: $59 on a Visa ending 4242, unless the next
// invoice is $0, and whether it was sold under the money-back guarantee.
function stripeAnswers(opts: { amountDue?: number; moneyBack?: boolean } = {}): RunOptions {
  const { amountDue = 5900, moneyBack = true } = opts;
  return {
    env: { ...PRICES, STRIPE_SECRET_KEY: 'sk_test_free_period' },
    routes: {
      'GET api.stripe.com/v1/subscriptions/sub_free': {
        id: 'sub_free',
        object: 'subscription',
        status: 'active',
        customer: 'cus_free',
        metadata: moneyBack ? { money_back: '1' } : {},
        items: {
          object: 'list',
          data: [
            {
              id: 'si_free',
              object: 'subscription_item',
              price: {
                id: 'price_pro_monthly',
                object: 'price',
                unit_amount: 5900,
                currency: 'usd',
                recurring: { interval: 'month', interval_count: 1 },
              },
            },
          ],
        },
        default_payment_method: {
          id: 'pm_free',
          object: 'payment_method',
          type: 'card',
          card: { brand: 'visa', last4: '4242', funding: 'credit' },
        },
      },
      'POST api.stripe.com/v1/invoices/create_preview': { object: 'invoice', amount_due: amountDue, currency: 'usd' },
      'GET api.stripe.com/v1/account': {
        id: 'acct_test',
        object: 'account',
        settings: { payments: { statement_descriptor: 'ZEROGEX' } },
      },
    },
  };
}

type Email = { to: string | string[]; subject: string; text: string; html: string };

// The emails the run(s) handed to Resend, in order.
function emails(f: Fixture): Email[] {
  if (!fs.existsSync(f.capturePath)) return [];
  return fs
    .readFileSync(f.capturePath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Email);
}

function emailTo(f: Fixture, address: string): Email {
  const found = emails(f).find((e) => [e.to].flat().includes(address));
  assert.ok(found, `no email to ${address}`);
  return found;
}

test('dry run: lists the free-month member, and says why each other free-period member gets nothing', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'dry-run');
  trialer(f);
  const id = freeMonthMember(f, 'free-month@example.com');
  freeMonthMember(f, 'free-quarter@example.com', { stripe_subscription_id: 'sub_quarter', stripe_price_id: 'price_pro_quarterly' });
  freeMonthMember(f, 'paused@example.com', { stripe_subscription_id: 'sub_paused', paused_until: at(20 * DAY) });
  freeMonthMember(f, 'canceling@example.com', { stripe_subscription_id: 'sub_canceling', cancel_at_period_end: 1 });
  freeMonthMember(f, 'reminded@example.com', { stripe_subscription_id: 'sub_reminded', free_period_reminder_sent_for: 'sub_reminded' });
  // Nothing about these says "free period": an ordinary paid monthly member,
  // and one whose free month was an earlier subscription.
  member(f, 'paid@example.com', {
    tier: 'pro',
    subscription_status: 'active',
    stripe_subscription_id: 'sub_paid',
    stripe_price_id: 'price_pro_monthly',
    current_period_end: at(48 * HOUR),
  });
  freeMonthMember(f, 'returned@example.com', { stripe_subscription_id: 'sub_new', free_first_period_subscription_id: 'sub_old' });

  const result = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const out = result.stdout;

  // The trial group reads exactly as before.
  assert.match(out, /^Eligible users: +1$/m);
  assert.match(out, /^ {2}- trialing@example\.com: trial ends /m);

  assert.match(out, /^Free period: +1 due \(first real charge after a free period\)$/m);
  assert.match(out, /^ {2}- free-month@example\.com: free period ends \S+ {2}\[monthly\]$/m);
  for (const email of ['free-quarter', 'paused', 'canceling', 'reminded', 'paid', 'returned']) {
    assert.doesNotMatch(out, new RegExp(`- ${email}@`), `${email} is not listed as due`);
  }
  assert.match(out, /^ {2}\(1 not sent: quarterly or annual: the renewal reminder gives notice 7 or 30 days ahead\)$/m);
  assert.match(out, /^ {2}\(1 not sent: paused, so nothing is charged when the period ends\)$/m);
  assert.match(out, /^ {2}\(1 not sent: scheduled to cancel, so nothing is charged\)$/m);
  assert.match(out, /^ {2}\(1 not sent: already reminded for this subscription\)$/m);
  assert.match(out, /\[dry-run\] No emails sent, no audit rows written\./);

  assert.deepEqual(sentTo(f), []);
  assert.deepEqual(httpCalls(f), [], 'a dry run reads nothing from Stripe');
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
});

test('--render shows the copy that names the charge, without sending or writing', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'render');
  const id = freeMonthMember(f, 'free-month@example.com');

  const result = run(f, 'send-trial-reminders.mts', ['--render', 'free-month@example.com', '--out', dir], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Rendered free-period reminder for free-month@example\.com/);
  assert.match(result.stdout, /^Timer sends: +yes, if it ran now \(the charge is 36 to 51 hours away\)$/m);
  assert.match(result.stdout, /^Subject: +Your free month of ZeroGEX ends in 2 days$/m);
  assert.match(result.stdout, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.ok(fs.existsSync(`${dir}/zerogex-free-period-reminder-free-month_example.com.html`));

  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', id), 0);
});

test('--render says what the timer would do now, not just that the member qualifies', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'render-timing');
  // Days before the charge, the way a member is previewed on the day they are
  // asked about: the copy renders all the same, and the timer's turn is later.
  const daysAhead = at(5 * DAY);
  freeMonthMember(f, 'days-ahead@example.com', { current_period_end: daysAhead });
  freeMonthMember(f, 'too-late@example.com', { stripe_subscription_id: 'sub_late', current_period_end: at(20 * HOUR) });
  freeMonthMember(f, 'reminded@example.com', {
    stripe_subscription_id: 'sub_reminded',
    free_period_reminder_sent_for: 'sub_reminded',
  });

  const render = (email: string): string => {
    const result = run(f, 'send-trial-reminders.mts', ['--render', email, '--out', dir], { env: PRICES });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^Rendered free-period reminder for ${email.replace(/\./g, '\\.')} `, 'm'));
    return result.stdout;
  };
  const windowOpens = new Date(Date.parse(daysAhead) - 51 * HOUR).toISOString();
  const ahead = render('days-ahead@example.com');
  assert.ok(
    ahead.includes(`Timer sends:   not yet — at its first run after ${windowOpens}, 51 hours before the charge\n`),
    ahead,
  );
  assert.match(render('too-late@example.com'), /^Timer sends: +no — the charge is less than 36 hours away, past its window$/m);
  const reminded = render('reminded@example.com');
  assert.match(reminded, /^Timer sends: +no — already reminded for this subscription$/m);
  assert.match(reminded, /^Already sent: +yes, for this subscription$/m);

  assert.deepEqual(sentTo(f), []);
});

test('--yes: one reminder naming the charge, latched to the subscription, never sent twice', { skip: sqlite3Missing }, async (t) => {
  const f = fixture(t, 'send');
  const trialId = trialer(f);
  const id = freeMonthMember(f, 'free-month@example.com');
  const quarterId = freeMonthMember(f, 'free-quarter@example.com', {
    stripe_subscription_id: 'sub_quarter',
    stripe_price_id: 'price_pro_quarterly',
  });

  // While the live site holds the database's write lock, like the trial test.
  const first = await runWhileLocked(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.match(first.stdout, /^Done\. 2 sent, 0 failed\.$/m);
  assert.match(first.stdout, /^ {2}Trial reminders: +1 sent, 0 failed$/m);
  assert.match(first.stdout, /^ {2}Free-period reminders: +1 sent, 0 failed$/m);
  assert.deepEqual(sentTo(f), ['trialing@example.com', 'free-month@example.com']);

  const email = emailTo(f, 'free-month@example.com');
  assert.equal(email.subject, 'Your free month of ZeroGEX ends in 2 days');
  assert.match(email.text, /Your first payment will be charged automatically then, unless you cancel before that\./);
  assert.match(email.text, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.match(email.text, /On your statement it will read ZEROGEX\./);
  assert.match(email.text, /Cancel subscription link on your account page \(https:\/\/zerogex\.test\/account\) and you won't be charged\./);
  assert.match(email.text, /7-day money-back guarantee: request a full refund from your account page \(https:\/\/zerogex\.test\/account\) within 7 days of the charge\./);
  assert.doesNotMatch(email.text, /trial/i);

  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free', 'latched to the subscription');
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', id), 1, 'one audit row, written with the latch');
  const auditRow = f.db
    .prepare("SELECT message, ip FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string; ip: string };
  assert.match(auditRow.message, /subscription=sub_free/);
  assert.match(auditRow.message, /charge=\$59\.00\/month/);
  assert.match(auditRow.message, /money-back guarantee stated/);
  assert.equal(auditRow.ip, 'cron-script');
  // The trial reminder was recorded as before; the quarterly member was left
  // to the renewal reminder.
  assert.ok(column(f, trialId, 'trial_reminder_email_sent_at'));
  assert.equal(column(f, quarterId, 'free_period_reminder_sent_for'), null);
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', quarterId), 0);

  const second = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.match(second.stdout, /^Free period: +0 due/m);
  assert.match(second.stdout, /\(1 not sent: already reminded for this subscription\)/);
  assert.match(second.stdout, /Nothing to do\./);
  assert.deepEqual(sentTo(f), ['trialing@example.com', 'free-month@example.com'], 'nobody emailed twice');
});

test('a member back on a new subscription that opens free is reminded for that one too', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'second-free-period');
  // Reminded before, for an earlier subscription.
  const id = freeMonthMember(f, 'free-month@example.com', { free_period_reminder_sent_for: 'sub_earlier' });

  const result = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(sentTo(f), ['free-month@example.com']);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free');
});

test('no guarantee stamp, no guarantee paragraph', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'no-money-back');
  freeMonthMember(f, 'free-month@example.com');

  const result = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ moneyBack: false }));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const email = emailTo(f, 'free-month@example.com');
  assert.match(email.text, /\$59\.00\/month/);
  assert.doesNotMatch(email.text, /money-back|refund/i);
});

// The webhook's stripe_invoice_paid audit row for one paid invoice, verbatim.
const invoicePaid = (id: string, sub: string, amount: number, reason: string) =>
  `Invoice ${id} paid for sub ${sub} amount=${amount} billing_reason=${reason} period_end=1792064603 price=price_pro_monthly`;

test('a code free for several months: kept through its $0 renewals, reminded before the first real charge', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'several-free-months');
  // Opened at $0 and renewed at $0 a month later. That renewal moved the
  // admin's paid pointer (last_paid_subscription_id) though no money was
  // taken, which is where the reminder used to lose this member.
  const id = freeMonthMember(f, 'three-free@example.com', {
    last_paid_subscription_id: 'sub_free',
    last_paid_invoice_at: at(-28 * DAY),
  });
  audit(f, id, 'stripe_invoice_paid', at(-58 * DAY), invoicePaid('in_open', 'sub_free', 0, 'subscription_create'));
  audit(f, id, 'stripe_invoice_paid', at(-28 * DAY), invoicePaid('in_m2', 'sub_free', 0, 'subscription_cycle'));
  // Opened free too, but money has been taken since: on the webhook's record,
  // and on Stripe's imported list alone.
  const paying = freeMonthMember(f, 'paying@example.com', {
    stripe_subscription_id: 'sub_paying',
    last_paid_subscription_id: 'sub_paying',
    last_paid_invoice_at: at(-28 * DAY),
  });
  audit(f, paying, 'stripe_invoice_paid', at(-28 * DAY), invoicePaid('in_p2', 'sub_paying', 5900, 'subscription_cycle'));
  const imported = freeMonthMember(f, 'imported@example.com', { stripe_subscription_id: 'sub_imported' });
  f.db
    .prepare(
      `INSERT INTO stripe_invoice_history
         (invoice_id, user_id, customer_id, subscription_id, price_id, status, billing_reason, amount_paid, currency, paid_at, imported_at)
       VALUES ('in_i2', ?, 'cus_imported', 'sub_imported', 'price_pro_monthly', 'paid', 'subscription_cycle', 5900, 'usd', ?, ?)`,
    )
    .run(imported, at(-28 * DAY), at(-DAY));

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^Free period: +1 due/m);
  assert.match(dry.stdout, /^ {2}- three-free@example\.com: free period ends \S+ {2}\[monthly, several periods free\]$/m);
  assert.match(dry.stdout, /^ {2}\(2 not sent: already charged on this subscription, so the next charge is not their first\)$/m);

  // The code covers the next month too: nothing is charged, so nothing is
  // said, and nothing is marked.
  const early = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0 }));
  assert.equal(early.status, 0, early.stderr + early.stdout);
  assert.match(early.stdout, /SKIP three-free@example\.com: the next invoice is \$0, so nothing is charged when this period ends/);
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);

  // The period whose invoice is real.
  const due = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(due.status, 0, due.stderr + due.stdout);
  assert.deepEqual(sentTo(f), ['three-free@example.com']);
  const email = emailTo(f, 'three-free@example.com');
  assert.equal(email.subject, 'Your free period on ZeroGEX ends in 2 days');
  assert.match(email.text, /the free period on your ZeroGEX subscription ends on .*\. Your first payment will be charged automatically then/);
  assert.match(email.text, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.match(email.text, /your first payment is covered by our 7-day money-back guarantee/);
  assert.doesNotMatch(email.text, /free month/);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /; several periods free;/);
  for (const other of [paying, imported]) {
    assert.equal(column(f, other, 'free_period_reminder_sent_for'), null);
    assert.equal(auditCount(f, 'free_period_reminder_email_sent', other), 0);
  }
});

test('--render a member several free months in shows the free-period wording', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'render-several');
  const id = freeMonthMember(f, 'three-free@example.com', {
    last_paid_subscription_id: 'sub_free',
    last_paid_invoice_at: at(-28 * DAY),
  });
  audit(f, id, 'stripe_invoice_paid', at(-58 * DAY), invoicePaid('in_open', 'sub_free', 0, 'subscription_create'));
  audit(f, id, 'stripe_invoice_paid', at(-28 * DAY), invoicePaid('in_m2', 'sub_free', 0, 'subscription_cycle'));

  const result = run(f, 'send-trial-reminders.mts', ['--render', 'three-free@example.com', '--out', dir], stripeAnswers());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Rendered free-period reminder for three-free@example\.com/);
  assert.match(result.stdout, /^Free so far: +more than one billing period/m);
  assert.match(result.stdout, /^Timer sends: +yes, if it ran now \(the charge is 36 to 51 hours away\)$/m);
  assert.match(result.stdout, /^Subject: +Your free period on ZeroGEX ends in 2 days$/m);
  assert.deepEqual(sentTo(f), []);
});

test('a $0 next invoice charges nothing, so nothing is sent and nothing is marked', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'nothing-due');
  const id = freeMonthMember(f, 'free-month@example.com');

  const result = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0 }));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /SKIP free-month@example\.com: the next invoice is \$0/);
  assert.match(result.stdout, /^Done\. 0 sent, 0 failed\.$/m);
  assert.match(result.stdout, /Free-period reminders: +0 sent, 0 failed, 1 not sent \(\$0 next invoice\)/);
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', id), 0);
});

// Stripe failing: the key is set, but every call is refused (the stub answers
// an unknown route with Stripe's 404).
const STRIPE_DOWN: RunOptions = { env: { ...PRICES, STRIPE_SECRET_KEY: 'sk_test_free_period' }, routes: {} };

test('Stripe unreadable while the next run still reaches the charge: nothing sent or marked, and that run asks again', { skip: sqlite3Missing }, (t) => {
  // A code 100% off for several months, a month in: the next invoice may well
  // be $0 too, which only Stripe can say. Sent now, a reminder would announce
  // a charge that is not coming, and its latch would hold back the one before
  // the real charge.
  const f = fixture(t, 'stripe-down-wait');
  const id = freeMonthMember(f, 'free-month@example.com');
  audit(f, id, 'stripe_invoice_paid', at(-2 * DAY), `${invoicePaid('in_m2', 'sub_free', 0, 'subscription_cycle')} total=0`);

  for (const [label, options] of [
    ['Stripe refusing every call', STRIPE_DOWN],
    ['no Stripe key', { env: PRICES }],
  ] as const) {
    const result = run(f, 'send-trial-reminders.mts', ['--yes'], options);
    assert.equal(result.status, 0, `${label}: waiting is not a failure\n${result.stderr}${result.stdout}`);
    assert.match(
      result.stderr,
      /WAIT free-month@example\.com: could not read the next charge from Stripe \(.+\); the next run tries again before the charge\./,
      label,
    );
    assert.match(result.stdout, /Free-period reminders: +0 sent, 0 failed, 1 waiting/, label);
  }
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', id), 0);

  // The next run reads Stripe: this month is free too, so nothing is due yet.
  const next = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0 }));
  assert.equal(next.status, 0, next.stderr + next.stdout);
  assert.match(next.stdout, /SKIP free-month@example\.com: the next invoice is \$0/);
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
});

test('Stripe still unreadable on the last run before the charge: sent without the amount, unlatched, once, and the run alerts', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'stripe-down-last-run');
  // 40 hours out: inside this window, but the timer's next run, about six
  // hours on, finds it under 36 hours away, past its window.
  const id = freeMonthMember(f, 'free-month@example.com', { current_period_end: at(40 * HOUR) });

  const first = run(f, 'send-trial-reminders.mts', ['--yes'], STRIPE_DOWN);
  assert.equal(first.status, 1, 'non-zero, so the failure alert reaches someone\n' + first.stderr + first.stdout);
  assert.match(
    first.stderr,
    /WARN free-month@example\.com: could not read the next charge from Stripe \(.+\); no later run reaches this charge, so sending without the charge\/card line, unlatched\./,
  );
  assert.match(first.stderr, /1 free-period reminder\(s\) went out WITHOUT the charge.*free-month@example\.com/);
  assert.match(first.stderr, /Check STRIPE_SECRET_KEY/);
  assert.deepEqual(sentTo(f), ['free-month@example.com']);
  const email = emailTo(f, 'free-month@example.com');
  assert.match(email.text, /charged at your plan's current rate to the payment method on file/);
  assert.doesNotMatch(email.text, /\$\d|money-back/);
  // No latch: if this period end turns out free, the reminder before the real
  // charge must still go out. The audit row says why, and for which period end.
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /subscription=sub_free; current_period_end=\S+; charge not read;/);
  assert.match(auditRow.message, /; not latched: Stripe could not confirm the charge$/);

  // Another run before that period end, Stripe or not, sends nothing more.
  for (const options of [STRIPE_DOWN, stripeAnswers()]) {
    const again = run(f, 'send-trial-reminders.mts', ['--yes'], options);
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(
      again.stdout,
      /\(1 not sent: already reminded before this period end, without the amount, since Stripe could not confirm the charge\)/,
    );
  }
  assert.deepEqual(sentTo(f), ['free-month@example.com'], 'one email for that period end');

  // That period end turned out free (a code 100% off for several months): a $0
  // renewal, and the period ends a month on. With Stripe back, the reminder
  // before the real charge goes out with the amount, and latches.
  f.db.prepare('UPDATE users SET current_period_end = ? WHERE id = ?').run(at(48 * HOUR), id);
  audit(f, id, 'stripe_invoice_paid', at(-DAY), `${invoicePaid('in_m2', 'sub_free', 0, 'subscription_cycle')} total=0`);
  const real = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(real.status, 0, real.stderr + real.stdout);
  assert.deepEqual(sentTo(f), ['free-month@example.com', 'free-month@example.com']);
  const second = emails(f)[1];
  assert.equal(second.subject, 'Your free period on ZeroGEX ends in 2 days');
  assert.match(second.text, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free', 'latched now that the charge is confirmed');
});

test('before the app adds the latch column, the trial reminders still go out and the run says so', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'unmigrated');
  // The timer can fire between a deploy and the app's restart, which is what
  // adds users.free_period_reminder_sent_for (core/db.ts).
  f.db.exec('ALTER TABLE users DROP COLUMN free_period_reminder_sent_for;');
  trialer(f);
  freeMonthMember(f, 'free-month@example.com');

  const result = run(f, 'send-trial-reminders.mts', ['--yes'], { env: PRICES });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^Free period: +not checked: users has no free_period_reminder_sent_for column yet/m);
  assert.match(result.stdout, /^Done\. 1 sent, 0 failed\.$/m);
  assert.deepEqual(sentTo(f), ['trialing@example.com']);
});

test('--preview-to with --free-period sends one sample and touches nothing', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'preview');
  const id = freeMonthMember(f, 'free-month@example.com');

  const result = run(f, 'send-trial-reminders.mts', ['--preview-to', 'me@example.com', '--free-period']);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(sentTo(f), ['me@example.com']);
  assert.equal(emailTo(f, 'me@example.com').subject, 'Your free month of ZeroGEX ends in 2 days');
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
});

// ---------------------------------------------------------------------------
// After a trial: the first bill after it was $0
// ---------------------------------------------------------------------------

// A Basic monthly member who started on the trial and whose first bill after it
// a discount covered: the refer-a-friend month stacked onto the trial, or a
// 100%-off code typed at checkout with a trial. Unless `marked`, no column marks
// the free month (as for one that began before the webhook marked them); the
// webhook's stripe_invoice_paid rows do: the trial's $0 opening invoice,
// then `freeRenewals` $0 renewals, the last of them a month ago. The first real
// charge is due in 48 hours. On sub_free, so Stripe answers as stripeAnswers
// says.
//
// `marked`: the subscription as the webhook leaves it from this release on,
// marked in free_first_period_subscription_id once its trial ended into the free
// month (for the admin headcount), with the sync rows it writes on the way: the
// subscription `trialing`, then `active` when the trial ended.
function trialFreeMonthMember(
  f: Fixture,
  email: string,
  opts: { freeRenewals?: number; marked?: boolean; columns?: Record<string, string | number | null> } = {},
): string {
  const { freeRenewals = 1, marked = false, columns = {} } = opts;
  const subscription = String(columns.stripe_subscription_id ?? 'sub_free');
  const id = member(f, email, {
    tier: 'basic',
    subscription_status: 'active',
    stripe_customer_id: subscription.replace(/^sub_/, 'cus_'),
    stripe_subscription_id: subscription,
    stripe_price_id: 'price_basic_monthly',
    current_period_end: at(48 * HOUR),
    created_at: at(-(7 + 30 * freeRenewals) * DAY),
    ...(marked ? { free_first_period_subscription_id: subscription } : {}),
    ...columns,
  });
  const trialStart = -(7 + 30 * freeRenewals) * DAY;
  audit(f, id, 'stripe_invoice_paid', at(trialStart), `${invoicePaid(`in_${id}_trial`, subscription, 0, 'subscription_create')} total=0`);
  if (marked) {
    const sync = (status: string) => `Subscription ${subscription} status=${status} tier=basic cancelAtPeriodEnd=false`;
    audit(f, id, 'stripe_subscription_sync', at(trialStart), sync('trialing'));
    audit(f, id, 'stripe_subscription_sync', at(trialStart + 7 * DAY), sync('active'));
  }
  for (let n = 1; n <= freeRenewals; n++) {
    audit(
      f,
      id,
      'stripe_invoice_paid',
      at(trialStart + (7 + 30 * (n - 1)) * DAY),
      `${invoicePaid(`in_${id}_m${n}`, subscription, 0, 'subscription_cycle')} total=0`,
    );
  }
  return id;
}

test('after a trial whose first month was free: listed, reminded once before the first real charge', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'trial-free-month');
  const trialId = trialer(f);
  const id = trialFreeMonthMember(f, 'referred@example.com');
  // Not in this group, and not listed at all: a trial that converted with a
  // real charge, one with no payment records, and one whose free month has
  // since been paid for.
  const converted = member(f, 'converted@example.com', {
    tier: 'basic',
    subscription_status: 'active',
    stripe_subscription_id: 'sub_converted',
    stripe_price_id: 'price_basic_monthly',
    current_period_end: at(48 * HOUR),
  });
  audit(f, converted, 'stripe_invoice_paid', at(-37 * DAY), invoicePaid('in_c0', 'sub_converted', 0, 'subscription_create'));
  audit(f, converted, 'stripe_invoice_paid', at(-30 * DAY), invoicePaid('in_c1', 'sub_converted', 3900, 'subscription_cycle'));
  member(f, 'unrecorded@example.com', {
    tier: 'basic',
    subscription_status: 'active',
    stripe_subscription_id: 'sub_unrecorded',
    stripe_price_id: 'price_basic_monthly',
    current_period_end: at(48 * HOUR),
  });
  const paidSince = trialFreeMonthMember(f, 'paid-since@example.com', { columns: { stripe_subscription_id: 'sub_paid_since' } });
  audit(f, paidSince, 'stripe_invoice_paid', at(-DAY), invoicePaid('in_ps2', 'sub_paid_since', 3900, 'subscription_cycle'));

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^Eligible users: +1$/m, 'the trial group reads exactly as before');
  assert.match(dry.stdout, /^Free period: +1 due \(first real charge after a free period\)$/m);
  assert.match(dry.stdout, /^ {2}- referred@example\.com: free period ends \S+ {2}\[monthly, free after the trial\]$/m);
  for (const email of ['converted', 'unrecorded', 'paid-since']) {
    assert.doesNotMatch(dry.stdout, new RegExp(`${email}@`), `${email} is an ordinary paying member`);
  }
  assert.doesNotMatch(dry.stdout, /not sent/, 'nobody else in the window joins the group');

  // Basic monthly at $39, and a trial is never sold under the guarantee.
  const first = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 3900, moneyBack: false }));
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.match(first.stdout, /^Done\. 2 sent, 0 failed\.$/m);
  assert.deepEqual(sentTo(f), ['trialing@example.com', 'referred@example.com']);
  assert.ok(column(f, trialId, 'trial_reminder_email_sent_at'), 'the trial reminder went out as before');

  const email = emailTo(f, 'referred@example.com');
  assert.equal(email.subject, 'Your free month of ZeroGEX ends in 2 days');
  assert.match(email.text, /the free month on your ZeroGEX subscription ends on .*\. Your first payment will be charged automatically then, unless you cancel before that\./);
  assert.match(email.text, /Your paid subscription will begin at \$39\.00\/month using your Visa card ending in 4242\./);
  assert.match(email.text, /Cancel subscription link on your account page \(https:\/\/zerogex\.test\/account\) and you won't be charged\./);
  assert.doesNotMatch(email.text, /money-back|refund/i);
  assert.doesNotMatch(email.text, /trial/i);

  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free', 'latched to the subscription');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /subscription=sub_free; current_period_end=\S+; charge=\$39\.00\/month; free after the trial$/);
  for (const other of [converted, paidSince]) {
    assert.equal(column(f, other, 'free_period_reminder_sent_for'), null);
  }

  const second = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 3900, moneyBack: false }));
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.match(second.stdout, /\(1 not sent: already reminded for this subscription\)/);
  assert.deepEqual(sentTo(f), ['trialing@example.com', 'referred@example.com'], 'nobody emailed twice');
});

test('a longer free code typed with a trial: "free period", and only before the bill that is real', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'trial-several-free');
  const id = trialFreeMonthMember(f, 'three-free@example.com', { freeRenewals: 3 });

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(
    dry.stdout,
    /^ {2}- three-free@example\.com: free period ends \S+ {2}\[monthly, free after the trial, several periods free\]$/m,
  );

  // The code covers the next month too: nothing is charged, nothing is said.
  const early = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0, moneyBack: false }));
  assert.equal(early.status, 0, early.stderr + early.stdout);
  assert.match(early.stdout, /SKIP three-free@example\.com: the next invoice is \$0/);
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);

  const due = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 3900, moneyBack: false }));
  assert.equal(due.status, 0, due.stderr + due.stdout);
  const email = emailTo(f, 'three-free@example.com');
  assert.equal(email.subject, 'Your free period on ZeroGEX ends in 2 days');
  assert.doesNotMatch(email.text, /free month|trial/i);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /; free after the trial; several periods free$/);
});

test('a trial a plan switch ended early on a free month: listed, reminded once, guarantee stated', { skip: sqlite3Missing }, (t) => {
  // A Basic monthly trialer with the refer-a-friend month pending switches to
  // Pro monthly in the app two days in. The switch ends the trial there and
  // then (app/api/billing/change-plan/route.ts: trial_end 'now', stamped
  // money_back=1) and keeps the referral month (core/switchDiscounts.ts), so
  // the plan-change bill is $0. No column marks the free month (as for a switch
  // made before the webhook marked these) and no renewal has been free: only
  // that bill says so. The first real charge, $59, is due in 48 hours.
  const f = fixture(t, 'trial-switch-free-month');
  const id = member(f, 'switched@example.com', {
    tier: 'pro',
    subscription_status: 'active',
    stripe_customer_id: 'cus_free',
    stripe_subscription_id: 'sub_free',
    stripe_price_id: 'price_pro_monthly',
    current_period_end: at(48 * HOUR),
    created_at: at(-30 * DAY),
  });
  audit(f, id, 'stripe_invoice_paid', at(-30 * DAY), `${invoicePaid('in_sw0', 'sub_free', 0, 'subscription_create')} total=0`);
  audit(f, id, 'stripe_invoice_paid', at(-28 * DAY), `${invoicePaid('in_sw1', 'sub_free', 0, 'subscription_update')} total=0`);
  // The same switch with nothing pending charged $59 for the new plan: their
  // first payment, so an ordinary paying member now.
  const paid = member(f, 'switched-paid@example.com', {
    tier: 'pro',
    subscription_status: 'active',
    stripe_customer_id: 'cus_switched_paid',
    stripe_subscription_id: 'sub_switched_paid',
    stripe_price_id: 'price_pro_monthly',
    current_period_end: at(48 * HOUR),
    created_at: at(-30 * DAY),
  });
  audit(f, paid, 'stripe_invoice_paid', at(-30 * DAY), `${invoicePaid('in_sp0', 'sub_switched_paid', 0, 'subscription_create')} total=0`);
  audit(f, paid, 'stripe_invoice_paid', at(-28 * DAY), `${invoicePaid('in_sp1', 'sub_switched_paid', 5900, 'subscription_update')} total=5900`);

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^Free period: +1 due \(first real charge after a free period\)$/m);
  assert.match(dry.stdout, /^ {2}- switched@example\.com: free period ends \S+ {2}\[monthly, free after the trial\]$/m);
  assert.doesNotMatch(dry.stdout, /switched-paid@/, 'paid at the switch: an ordinary paying member');
  assert.doesNotMatch(dry.stdout, /not sent/, 'nobody else in the window joins the group');

  const first = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.match(first.stdout, /^Done\. 1 sent, 0 failed\.$/m);
  assert.deepEqual(sentTo(f), ['switched@example.com']);
  const email = emailTo(f, 'switched@example.com');
  assert.equal(email.subject, 'Your free month of ZeroGEX ends in 2 days');
  assert.match(email.text, /Your first payment will be charged automatically then, unless you cancel before that\./);
  assert.match(email.text, /Your paid subscription will begin at \$59\.00\/month using your Visa card ending in 4242\./);
  // The stamp the switch left: the guarantee covers this first real charge
  // (core/moneyBackGuarantee.ts), so the email says so.
  assert.match(email.text, /7-day money-back guarantee: request a full refund from your account page \(https:\/\/zerogex\.test\/account\) within 7 days of the charge\./);
  assert.doesNotMatch(email.text, /trial/i);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), 'sub_free', 'latched to the subscription');
  assert.equal(column(f, paid, 'free_period_reminder_sent_for'), null);

  const second = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.match(second.stdout, /\(1 not sent: already reminded for this subscription\)/);
  assert.deepEqual(sentTo(f), ['switched@example.com'], 'nobody emailed twice');
});

test('a trial a plan switch ended early on a free month, marked by the webhook, reads exactly as an unmarked one', { skip: sqlite3Missing }, (t) => {
  // The webhook now marks that $0 plan-change bill in
  // free_first_period_subscription_id, for the admin headcount. To this job the
  // sync stream says the subscription trialed, so the marked month is the bill
  // already counted, and the email still names one free month.
  const f = fixture(t, 'trial-switch-free-month-marked');
  const id = member(f, 'switched@example.com', {
    tier: 'pro',
    subscription_status: 'active',
    stripe_customer_id: 'cus_free',
    stripe_subscription_id: 'sub_free',
    stripe_price_id: 'price_pro_monthly',
    current_period_end: at(48 * HOUR),
    created_at: at(-30 * DAY),
    free_first_period_subscription_id: 'sub_free',
  });
  const sync = (status: string, tier: string) => `Subscription sub_free status=${status} tier=${tier} cancelAtPeriodEnd=false`;
  audit(f, id, 'stripe_invoice_paid', at(-30 * DAY), `${invoicePaid('in_sw0', 'sub_free', 0, 'subscription_create')} total=0`);
  audit(f, id, 'stripe_subscription_sync', at(-30 * DAY), sync('trialing', 'basic'));
  audit(f, id, 'stripe_subscription_sync', at(-28 * DAY), sync('active', 'pro'));
  audit(f, id, 'stripe_invoice_paid', at(-28 * DAY), `${invoicePaid('in_sw1', 'sub_free', 0, 'subscription_update')} total=0`);

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^ {2}- switched@example\.com: free period ends \S+ {2}\[monthly, free after the trial\]$/m);

  const sent = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers());
  assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  assert.deepEqual(sentTo(f), ['switched@example.com']);
  assert.equal(emailTo(f, 'switched@example.com').subject, 'Your free month of ZeroGEX ends in 2 days');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /; free after the trial; money-back guarantee stated$/);
  assert.doesNotMatch(auditRow.message, /several periods/, 'one free month, not several');
});

test('a trial the webhook marked once it ended into its free month reads exactly as an unmarked one', { skip: sqlite3Missing }, (t) => {
  // The marker puts the member on Free Trial on the admin headcount. To this job
  // it is not a month the subscription opened with: the sync stream saw it
  // trialing, so its one free month is the $0 renewal after the trial, and the
  // email names it as one.
  const f = fixture(t, 'trial-free-month-marked');
  const id = trialFreeMonthMember(f, 'referred@example.com', { marked: true });
  assert.equal(column(f, id, 'free_first_period_subscription_id'), 'sub_free');

  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^ {2}- referred@example\.com: free period ends \S+ {2}\[monthly, free after the trial\]$/m);

  const render = run(
    f,
    'send-trial-reminders.mts',
    ['--render', 'referred@example.com', '--out', dir],
    stripeAnswers({ amountDue: 3900, moneyBack: false }),
  );
  assert.equal(render.status, 0, render.stderr + render.stdout);
  assert.match(render.stdout, /^Free so far: +the first billing period after the trial$/m);
  assert.match(render.stdout, /^Subject: +Your free month of ZeroGEX ends in 2 days$/m);

  const sent = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 3900, moneyBack: false }));
  assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  assert.equal(emailTo(f, 'referred@example.com').subject, 'Your free month of ZeroGEX ends in 2 days');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'free_period_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(auditRow.message, /; free after the trial$/);
});

test('--render a member in their free month after a trial shows the free-month reminder', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'render-trial-free-month');
  const id = trialFreeMonthMember(f, 'referred@example.com');

  const result = run(
    f,
    'send-trial-reminders.mts',
    ['--render', 'referred@example.com', '--out', dir],
    stripeAnswers({ amountDue: 3900, moneyBack: false }),
  );
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Rendered free-period reminder for referred@example\.com/);
  assert.match(result.stdout, /^Free so far: +the first billing period after the trial$/m);
  assert.match(result.stdout, /^Timer sends: +yes, if it ran now \(the charge is 36 to 51 hours away\)$/m);
  assert.match(result.stdout, /^Subject: +Your free month of ZeroGEX ends in 2 days$/m);
  assert.match(result.stdout, /^Money-back: +not mentioned$/m);
  assert.deepEqual(sentTo(f), []);
  assert.equal(column(f, id, 'free_period_reminder_sent_for'), null);
});

// ---------------------------------------------------------------------------
// The trial reminder itself when the bill that ends the trial is $0
// ---------------------------------------------------------------------------

// A Basic monthly trialer two days from the end of the trial, engaged and
// opted in, so the two-day Pro offer is theirs unless something rules it out.
// On sub_free, so Stripe answers as stripeAnswers says.
function basicTrialer(f: Fixture, email: string): string {
  return member(f, email, {
    tier: 'basic',
    subscription_status: 'trialing',
    stripe_customer_id: 'cus_free',
    stripe_subscription_id: 'sub_free',
    stripe_price_id: 'price_basic_monthly',
    current_period_end: at(47 * HOUR),
    created_at: at(-5 * DAY),
    last_seen_at: at(-HOUR),
  });
}

test('a trial whose first bill after it is $0 is told that month is free, with no Pro offer', { skip: sqlite3Missing }, (t) => {
  const f = fixture(t, 'trial-first-bill-free');
  const id = basicTrialer(f, 'referred-trial@example.com');

  // The listing cannot read the bill, and says how to see which copy goes out.
  const dry = run(f, 'send-trial-reminders.mts', ['--dry-run'], { env: PRICES });
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /^ {2}- referred-trial@example\.com: trial ends \S+ {2}\[engaged, Pro offer\]$/m);
  assert.match(dry.stdout, /first bill after the trial is \$0 is told the\n.*period after it is free too, with no Pro offer; --render shows it\)/);

  // A real first bill: the ordinary copy, with the Pro offer.
  const render = (amountDue: number) =>
    run(
      f,
      'send-trial-reminders.mts',
      ['--render', 'referred-trial@example.com', '--out', dir],
      stripeAnswers({ amountDue, moneyBack: false }),
    );
  const real = render(3900);
  assert.equal(real.status, 0, real.stderr + real.stdout);
  assert.match(real.stdout, /^First bill: +a real charge$/m);
  assert.match(real.stdout, /^Pro offer: +included \(two-day Pro upgrade\)$/m);
  assert.match(real.stdout, /^Subject: +Your ZeroGEX free trial ends in 2 days$/m);

  // The referral month covers it: nothing is charged when the trial ends.
  const free = render(0);
  assert.equal(free.status, 0, free.stderr + free.stdout);
  assert.match(free.stdout, /^First bill: +\$0 — free-period copy: nothing charged when the trial ends, the period after it is free$/m);
  assert.match(free.stdout, /^Pro offer: +omitted \(the first bill after the trial is \$0\)$/m);
  assert.match(free.stdout, /^Subject: +Your ZeroGEX free trial ends in 2 days - then a free month$/m);
  assert.match(free.stdout, /your first month after it is free too, so nothing will be charged then/);
  assert.deepEqual(sentTo(f), [], '--render sends nothing');

  const sent = run(f, 'send-trial-reminders.mts', ['--yes'], stripeAnswers({ amountDue: 0, moneyBack: false }));
  assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  assert.deepEqual(sentTo(f), ['referred-trial@example.com']);
  const email = emailTo(f, 'referred-trial@example.com');
  assert.equal(email.subject, 'Your ZeroGEX free trial ends in 2 days - then a free month');
  assert.match(email.text, /We'll email you again before your first payment\./);
  assert.match(email.text, /you can cancel anytime before your first payment/);
  assert.doesNotMatch(email.text, /turns into a paid subscription|Want Pro instead|will begin at/);
  assert.ok(column(f, id, 'trial_reminder_email_sent_at'), 'latched as before');
  const auditRow = f.db
    .prepare("SELECT message FROM audit_events WHERE type = 'trial_reminder_email_sent' AND user_id = ?")
    .get(id) as { message: string };
  assert.match(
    auditRow.message,
    /^Trial-end reminder sent; current_period_end=\S+; first bill after the trial is \$0, so told the period after it is free$/,
  );
  // Still trialing: the free-period reminder's turn comes before the real charge.
  assert.equal(auditCount(f, 'free_period_reminder_email_sent', id), 0);
});
