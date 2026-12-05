import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrialReminderEmail } from '../core/mailer.ts';

// The 48h reminder is the one email that exists purely to state a deadline, and
// the whole trial policy rests on it being fair notice: the trial ran its full
// term, the member was warned, so a cancel after the cutoff still owes the
// period. That argument only holds if the cutoff we gave them was the cutoff we
// enforce.
//
// A trial ends at the instant it began, seven days on — 6:03 AM ET for a
// mid-morning signup, not midnight. A member told only "ends on September 14"
// who cancels at 6:33 AM on September 14 did what the email said and is charged
// anyway. Naming the hour costs nothing and closes that reading.

const TRIAL_END_EDT = new Date(Date.UTC(2026, 8, 14, 10, 3, 14)).toISOString();
const TRIAL_END_EST = new Date(Date.UTC(2026, 0, 14, 10, 3, 14)).toISOString();

test('the deadline names the exact time, not just the day', () => {
  const { text, html } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT });

  assert.match(text, /September 14, 2026 at 6:03 AM EDT/);
  assert.match(html, /September 14, 2026 at 6:03 AM EDT/);
  // A bare date is exactly the ambiguity being removed.
  assert.doesNotMatch(text, /ends on September 14, 2026,/);
});

test('the cutoff is stated in the member\'s terms — ET, and DST-correct', () => {
  // Same clock time in January is EST, not EDT. Getting this wrong would put
  // the stated deadline an hour off the enforced one, which is worse than a
  // bare date.
  const { text } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EST });

  assert.match(text, /January 14, 2026 at 5:03 AM EST/);
  assert.doesNotMatch(text, /EDT/);
});

test('the precise cutoff carries into the cancel instruction too', () => {
  // "Cancel before X" and "ends on X" have to name the same instant, or the
  // email argues with itself.
  const { text } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$59.00/month', cardBrand: null, cardLast4: null },
  });

  const mentions = text.match(/September 14, 2026 at 6:03 AM EDT/g) ?? [];
  assert.ok(mentions.length >= 1, 'the cutoff must appear in the body');
  // Every trial-end mention is precise — no bare-date variant survives.
  assert.doesNotMatch(text, /September 14, 2026(?! at)/);
});

test('the reminder still states the amount and the charge warning', () => {
  // Guard the rest of the notice while changing how the date renders.
  const { subject, text } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
  });

  assert.equal(subject, 'Your ZeroGEX free trial ends in 2 days');
  assert.match(text, /\$59\.00\/month/);
  assert.match(text, /your Visa card ending in 4242/);
  assert.match(text, /unless you cancel before that/);
});

// The other half of fair notice: WHAT happens at the cutoff. A trial that
// converts by itself has to be described as converting by itself, and the
// member has to be told they need do nothing about it.

test('the reminder says the trial converts on its own', () => {
  for (const dormant of [false, true]) {
    const { text, html } = buildTrialReminderEmail({
      trialEndIso: TRIAL_END_EDT,
      billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
      dormant,
    });

    for (const body of [text, html]) {
      assert.match(body, /turns into a paid subscription automatically/, `dormant=${dormant}`);
      assert.match(body, /nothing you need to do/, `dormant=${dormant}`);
    }
  }
});

// This email carries NO discount, in either variant. It used to offer 25% off
// for a year to a trialer with a card on file who was about to be charged
// anyway — nobody asked for it, and the 25% is latched once per account
// (retention_offer_claimed_at, shared with /save), so taking it here spent the
// save the cancellation email needs. The discount is a win-back lever.

test('the reminder never offers a discount, in either variant', () => {
  for (const dormant of [false, true]) {
    const { subject, text, html } = buildTrialReminderEmail({
      trialEndIso: TRIAL_END_EDT,
      billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
      dormant,
    });

    for (const body of [subject, text, html]) {
      assert.doesNotMatch(body, /discount/i, `dormant=${dormant}`);
      assert.doesNotMatch(body, /% off/, `dormant=${dormant}`);
      assert.doesNotMatch(body, /\/convert/, `dormant=${dormant}`);
      // Nor any of the framing that used to sit around the offer.
      assert.doesNotMatch(body, /lock in/i, `dormant=${dormant}`);
      assert.doesNotMatch(body, /keep (my|your) access/i, `dormant=${dormant}`);
    }
  }
});

