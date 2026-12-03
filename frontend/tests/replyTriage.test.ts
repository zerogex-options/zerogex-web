import test from 'node:test';
import assert from 'node:assert/strict';
import { replyTriage } from '../core/replyTriage.ts';
import { buildChurnAlert, type ChurnAlertInput } from '../core/cancellationAlert.ts';
import { formatCancellationRequestedMessage } from '../core/cancellationReason.ts';
import {
  buildCancellationAlertEmail,
  buildCancellationEmail,
  buildMoneyBackOperatorAlertEmail,
  buildMoneyBackRefundEmail,
  type MoneyBackOperatorAlert,
} from '../core/mailer.ts';
import { createBusyDb, at, HOUR } from './support/busyDb.ts';

// Every leaving member's automatic email asks the question their reason calls
// for, and says ZeroGEX is new and founder-run. The founder writes by hand only
// when they typed something, and the alerts say which (core/replyTriage.ts).

const FOUNDER = /ZeroGEX is new and founder-run/;

// --- The verdict -------------------------------------------------------------------

test('a typed note always goes to a person, whatever else is true', () => {
  for (const memberAsked of [true, false]) {
    const t = replyTriage({ comment: 'too slow from Singapore', feedback: 'too_complex', memberAsked, emailName: 'refund' });
    assert.equal(t.readIt, true);
    assert.equal(t.noReplyNeeded, false);
    assert.match(t.note, /^They wrote something\. Read it/);
  }
});

test('no note and the automatic email went out: no reply needed, and it says what was asked', () => {
  const t = replyTriage({ comment: null, feedback: 'missing_features', memberAsked: true, emailName: 'refund' });
  assert.deepEqual(
    { readIt: t.readIt, noReplyNeeded: t.noReplyNeeded },
    { readIt: false, noReplyNeeded: true },
  );
  assert.equal(
    t.note,
    'No reply needed: their refund email already asked them what was missing. If they answer, it comes to your inbox.',
  );
  assert.match(
    replyTriage({ comment: '  ', feedback: null, memberAsked: true, emailName: 'cancellation' }).note,
    /their cancellation email already asked them why they left/,
  );
});

test('no evidence the email went out: never claims no reply is needed', () => {
  const t = replyTriage({ comment: null, feedback: 'unused', memberAsked: false, emailName: 'cancellation' });
  assert.equal(t.noReplyNeeded, false);
  assert.match(t.note, /^No record that their cancellation email went out/);
});

// --- What the member reads ------------------------------------------------------------

test('cancellation email: every version says ZeroGEX is new and founder-run, once', () => {
  const versions = [
    buildCancellationEmail({ periodEndIso: '2026-12-26T20:15:34.000Z', cancellationFeedback: 'missing_features' }),
    buildCancellationEmail({ periodEndIso: '2026-12-26T20:15:34.000Z' }),
    buildCancellationEmail({ periodEndIso: '2026-12-26T20:15:34.000Z', cancellationFeedback: 'other', cancellationComment: 'moving to futures' }),
  ];
  for (const { text } of versions) {
    assert.equal(text.match(/ZeroGEX is new and founder-run/g)?.length, 1, text);
  }
  assert.match(versions[0].text, /what was missing\?/);
});