test('the promo intro rate is not a discount offer and still renders', () => {
  // The guard on the rule above: promoIntroLabel names a rate the member ALREADY
  // locked in at signup. It is a statement about their price, not an offer, and
  // removing the conversion discount must not have taken it with it.
  const { text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$29.00/month', cardBrand: 'Visa', cardLast4: '4242' },
    promoIntroLabel: 'first 6 months',
  });

  for (const body of [text, html]) {
    assert.match(body, /first 6 months/);
    assert.match(body, /introductory rate/);
  }
});

// The dormant variant goes to someone who signed up and never came back. It
// used to open by telling them so, then put the exit straight after the price,
// sold as "one click, no email or support request needed" — friction-free and
// ahead of any reason to stay. For a member who has not used the product that
// is not neutral disclosure, it is a recommendation to cancel.

test('the dormant reminder says no action is needed before it says anything else', () => {
  const { text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
    dormant: true,
  });

  for (const body of [text, html]) {
    const noAction = body.search(/nothing you need to do/);
    const cancel = body.search(/cancel your subscription/);
    assert.ok(noAction >= 0, 'the reassurance must be present');
    assert.ok(cancel >= 0, 'the cancel route must still be present');
    assert.ok(noAction < cancel, 'the reassurance must come first');
  }
  // And in the subject, where a member who opens nothing still reads it.
  assert.match(
    buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, dormant: true }).subject,
    /nothing you need to do/,
  );
});

test('the dormant reminder states the exit without selling it', () => {
  const { text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
    dormant: true,
  });

  for (const body of [text, html]) {
    // The friction-removing pitch is gone.
    assert.doesNotMatch(body, /no email or support request needed/i);
    assert.doesNotMatch(body, /rather not be charged/i);
    // Replaced by a conditional the member has to opt into.
    assert.match(body, /if you've decided ZeroGEX isn't for you/i);
  }
  // An email claiming nothing is needed must not end in a call to action; the
  // cancel route is linked inline in its own sentence instead.
  assert.doesNotMatch(html, /Manage subscription/);
  assert.match(html, /Cancel subscription<\/strong> link on your <a href="[^"]*\/account"/);
});

test('softening the dormant copy does not soften the charge disclosure', () => {
  // The guard on the change above: the amount, the card and the exact instant
  // still land in the first two paragraphs, before any of the retention copy.
  const { text } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$59.00/month', cardBrand: 'Visa', cardLast4: '4242' },
    dormant: true,
  });

  assert.match(text, /turns into a paid subscription automatically/);
  assert.match(text, /\$59\.00\/month/);
  assert.match(text, /your Visa card ending in 4242/);
  assert.ok(
    text.indexOf('$59.00/month') < text.indexOf("if you've decided"),
    'the price must be stated before the retention copy, not after it',
  );
  assert.match(text, /September 14, 2026 at 6:03 AM EDT/);
});

test('the dormant variant carries no CTA button at all', () => {
  // With the discount gone there is no yellow button left in this variant, and
  // that is the point — an email claiming nothing is needed should not end in
  // one. The cancel route stays linked inline in its own sentence.
  const { html } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, dormant: true });

  assert.doesNotMatch(html, /display: inline-block; padding: 12px 20px/);
  assert.match(html, /Cancel subscription<\/strong> link on your <a href="[^"]*\/account"/);
});

// ---------------------------------------------------------------------------
// Telling the member what the bank will see, BEFORE the charge.
//
// A live audit of the trial-to-paid step found the two structural drivers of a
// declined first charge: an issuer that does not recognise the merchant, and a
// debit card that simply has nothing in it on the day. Both are addressable in
// this email and nowhere else — after the charge fails it is too late.
// ---------------------------------------------------------------------------