test('refund email: asks the question their reason calls for, not a generic one', () => {
  const { text, html } = buildMoneyBackRefundEmail({
    amountFormatted: '$149.50',
    planLabel: 'Pro (annual)',
    feedback: 'missing_features',
  });
  for (const body of [text, html]) {
    assert.match(body, /One question, if you have a minute: what was missing\?/);
    assert.match(body, FOUNDER);
    assert.match(body, /I read every reply myself/);
    assert.doesNotMatch(body, /what didn't work for you/);
  }
});

test('refund email: a typed reason is thanked, not asked again', () => {
  const { text } = buildMoneyBackRefundEmail({
    amountFormatted: '$19.50',
    planLabel: 'Basic (monthly)',
    feedback: 'too_complex',
    comment: 'I am from Singapore. The website response very slow.',
  });
  assert.match(text, /Thank you for telling me why in your own words/);
  assert.match(text, FOUNDER);
  assert.doesNotMatch(text, /One question/);
});

test('refund email: no reason at all keeps the open ask, with the founder line', () => {
  const { text } = buildMoneyBackRefundEmail({ amountFormatted: '$29.50', planLabel: 'Pro (monthly)' });
  assert.match(text, /what didn't work for you/);
  assert.match(text, FOUNDER);
});

// --- What the founder reads -------------------------------------------------------------

const BASE: ChurnAlertInput = {
  churnEventId: 'audit_1',
  kind: 'pending',
  email: 'member@example.com',
  userId: 'user_1',
  auditMessage: formatCancellationRequestedMessage('sub_123', { feedback: 'missing_features' }),
  churnedAtIso: '2026-12-01T15:25:00.000Z',
  accountCreatedAtIso: '2026-11-05T08:48:00.000Z',
  subscriptionStartedAtIso: null,
  tier: 'basic',
  billing: 'paying',
  currentPeriodEndIso: '2026-12-12T08:49:00.000Z',
};
const NOW = '2026-12-01T15:40:00.000Z';

test('cancellation alert: asked and nothing typed reads "no reply needed", in the subject and at the end', () => {
  const alert = buildChurnAlert({ ...BASE, memberAsked: true }, NOW);
  assert.equal(alert.subject, '[ZeroGEX] Paying member canceled: member@example.com — Missing features · no reply needed');
  assert.equal(alert.noReplyNeeded, true);
  const { text, html } = buildCancellationAlertEmail(alert);
  assert.match(
    text,
    /No reply needed: their cancellation email already asked them what was missing\. If they answer, it comes to your inbox\.$/,
  );
  assert.match(html, /No reply needed: their cancellation email already asked them what was missing\./);
  assert.doesNotMatch(text + html, /a founder reply beats any automated flow/);
});

test('cancellation alert: a typed note says "they wrote:" and asks you to read it', () => {
  const alert = buildChurnAlert(
    {
      ...BASE,
      auditMessage: formatCancellationRequestedMessage('sub_123', { feedback: 'other', comment: 'Moving to a futures-only tool' }),
      memberAsked: true,
    },
    NOW,
  );
  assert.equal(alert.subject, '[ZeroGEX] Paying member canceled: member@example.com — they wrote: Moving to a futures-only tool');
  assert.match(buildCancellationAlertEmail(alert).text, /They wrote something\. Read it/);
});

test('cancellation alert: without evidence of the automatic email, no tag and no claim', () => {
  for (const memberAsked of [false, undefined]) {
    const alert = buildChurnAlert({ ...BASE, memberAsked }, NOW);
    assert.equal(alert.subject, '[ZeroGEX] Paying member canceled: member@example.com — Missing features');
    assert.match(alert.replyNote, /^No record that their cancellation email went out/);
  }
});

const REFUND_ALERT: MoneyBackOperatorAlert = {
  kind: 'issued',
  email: 'mimiki@example.com',
  planLabel: 'Pro (annual)',
  amountFormatted: '$149.50',
  source: 'self_serve',
  reason: 'missing_features',
  comment: null,
  problems: [],
  subscriptionId: 'sub_1',
  refundIds: ['re_1'],
};

test('money-back alert: refund email sent and nothing typed reads "no reply needed"', () => {
  const { subject, text } = buildMoneyBackOperatorAlertEmail({ ...REFUND_ALERT, memberEmailed: true });
  assert.equal(subject, '[ZeroGEX] Money-back refund issued — mimiki@example.com ($149.50) · no reply needed');
  assert.match(text, /^A member used the 7-day money-back guarantee\.\nNo reply needed: their refund email already asked them what was missing\./);
});

test('money-back alert: a typed note leads with "they wrote:"', () => {
  const { subject, text } = buildMoneyBackOperatorAlertEmail({
    ...REFUND_ALERT,
    reason: 'too_complex',
    comment: 'and I am from Singapore. The website response very slow.',
    memberEmailed: true,
  });
  assert.equal(
    subject,
    '[ZeroGEX] Money-back refund issued — mimiki@example.com ($149.50) — they wrote: and I am from Singapore. The website response very slow.',
  );
  assert.match(text, /They wrote something\. Read it/);
});

test('money-back alert: an email that did not go out, or a refund needing a hand, never says no reply needed', () => {
  assert.equal(
    buildMoneyBackOperatorAlertEmail({ ...REFUND_ALERT, memberEmailed: false }).subject,
    '[ZeroGEX] Money-back refund issued — mimiki@example.com ($149.50)',
  );
  assert.equal(
    buildMoneyBackOperatorAlertEmail({ ...REFUND_ALERT, kind: 'attention', memberEmailed: true }).subject,
    '[ZeroGEX] ACTION NEEDED — money-back refund for mimiki@example.com',
  );
});

// --- The alert sweep finds the evidence ---------------------------------------------------

const busy = await createBusyDb('reply-triage');

test('the alert sweep says "no reply needed" only where the automatic email is on record', (t) => {
  const f = busy.fixture(t, 'sweep');
  const asked = busy.member(f, 'asked@example.com');
  const notAsked = busy.member(f, 'notasked@example.com');
  const insert = f.db.prepare(
    `INSERT INTO audit_events (id, type, user_id, actor_user_id, email, ip, message, created_at)
     VALUES (?, ?, ?, NULL, ?, 'stripe-webhook', ?, ?)`,
  );
  insert.run(
    'audit_c1', 'stripe_cancellation_requested', asked, 'asked@example.com',
    formatCancellationRequestedMessage('sub_ASKED_1', { feedback: 'missing_features' }), at(-2 * HOUR),
  );
  insert.run(
    'audit_a1', 'cancellation_ack_email_sent', asked, 'asked@example.com',
    'Sent cancellation ack email for sub sub_ASKED_1', at(-2 * HOUR + 1000),
  );
  insert.run(
    'audit_c2', 'stripe_cancellation_requested', notAsked, 'notasked@example.com',
    formatCancellationRequestedMessage('sub_NOT_1', { feedback: 'unused' }), at(-HOUR),
  );

  const result = busy.run(f, 'send-cancellation-alerts.mts', ['--dry-run', '--to', 'ops@example.com']);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /--- \[ZeroGEX\] asked@example\.com canceled — Missing features · no reply needed/);
  assert.match(result.stdout, /No reply needed: their cancellation email already asked them what was missing\./);
  assert.match(result.stdout, /--- \[ZeroGEX\] notasked@example\.com canceled — Wasn't using it\n/);
  assert.match(result.stdout, /No record that their cancellation email went out/);
});