test('the reminder names the statement descriptor so the charge is recognised', () => {
  const { text, html } = buildTrialReminderEmail({
    trialEndIso: '2026-10-01T12:00:00Z',
    billing: { chargeLabel: '$29.00/month', cardBrand: 'Visa', cardLast4: '4242', statementDescriptor: 'ZEROGEX' },
  });
  assert.match(text, /ZEROGEX/);
  assert.match(html, /ZEROGEX/);
  // It must tell them what to DO about a query, not merely name the word.
  assert.match(text, /confirming it rather than declining it/i);
});

test('a debit member is told the funds need to be there on the day', () => {
  const { text } = buildTrialReminderEmail({
    trialEndIso: '2026-10-01T12:00:00Z',
    billing: { chargeLabel: '$29.00/month', cardBrand: 'Visa', cardLast4: '4242', cardFunding: 'debit' },
  });
  assert.match(text, /debit card/i);
  assert.match(text, /available on the day/i);
});

test('a credit member is told nothing about funds — the sentence is not for them', () => {
  const { text } = buildTrialReminderEmail({
    trialEndIso: '2026-10-01T12:00:00Z',
    billing: { chargeLabel: '$29.00/month', cardBrand: 'Visa', cardLast4: '4242', cardFunding: 'credit' },
  });
  assert.doesNotMatch(text, /available on the day/i);
});

test('the dormant variant stays silent: its whole premise is that nothing is being asked', () => {
  const { text } = buildTrialReminderEmail({
    trialEndIso: '2026-10-01T12:00:00Z',
    dormant: true,
    billing: { chargeLabel: '$29.00/month', cardLast4: '4242', cardFunding: 'debit', statementDescriptor: 'ZEROGEX' },
  });
  assert.doesNotMatch(text, /available on the day/i);
  assert.doesNotMatch(text, /confirming it rather than declining it/i);
});

test('neither line appears when there is nothing true to say', () => {
  const { text } = buildTrialReminderEmail({
    trialEndIso: '2026-10-01T12:00:00Z',
    billing: { chargeLabel: '$29.00/month', cardBrand: 'Visa', cardLast4: '4242' },
  });
  assert.doesNotMatch(text, /available on the day/i);
  assert.doesNotMatch(text, /statement it will read/i);
});

// The two-day Pro upgrade (core/trialProUpgrade.ts): this email opens the
// window, so it tells an engaged Basic trialer they can switch and keep the
// rest of the trial free. It must stay a billing notice first.

const PRO_UPGRADE = {
  switchUrl: 'https://zerogex.io/login?next=%2Fpricing%3Fswitch%3Dpro',
  proMonthlyPrice: '$59',
};

test('the Pro offer names the price, keeps the free days and the way out, and links to the switch', () => {
  const { text, html } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, proUpgrade: PRO_UPGRADE });

  assert.match(text, /Want Pro instead\?/);
  assert.match(text, /the rest of it stays free/);
  assert.match(text, /your first payment on September 14, 2026 at 6:03 AM EDT becomes Pro's \$59 a month instead/);
  assert.match(text, /you can still cancel any time before then/);
  assert.ok(text.includes(`Switch to Pro: ${PRO_UPGRADE.switchUrl}`));
  assert.ok(html.includes(`href="${PRO_UPGRADE.switchUrl}"`));
  // After the "nothing you need to do" line and before the way out.
  assert.ok(text.indexOf('nothing you need to do') < text.indexOf('Want Pro instead?'));
  assert.ok(text.indexOf('Want Pro instead?') < text.indexOf("If it isn't the right fit"));
  // Full price, like the rest of this email.
  assert.doesNotMatch(text, /% off|discount/i);
});

test('no Pro offer unless the caller passes one, and never in the dormant copy', () => {
  assert.doesNotMatch(buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT }).text, /Want Pro instead/);
  const dormant = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, dormant: true, proUpgrade: PRO_UPGRADE });
  assert.doesNotMatch(dormant.text, /Want Pro instead/);
  assert.doesNotMatch(dormant.html, /Switch to Pro/);
});

// ---------------------------------------------------------------------------
// The trial without a card (core/noCardTrial.ts). Everything above guards an
// email whose premise is that the trial converts by itself. A trial that
// started without a card, and still has none, does the opposite: it ends unless
// the member acts. So its reminder must never borrow that premise.
// ---------------------------------------------------------------------------

const NO_CARD = { addCardUrl: 'https://zerogex.test/account?add_card=1' };

test('the no-card reminder says nothing will be charged and the trial ends without a card', () => {
  const { subject, text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: { chargeLabel: '$39.00/month' },
    noCard: NO_CARD,
  });
  assert.match(subject, /add a card to keep it/);
  assert.match(text, /no card on your account, so nothing will be charged/);
  assert.match(text, /your account goes back to the free plan/);
  // What keeping it costs, from the same invoice preview as the card reminder.
  assert.match(text, /begins at \$39\.00\/month on September 14, 2026 at 6:03 AM EDT/);
  assert.ok(text.includes(`Add a card: ${NO_CARD.addCardUrl}`));
  assert.ok(html.includes(`href="${NO_CARD.addCardUrl}"`));
  assert.match(html, />Add a card</);
});

test('the no-card reminder never says the trial carries on by itself', () => {
  const { text, html } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, noCard: NO_CARD });
  for (const body of [text, html]) {
    assert.doesNotMatch(body, /turns into a paid subscription automatically/);
    assert.doesNotMatch(body, /carries straight on and the subscription renews by itself\./);
    assert.doesNotMatch(body, /Manage subscription/);
    assert.doesNotMatch(body, /card ending in/);
  }
  // "Nothing to do" appears only about leaving, after the way to keep it.
  assert.ok(text.indexOf("you don't need to do anything") > text.indexOf('Add a card:'));
});

test('the no-card reminder ignores the Pro offer and the dormant copy', () => {
  const { text } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    noCard: NO_CARD,
    dormant: true,
    proUpgrade: PRO_UPGRADE,
  });
  assert.doesNotMatch(text, /Want Pro instead/);
  assert.doesNotMatch(text, /nothing catches you out/);
  assert.match(text, /no card on your account/);
});

test('without a resolvable price the no-card reminder still sends, naming no amount', () => {
  const { text } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, noCard: NO_CARD });
  assert.match(text, /begins when the trial ends/);
  assert.doesNotMatch(text, /\$\d/);
});

// ---------------------------------------------------------------------------
// A free period after the trial (firstPeriodFree): the bill that ends the trial
// comes to $0, because the refer-a-friend first month free is stacked onto the
// Basic monthly trial, a 100%-off code was typed with the trial, or a credit
// pays it. Nothing is charged when the trial ends, so the email must not say
// anything is, and the cancel deadline is the first payment, a period later.
// ---------------------------------------------------------------------------

const FREE_MONTH = { cadence: 'monthly' as const };
const CARD = { chargeLabel: '$39.00/month', cardBrand: 'Visa', cardLast4: '4242', statementDescriptor: 'ZEROGEX' };

test('a free month after the trial: nothing is charged when it ends, and another email comes first', () => {
  const { subject, text, html } = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, firstPeriodFree: FREE_MONTH });

  assert.equal(subject, 'Your ZeroGEX free trial ends in 2 days - then a free month');
  assert.match(
    text,
    /your ZeroGEX free trial ends on September 14, 2026 at 6:03 AM EDT, and your first month after it is free too, so nothing will be charged then\. We'll email you again before your first payment\./,
  );
  assert.match(html, /<strong>your first month after it is free too<\/strong>/);
  assert.match(text, /there's nothing you need to do\u00a0- your access carries straight on/);
  // The deadline is the first payment, and canceling during the trial would
  // only give up the free month.
  assert.match(
    text,
    /there's no need to decide before the trial ends: you can cancel anytime before your first payment with the Cancel subscription link on your account page \(\S+\) and you won't be charged a cent\./,
  );
  assert.doesNotMatch(text, /cancel anytime before September/);
  assert.match(html, />Manage subscription</);
});

test('a free month after the trial never says the trial end charges anything', () => {
  // Everything a caller might still pass: the charge and card, the promo rate,
  // the Pro offer. None of it is true at the trial's end, so none of it shows.
  const { text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    billing: CARD,
    promoIntroLabel: 'first 12 months',
    proUpgrade: PRO_UPGRADE,
    firstPeriodFree: FREE_MONTH,
  });
  for (const body of [text, html]) {
    assert.doesNotMatch(body, /turns into a paid subscription/);
    assert.doesNotMatch(body, /will be charged then unless/);
    assert.doesNotMatch(body, /will begin at|\$39|4242|statement/);
    assert.doesNotMatch(body, /introductory rate/);
    // Its "your first payment on <trial end>" would be wrong.
    assert.doesNotMatch(body, /Want Pro instead|Switch to Pro/);
  }
});

test('the dormant copy with a free month after the trial keeps its "nothing you need to do"', () => {
  const { subject, text, html } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    dormant: true,
    firstPeriodFree: FREE_MONTH,
  });
  assert.equal(subject, 'Your ZeroGEX free trial ends in 2 days - then a free month');
  assert.match(
    text,
    /^A quick heads-up so nothing catches you out: your ZeroGEX free trial ends on September 14, 2026 at 6:03 AM EDT, and your first month after it is free too, so nothing will be charged then\. There's nothing you need to do\u00a0- your access simply carries on, and we'll email you again before your first payment\.$/m,
  );
  assert.match(text, /account page \(\S+\) before your first payment and you won't be charged\./);
  assert.match(text, /Reply to this email and tell me what you trade/);
  assert.doesNotMatch(text, /turns into a paid subscription|before September/);
  assert.doesNotMatch(html, />Manage subscription</);
});

test('the free period after the trial is named by the plan, or generically', () => {
  const quarter = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, firstPeriodFree: { cadence: 'quarterly' } });
  assert.equal(quarter.subject, 'Your ZeroGEX free trial ends in 2 days - then a free quarter');
  assert.match(quarter.text, /your first quarter after it is free too/);

  const year = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, firstPeriodFree: { cadence: 'annual' } });
  assert.equal(year.subject, 'Your ZeroGEX free trial ends in 2 days - then a free year');
  assert.match(year.text, /your first year after it is free too/);

  const unknown = buildTrialReminderEmail({ trialEndIso: TRIAL_END_EDT, firstPeriodFree: { cadence: null } });
  assert.equal(unknown.subject, 'Your ZeroGEX free trial ends in 2 days - nothing is charged then');
  assert.match(unknown.text, /the first billing period after it is free too, so nothing will be charged then/);
  assert.doesNotMatch(unknown.text, /free month/);
});

test('without a card the no-card reminder still wins over a free period after the trial', () => {
  const { subject, text } = buildTrialReminderEmail({
    trialEndIso: TRIAL_END_EDT,
    noCard: NO_CARD,
    firstPeriodFree: FREE_MONTH,
  });
  assert.match(subject, /add a card to keep it/);
  assert.match(text, /no card on your account/);
  assert.doesNotMatch(text, /free too/);
});

test('no free period passed, no change: the ordinary copy is exactly as before', () => {
  for (const base of [
    { trialEndIso: TRIAL_END_EDT, billing: CARD },
    { trialEndIso: TRIAL_END_EDT, billing: CARD, dormant: true },
    { trialEndIso: TRIAL_END_EDT, billing: CARD, proUpgrade: PRO_UPGRADE },
  ]) {
    assert.deepEqual(buildTrialReminderEmail({ ...base, firstPeriodFree: null }), buildTrialReminderEmail(base));
  }
});
