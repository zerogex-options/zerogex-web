import { Resend } from 'resend';
import { buildDeclineEmailCopy, type DeclineEmailCopy } from './declineEmailCopy.ts';
import { groupByBucket, type OrphanAlert } from './orphanAlert.ts';
import { onSitePayUrl } from './payLink.ts';
import type { DeclineCategory } from './declineReason.ts';
import type { ChurnAlert } from './cancellationAlert.ts';
import { NO_REPLY_NEEDED_TAG, THEY_WROTE_PREFIX, replyTriage } from './replyTriage.ts';
import type { ReturnAngle } from './returnIntent.ts';
import { regimeSentence, sessionDateLabel, type ComebackLevels, type LatestGrade } from './trialComeback.ts';
import { resendSendError } from './resendRetry.ts';
import { buildWallAlertEmail, type WallAlertEmailOptions } from './wallAlertEmail.ts';
import type { BillingCadence } from './billingPlans.ts';

// Inlined rather than imported from core/stripe so this module stays
// importable from standalone `node --experimental-strip-types` scripts —
// the TS '@/' path alias is a Next.js compile-time thing, not a Node
// runtime resolver, and core/stripe transitively re-exports through it.
function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
}

let cachedClient: Resend | null = null;

function getClient() {
  if (cachedClient) return cachedClient;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('Missing required env var: RESEND_API_KEY');
  }
  cachedClient = new Resend(apiKey);
  return cachedClient;
}

function getFromAddress() {
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!from) {
    throw new Error('Missing required env var: RESEND_FROM_EMAIL');
  }
  return from;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Folds of Honor Proud Supporter footer block — appended to subscriber-facing
// emails (paid welcome, founding welcome, welcome back, payment recovered,
// referral reward) so every recipient sees the pledge in every touchpoint.
// Deliberately compact so it never dominates the message. The badge sits inside
// a white circular pad so its red/white/navy palette doesn't clash with any
// parent background.
//
// Deliberately NOT included on transactional/auth emails (verify, password
// reset, payment failed, checkout recovery) — those need to read urgent, not
// decorated.
function renderFohFooterHtml(): string {
  const givingUrl = escapeHtml(`${getAppUrl()}/giving`);
  const badgeUrl = escapeHtml(`${getAppUrl()}/folds-of-honor-proud-supporter.png`);
  return `
    <div style="margin: 32px 0 0; padding: 20px 0 0; border-top: 1px solid #e8e8e8; display: flex; align-items: center; gap: 18px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;">
      <a href="${givingUrl}" style="flex-shrink: 0; display: inline-block; line-height: 0; text-decoration: none;">
        <img src="${badgeUrl}" alt="Folds of Honor Proud Supporter" width="52" height="52" style="width: 52px; height: 52px; border-radius: 50%; background: #ffffff; padding: 3px; box-sizing: border-box; display: block;" />
      </a>
      <div style="flex: 1; min-width: 0; font-size: 12px; line-height: 1.55; color: #555;">
        <div style="font-weight: 700; color: #1a1a1a; margin-bottom: 2px;">ZeroGEX is a Folds of Honor Proud Supporter.</div>
        3% of every subscription funds educational scholarships for the families of fallen and disabled U.S. service members. <a href="${givingUrl}" style="color: #f5b400; font-weight: 600; text-decoration: none;">See /giving</a> for the running total.
      </div>
    </div>
  `.trim();
}

function renderFohFooterTextLines(): string[] {
  return [
    '---',
    'ZeroGEX is a Folds of Honor Proud Supporter. 3% of every subscription',
    'funds educational scholarships for the families of fallen and disabled',
    `U.S. service members. Full mechanics at ${getAppUrl()}/giving`,
  ];
}

// ET-bound so the displayed day matches how we describe deadlines elsewhere
// (founding lockin uses 09:30 ET). Formatting in the user's local zone or
// UTC would produce a confusing off-by-one near midnight on the trial end.
function formatTrialEndDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(iso));
}

// Same instant, but naming the HOUR — for the one email whose whole purpose is
// a deadline. A trial does not end at midnight: it ends at the exact instant it
// started, seven days on, which for a mid-morning signup is a mid-morning
// cutoff. "Your free trial ends on September 14" therefore reads to a member as
// "any time on the 14th", and someone who cancels at 6:33 AM on the 14th — half
// an hour after a 6:03 AM trial end — has done exactly what our own email told
// them to and is still charged.
//
// Naming the time does not extend anything or excuse a late cancel. It is what
// makes the deadline enforceable: a member who misses 6:03 AM ET missed a
// stated time, not a date they were left to interpret.
function formatTrialEndDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));
}

// How a welcome email names the length of the trial that just started. The
// trial is NOT always the standard 7 days: a cold signup returning through the
// ?reactivate=1 link in the second-touch reactivation email is granted the
// extended REACTIVATION_TRIAL_DAYS (default 30 — see
// app/api/billing/checkout/route.ts), and an operator can restore a hand-picked
// window with scripts/restore-trial-after-switch.mts. Callers pass the real
// count read off the subscription's own trial window, so the copy tracks what
// Stripe will actually do instead of repeating an assumption.
//
// A missing or implausible count drops the number instead of guessing: "your
// free trial is now active" is true for every trial length, whereas a wrong day
// count is a billing promise the trial-end date in the very next sentence would
// immediately contradict.
export function describeTrialLength(trialDays?: number | null): string {
  if (typeof trialDays !== 'number' || !Number.isFinite(trialDays)) return 'free trial';
  const days = Math.round(trialDays);
  if (days < 1 || days > 365) return 'free trial';
  return `${days}-day free trial`;
}

// The "start here" focus list — the most relevant pieces of ZeroGEX for a
// first session, named to match the live dashboard's actual card/section
// titles so a new user can find each one, in the order the page shows them.
// Key Levels leads because it is the strip at the very top of the board; the
// Net GEX and GEX Strike Profile cards this list used to name are gone from
// the dashboard (the Long γ / Short γ chip and the Gamma Chart replaced them).
// Every item is in Basic, because most trials are on Basic. Shared by the
// automated trial welcome (sendPaidWelcomeEmail) and the one-time
// trial-quickstart bridge (sendTrialQuickstartEmail) so the guidance stays in
// lockstep between them. Keep this in sync if the dashboard's headline
// cards/labels change.
const TRIAL_START_HERE: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: 'Key Levels',
    body: 'the strip across the top of the dashboard: the Gamma Flip, Pin Strike, Call Wall, Put Wall and Max Pain, each with how far price is from it.',
  },
  {
    title: 'Gamma Flip',
    body: 'the line between more stabilizing and more volatile dealer positioning. The Long γ / Short γ chip next to the symbol tells you which side of it price is on.',
  },
  {
    title: 'Call Wall / Put Wall',
    body: 'the key upside and downside options levels where price may pin, reject, or react.',
  },
  {
    title: "Today's Read",
    body: 'the plain-English summary just below the strip, telling you whether conditions currently favor stability or bigger moves. It starts folded in Simple view, so click it open.',
  },
  {
    title: 'Gamma Chart',
    body: 'live price with those levels drawn right on it, plus a rail of dealer gamma by price beside the candles, so the walls show up as literal bars.',
  },
  {
    title: 'SPY / SPX / QQQ / NDX / ES / NQ',
    body: 'the same read across the cash indices and the ES / NQ futures, for intraday context wherever you trade it. Switch with the symbol picker in the header.',
  },
];

// Careful risk framing carried by every trial-facing email that points users
// at live levels, so the framing is set the first time they open the product.
// Deliberately does NOT claim "not a trade-alert service" — TradeWorkz does
// surface trade alerts — but still makes the honest, blanket no-guaranteed-
// outcome / not-financial-advice point, which applies platform-wide including
// the alerts. Kept verbatim across emails on purpose.
const TRIAL_DISCLAIMER_LINE =
  "ZeroGEX is built to give you better market-structure context before price gets there. It isn't financial advice, and no tool can promise a guaranteed outcome\u00a0- how you trade the levels is always your call.";

// The single most common way a trial fails is a expectation mismatch, not a
// product gap: someone reads the gamma flip as a mechanical trigger, watches it
// not determine a range, and concludes the concept is broken. /methodology says
// the opposite in ZeroGEX's own words — dealer positioning is modeled rather
// than observed, and the levels are probabilistic context — but a trialist has
// to go looking for it, and the ones who most need it are the least likely to.
//
// So it goes in the onboarding, framed as a reason to trust the tool rather than
// a hedge: publishing where your model is weakest is a strength, and the traders
// worth keeping are exactly the ones who want to know before they trade a number.
function methodologyUrl(): string {
  return `${getAppUrl()}/methodology`;
}

function methodologyTextLine(): string {
  return (
    'What it is, and what it is not: dealer positioning is MODELED, not observed\u00a0- ' +
    'no public dataset says who is long and who is short at a strike. So the levels ' +
    'are probabilistic context, not mechanical triggers. Exactly what is derived, ' +
    `what is assumed, and where the model is weakest: ${methodologyUrl()}\u00a0- worth ` +
    'five minutes before you judge a level.'
  );
}

function methodologyHtmlBlock(): string {
  const url = escapeHtml(methodologyUrl());
  return `
    <p style="font-size: 13px; color: #555; border-left: 3px solid #e8e8e8; padding: 2px 0 2px 12px; margin: 16px 0;">
      <strong style="color: #1a1a1a;">What it is, and what it isn't.</strong>
      Dealer positioning is <em>modeled</em>, not observed\u00a0- no public dataset says who is long
      and who is short at a strike. So the levels are probabilistic context, not mechanical triggers.
      Exactly what's derived, what's assumed, and where the model is weakest is written down in
      <a href="${url}" style="color: #f5b400; font-weight: 600;">Methodology &amp; Validation</a>\u00a0-
      worth five minutes before you judge a level.
    </p>
  `.trim();
}

function startHereTextLines(): string[] {
  return TRIAL_START_HERE.map((s) => `  • ${s.title}\u00a0- ${s.body}`);
}

function startHereHtmlList(): string {
  const items = TRIAL_START_HERE.map(
    (s) =>
      `<li style="margin: 0 0 8px;"><strong>${escapeHtml(s.title)}</strong>\u00a0- ${escapeHtml(s.body)}</li>`,
  ).join('');
  return `<ul style="padding-left: 20px; margin: 12px 0;">${items}</ul>`;
}

// Self-service API-key instructions carried by the welcome emails (paid /
// trial, founding and welcome-back) when the member's plan includes API access.
// Key generation is a Pro benefit (isApiKeyEligibleTier); the webhook passes
// apiKeyEligible so a Basic member is not told about keys they cannot create.
// The in-app one-time Pro welcome modal (components/ProWelcomeModal) announces
// the same thing, but it only fires on the first landing back from checkout and
// is dismissed for good — a member who closes it, checks out on a phone, or
// simply doesn't need the API until later has nothing to go back to. The email
// is the durable copy they can search their inbox for, so the steps are spelled
// out here rather than reduced to a link. Keep these three steps in sync with
// the modal and the account page's API Access section (components/AccountApiKeys).
const API_KEY_STEPS: ReadonlyArray<string> = [
  'Open Account → API Access.',
  'Click "Generate API Key" and copy the secret\u00a0- it\'s shown only once.',
  'Send it on your requests as the header: Authorization: Bearer <your key>',
];

const API_KEY_INTRO =
  'One more thing worth knowing about: your Pro plan includes self-service API keys, so you can call the ZeroGEX data API straight from your own scripts, spreadsheets, and integrations\u00a0- no waiting on support. If you ever need one:';

// Returning members need the same steps for a different reason: dropping below
// Pro revokes every key the account held (revokeApiKeysIfTierDropped), so any
// integration they left running — a NinjaTrader indicator, a sheet, a bot — is
// authenticating with a dead key until they mint a new one. Say that plainly
// rather than reusing the "if you ever need one" framing, which reads as
// optional to someone whose setup is already broken.
const API_KEY_INTRO_RETURNING =
  'One thing to know if you were using the API before: your old key was revoked when the subscription lapsed, so any script, spreadsheet, or NinjaTrader chart still pointed at it needs a fresh one. Generating a replacement takes a few seconds:';

function apiKeyTextLines(intro: string = API_KEY_INTRO): string[] {
  const apiKeyUrl = `${getAppUrl()}/account#api-access`;
  return [
    intro,
    '',
    ...API_KEY_STEPS.map((step, i) => `  ${i + 1}. ${step}`),
    '',
    `Generate a key here: ${apiKeyUrl}`,
    "You can generate or regenerate a key anytime from your account page\u00a0- regenerating immediately deactivates the previous key.",
  ];
}

function apiKeyHtmlBlock(intro: string = API_KEY_INTRO): string {
  const apiKeyUrl = `${getAppUrl()}/account#api-access`;
  const safeApiKeyUrl = escapeHtml(apiKeyUrl);
  const items = API_KEY_STEPS.map(
    (step) => `<li style="margin: 0 0 8px;">${escapeHtml(step)}</li>`,
  ).join('');
  return `
      <p>${escapeHtml(intro)}</p>
      <ol style="padding-left: 20px; margin: 12px 0;">${items}</ol>
      <p style="margin: 0 0 8px;"><a href="${safeApiKeyUrl}" style="color: #f5b400; font-weight: 600;">Generate an API key</a></p>
      <p style="font-size: 13px; color: #555; margin: 0 0 16px;">You can generate or regenerate a key anytime from your account page\u00a0- regenerating immediately deactivates the previous key.</p>`;
}

export async function sendEmailVerification(to: string, verifyUrl: string) {
  const safeLink = escapeHtml(verifyUrl);
  const subject = 'Verify your ZeroGEX email';
  const text = [
    'Welcome to ZeroGEX!',
    '',
    'Please confirm this email address by opening the link below. Verification is required before you can subscribe to a paid plan.',
    verifyUrl,
    '',
    'This link expires in 24 hours.',
    '',
    "If you didn't create a ZeroGEX account, you can safely ignore this email.",
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h1 style="font-size: 20px; margin: 0 0 16px;">Verify your ZeroGEX email</h1>
      <p>Welcome to ZeroGEX! Please confirm this email address to finish setting up your account. Verification is required before you can subscribe to a paid plan.</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Verify email</a>
      </p>
      <p style="font-size: 13px; color: #555;">Or copy this URL into your browser:<br><span style="word-break: break-all;">${safeLink}</span></p>
      <p style="font-size: 13px; color: #555;">This link expires in 24 hours.</p>
      <p style="font-size: 13px; color: #555;">If you didn't create a ZeroGEX account, you can safely ignore this email.</p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Sent to a referrer when one of their referrals subscribes and they earn a
// free month. `kind` distinguishes an immediate Stripe balance credit (they
// have an active subscription) from a banked month (they don't yet).
export async function sendReferralRewardEmail(
  to: string,
  opts: { kind: 'credited' | 'banked'; amountFormatted?: string; accountUrl: string },
) {
  const safeLink = escapeHtml(opts.accountUrl);
  const subject = '🎉 You earned a free month on ZeroGEX';

  const rewardSentence =
    opts.kind === 'credited'
      ? `We've added ${opts.amountFormatted ?? 'a free month'} of account credit, which will be applied automatically to your next invoice.`
      : "You've earned a free month\u00a0- we'll apply it as account credit automatically the next time you subscribe.";

  const text = [
    'Great news!',
    '',
    `Someone you referred just subscribed to ZeroGEX. ${rewardSentence}`,
    '',
    'See your referrals and rewards here:',
    opts.accountUrl,
    '',
    'Thanks for spreading the word.',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h1 style="font-size: 20px; margin: 0 0 16px;">🎉 You earned a free month</h1>
      <p>Someone you referred just subscribed to ZeroGEX. ${escapeHtml(rewardSentence)}</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">View your referrals</a>
      </p>
      <p style="font-size: 13px; color: #555;">Thanks for spreading the word.</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export async function sendPaidWelcomeEmail(
  to: string,
  opts?: {
    trialEndIso?: string | null;
    // Real length of the trial in days, derived by the caller from the
    // subscription's own trial window (trial_start -> trial_end) rather than
    // assumed to be the standard 7: a reactivation signup gets
    // REACTIVATION_TRIAL_DAYS (default 30). Omitted or unusable and the copy
    // names no day count at all (see describeTrialLength).
    trialDays?: number | null;
    // When the subscription was checked out under the limited-time public
    // promo, the webhook passes a short descriptor like "first 6 months" or
    // "first year" so the welcome email mentions the intro window and what
    // the renewal rate will look like. Detection happens in the webhook by
    // checking subscription.discounts against getActivePromoCouponIds().
    promoIntroLabel?: string | null;
    // Last instant a full refund can be requested under the 7-day money-back
    // guarantee, when this purchase is covered by it (a plan paid up front —
    // see core/billingPlans.ts). Null for trials, which carry no guarantee.
    moneyBackUntilIso?: string | null;
    // False when the plan has no API access (Basic): the self-service API-key
    // paragraph is left out rather than telling a Basic member their "Pro
    // plan" includes keys they cannot generate. The webhook passes
    // isApiKeyEligibleTier(tier); omitted keeps the paragraph.
    apiKeyEligible?: boolean;
    // The trial started without a card (core/noCardTrial.ts). Nothing will be
    // charged unless the member adds one, so the trial line says how to keep the
    // plan instead of when the charge lands. Ignored without a trial end.
    noCardTrial?: boolean;
  },
) {
  const trialEndDate = opts?.trialEndIso ? formatTrialEndDate(opts.trialEndIso) : null;
  const noCardTrial = Boolean(trialEndDate) && opts?.noCardTrial === true;
  const promoLabel = opts?.promoIntroLabel ?? null;
  const includeApiKeys = opts?.apiKeyEligible !== false;
  const moneyBackUntil = !opts?.trialEndIso && opts?.moneyBackUntilIso
    ? formatTrialEndDateTime(opts.moneyBackUntilIso)
    : null;
  // A set trial-end date means the subscription is still trialing (the standard
  // checkout path), whatever that trial's length turned out to be. Trial copy
  // deliberately avoids "thank you for subscribing" — a trialer hasn't paid, and
  // that phrasing reads as if they were charged. The no-trial branch is a
  // genuine immediate paid subscriber, so it keeps the "subscribing" thank-you.
  const isTrial = Boolean(trialEndDate);
  const subject = isTrial
    ? 'Your ZeroGEX trial is active'
    : 'Thank you for subscribing to ZeroGEX!';

  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);
  const dashboardUrl = `${getAppUrl()}/dashboard`;
  const safeDashboardUrl = escapeHtml(dashboardUrl);
  const trialLength = describeTrialLength(opts?.trialDays);
  // A no-card trial (core/noCardTrial.ts) has nothing to cancel to avoid a
  // charge: it asks for a card to keep the plan, and says what happens without.
  const trialLineText = trialEndDate
    ? noCardTrial
      ? `Your ${trialLength} is now active, so you have full access right away\u00a0- dive in and make the most of it. There's no card on your account, so nothing will be charged. If you want to keep your plan after ${trialEndDate}, add a card on your account page (${accountUrl}) before then. If you don't, the trial simply ends and your account goes back to the free plan.`
      : `Your ${trialLength} is now active, so you have full access right away\u00a0- dive in and make the most of it. You won't be charged until ${trialEndDate}, and if ZeroGEX turns out not to be the right fit, you're free to cancel before then with the Cancel subscription link on your account page (${accountUrl}) and you won't be billed.`
    : null;
  const trialLineHtml = trialEndDate
    ? noCardTrial
      ? `Your ${escapeHtml(trialLength)} is now active, so you have full access right away\u00a0- dive in and make the most of it. There's <strong>no card on your account</strong>, so nothing will be charged. If you want to keep your plan after ${escapeHtml(trialEndDate)}, <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">add a card on your account page</a> before then. If you don't, the trial simply ends and your account goes back to the free plan.`
      : `Your ${escapeHtml(trialLength)} is now active, so you have full access right away\u00a0- dive in and make the most of it. You won't be charged until ${escapeHtml(trialEndDate)}, and if ZeroGEX turns out not to be the right fit, you're free to cancel before then with the <strong>Cancel subscription</strong> link on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> and you won't be billed.`
    : null;
  const promoLineText = promoLabel
    ? `You're on our limited-time introductory rate for the ${promoLabel}\u00a0- it's already attached to your subscription. After that period your plan renews automatically at our standard rate.`
    : null;
  const promoLineHtml = promoLabel
    ? `You're on our <strong>limited-time introductory rate</strong> for the ${escapeHtml(promoLabel)}\u00a0- it's already attached to your subscription. After that period your plan renews automatically at our standard rate.`
    : null;
  // The guarantee, restated at the moment it starts running, with the exact
  // deadline and the one-refund limit — the same terms the pricing page and the
  // checkout button showed, so nothing about it is first learned at refund time.
  const moneyBackLineText = moneyBackUntil
    ? `Your plan is covered by our 7-day money-back guarantee. If ZeroGEX isn't the right fit, request a full refund from your account page (${accountUrl}) any time before ${moneyBackUntil}. Your access ends when the refund is issued, and the guarantee is limited to one refund per customer.`
    : null;
  const moneyBackLineHtml = moneyBackUntil
    ? `Your plan is covered by our <strong>7-day money-back guarantee</strong>. If ZeroGEX isn't the right fit, request a full refund from your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> any time before ${escapeHtml(moneyBackUntil)}. Your access ends when the refund is issued, and the guarantee is limited to one refund per customer.`
    : null;

  const thankYouLine = isTrial
    ? 'I just wanted to personally thank you for trying ZeroGEX.'
    : 'I just wanted to personally thank you for subscribing to ZeroGEX.';
  const growthLine = isTrial
    ? 'ZeroGEX is still growing quickly, and early users like you help make it possible for me to keep improving the platform, adding features, and making the data more useful for active traders.'
    : 'It genuinely means a lot to have your support this early. ZeroGEX is still growing quickly, and early paid users like you help make it possible for me to keep improving the platform, adding features, and making the data more useful for active traders.';

  const text = [
    'Hello,',
    '',
    ...(trialLineText ? [trialLineText, ''] : []),
    ...(promoLineText ? [promoLineText, ''] : []),
    ...(moneyBackLineText ? [moneyBackLineText, ''] : []),
    thankYouLine,
    '',
    "The best place to start is the live dashboard. For your first session, here's where I'd look first:",
    '',
    ...startHereTextLines(),
    '',
    `Start here: ${dashboardUrl}`,
    '',
    TRIAL_DISCLAIMER_LINE,
    '',
    methodologyTextLine(),
    '',
    ...(includeApiKeys ? [...apiKeyTextLines(), ''] : []),
    growthLine,
    '',
    "Please feel free to reply directly if you run into anything, have questions, or see something that could be improved. I read every message, and customer feedback is a huge part of how I'm shaping the product.",
    '',
    'Thanks again\u00a0- I really appreciate your support.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    `P.S. Curious what we've shipped lately? See the latest product updates at ${getAppUrl()}/updates`,
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      ${trialLineHtml ? `<p>${trialLineHtml}</p>` : ''}
      ${promoLineHtml ? `<p>${promoLineHtml}</p>` : ''}
      ${moneyBackLineHtml ? `<p>${moneyBackLineHtml}</p>` : ''}
      <p>${thankYouLine}</p>
      <p>The best place to start is the live dashboard. For your first session, here's where I'd look first:</p>
      ${startHereHtmlList()}
      <p style="margin: 24px 0;">
        <a href="${safeDashboardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open the live dashboard</a>
      </p>
      <p style="font-size: 13px; color: #555;">${TRIAL_DISCLAIMER_LINE}</p>
      ${methodologyHtmlBlock()}
      ${includeApiKeys ? apiKeyHtmlBlock() : ''}
      <p>${growthLine}</p>
      <p>Please feel free to reply directly if you run into anything, have questions, or see something that could be improved. I read every message, and customer feedback is a huge part of how I'm shaping the product.</p>
      <p>Thanks again\u00a0- I really appreciate your support.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="font-size: 13px; color: #555;">P.S. Curious what we've shipped lately? See the latest product updates at <a href="${escapeHtml(`${getAppUrl()}/updates`)}" style="color: #f5b400; font-weight: 600;">${escapeHtml(`${getAppUrl()}/updates`)}</a>.</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// One-time "bridge" email for users who were ALREADY mid-trial when the
// activation-focused welcome email (sendPaidWelcomeEmail's trial copy) shipped.
// They received the older welcome that was purely a thank-you note, so they
// never got the "start here" onboarding the new welcome now includes. This
// closes that gap: it delivers the same start-here guidance + dashboard link +
// disclaimer as a standalone founder note, deliberately WITHOUT repeating the
// old email's thank-you or the full billing/cancel walkthrough (which they
// already have, and which the ~48h trial-end reminder covers again). Sent
// manually via scripts/send-trial-quickstart.mts as a one-shot to the current
// 'trialing' cohort; not wired into any webhook.
export async function sendTrialQuickstartEmail(
  to: string,
  opts?: { trialEndIso?: string | null },
) {
  const trialEndDate = opts?.trialEndIso ? formatTrialEndDate(opts.trialEndIso) : null;
  const subject = 'Getting the most out of your ZeroGEX trial';

  const dashboardUrl = `${getAppUrl()}/dashboard`;
  const safeDashboardUrl = escapeHtml(dashboardUrl);

  // Light, single-line trial context — references the dynamic end date without
  // re-litigating the cancel/billing mechanics the welcome + reminder already
  // cover. Falls back to a date-free line if we somehow lack a trial_end.
  const trialContextText = trialEndDate
    ? `You're currently on your ZeroGEX free trial, with full access through ${trialEndDate}.`
    : "You're currently on your ZeroGEX free trial, with full access to everything.";
  const trialContextHtml = trialEndDate
    ? `You're currently on your ZeroGEX free trial, with full access through <strong>${escapeHtml(trialEndDate)}</strong>.`
    : "You're currently on your ZeroGEX free trial, with full access to everything.";

  const text = [
    'Hello,',
    '',
    "I'm Michael, the founder of ZeroGEX. " +
      trialContextText +
      " I recently put together a short guide on where to focus first, and since you started your trial before it existed, I wanted to make sure you had it too rather than leaving you to dig for the important parts.",
    '',
    "The best place to start is the live dashboard. Here's where I'd look first:",
    '',
    ...startHereTextLines(),
    '',
    `Start here: ${dashboardUrl}`,
    '',
    TRIAL_DISCLAIMER_LINE,
    '',
    methodologyTextLine(),
    '',
    "If anything's unclear or you have a question, just reply to this email. I read every message myself, and it genuinely shapes what I build next.",
    '',
    'Thanks for giving ZeroGEX a try.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>I'm Michael, the founder of ZeroGEX. ${trialContextHtml} I recently put together a short guide on where to focus first, and since you started your trial before it existed, I wanted to make sure you had it too rather than leaving you to dig for the important parts.</p>
      <p>The best place to start is the live dashboard. Here's where I'd look first:</p>
      ${startHereHtmlList()}
      <p style="margin: 24px 0;">
        <a href="${safeDashboardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open the live dashboard</a>
      </p>
      <p style="font-size: 13px; color: #555;">${TRIAL_DISCLAIMER_LINE}</p>
      ${methodologyHtmlBlock()}
      <p>If anything's unclear or you have a question, just reply to this email. I read every message myself, and it genuinely shapes what I build next.</p>
      <p>Thanks for giving ZeroGEX a try.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export async function sendFoundingWelcomeEmail(
  to: string,
  // apiKeyEligible: as in sendPaidWelcomeEmail. The founding offer had a Basic
  // rate too, so this reaches Basic founders.
  opts?: { trialEndIso?: string | null; apiKeyEligible?: boolean },
) {
  const includeApiKeys = opts?.apiKeyEligible !== false;
  const trialEndDate = opts?.trialEndIso ? formatTrialEndDate(opts.trialEndIso) : null;
  const subject = 'Thank you for subscribing to ZeroGEX!';

  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);
  const trialLineText = trialEndDate
    ? `Your founding rate is locked in\u00a0- but you won't be charged until ${trialEndDate}. Your first payment, at your founding rate, happens then. Cancel before that with the Cancel subscription link on your account page (${accountUrl}) and you won't be billed.`
    : null;
  const trialLineHtml = trialEndDate
    ? `Your founding rate is locked in\u00a0- but you won't be charged until ${escapeHtml(trialEndDate)}. Your first payment, at your founding rate, happens then. Cancel before that with the <strong>Cancel subscription</strong> link on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> and you won't be billed.`
    : null;

  const text = [
    'Hello,',
    '',
    ...(trialLineText ? [trialLineText, ''] : []),
    'I just wanted to personally thank you for subscribing to ZeroGEX.',
    '',
    "It genuinely means a lot to have your support this early. ZeroGEX is still growing quickly, and early paid users like you help make it possible for me to keep improving the platform, adding features, and making the data more useful for active traders. As a Founding Member your rate is locked in for the first year, and the 25% lifetime discount applies automatically after that.",
    '',
    ...(includeApiKeys ? [...apiKeyTextLines(), ''] : []),
    "Please feel free to reach out to me directly if you run into anything, have questions, or see something that could be improved. I read every message, and customer feedback is a huge part of how I'm shaping the product.",
    '',
    'Thanks again\u00a0- I really appreciate your support.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      ${trialLineHtml ? `<p>${trialLineHtml}</p>` : ''}
      <p>I just wanted to personally thank you for subscribing to ZeroGEX.</p>
      <p>It genuinely means a lot to have your support this early. ZeroGEX is still growing quickly, and early paid users like you help make it possible for me to keep improving the platform, adding features, and making the data more useful for active traders. As a Founding Member your rate is locked in for the first year, and the 25% lifetime discount applies automatically after that.</p>
      ${includeApiKeys ? apiKeyHtmlBlock() : ''}
      <p>Please feel free to reach out to me directly if you run into anything, have questions, or see something that could be improved. I read every message, and customer feedback is a huge part of how I'm shaping the product.</p>
      <p>Thanks again\u00a0- I really appreciate your support.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Nudge sent ~48h before a free trial converts to a paid charge. The intent
// is courteous, not promotional — give the user a heads-up so they have time
// to cancel cleanly if the service isn't a fit, which cuts the refund-request
// load and the chargeback risk that follow surprise auto-conversions. Sent
// at most once per trial window (latched by users.trial_reminder_email_sent_at,
// which the webhook clears whenever a new 'trialing' state begins).
export type TrialReminderEmailOptions = {
  trialEndIso: string;
  // When the underlying subscription is on the limited-time public promo,
  // the cron job passes a short label like "first 6 months" so the reminder
  // mentions the introductory rate that will kick in after the trial ends.
  promoIntroLabel?: string | null;
  // Post-trial billing specifics, resolved from Stripe by the caller (the
  // send-trial-reminders cron) so this presenter stays free of Stripe/DB I/O.
  // When present, the reminder spells out the exact amount and the card that
  // will be charged when the trial converts, so a member whose card is stale
  // or expiring can fix it before the attempt fails into past_due. Left off
  // (or passed null when the Stripe lookup fails) so the email still sends
  // cleanly without the line.
  billing?: {
    // Formatted post-trial charge, e.g. "$29.00/month". Built by the caller
    // from Stripe's upcoming-invoice preview, so it reflects any discount on
    // the subscription (the real amount that will be billed), paired with the
    // plan's own billing cadence.
    chargeLabel: string;
    // Display-ready card brand, e.g. "Visa" — already normalized by the
    // caller (Stripe reports brands lowercased). Optional/null for wallet or
    // unrecognized methods, in which case a neutral phrasing is used.
    cardBrand?: string | null;
    // Last four digits of the card on file, e.g. "4242". Null/omitted when the
    // member has no nameable card (a Link/wallet method): the reminder then
    // still quotes the price but refers to "the payment method on file" instead
    // of naming a card, so the price is never dropped just because the method
    // isn't a card.
    cardLast4?: string | null;
    // 'credit' | 'debit' | 'prepaid', from the card on file. A live audit of the
    // trial-to-paid step put debit at a 77% decline rate against credit's 33%,
    // for one structural reason: an off-session charge on a debit card needs the
    // money to actually BE in the account at that moment, and a card on file for
    // seven days lands wherever it lands in somebody's month. So a debit member
    // gets one extra sentence telling them the date to have it covered by.
    // Absent or null drops the line entirely — it is only useful when true.
    cardFunding?: string | null;
    // What the charge will read as on their statement, e.g. "ZEROGEX". Resolved
    // from the Stripe account by the caller so it cannot drift from reality.
    //
    // This is the single cheapest thing that makes a bank approve a charge: the
    // most common reason an issuer blocks a recurring payment is that neither
    // the bank nor the customer recognises the merchant. Naming it BEFORE the
    // charge means the customer can recognise it — and, if their bank does query
    // it, confirm it rather than dispute it. Null omits the line.
    statementDescriptor?: string | null;
  } | null;
  // NOTE: this email carries no discount, by design. It used to offer 25% off
  // for a year via a signed one-click /convert link. That was a discount handed
  // to the highest-intent cohort in the book — a trialer with a card on file
  // who is about to be charged automatically — without them ever asking for it,
  // and it cost twice over: the margin, and the retention lever itself. The 25%
  // save is latched once per account (users.retention_offer_claimed_at, shared
  // by /save and /convert), so a trialer who took it at conversion had already
  // spent it. If they later cancelled, the cancellation email's save button
  // found them claimed and showed "you're all set" instead of making a real
  // attempt to keep them. The discount is a win-back lever: it belongs where
  // someone is actually leaving.
  //
  // This is the same reasoning core/returnIntent.ts already applies to a
  // churned member who came back on their own — paying someone to do what they
  // are already doing erodes margin on the likeliest conversion in the book.
  //
  // True when this member never came back after signing up, so the trial is
  // about to convert on someone who has not used the product. Swaps in copy
  // that leads with the charge and states the cancel option outright.
  //
  // A resolved boolean rather than the engagement enum, so this presenter
  // stays free of any dependency on core/trialEngagement — the same reason
  // CONVERT_OFFER_PERCENT is duplicated below rather than imported. Callers
  // resolve it with shouldSendDormantTrialCopy(classifyTrialEngagement(...)),
  // which is also what keeps the cron's --experimental-strip-types run (which
  // does not resolve the @/ alias) able to import this module.
  //
  // Omitted or false gives the ordinary reminder, so an unclassifiable member
  // never receives dormant copy by accident.
  dormant?: boolean;
  // The two-day Pro upgrade (core/trialProUpgrade.ts): this email opens the
  // window in which a Basic monthly trialer can switch to Pro and keep the
  // rest of the trial free, so it says so. The caller passes it only for a
  // Basic monthly trial inside that window whose member has not opted out of
  // marketing email. Never with `dormant`: someone who has not used Basic is
  // not shopping for Pro, and that variant asks nothing of them. Full price,
  // like everything else here (see the NOTE above on discounts).
  proUpgrade?: {
    // Signed-in link to the pricing page with the Pro switch open
    // (proSwitchPath('trial_reminder'), through /login).
    switchUrl: string;
    // Pro's monthly list price, e.g. "$59".
    proMonthlyPrice: string;
  } | null;
  // The trial started without a card and none has been added
  // (core/noCardTrial.ts). Everything above assumes a card that converts the
  // trial by itself; here nothing converts unless the member acts, so this is a
  // different email: what happens without a card, what keeping the plan costs,
  // and one button to add a card. It replaces the dormant copy and never
  // carries the Pro offer (a switch needs a card first). `billing` still
  // supplies the price, with no card to name.
  noCard?: {
    // Where the member adds a card: the account page, which opens the billing
    // portal's add-a-card flow.
    addCardUrl: string;
  } | null;
  // The first bill after the trial comes to $0: a discount covers the billing
  // period after it (the refer-a-friend first month free stacked onto the Basic
  // monthly trial, a 100%-off promotion code typed at checkout with a trial), or
  // an account credit pays it. Nothing is charged when the trial ends, so the
  // email says that period is free too, that another email comes before the
  // first payment (the free-period reminder, or the renewal reminder on a
  // quarterly or annual plan), and that the cancel deadline is that payment, not
  // the trial's end. It names no charge or card (none is due yet), and carries
  // no Pro offer, whose "your first payment on <trial end>" would be wrong, and
  // no promo-rate line. The caller passes it when Stripe's preview of the
  // invoice that ends the trial comes to $0. `cadence` names the period ("your
  // first month after it"); null names it generically. `noCard` still wins:
  // without a card the trial ends instead of converting.
  firstPeriodFree?: {
    cadence: BillingCadence | null;
  } | null;
};

// The charge and card details both pre-charge reminders print: the trial
// reminder and the free-period reminder (buildFreePeriodReminderEmail).
type ReminderBilling = NonNullable<TrialReminderEmailOptions['billing']>;

// The payment method that will be charged, in three tiers, most specific first:
//   brand + last4 → "your Visa card ending in 1234"
//   last4 only    → "the payment method ending in 1234"  (brand unmapped)
//   neither       → "the payment method on file"         (Link/wallet: no card)
// The last tier keeps the price line for members who checked out with Link or
// a wallet, who have a chargeable method but no card brand/last4 to name.
function paymentMethodPhrase(billing: ReminderBilling): { text: string; html: string } {
  if (!billing.cardLast4) {
    return { text: 'the payment method on file', html: 'the payment method on file' };
  }
  if (billing.cardBrand) {
    return {
      text: `your ${billing.cardBrand} card ending in ${billing.cardLast4}`,
      html: `your ${escapeHtml(billing.cardBrand)} card ending in <strong>${escapeHtml(billing.cardLast4)}</strong>`,
    };
  }
  return {
    text: `the payment method ending in ${billing.cardLast4}`,
    html: `the payment method ending in <strong>${escapeHtml(billing.cardLast4)}</strong>`,
  };
}

// WHAT THE BANK WILL SEE, and what to do if it says no. Null when there is
// nothing true to say.
//
// The most common reason an issuer blocks a recurring charge is that neither
// the bank nor the customer recognises the merchant, and the cheapest fix for
// that is to name the merchant BEFORE the charge rather than after. A member
// who has read the word once can recognise it on a statement, and can confirm
// it to their bank instead of disputing it.
//
// The debit sentence exists because an off-session charge on a debit card
// needs the money to actually be in the account at that moment — a structural
// property of the instrument, not a judgement about the member — and a card
// captured days or weeks earlier lands wherever it lands in their month. Saying
// the date plainly is the whole intervention.
function bankNote(billing: ReminderBilling | null): { text: string; html: string } | null {
  const descriptor = billing?.statementDescriptor ?? null;
  const needsFunds = billing?.cardFunding === 'debit' || billing?.cardFunding === 'prepaid';
  if (!descriptor && !needsFunds) return null;
  const fundsLine = needsFunds
    ? 'One practical note: your card on file is a debit card, so the funds need to be available on the day the charge runs. Banks decline these for timing far more often than for anything else.'
    : null;
  return {
    text: [
      descriptor
        ? `On your statement it will read ${descriptor}. If your bank queries it, that is us - confirming it rather than declining it keeps your access uninterrupted.`
        : null,
      fundsLine,
    ]
      .filter(Boolean)
      .join(' '),
    html: [
      descriptor
        ? `On your statement it will read <strong>${escapeHtml(descriptor)}</strong>. If your bank queries it, that's us - confirming it rather than declining it keeps your access uninterrupted.`
        : null,
      fundsLine,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

// Pure builder for the ~48h trial-end reminder: assembles subject + HTML + text
// from already-resolved inputs, with no Resend/Stripe/DB I/O. Split out from the
// sender so a caller can render the EXACT wire copy for preview/dry-run without
// sending it (the cron's --render mode uses this), keeping preview and
// production from ever drifting.
export function buildTrialReminderEmail(opts: TrialReminderEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  // Precise to the minute on purpose — see formatTrialEndDateTime. Every use of
  // this value in this email is a cutoff ("ends on X", "cancel before X"), not
  // a decorative date.
  const trialEndDate = formatTrialEndDateTime(opts.trialEndIso);
  if (opts.noCard) return buildNoCardTrialReminderEmail(trialEndDate, opts.billing ?? null, opts.noCard.addCardUrl);
  // A $0 first bill after the trial (see the option): nothing is charged when
  // the trial ends, so nothing below may say it is.
  const firstPeriodFree = opts.firstPeriodFree ?? null;
  const promoLabel = firstPeriodFree ? null : (opts.promoIntroLabel ?? null);
  const dormant = opts.dormant === true;
  const proUpgrade = dormant || firstPeriodFree ? null : (opts.proUpgrade ?? null);
  // "your first month after it", or generically for a plan we cannot place.
  const freeNoun = firstPeriodFree?.cadence ? FREE_PERIOD_NOUN[firstPeriodFree.cadence] : null;
  const freeAfter = freeNoun ? `your first ${freeNoun} after it` : 'the first billing period after it';
  // The dormant subject names the charge instead of the trial ending. A member
  // who never came back has no mental model of "my trial" to attach a reminder
  // to; what they will recognize later is the line on their statement, so the
  // subject is written to be recognized now rather than then. It says outright
  // that no action is needed — "a quick check" implied one was, which for a
  // member who has not used the product reads as a prompt to cancel.
  //
  // With a free period after the trial there is no charge to name yet, so
  // engaged and dormant alike are told what comes next: more free time.
  const subject = firstPeriodFree
    ? freeNoun
      ? `Your ZeroGEX free trial ends in 2 days - then a free ${freeNoun}`
      : 'Your ZeroGEX free trial ends in 2 days - nothing is charged then'
    : dormant
      ? 'Before your ZeroGEX trial converts - nothing you need to do'
      : 'Your ZeroGEX free trial ends in 2 days';

  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);

  const promoLineText = promoLabel
    ? `Good news on the price: you locked in our limited-time introductory rate for the ${promoLabel}, so that's what your card will be charged after the trial\u00a0- not the standard rate.`
    : null;
  const promoLineHtml = promoLabel
    ? `Good news on the price: you locked in our <strong>limited-time introductory rate</strong> for the ${escapeHtml(promoLabel)}, so that's what your card will be charged after the trial\u00a0- not the standard rate.`
    : null;

  // "Your subscription will begin at $X/month using your Visa card ending in
  // 1234" — the exact charge, brand, and last-4 come from Stripe (see
  // lookUpNextCharge in the cron); we only format them here. The method
  // phrase is paymentMethodPhrase below, which handles Link and wallets. None
  // when the first period after the trial is free: nothing is charged when it
  // ends, and the email before the first payment names the charge and card.
  const billing = firstPeriodFree ? null : (opts.billing ?? null);
  const method = billing ? paymentMethodPhrase(billing) : null;
  const cardTextPhrase = method?.text ?? null;
  const cardHtmlPhrase = method?.html ?? null;
  const billingLineText = billing
    ? `Your subscription will begin at ${billing.chargeLabel} using ${cardTextPhrase}.${
        // "Make sure your card is ready" is a nudge toward a successful charge,
        // which reads as pressure next to the dormant copy's offer of an exit.
        // The amount and the card still appear either way — that is the part
        // that stops the charge being unrecognized on a statement.
        dormant ? '' : ` Please make sure your payment method is ready, or update it from your account page (${accountUrl}).`
      }`
    : null;
  const billingLineHtml = billing
    ? `Your subscription will begin at <strong>${escapeHtml(billing.chargeLabel)}</strong> using ${cardHtmlPhrase}.${
        dormant ? '' : ` Please make sure your payment method is ready, or <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">update it here</a>.`
      }`
    : null;

  // What the bank will see, and what to do if it says no (bankNote below).
  // Omitted from the dormant variant, whose entire premise is that nothing is
  // being asked of the reader.
  const bank = dormant ? null : bankNote(billing);
  const bankLineText = bank?.text ?? null;
  const bankLineHtml = bank?.html ?? null;

  // Openers. Both name the auto-conversion outright: the trial BECOMES a paid
  // subscription by itself. Leaving that implicit is what lets a reader further
  // down mistake the discount CTA for the thing that keeps their access, and
  // the same sentence is what makes the charge fair notice.
  //
  // The dormant opener carries its own "nothing you need to do" rather than
  // taking the shared one below, so a member who reads one paragraph and stops
  // has already read it. What it no longer does is open by telling them they
  // never came back: true, but it primes exactly the conclusion this email
  // should not be arguing for. The offer of help further down says the same
  // thing usefully instead.
  //
  // The charge, the date and the amount stay in the first two paragraphs in
  // both variants. That is the part that makes an unrecognized statement line
  // impossible, and it is not the part that was reading as a cancel prompt.
  //
  // With a free period after the trial, neither is true when the trial ends:
  // nothing is charged, and the first payment comes a period later, after
  // another email (firstPeriodFreeOpener below).
  const freeOpener = firstPeriodFree ? firstPeriodFreeOpener(trialEndDate, freeAfter, dormant) : null;
  const openerText =
    freeOpener?.text ??
    (dormant
      ? `A quick heads-up so nothing catches you out: your ZeroGEX free trial ends on ${trialEndDate} and turns into a paid subscription automatically. There's nothing you need to do\u00a0- your access simply carries on.`
      : `A quick heads-up: your ZeroGEX free trial ends on ${trialEndDate} and turns into a paid subscription automatically\u00a0- your first payment will be charged then unless you cancel before that.`);
  const openerHtml =
    freeOpener?.html ??
    (dormant
      ? `A quick heads-up so nothing catches you out: your ZeroGEX free trial ends on <strong>${escapeHtml(trialEndDate)}</strong> and <strong>turns into a paid subscription automatically</strong>. There's nothing you need to do\u00a0- your access simply carries on.`
      : `A quick heads-up: your ZeroGEX free trial ends on <strong>${escapeHtml(trialEndDate)}</strong> and <strong>turns into a paid subscription automatically</strong>\u00a0- your first payment will be charged then unless you cancel before that.`);

  // The "you don't have to do anything" line. It sits directly under the price
  // so the two facts a member needs — what you'll be charged, and that you need
  // do nothing about it — arrive together.
  //
  // Dormant members don't take it here: their opener already carries the same
  // sentence, which is where it has to be for someone likely to read one
  // paragraph and stop.
  const continuationText = dormant
    ? []
    : [
        "If ZeroGEX is working for you, there's nothing you need to do\u00a0- your access carries straight on and the subscription renews by itself.",
        '',
      ];
  const continuationHtml = dormant
    ? ''
    : `<p>If ZeroGEX is working for you, there's nothing you need to do\u00a0- your access carries straight on and the subscription renews by itself.</p>`;

  // The Pro offer sits after "nothing you need to do" and before the way out,
  // so the reminder still reads as a billing notice first. The switch itself
  // shows the exact first charge before anything changes.
  const proUpgradeText = proUpgrade
    ? [
        `Want Pro instead? Pro adds Trade Bias, the Composite Score, the eight Advanced Signals, TradeWorkz bots and backtesting, and API access. Switch before your trial ends and the rest of it stays free: your first payment on ${trialEndDate} becomes Pro's ${proUpgrade.proMonthlyPrice} a month instead, and you can still cancel any time before then.`,
        '',
        `Switch to Pro: ${proUpgrade.switchUrl}`,
        '',
      ]
    : [];
  const proUpgradeHtml = proUpgrade
    ? `<p><strong>Want Pro instead?</strong> Pro adds Trade Bias, the Composite Score, the eight Advanced Signals, TradeWorkz bots and backtesting, and API access. Switch before your trial ends and the rest of it stays free: your first payment on ${escapeHtml(trialEndDate)} becomes Pro's ${escapeHtml(proUpgrade.proMonthlyPrice)} a month instead, and you can still cancel any time before then. <a href="${escapeHtml(proUpgrade.switchUrl)}" style="color: #f5b400; font-weight: 600;">Switch to Pro</a></p>`
    : '';

  // Closing. For a dormant member the offer of help comes first and the exit
  // last, which is the reverse of how this used to read.
  //
  // The old order put the exit immediately after the price, sold as "one click,
  // no email or support request needed" — friction-free, ahead of any reason to
  // stay. For someone who has not used the product that is not neutral
  // disclosure, it is a recommendation. The cancel route is still stated
  // plainly, still names the deadline, and is still the last thing before the
  // sign-off, so anyone looking for it finds it; it just is not the loudest
  // thing in the email any more.
  //
  // The offer of help is genuine, not a delaying tactic: most of this cohort
  // signed up meaning to use it and never found their way in.
  //
  // The cancel deadline is the first payment. Ordinarily that is the trial's
  // end; with a free period after the trial it is a period later, and a cancel
  // takes effect at the end of the current period, so canceling during the
  // trial would only give up the free period. Hence "no need to decide yet".
  const cancelByText = firstPeriodFree ? 'before your first payment' : `before ${trialEndDate}`;
  const cancelByHtml = firstPeriodFree ? 'before your first payment' : `before ${escapeHtml(trialEndDate)}`;
  const notYet = firstPeriodFree ? "there's no need to decide before the trial ends: " : '';
  const closingText = dormant
    ? [
        "If you haven't had a chance to dig in yet, that's the part I'd like to fix. Reply to this email and tell me what you trade\u00a0- I'll point you at the two or three levels on the board that actually matter for it. That's usually the whole gap between signing up and it being useful.",
        '',
        `And if you've decided ZeroGEX isn't for you, you can cancel your subscription with the Cancel subscription link on your account page (${accountUrl}) ${cancelByText} and you won't be charged.`,
      ]
    : [
        `If it isn't the right fit, ${notYet}you can cancel anytime ${cancelByText} with the Cancel subscription link on your account page (${accountUrl}) and you won't be charged a cent.`,
      ];
  const closingHtml = dormant
    ? `<p>If you haven't had a chance to dig in yet, that's the part I'd like to fix. Reply to this email and tell me what you trade\u00a0- I'll point you at the two or three levels on the board that actually matter for it. That's usually the whole gap between signing up and it being useful.</p>
      <p>And if you've decided ZeroGEX isn't for you, you can cancel your subscription with the <strong>Cancel subscription</strong> link on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> ${cancelByHtml} and you won't be charged.</p>`
    : `<p>If it isn't the right fit, ${notYet}you can cancel anytime ${cancelByHtml} with the <strong>Cancel subscription</strong> link on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> and you won't be charged a cent.</p>`;

  const text = [
    'Hello,',
    '',
    openerText,
    '',
    ...(billingLineText ? [billingLineText, ''] : []),
    ...(bankLineText ? [bankLineText, ''] : []),
    ...(promoLineText ? [promoLineText, ''] : []),
    ...continuationText,
    ...proUpgradeText,
    ...closingText,
    '',
    "Either way, thanks for giving ZeroGEX a try\u00a0- if there's anything I can do to make it more useful for you, just reply to this email. I read every message.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${openerHtml}</p>
      ${billingLineHtml ? `<p>${billingLineHtml}</p>` : ''}
      ${bankLineHtml ? `<p>${bankLineHtml}</p>` : ''}
      ${promoLineHtml ? `<p>${promoLineHtml}</p>` : ''}
      ${continuationHtml}
      ${proUpgradeHtml}
      ${closingHtml}
      ${dormant
        // No button at all for a dormant member. It landed directly under the
        // cancel sentence, where the loudest element on the page pointed at the
        // billing portal — an email whose whole claim is "nothing you need to
        // do" should not end in a call to action. The cancel route is linked
        // inline in the sentence above for anyone who wants it.
        ? ''
        : `<p style="margin: 24px 0;">
        <a href="${safeAccountUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Manage subscription</a>
      </p>`}
      <p>Either way, thanks for giving ZeroGEX a try\u00a0- if there's anything I can do to make it more useful for you, just reply to this email. I read every message.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// The opener when the first bill after the trial is $0 (firstPeriodFree on
// TrialReminderEmailOptions): the trial ends, the period after it is free too,
// nothing is charged then, and another email comes before the first payment.
// The dormant one keeps its own "nothing you need to do", for the reason the
// ordinary dormant opener does.
function firstPeriodFreeOpener(
  trialEndDate: string,
  freeAfter: string,
  dormant: boolean,
): { text: string; html: string } {
  const lead = dormant ? 'A quick heads-up so nothing catches you out' : 'A quick heads-up';
  const next = dormant
    ? "There's nothing you need to do - your access simply carries on, and we'll email you again before your first payment."
    : "We'll email you again before your first payment.";
  return {
    text: `${lead}: your ZeroGEX free trial ends on ${trialEndDate}, and ${freeAfter} is free too, so nothing will be charged then. ${next}`,
    html: `${lead}: your ZeroGEX free trial ends on <strong>${escapeHtml(trialEndDate)}</strong>, and <strong>${freeAfter} is free too</strong>, so nothing will be charged then. ${next}`,
  };
}

// The ~48h reminder for a trial that started without a card and still has none
// (core/noCardTrial.ts). The opposite of the card reminder in every way that
// matters: the trial does NOT carry on by itself, so this email must never say
// there is nothing to do if they want to keep it. It says what happens without
// a card (nothing is charged, the account goes back to the free plan), what
// keeping the plan costs when the price can be read, and gives one button to
// add a card. Staying free is stated as an outcome, not sold.
function buildNoCardTrialReminderEmail(
  trialEndDate: string,
  billing: TrialReminderEmailOptions['billing'],
  addCardUrl: string,
): { subject: string; html: string; text: string } {
  const safeAddCardUrl = escapeHtml(addCardUrl);
  const subject = 'Your ZeroGEX trial ends in 2 days - add a card to keep it';

  const openerText = `A quick heads-up: your ZeroGEX free trial ends on ${trialEndDate}. There's no card on your account, so nothing will be charged, and when the trial ends your account goes back to the free plan.`;
  const openerHtml = `A quick heads-up: your ZeroGEX free trial ends on <strong>${escapeHtml(trialEndDate)}</strong>. There's <strong>no card on your account</strong>, so nothing will be charged, and when the trial ends your account goes back to the free plan.`;

  // The price comes from Stripe's preview of the first invoice, like the card
  // reminder's, so a discount on the subscription is already in it.
  const keepText = billing
    ? `If ZeroGEX is working for you, add a card before then and your access carries straight on. Your subscription then begins at ${billing.chargeLabel} on ${trialEndDate} and renews by itself until you cancel.`
    : `If ZeroGEX is working for you, add a card before then and your access carries straight on. Your subscription then begins when the trial ends and renews by itself until you cancel.`;
  const keepHtml = billing
    ? `If ZeroGEX is working for you, add a card before then and your access carries straight on. Your subscription then begins at <strong>${escapeHtml(billing.chargeLabel)}</strong> on ${escapeHtml(trialEndDate)} and renews by itself until you cancel.`
    : `If ZeroGEX is working for you, add a card before then and your access carries straight on. Your subscription then begins when the trial ends and renews by itself until you cancel.`;

  const leaveText = "If it isn't the right fit, you don't need to do anything: the trial ends on its own and you won't be charged.";

  const text = [
    'Hello,',
    '',
    openerText,
    '',
    keepText,
    '',
    `Add a card: ${addCardUrl}`,
    '',
    leaveText,
    '',
    "Either way, thanks for giving ZeroGEX a try - if there's anything I can do to make it more useful for you, just reply to this email. I read every message.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${openerHtml}</p>
      <p>${keepHtml}</p>
      <p style="margin: 24px 0;">
        <a href="${safeAddCardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Add a card</a>
      </p>
      <p>${leaveText}</p>
      <p>Either way, thanks for giving ZeroGEX a try - if there's anything I can do to make it more useful for you, just reply to this email. I read every message.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the ~48h trial-end reminder. Thin wrapper over buildTrialReminderEmail
// so the wire copy and any --render preview never drift.
export async function sendTrialReminderEmail(to: string, opts: TrialReminderEmailOptions) {
  const { subject, html, text } = buildTrialReminderEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Free-period reminder: ~48h before the first real charge after a free first
// period (core/freePeriodReminder.ts decides who; scripts/send-trial-reminders.mts
// sends it in the trial reminder's window).
// ---------------------------------------------------------------------------

export type FreePeriodReminderEmailOptions = {
  // users.current_period_end: when the free period ends and the first real
  // charge is attempted. Named to the minute, like the trial reminder's
  // deadline, because it is one: cancel before it and nothing is charged.
  periodEndIso: string;
  // The plan's billing period, to name the free period ("your free month").
  // Null or omitted names it generically.
  cadence?: BillingCadence | null;
  // The first real charge and the payment method, resolved live from Stripe by
  // the job exactly as for the trial reminder: the upcoming invoice's amount,
  // with every discount still on the subscription applied, and the card or
  // neutral wording for Link and wallets. Null when Stripe could not be read:
  // the email then names no figure rather than guess one.
  billing?: TrialReminderEmailOptions['billing'];
  // The subscription was sold under the 7-day money-back guarantee (its
  // metadata money_back=1, read live from Stripe by the job). The guarantee runs
  // from the first payment (core/moneyBackGuarantee.ts), and after a free
  // period this charge IS the first payment, so the email says it is covered.
  // False or omitted says nothing about refunds: an unstamped subscription has
  // no guarantee (for instance, a returning member on the trial plan), and
  // neither does one whose stamp could not be read.
  moneyBack?: boolean;
  // More than one billing period has been free: a promotion code 100% off for
  // several months (or an account credit) covered the renewals too. The email
  // then speaks of the free period rather than "your free month", which would
  // undercount it. False or omitted names the one period by the cadence.
  severalPeriods?: boolean;
};

const FREE_PERIOD_NOUN: Record<BillingCadence, string> = {
  monthly: 'month',
  quarterly: 'quarter',
  annual: 'year',
};

// The 7-day money-back guarantee as it stands at the first real charge after a
// free first period. The guarantee runs from the first payment, and only a
// payment above $0 counts as one (core/moneyBackGuarantee.ts), so this charge
// starts its 7 days, which no earlier email could date. Said only for a
// subscription sold under the guarantee. Shared by the 48h free-period reminder
// and the renewal reminder's free-period wording, so both state the same terms,
// the ones the welcome email states.
function firstPaymentMoneyBack(accountUrl: string): { text: string; html: string } {
  return {
    text: `And if you're charged and change your mind, your first payment is covered by our 7-day money-back guarantee: request a full refund from your account page (${accountUrl}) within 7 days of the charge. Your access ends when the refund is issued, and the guarantee is limited to one refund per customer.`,
    html: `And if you're charged and change your mind, your first payment is covered by our <strong>7-day money-back guarantee</strong>: request a full refund from your <a href="${escapeHtml(accountUrl)}" style="color: #f5b400; font-weight: 600;">account page</a> within 7 days of the charge. Your access ends when the refund is issued, and the guarantee is limited to one refund per customer.`,
  };
}

// The ~48h notice before the first real charge after a free first period. The
// trial reminder's kind of email, minus everything that is about a trial: the
// period ends, the first payment is charged automatically, this is how much and
// to what, nothing to do to keep it, and how to cancel before it from the
// Account page. It never says "trial" (it isn't one), never offers a discount,
// and has no dormant or Pro-offer variant. The money-back paragraph appears only
// for a subscription sold under the guarantee.
export function buildFreePeriodReminderEmail(opts: FreePeriodReminderEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const when = formatTrialEndDateTime(opts.periodEndIso);
  const noun = opts.cadence && !opts.severalPeriods ? FREE_PERIOD_NOUN[opts.cadence] : null;
  const subject = noun ? `Your free ${noun} of ZeroGEX ends in 2 days` : 'Your free period on ZeroGEX ends in 2 days';
  const freeThing = noun ? `free ${noun}` : 'free period';

  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);
  const linkStyle = 'color: #f5b400; font-weight: 600;';

  const openerText = `A quick heads-up: the ${freeThing} on your ZeroGEX subscription ends on ${when}. Your first payment will be charged automatically then, unless you cancel before that.`;
  const openerHtml = `A quick heads-up: the ${freeThing} on your ZeroGEX subscription ends on <strong>${escapeHtml(when)}</strong>. Your first payment will be <strong>charged automatically</strong> then, unless you cancel before that.`;

  // The charge and the method, from Stripe. Without them (Stripe could not be
  // read) the email still says where the payment goes and where to check it.
  const billing = opts.billing ?? null;
  const method = billing ? paymentMethodPhrase(billing) : null;
  const billingLineText =
    billing && method
      ? `Your paid subscription will begin at ${billing.chargeLabel} using ${method.text}. Please make sure your payment method is ready, or update it from your account page (${accountUrl}).`
      : `Your first payment will be charged at your plan's current rate to the payment method on file, which you can check or update on your account page (${accountUrl}).`;
  const billingLineHtml =
    billing && method
      ? `Your paid subscription will begin at <strong>${escapeHtml(billing.chargeLabel)}</strong> using ${method.html}. Please make sure your payment method is ready, or <a href="${safeAccountUrl}" style="${linkStyle}">update it here</a>.`
      : `Your first payment will be charged at your plan's current rate to the payment method on file, which you can check or update on your <a href="${safeAccountUrl}" style="${linkStyle}">account page</a>.`;
  const bank = bankNote(billing);

  const keepLine =
    "If ZeroGEX is working for you, there's nothing you need to do - your access carries straight on and the subscription renews by itself.";

  const cancelText = `If it isn't the right fit, you can cancel anytime before ${when} with the Cancel subscription link on your account page (${accountUrl}) and you won't be charged.`;
  const cancelHtml = `If it isn't the right fit, you can cancel anytime before ${escapeHtml(when)} with the <strong>Cancel subscription</strong> link on your <a href="${safeAccountUrl}" style="${linkStyle}">account page</a> and you won't be charged.`;

  // After a free period the guarantee's 7 days start at this charge. It follows
  // the cancel line: canceling before the date costs nothing, and this is the
  // safety net after it.
  const moneyBack = opts.moneyBack ? firstPaymentMoneyBack(accountUrl) : null;
  const moneyBackText = moneyBack?.text ?? null;
  const moneyBackHtml = moneyBack?.html ?? null;

  const thanks =
    "Either way, thanks for giving ZeroGEX a try - if there's anything I can do to make it more useful for you, just reply to this email. I read every message.";

  const text = [
    'Hello,',
    '',
    openerText,
    '',
    billingLineText,
    '',
    ...(bank ? [bank.text, ''] : []),
    keepLine,
    '',
    cancelText,
    '',
    ...(moneyBackText ? [moneyBackText, ''] : []),
    thanks,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${openerHtml}</p>
      <p>${billingLineHtml}</p>
      ${bank ? `<p>${bank.html}</p>` : ''}
      <p>${keepLine}</p>
      <p>${cancelHtml}</p>
      ${moneyBackHtml ? `<p>${moneyBackHtml}</p>` : ''}
      <p style="margin: 24px 0;">
        <a href="${safeAccountUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Manage subscription</a>
      </p>
      <p>${thanks}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the free-period reminder. Thin wrapper over buildFreePeriodReminderEmail
// so the wire copy and the job's --render preview never drift.
export async function sendFreePeriodReminderEmail(to: string, opts: FreePeriodReminderEmailOptions) {
  const { subject, html, text } = buildFreePeriodReminderEmail(opts);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export type TrialValueEmailOptions = {
  // ISO trial-end instant, used only to name the date the member has until —
  // this email is about getting value NOW, never about the charge.
  trialEndIso: string;
  // Footer unsubscribe URL (this is an engagement email, so it honors opt-out
  // and must carry a one-click unsubscribe link, unlike the transactional
  // 48h billing reminder).
  unsubUrl: string;
};

// Pure builder for the mid-trial VALUE nudge (~day 2 of a 7-day trial): a
// founder-voice activation email that steers a new trialer to the two or three
// actions that make ZeroGEX "click", sent EARLY — before the day 3–7 cancel
// wave and well before the 48h billing reminder. Deliberately carries NO charge
// or cancel language: its whole job is time-to-value, not billing. Split from
// the sender (no Resend/DB I/O) so a preview renders the exact wire copy.
export function buildTrialValueEmail(opts: TrialValueEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const trialEndDate = formatTrialEndDate(opts.trialEndIso);
  const subject = 'Getting a real read out of your ZeroGEX trial';
  const appUrl = getAppUrl();
  const dashboardUrl = `${appUrl}/dashboard`;
  const chartUrl = `${appUrl}/chart`;
  // Every step has to be in Basic: the only plan with a free trial is Basic
  // monthly, so most people reading this are on Basic, and a Pro-only page is a
  // locked door on day two. Step 3 used to send them to Trade Bias (Pro).
  const smartMoneyUrl = `${appUrl}/smart-money`;
  const gexUrl = `${appUrl}/education/gamma-exposure-explained`;
  const safeDashboardUrl = escapeHtml(dashboardUrl);
  const safeChartUrl = escapeHtml(chartUrl);
  const safeSmartMoneyUrl = escapeHtml(smartMoneyUrl);
  const safeGexUrl = escapeHtml(gexUrl);
  const safeUnsubUrl = escapeHtml(opts.unsubUrl);
  const linkStyle = 'color: #f5b400; font-weight: 600;';

  const text = [
    'Hello,',
    '',
    "You're a couple of days into your ZeroGEX trial, and I wanted to reach out while you've still got runway (your trial runs through " +
      `${trialEndDate}). Almost everyone who sticks around got one clear read early\u00a0- so here's the fastest path to it:`,
    '',
    "  1. Start on the Main Dashboard\u00a0- it's the page to open every morning: your at-a-glance read of the regime, the key levels, and where price sits inside them.",
    '  2. Pull up the Gamma Chart\u00a0- SPY/QQQ/SPX/NDX price with the Gamma Flip, Call/Put Walls, and Max Pain drawn right on it: the support/resistance map dealers actually defend. Use session rewind to replay how a level held.',
    "  3. Watch the flow on Smart Money\u00a0- the session's biggest options trades as they print, tagged buy or sell, and whether the money is leaning to calls or puts: the quickest way to see if the tape agrees with the levels.",
    '',
    `Open your dashboard: ${dashboardUrl}`,
    '',
    `Want the model behind it? The 5-minute read is Gamma Exposure Explained: ${gexUrl}`,
    '',
    'And if you want to know what the model does NOT claim\u00a0- what is measured, what is ' +
      'assumed, and where it is weakest\u00a0- that is Methodology & Validation: ' +
      `${methodologyUrl()}. Dealer positioning is modeled, not observed, and the levels ` +
      'are probabilistic context rather than mechanical triggers. I would rather you read ' +
      'that and push back than guess at what the numbers are promising.',
    '',
    "If anything's confusing, not what you expected, or just not clicking yet\u00a0- reply to this email and tell me. I read every message and I'll personally help you get a useful read before your trial is up.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    `Prefer fewer emails like this? Unsubscribe: ${opts.unsubUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>You're a couple of days into your ZeroGEX trial, and I wanted to reach out while you've still got runway (your trial runs through <strong>${escapeHtml(trialEndDate)}</strong>). Almost everyone who sticks around got one clear read early\u00a0- so here's the fastest path to it:</p>
      <ol style="padding-left: 20px; margin: 12px 0;">
        <li style="margin: 0 0 10px;">Start on the <a href="${safeDashboardUrl}" style="${linkStyle}">Main Dashboard</a>\u00a0- the page to open every morning: your at-a-glance read of the regime, the key levels, and where price sits inside them.</li>
        <li style="margin: 0 0 10px;">Pull up the <a href="${safeChartUrl}" style="${linkStyle}">Gamma Chart</a>\u00a0- SPY/QQQ/SPX/NDX price with the <strong>Gamma Flip</strong>, <strong>Call/Put Walls</strong>, and <strong>Max Pain</strong> drawn right on it: the support/resistance map dealers actually defend. Session rewind lets you replay how a level held.</li>
        <li style="margin: 0 0 10px;">Watch the flow on <a href="${safeSmartMoneyUrl}" style="${linkStyle}">Smart Money</a>\u00a0- the session's biggest options trades as they print, tagged buy or sell, and whether the money is leaning to calls or puts: the quickest way to see if the tape agrees with the levels.</li>
      </ol>
      <p style="margin: 24px 0;">
        <a href="${safeDashboardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open your dashboard</a>
      </p>
      <p style="font-size: 14px; color: #3a4650;">Want the model behind it? The 5-minute read is <a href="${safeGexUrl}" style="${linkStyle}">Gamma Exposure Explained</a>.</p>
      <p style="font-size: 14px; color: #3a4650;">And if you want to know what the model <em>doesn't</em> claim\u00a0- what's measured, what's assumed, and where it's weakest\u00a0- that's <a href="${escapeHtml(`${getAppUrl()}/methodology`)}" style="${linkStyle}">Methodology &amp; Validation</a>. Dealer positioning is modeled, not observed, and the levels are probabilistic context rather than mechanical triggers. I'd rather you read that and push back than guess at what the numbers are promising.</p>
      <p>If anything's confusing, not what you expected, or just not clicking yet\u00a0- reply to this email and tell me. I read every message and I'll personally help you get a useful read before your trial is up.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="margin-top: 24px; font-size: 12px; color: #888;">Prefer fewer emails like this? <a href="${safeUnsubUrl}" style="color: #888;">Unsubscribe</a>.</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the mid-trial value nudge. Thin wrapper over buildTrialValueEmail so the
// wire copy and any preview never drift.
export async function sendTrialValueEmail(to: string, opts: TrialValueEmailOptions) {
  const { subject, html, text } = buildTrialValueEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export type TrialComebackEmailOptions = TrialValueEmailOptions & {
  // The latest levels for the member's market (core/trialComeback.ts
  // comebackLevels). Required: without them this variant has nothing to say,
  // and the sender falls back to buildTrialValueEmail instead.
  levels: ComebackLevels;
  // The most recent graded forecast for that market, or null to leave the
  // "how the forecast did" line out.
  latestGrade: LatestGrade | null;
  // core/trackRecord.ts trackRecordOneLiner for that market, or null.
  trackRecordLine: string | null;
};

// Pure builder for the day-two email's DORMANT variant: the trialer who looked
// once on signup day and has not been back (core/trialEngagement.ts). The
// ordinary day-two email lists pages to open, which assumes they will open the
// app; this one brings the product to them. The latest levels for their market,
// what the flip means in one sentence, and how the last forecast was graded,
// all in the email itself. Same latch as the ordinary version, so a trial gets
// exactly one of the two. Every link is a public or Basic page.
export function buildTrialComebackEmail(opts: TrialComebackEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const { levels } = opts;
  const trialEndDate = formatTrialEndDate(opts.trialEndIso);
  const subject = `The latest ${levels.symbol} levels, in plain English`;
  const appUrl = getAppUrl();
  const signalsUrl = `${appUrl}/basic-signals`;
  const trackRecordUrl = `${appUrl}/track-record`;
  const forecastUrl = opts.latestGrade
    ? `${appUrl}/forecast/${encodeURIComponent(levels.symbol)}/${encodeURIComponent(opts.latestGrade.date)}`
    : null;
  const linkStyle = 'color: #f5b400; font-weight: 600;';
  const regime = regimeSentence(levels.aboveFlip);
  const priceVsFlip =
    levels.aboveFlip === null ? null : `Price was ${levels.aboveFlip ? 'above' : 'below'} the flip.`;
  const gradeLine = opts.latestGrade
    ? `On ${sessionDateLabel(opts.latestGrade.date)}, the ${levels.symbol} forecast range ${opts.latestGrade.held ? 'held' : 'was broken, and that miss is published too'}.`
    : null;

  const levelRows: Array<[string, string, string | null]> = [
    ['Price', levels.spot, null],
    ...(levels.flip ? ([['Gamma flip', levels.flip, 'where dealer hedging switches from calming moves to feeding them']] as Array<[string, string, string | null]>) : []),
    ['Call wall', levels.callWall, 'where dealer hedging tends to lean against a rally'],
    ['Put wall', levels.putWall, 'where it tends to lean against a drop'],
  ];

  const text = [
    'Hello,',
    '',
    "You started a ZeroGEX trial a couple of days ago and haven't been back since, so here's what you would have seen if you'd opened it.",
    '',
    `${levels.symbol}, as of ${levels.asOf}:`,
    ...levelRows.map(([label, value, note]) => `  ${`${label}:`.padEnd(12)}${value}${note ? `  (${note})` : ''}`),
    '',
    ...(priceVsFlip && regime ? [`${priceVsFlip} ${regime}`, ''] : []),
    ...(gradeLine ? [`${gradeLine} See the graded call: ${forecastUrl}`, ''] : []),
    ...(opts.trackRecordLine ? [`${opts.trackRecordLine} The full record: ${trackRecordUrl}`, ''] : []),
    `That's the whole idea: a live map of where dealer hedging tends to push back. Your trial runs through ${trialEndDate}. The quickest way in is the Signal Dashboard, which reads the same positioning as six plain signals, each explained in a sentence: ${signalsUrl}`,
    '',
    "If it still isn't clicking, reply and tell me what you trade. I'll point you at the one page that matters for it.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    `Prefer fewer emails like this? Unsubscribe: ${opts.unsubUrl}`,
  ].join('\n');

  const rowsHtml = levelRows
    .map(
      ([label, value, note]) => `
          <tr>
            <td style="padding: 6px 12px 6px 0; color: #3a4650; white-space: nowrap;">${escapeHtml(label)}</td>
            <td style="padding: 6px 12px 6px 0; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap;">${escapeHtml(value)}</td>
            <td style="padding: 6px 0; font-size: 13px; color: #666;">${note ? escapeHtml(note) : ''}</td>
          </tr>`,
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>You started a ZeroGEX trial a couple of days ago and haven't been back since, so here's what you would have seen if you'd opened it.</p>
      <p style="margin: 20px 0 6px; font-weight: 700;">${escapeHtml(levels.symbol)}, as of ${escapeHtml(levels.asOf)}</p>
      <table role="presentation" style="border-collapse: collapse; margin: 0 0 16px;">${rowsHtml}
      </table>
      ${priceVsFlip && regime ? `<p><strong>${escapeHtml(priceVsFlip)}</strong> ${escapeHtml(regime)}</p>` : ''}
      ${gradeLine && forecastUrl ? `<p>${escapeHtml(gradeLine)} <a href="${escapeHtml(forecastUrl)}" style="${linkStyle}">See the graded call</a>.</p>` : ''}
      ${opts.trackRecordLine ? `<p style="font-size: 14px; color: #3a4650;">${escapeHtml(opts.trackRecordLine)} <a href="${escapeHtml(trackRecordUrl)}" style="${linkStyle}">The full record</a>.</p>` : ''}
      <p>That's the whole idea: a live map of where dealer hedging tends to push back. Your trial runs through <strong>${escapeHtml(trialEndDate)}</strong>. The quickest way in is the Signal Dashboard, which reads the same positioning as six plain signals, each explained in a sentence.</p>
      <p style="margin: 24px 0;">
        <a href="${escapeHtml(signalsUrl)}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open the Signal Dashboard</a>
      </p>
      <p>If it still isn't clicking, reply and tell me what you trade. I'll point you at the one page that matters for it.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="margin-top: 24px; font-size: 12px; color: #888;">Prefer fewer emails like this? <a href="${escapeHtml(opts.unsubUrl)}" style="color: #888;">Unsubscribe</a>.</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the dormant variant. Thin wrapper over buildTrialComebackEmail so the
// wire copy and any preview never drift.
export async function sendTrialComebackEmail(to: string, opts: TrialComebackEmailOptions) {
  const { subject, html, text } = buildTrialComebackEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Final-call email to a founding-eligible user who has not yet converted,
// fired by scripts/send-founding-final-call.mts in the last ~36 hours before
// FOUNDING_LOCKIN_DEADLINE_ISO. One-shot per account (idempotency latch on
// users.founding_final_call_email_sent_at). Deliberately punchier and
// shorter than sendCheckoutRecoveryEmail — by the time this fires the user
// has already had the modal, a checkout-abandonment nudge, and weeks of
// in-product reminders, so this is the urgency closer, not a soft pitch.
export async function sendFoundingFinalCallEmail(
  to: string,
  opts: {
    deadlineLabel: string;
    foundingHref: string;
    // First-charge date for the deferred founding trial, e.g. "July 1, 2026".
    // Passed from FOUNDING_BILLING_START_LABEL so the "billed on" line tracks
    // the single source of truth instead of a date hardcoded in the copy.
    billingStartLabel: string;
    // Live founding prices (first-year intro rate, standard rate it's discounted
    // from, and the post-year-one lifetime percent), resolved from Stripe by the
    // caller (see core/offerPricing.ts). Null or absent → the offer copy keeps
    // its structure but drops the specific figures so it can never quote a stale
    // price.
    pricing?: {
      basicMonthlyIntro: string;
      proMonthlyIntro: string;
      basicMonthlyList: string;
      proMonthlyList: string;
      lifetimePercentOff: number | null;
    } | null;
  },
) {
  const subject = `Final reminder: ZeroGEX founding rate closes tomorrow, ${opts.deadlineLabel}`;
  const safeFoundingUrl = escapeHtml(opts.foundingHref);
  const safeDeadline = escapeHtml(opts.deadlineLabel);

  // Offer bullets. With live pricing we quote the exact first-year / standard
  // rates and lifetime discount straight from Stripe; without it (Stripe
  // unavailable) we keep the same structure but drop the specific figures so
  // the email can never advertise a stale price. The first-charge date always
  // comes from billingStartLabel, never a date hardcoded here.
  const pricing = opts.pricing ?? null;
  const basicOfferText = pricing
    ? `Basic: ${pricing.basicMonthlyIntro}/mo for the first year, normally ${pricing.basicMonthlyList}/mo`
    : 'Basic: a locked founding rate for the first year, well below standard pricing';
  const proOfferText = pricing
    ? `Pro: ${pricing.proMonthlyIntro}/mo for the first year, normally ${pricing.proMonthlyList}/mo`
    : 'Pro: a locked founding rate for the first year, well below standard pricing';
  const lifetimeOfferText =
    pricing?.lifetimePercentOff != null
      ? `After the first year, you keep ${pricing.lifetimePercentOff}% off standard pricing for as long as your subscription stays active`
      : 'After the first year, you keep a standing lifetime discount off standard pricing for as long as your subscription stays active';
  const billedLineText = `No charge today. Your card will not be billed until ${opts.billingStartLabel}.`;

  const basicOfferHtml = pricing
    ? `<strong>Basic:</strong> ${escapeHtml(pricing.basicMonthlyIntro)}/mo for the first year, normally ${escapeHtml(pricing.basicMonthlyList)}/mo`
    : `<strong>Basic:</strong> a locked founding rate for the first year, well below standard pricing`;
  const proOfferHtml = pricing
    ? `<strong>Pro:</strong> ${escapeHtml(pricing.proMonthlyIntro)}/mo for the first year, normally ${escapeHtml(pricing.proMonthlyList)}/mo`
    : `<strong>Pro:</strong> a locked founding rate for the first year, well below standard pricing`;
  const lifetimeOfferHtml =
    pricing?.lifetimePercentOff != null
      ? `After the first year, you keep <strong>${pricing.lifetimePercentOff}% off standard pricing</strong> for as long as your subscription stays active`
      : `After the first year, you keep a <strong>standing lifetime discount</strong> off standard pricing for as long as your subscription stays active`;
  const billedLineHtml = `<strong>No charge today.</strong> Your card will not be billed until ${escapeHtml(opts.billingStartLabel)}.`;

  const text = [
    'Hello,',
    '',
    `Just a final reminder that the ZeroGEX founding rate closes tomorrow, ${opts.deadlineLabel}.`,
    '',
    'I wanted to send one last note because you were part of the early ZeroGEX cohort, and I do not want anyone who intended to lock in the founding rate to miss the deadline.',
    '',
    "Here's the offer:",
    '',
    `  • ${basicOfferText}`,
    `  • ${proOfferText}`,
    `  • ${lifetimeOfferText}`,
    `  • ${billedLineText}`,
    '',
    `After ${opts.deadlineLabel}, founding access ends and future access will be at standard pricing.`,
    '',
    'If ZeroGEX has been useful to you, this is the best pricing I expect to offer, and it is my way of saying thank you to the people who were here early.',
    '',
    'You can lock it in here:',
    '',
    opts.foundingHref,
    '',
    "If ZeroGEX is not for you right now, no worries at all. You can ignore this email and you won't hear from me again about the founding offer.",
    '',
    'Thanks again for being part of the early ZeroGEX group. I genuinely appreciate the support, feedback, and encouragement many of you have shared.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.55;">
      <p>Hello,</p>
      <p>Just a final reminder that the ZeroGEX founding rate closes tomorrow, <strong>${safeDeadline}</strong>.</p>

      <p>I wanted to send one last note because you were part of the early ZeroGEX cohort, and I do not want anyone who intended to lock in the founding rate to miss the deadline.</p>

      <p style="margin: 20px 0 8px;">Here&rsquo;s the offer:</p>
      <ul style="padding-left: 22px; margin: 0 0 18px;">
        <li>${basicOfferHtml}</li>
        <li>${proOfferHtml}</li>
        <li>${lifetimeOfferHtml}</li>
        <li>${billedLineHtml}</li>
      </ul>

      <p>After <strong>${safeDeadline}</strong>, founding access ends and future access will be at standard pricing.</p>

      <p>If ZeroGEX has been useful to you, this is the best pricing I expect to offer, and it is my way of saying thank you to the people who were here early.</p>

      <p>You can lock it in here:</p>

      <p style="margin: 24px 0;">
        <a href="${safeFoundingUrl}" style="display: inline-block; padding: 14px 24px; background: #f5b400; color: #000; font-weight: 700; text-decoration: none; border-radius: 8px; font-size: 15px;">Lock in my founding rate</a>
      </p>

      <p>If ZeroGEX is not for you right now, no worries at all. You can ignore this email and you won&rsquo;t hear from me again about the founding offer.</p>

      <p>Thanks again for being part of the early ZeroGEX group. I genuinely appreciate the support, feedback, and encouragement many of you have shared.</p>

      <p style="margin-top: 22px;">Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// One-shot nudge sent ~24h after a user starts checkout but doesn't finish
// (no stripe_subscription_id stamped). foundingDeadlineLabel is set when the
// user is founding_eligible AND the lock-in deadline is still in the future
// — both branches link to /pricing so the user re-enters the existing
// checkout flow (which will reuse their cached stripe_customer_id rather
// than minting another orphan). Latched per-account by
// users.checkout_recovery_email_sent_at; deliberately never re-fires.
//
// It's a sales email, so it carries a marketing unsubscribe like the win-back:
// a footer opt-out link plus the one-click List-Unsubscribe header (RFC 8058).
// scripts/send-checkout-recovery.mts skips anyone already opted out
// (users.marketing_unsubscribed_at).
export async function sendCheckoutRecoveryEmail(
  to: string,
  opts: {
    foundingDeadlineLabel: string | null;
    // When the public limited-time promo is still open and the user isn't
    // already on the (richer) founding offer, the cron job passes this so the
    // nudge mentions the promo deadline rather than the generic copy. Founding
    // always wins precedence — eligible users get the founding-deadline
    // variant even if the promo is also live.
    promoDeadlineLabel?: string | null;
    // Live discounted monthly rates for the promo pitch, resolved from Stripe
    // by the caller (see core/offerPricing.ts) so the copy quotes the real
    // current rate, never a hardcoded number that can drift. Null or absent →
    // the promo copy drops the specific figures and just says the discounted
    // intro rate applies at checkout.
    promoPricing?: { basicMonthly: string; proMonthly: string } | null;
    // Signed per-user opt-out link (core/unsubToken.ts buildUnsubUrl).
    unsubUrl: string;
  },
) {
  const founding = opts.foundingDeadlineLabel;
  // Promo only surfaces when founding isn't already in play for this user;
  // the two offers are mutually exclusive at checkout (founding wins) so the
  // email should match what they'd actually get back to.
  const promo = !founding ? opts.promoDeadlineLabel ?? null : null;

  // Promo pitch: quote the live Basic/Pro monthly rates when the caller
  // resolved them from Stripe; otherwise stay specific-number-free so the copy
  // can never advertise a stale price. Leading space so it appends cleanly
  // after the "…closes {promo}." sentence.
  const promoPricing = opts.promoPricing ?? null;
  const promoRatesText = promoPricing
    ? ` Basic starts at ${promoPricing.basicMonthly}/mo and Pro at ${promoPricing.proMonthly}/mo on monthly billing.`
    : ' The discounted intro rate applies automatically at checkout on monthly plans.';
  const promoRatesHtml = promoPricing
    ? ` Basic starts at <strong>${escapeHtml(promoPricing.basicMonthly)}/mo</strong> and Pro at <strong>${escapeHtml(promoPricing.proMonthly)}/mo</strong> on monthly billing.`
    : ' The discounted intro rate applies automatically at checkout on monthly plans.';

  const subject = founding
    ? `Your ZeroGEX founding rate is still available - only until ${founding}`
    : promo
      ? `Your ZeroGEX limited-time offer is still open - only until ${promo}`
      : 'Pick up where you left off at ZeroGEX';

  const pricingUrl = `${getAppUrl()}/pricing`;
  const safePricingUrl = escapeHtml(pricingUrl);

  const bodyText = founding
    ? [
        'Hello,',
        '',
        `I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- but as a founding member you're still eligible for the locked-in founding rate, and that offer closes ${founding}.`,
        '',
        `If you'd like to pick it back up, the same plan is one click away here: ${pricingUrl}`,
        '',
        `After the deadline the founding rate is gone for good, so I wanted to give you a heads-up rather than let it lapse quietly. If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it.`,
        '',
        'Best,',
        'Michael',
        'Founder, ZeroGEX',
      ].join('\n')
    : promo
      ? [
          'Hello,',
          '',
          `I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- but our limited-time introductory pricing is still live and closes ${promo}.${promoRatesText}`,
          '',
          `If you'd like to pick it back up at the intro rate, the same plan is one click away here: ${pricingUrl}`,
          '',
          `Once the offer closes the standard rates come back, so I wanted to give you a heads-up rather than let it lapse quietly. If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it.`,
          '',
          'Best,',
          'Michael',
          'Founder, ZeroGEX',
        ].join('\n')
      : [
          'Hello,',
          '',
          "I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- sometimes a tab just gets closed.",
          '',
          `If you'd like to pick it back up, the same plan is one click away here: ${pricingUrl}`,
          '',
          `If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it. And if anything stopped you from finishing (a pricing question, a missing feature, a confusing step), feel free to reply to this email. I read every message.`,
          '',
          'Best,',
          'Michael',
          'Founder, ZeroGEX',
        ].join('\n');

  const text = [
    bodyText,
    '',
    '\u2014',
    "You're receiving this because you created a ZeroGEX account. Unsubscribe from emails like this:",
    opts.unsubUrl,
  ].join('\n');

  const ctaLabel = founding
    ? 'Lock in the founding rate'
    : promo
      ? 'Claim the intro rate'
      : 'Resume checkout';
  const intro = founding
    ? `I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- but as a founding member you're still eligible for the locked-in founding rate, and that offer closes <strong>${escapeHtml(founding)}</strong>.`
    : promo
      ? `I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- but our <strong>limited-time introductory pricing</strong> is still live and closes <strong>${escapeHtml(promo)}</strong>.${promoRatesHtml}`
      : `I noticed you started a ZeroGEX subscription recently but didn't finish. No pressure either way\u00a0- sometimes a tab just gets closed.`;
  const closer = founding
    ? `After the deadline the founding rate is gone for good, so I wanted to give you a heads-up rather than let it lapse quietly. If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it.`
    : promo
      ? `Once the offer closes the standard rates come back, so I wanted to give you a heads-up rather than let it lapse quietly. If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it.`
      : `If ZeroGEX isn't the right fit, just ignore this\u00a0- you won't hear from me again about it. And if anything stopped you from finishing, feel free to reply to this email. I read every message.`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${intro}</p>
      <p>If you'd like to pick it back up, the same plan is one click away:</p>
      <p style="margin: 24px 0;">
        <a href="${safePricingUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">${escapeHtml(ctaLabel)}</a>
      </p>
      <p>${closer}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="font-size: 12px; color: #999; margin-top: 28px; border-top: 1px solid #eee; padding-top: 14px; line-height: 1.5;">
        You're receiving this because you created a ZeroGEX account.
        <a href="${escapeHtml(opts.unsubUrl)}" style="color: #999; text-decoration: underline;">Unsubscribe from emails like this</a>.
      </p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // One-click unsubscribe (RFC 8058), as on the win-back.
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// opts.apiKeyEligible: as in sendPaidWelcomeEmail. A returning Basic member
// never held a key, so "your old key was revoked" would be news about nothing.
export async function sendWelcomeBackEmail(to: string, opts?: { apiKeyEligible?: boolean }) {
  const subject = 'Welcome back to ZeroGEX!';
  const includeApiKeys = opts?.apiKeyEligible !== false;
  const text = [
    'Hello,',
    '',
    'I just wanted to personally thank you for coming back to ZeroGEX\u00a0- it really does mean a lot to have you here again.',
    '',
    "ZeroGEX has kept growing since you were last subscribed, and returning users like you help me keep building. Your full access has been restored, so you can jump straight back into the data.",
    '',
    ...(includeApiKeys ? [...apiKeyTextLines(API_KEY_INTRO_RETURNING), ''] : []),
    "Please feel free to reach out to me directly if anything has changed about what you need, or if there's something we could improve. I read every message, and customer feedback is a huge part of how I'm shaping the product.",
    '',
    'Thanks again\u00a0- I really appreciate your support.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>I just wanted to personally thank you for coming back to ZeroGEX\u00a0- it really does mean a lot to have you here again.</p>
      <p>ZeroGEX has kept growing since you were last subscribed, and returning users like you help me keep building. Your full access has been restored, so you can jump straight back into the data.</p>
      ${includeApiKeys ? apiKeyHtmlBlock(API_KEY_INTRO_RETURNING) : ''}
      <p>Please feel free to reach out to me directly if anything has changed about what you need, or if there's something we could improve. I read every message, and customer feedback is a huge part of how I'm shaping the product.</p>
      <p>Thanks again\u00a0- I really appreciate your support.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Sent on the first failed renewal attempt for an invoice (gated by
// invoice.attempt_count === 1 in the webhook so it does not re-fire on each
// Stripe Smart Retry). Names the exact card that failed, states that access has
// dropped to the free Public tier until payment clears, and gives Stripe's next
// automatic-retry date — all resolved by the caller (the webhook) and passed in,
// so this presenter stays free of Stripe/DB I/O. Each enrichment is best-effort:
// the card phrase, amount, and retry date each degrade to neutral wording when
// the caller can't resolve them, so the email always sends. Points the customer
// at the billing portal — logging in is the access path, since the portal
// session is created server-side against their authenticated account.
export type CardExpiringEmailOptions = {
  // Display-ready brand ("Visa"), already normalized by the caller; null for a
  // wallet/unmapped method → neutral phrasing.
  cardBrand?: string | null;
  // Last four of the card on file, e.g. "4242".
  cardLast4: string;
  // "MM/YYYY" the card expires, e.g. "09/2026".
  expiryLabel: string;
};

// PROACTIVE card-expiry nudge — emailed by scripts/send-card-expiry-reminders.mts
// to an ACTIVE subscriber whose card on file expires within ~45 days, so they can
// update it BEFORE a renewal is declined into past_due. Friendly and low-urgency
// (nothing has failed yet), but names the exact card + expiry and drives a
// one-click card update. No FOH footer (transactional, like the dunning family).
// Split into a pure builder so a preview renders the exact wire copy.
export function buildCardExpiringEmail(opts: CardExpiringEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);
  const subject = 'Heads-up: your card on file expires soon';

  const cardPhrase = opts.cardBrand
    ? `your ${opts.cardBrand} card ending in ${opts.cardLast4}`
    : `the card ending in ${opts.cardLast4}`;
  const cardPhraseHtml = opts.cardBrand
    ? `your ${escapeHtml(opts.cardBrand)} card ending in <strong>${escapeHtml(opts.cardLast4)}</strong>`
    : `the card ending in <strong>${escapeHtml(opts.cardLast4)}</strong>`;

  const lead = `Just a friendly heads-up: ${cardPhrase}\u00a0- the one on file for your ZeroGEX subscription\u00a0- expires ${opts.expiryLabel}. Once it lapses, your next renewal could be declined and your access would pause until you update it.`;
  const leadHtml = `Just a friendly heads-up: ${cardPhraseHtml}\u00a0- the one on file for your ZeroGEX subscription\u00a0- expires <strong>${escapeHtml(opts.expiryLabel)}</strong>. Once it lapses, your next renewal could be declined and your access would pause until you update it.`;
  const fix =
    'Updating it takes about a minute from your account page and keeps everything running without a hitch\u00a0- nothing else changes.';

  const text = [
    'Hello,',
    '',
    lead,
    '',
    fix,
    '',
    accountUrl,
    '',
    "If you've already updated your card (or your bank has issued a replacement Stripe can pick up automatically), you can ignore this. Any questions, just reply\u00a0- I'm happy to help.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${leadHtml}</p>
      <p>${escapeHtml(fix)}</p>
      <p style="margin: 24px 0;">
        <a href="${safeAccountUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Update your card</a>
      </p>
      <p>If you've already updated your card (or your bank has issued a replacement Stripe can pick up automatically), you can ignore this. Any questions, just reply\u00a0- I'm happy to help.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Thin sender over buildCardExpiringEmail so preview and production never drift.
export async function sendCardExpiringEmail(to: string, opts: CardExpiringEmailOptions) {
  const { subject, html, text } = buildCardExpiringEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

/**
 * The three dunning emails share one problem and one fix: what they say about
 * WHY the charge failed, and what they tell the member to do about it. See
 * core/declineEmailCopy.ts. The first wording told 60 first payments to update
 * a card that worked; the second told everybody there was nothing to do.
 *
 * Every link in them stays on our domain. There is deliberately no field for
 * Stripe's hosted invoice URL: a tokenized invoice.stripe.com payment link in
 * a "payment failed" email looks like phishing to spam filters. The pay button
 * is our signed /pay link instead (core/payLink.ts), which redirects to that
 * same Stripe page at click time.
 */
type DeclineEmailExtras = {
  /** What core/declineReason.ts made of the issuer's answer. Null when unknown. */
  declineCategory?: DeclineCategory | null;
  /**
   * buildPayUrl() for the failed invoice. Anything that is not a /pay link on
   * our own domain is ignored (onSitePayUrl), and without one the button falls
   * back to the account page, whose billing portal lists the same invoice.
   */
  payUrl?: string | null;
};

// The card that failed, worded the same in every dunning email so a member who
// gets more than one reads one voice. Brand is display-ready or null
// (formatCardBrand in core/stripeCard.ts); null overall when the caller could
// not resolve a card, and the copy then names none.
function failedCardPhrase(
  brand: string | null | undefined,
  last4: string | null | undefined,
): string | null {
  if (!last4) return null;
  return brand ? `your ${brand} card ending in ${last4}` : `the card ending in ${last4}`;
}

// Where the button goes. Paying the invoice is one click through our signed
// /pay link, and every decline reason takes it, a dead card included: a card
// updated in the billing portal never replaces the one pinned on the
// subscription, so it does not collect (core/declineEmailCopy.ts, THIRD FIX).
// When no signed link could be built, the button goes to the account page
// instead, with a line saying where to go from there.
function declineButton(
  copy: DeclineEmailCopy,
  payUrl: string | null | undefined,
): { href: string; note: string | null } {
  const payHref = copy.preferInvoice ? onSitePayUrl(getAppUrl(), payUrl) : null;
  if (payHref) return { href: payHref, note: null };
  return {
    href: `${getAppUrl()}/account`,
    note: copy.preferInvoice
      ? 'The button opens your account page, where the open invoice is listed in the billing portal.'
      : 'The button opens your account page, where you can update the card in the billing portal.',
  };
}

const DUNNING_QUESTIONS_LINE = 'If you have any questions, just reply to this email.';

function dunningButtonHtml(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">${escapeHtml(label)}</a>`;
}

type FirstDeclineEmailOptions = {
  amountFormatted?: string | null;
  // The card Stripe just tried and failed to charge, so the nudge can name it.
  // Resolved from Stripe by the caller; brand is display-ready (or null for an
  // unmapped brand → "the card ending in …"), last4 like "6284".
  cardBrand?: string | null;
  cardLast4?: string | null;
  // Stripe's next automatic retry (invoice.next_payment_attempt), ISO. Null when
  // Stripe has exhausted its automatic retries (this was the final attempt),
  // which the email then says; omit it when it is not known.
  nextAttemptIso?: string | null;
  // When an ACTIVE payment-recovery grace window is open for this account (see
  // BILLING_PAYMENT_GRACE_DAYS / core/paymentGrace.ts), the ISO instant it runs
  // through, so the email can name the date access ends. Null/omitted when no
  // window is open, its state isn't known yet, or grace is disabled.
  graceUntilIso?: string | null;
} & DeclineEmailExtras;

/**
 * The first dunning email, in either framing. They differ in the subject and
 * the opening sentence only: after that, a trialer and a paying member whose
 * charge failed need the same instruction, the same button and the same date.
 *
 * The first lines are the ones that matter. An inbox shows the subject and the
 * start of the body, so the body opens with what happened and what to do, and
 * the button follows at once. Reassurance comes after the instruction, never
 * instead of it.
 */
function buildFirstDeclineEmail(
  opts: FirstDeclineEmailOptions | undefined,
  trialConversion: boolean,
): { subject: string; html: string; text: string } {
  const copy = buildDeclineEmailCopy({
    category: opts?.declineCategory ?? null,
    nextAttemptLabel: opts?.nextAttemptIso ? formatTrialEndDate(opts.nextAttemptIso) : null,
    retriesExhausted: opts?.nextAttemptIso === null,
    trialConversion,
  });
  const card = failedCardPhrase(opts?.cardBrand, opts?.cardLast4);
  const payment = `${opts?.amountFormatted ? ` of ${opts.amountFormatted}` : ''}${card ? ` on ${card}` : ''}`;
  // A trialer never paid before, so this was the FIRST charge, not a renewal of
  // something they already pay for.
  const opener = trialConversion
    ? `Your free trial has ended, and the first payment${payment} didn't go through.`
    : `Your ZeroGEX payment${payment} didn't go through.`;
  const headline = [opener, copy.reason, copy.remedy].filter(Boolean).join(' ');

  // The date access ends, as a plain date. With no confirmed grace window the
  // wording stays tense-neutral, so it is true whether the past_due sync has
  // already dropped the account or has not landed yet (it races this webhook).
  const accessSentence = opts?.graceUntilIso
    ? `Your access stays on until ${formatTrialEndDate(opts.graceUntilIso)}. If the payment isn't made by then, your account moves to the free Public tier.`
    : 'Without this payment your account moves to the free Public tier, and full access switches back on automatically the moment it goes through.';

  const button = declineButton(copy, opts?.payUrl);

  const text = [
    'Hello,',
    '',
    headline,
    '',
    `${copy.ctaLabel}:`,
    button.href,
    ...(button.note ? ['', button.note] : []),
    '',
    accessSentence,
    ...(copy.followUp ? ['', copy.followUp] : []),
    '',
    DUNNING_QUESTIONS_LINE,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(headline)}</p>
      <p style="margin: 24px 0;">
        ${dunningButtonHtml(button.href, copy.ctaLabel)}
      </p>
      ${button.note ? `<p>${escapeHtml(button.note)}</p>` : ''}
      <p>${escapeHtml(accessSentence)}</p>
      ${copy.followUp ? `<p>${escapeHtml(copy.followUp)}</p>` : ''}
      <p>${escapeHtml(DUNNING_QUESTIONS_LINE)}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject: copy.subject, html, text };
}

export type PaymentFailedEmailOptions = FirstDeclineEmailOptions;

/** Split from its sender so the copy can be rendered and reviewed without emailing anybody. */
export function buildPaymentFailedEmail(opts?: PaymentFailedEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  return buildFirstDeclineEmail(opts, false);
}

export async function sendPaymentFailedEmail(to: string, opts?: PaymentFailedEmailOptions) {
  const { subject, html, text } = buildPaymentFailedEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Dunning for a TRIAL-CONVERSION failure: the first charge, when a free trial
// ends, was declined. A trialer never actually "subscribed", so renewal framing
// ("your ZeroGEX payment") reads wrong to them and can even suggest a charge
// they didn't authorize; this names the trial and the first payment instead.
// Same enrichments and the same instruction as its renewal sibling. No FOH
// footer: urgent/transactional. The webhook chooses between the two via
// core/trialDunning isTrialConversionFailure.
export type TrialConversionFailedEmailOptions = FirstDeclineEmailOptions;

/**
 * Split from its sender so the copy can be rendered and reviewed without
 * emailing anybody — the same shape buildTrialReminderEmail and
 * buildOpenInvoiceRecoveryEmail already use. Customer-facing wording that
 * cannot be read before it ships is wording nobody checks.
 */
export function buildTrialConversionFailedEmail(opts?: TrialConversionFailedEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  return buildFirstDeclineEmail(opts, true);
}

export async function sendTrialConversionFailedEmail(to: string, opts?: TrialConversionFailedEmailOptions) {
  const { subject, html, text } = buildTrialConversionFailedEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// The SECOND dunning touch: the payment-recovery grace window is about to close
// and the card still hasn't cleared. Until this existed the dunning flow was a
// single email — the webhook nudges once on `invoice.attempt_count === 1` and
// says nothing on Stripe's later retries, and nothing at all fires when the
// window runs out, so a member got one email on day 0 and quietly lost access on
// day 3. This is the email that makes the deadline actionable while it still is.
//
// It leads with the date access ends, repeats the bank's reason (plenty of
// members never opened the first email) and gives the same instruction and
// button as the first one. It also says the downgrade is non-destructive: the
// member's real fear at this point is losing their account, and the honest
// answer (settings and history stay; access returns automatically on the next
// successful charge) is short enough to follow the instruction rather than
// replace it. No FOH footer: urgent/transactional, like both of its siblings.
export type GraceExpiryWarningEmailOptions = {
  // Which failure opened the window (users.payment_grace_reason). A trialer
  // never completed a payment, so renewal-framed copy ("your last payment")
  // describes a charge they never made; a renewal member conversely shouldn't be
  // told their "trial" ended. Same trial/renewal split the first nudge makes via
  // core/trialDunning — the two emails must never disagree about which the
  // member is.
  reason: 'trial' | 'renewal';
  // ISO instant the grace window closes (graceWindowEndIso). Required: naming
  // this date is the email's entire purpose, so there is no neutral fallback
  // branch the way there is on the first nudge.
  graceUntilIso: string;
  // Display-ready card brand ("Visa"), already normalized by formatCardBrand.
  // Null for an unmapped brand → "the card ending in …".
  cardBrand?: string | null;
  // Last four of the failing card. Null when no card is resolvable.
  cardLast4?: string | null;
  // ISO instant of Stripe's next automatic retry, or null when the retry
  // schedule is exhausted, which the copy then says in so many words. Omit it
  // when Stripe could not be asked: the sweeper runs without a Stripe key too,
  // and "no retries left" must never be said on a guess.
  nextAttemptIso?: string | null;
} & DeclineEmailExtras;

// Pure builder: subject + text + HTML from already-resolved inputs, no
// Resend/Stripe/DB I/O. Split from the sender on the same rationale as
// buildTrialConvertedEmail — the sweeper's --preview-to renders the exact wire
// copy, and the reason/card/retry branch matrix is unit-testable
// (tests/graceExpiryWarning.test.ts).
export function buildGraceExpiryWarningEmail(opts: GraceExpiryWarningEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const deadlineLabel = formatTrialEndDate(opts.graceUntilIso);

  const subject =
    opts.reason === 'trial'
      ? `Your ZeroGEX access ends ${deadlineLabel} - the first charge didn't go through`
      : `Your ZeroGEX access ends ${deadlineLabel} - your last payment didn't go through`;

  const copy = buildDeclineEmailCopy({
    category: opts.declineCategory ?? null,
    nextAttemptLabel: opts.nextAttemptIso ? formatTrialEndDate(opts.nextAttemptIso) : null,
    retriesExhausted: opts.nextAttemptIso === null,
    trialConversion: opts.reason === 'trial',
  });

  const card = failedCardPhrase(opts.cardBrand, opts.cardLast4);
  const cardClause = card ? ` on ${card}` : '';
  const opener =
    opts.reason === 'trial'
      ? `Your free trial has ended, and the first payment${cardClause} still hasn't gone through.`
      : `Your most recent ZeroGEX payment${cardClause} still hasn't gone through.`;
  const headline = [opener, copy.reason, `Your access ends on ${deadlineLabel} unless it's paid.`]
    .filter(Boolean)
    .join(' ');

  const button = declineButton(copy, opts.payUrl);

  const consequenceSentence = `If it isn't paid by then, your account moves to the free Public tier. Nothing is deleted - your settings and history stay as they are, and full access switches back on automatically the moment a payment goes through.`;

  const text = [
    'Hello,',
    '',
    headline,
    '',
    copy.remedy,
    '',
    `${copy.ctaLabel}:`,
    button.href,
    ...(button.note ? ['', button.note] : []),
    '',
    consequenceSentence,
    ...(copy.followUp ? ['', copy.followUp] : []),
    '',
    DUNNING_QUESTIONS_LINE,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(headline)}</p>
      <p>${escapeHtml(copy.remedy)}</p>
      <p style="margin: 24px 0;">
        ${dunningButtonHtml(button.href, copy.ctaLabel)}
      </p>
      ${button.note ? `<p>${escapeHtml(button.note)}</p>` : ''}
      <p>${escapeHtml(consequenceSentence)}</p>
      ${copy.followUp ? `<p>${escapeHtml(copy.followUp)}</p>` : ''}
      <p>${escapeHtml(DUNNING_QUESTIONS_LINE)}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the grace-expiry warning. Thin wrapper over buildGraceExpiryWarningEmail
// so the wire copy and any preview never drift.
export async function sendGraceExpiryWarningEmail(
  to: string,
  opts: GraceExpiryWarningEmailOptions,
) {
  const { subject, html, text } = buildGraceExpiryWarningEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// The success bookend to sendTrialConversionFailedEmail: the trial ended and
// the FIRST real charge cleared. Until this existed the lifecycle was
// asymmetric — a failed conversion got an email, a successful one got silence,
// so the single moment a member actually starts paying was the one moment we
// said nothing. That silence is what turns an expected charge into a "what is
// this?" charge, which is a refund request or a dispute rather than a renewal.
//
// Deliberately a short CONFIRMATION, not a second onboarding email: the
// start-here guidance already went out with the trial welcome on day 0 and the
// billing mechanics with the 48h reminder, so repeating either here would read
// as a pitch attached to a charge. It states what was taken, on which card,
// when the next one lands, and where to manage it — then gets out of the way.
// Carries the FOH footer like the other positive subscriber touchpoints.
export type TrialConvertedEmailOptions = {
  // Formatted amount actually collected, e.g. "$29.00", or null when the
  // invoice didn't expose a usable amount/currency (the copy then stays
  // amount-neutral rather than guessing).
  amountFormatted?: string | null;
  // Display-ready card brand ("Visa"), already normalized by formatCardBrand.
  // Null for wallet/Link/unmapped methods → neutral "payment method on file".
  cardBrand?: string | null;
  // Last four of the card charged. Null when no card is resolvable.
  cardLast4?: string | null;
  // ISO instant of the next renewal charge (the conversion invoice's period
  // end). Omitted from the copy when null rather than hedged.
  nextChargeIso?: string | null;
  // What paid the conversion invoice when it took no money (invoiceCoveredBy in
  // core/subscriptionPayments.ts). The copy then confirms the membership
  // WITHOUT claiming a payment was taken, which would be a false statement on
  // the one email whose whole job is being accurate about money, and names
  // what covered the bill:
  //   - 'credit': account credit paid it (a referral reward, or a gifted month).
  //   - 'discount': a discount took it to $0 (the refer-a-friend first month free
  //     stacked onto the trial, or a 100%-off promotion code). No credit was
  //     used, so the email must not say one was. Nothing has been paid yet
  //     either, and the next bill may be $0 too (a code 100% off for several
  //     months), so instead of a next-charge date it says when the plan renews
  //     and that another email comes before the first payment (the free-period
  //     reminder, or the renewal reminder on a quarterly or annual plan), as the
  //     trial reminder told them.
  // Null or omitted: money was taken.
  coveredBy?: 'discount' | 'credit' | null;
  // True when the member had ALREADY canceled by the time this conversion
  // charge settled — they clicked cancel inside the window between trial end
  // and Stripe finalizing the draft cycle invoice (~1h), so the charge still
  // landed on them. Read live off the Stripe subscription at send time, never
  // off the local mirror, which races customer.subscription.updated.
  //
  // The charge itself is correct and stands. The copy, however, cannot be a
  // welcome: congratulating a member on becoming a "full member" — and telling
  // them the plan "renews automatically from there until you cancel" — thirty
  // minutes after we emailed them a cancellation acknowledgment is both
  // tone-deaf and, on the renewal claim, flatly false. It reads as a surprise
  // recurring charge, which is how a reply-to-support becomes a chargeback.
  alreadyCanceled?: boolean;
};

// Pure builder for the trial-conversion confirmation: subject + text + HTML from
// already-resolved inputs, no Resend/Stripe/DB I/O. Split from the sender on the
// same rationale as buildTrialReminderEmail — a preview can render the exact wire
// copy, and the branch matrix is unit-testable (tests/trialConverted.test.ts).
export function buildTrialConvertedEmail(opts?: TrialConvertedEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  // A canceled member is getting a RECEIPT for a final charge, not a welcome.
  const alreadyCanceled = opts?.alreadyCanceled === true;

  const subject = alreadyCanceled
    ? 'Your ZeroGEX trial ended - your receipt, and your cancellation'
    : 'Your ZeroGEX trial just became a full membership';

  const accountUrl = `${getAppUrl()}/account`;
  const safeAccountUrl = escapeHtml(accountUrl);
  const dashboardUrl = `${getAppUrl()}/dashboard`;
  const safeDashboardUrl = escapeHtml(dashboardUrl);

  // Same card phrasing as the failure email so the two bookends name a card
  // identically — a member who sees both reads one consistent voice.
  const cardPhrase = opts?.cardLast4
    ? opts.cardBrand
      ? `your ${opts.cardBrand} card ending in ${opts.cardLast4}`
      : `the card ending in ${opts.cardLast4}`
    : null;

  const amount = opts?.amountFormatted ?? null;
  const chargeClause = amount
    ? cardPhrase
      ? `the first payment went through\u00a0- ${amount} on ${cardPhrase}`
      : `the first payment went through\u00a0- ${amount} on your payment method on file`
    : cardPhrase
      ? `the first payment went through on ${cardPhrase}`
      : 'the first payment went through';

  // A bill that took no money names what covered it (see `coveredBy`).
  const coveredBy = opts?.coveredBy ?? null;
  const coveredByPhrase = coveredBy === 'discount' ? 'your discount' : 'a credit on your account';
  const openerSentence = coveredBy
    ? alreadyCanceled
      ? `Your free trial ran to the end of its term, and ${coveredByPhrase} covered this final period in full\u00a0- so there was nothing to pay.`
      : `Your free trial just wrapped up and your membership rolled straight on\u00a0- ${coveredByPhrase} covered this first period in full, so there was nothing to pay.`
    : alreadyCanceled
      ? `Your free trial ran to the end of its term, so ${chargeClause}.`
      : `Your free trial just wrapped up and ${chargeClause}. You're now a full ZeroGEX member.`;

  const accessSentence = alreadyCanceled
    ? 'I can see you canceled just after that, and your cancellation is confirmed\u00a0- this is the last time you will be billed.'
    : "Nothing changes on your end and there's nothing to do\u00a0- your full access simply carries on uninterrupted.";

  // Same input (the conversion invoice's period end), opposite meaning: for a
  // continuing member it is the next charge date, for a canceled one it is the
  // day access ends. The "nothing renews" half is stated even when the date is
  // missing — it is the correction that matters most to someone who just
  // watched a charge land after they canceled.
  //
  // After a discount covered the bill, the period end is when the plan renews,
  // not necessarily when money is next taken: a code 100% off for several
  // months makes that bill $0 too. So it is not called a charge, and the email
  // says another one comes before the first payment, as the trial reminder did.
  const nextChargeSentence = alreadyCanceled
    ? opts?.nextChargeIso
      ? `Your access stays on until ${formatTrialEndDate(opts.nextChargeIso)}, and the subscription ends there. There is no next charge and nothing renews.`
      : 'Your access stays on until the end of this billing period, and the subscription ends there. There is no next charge and nothing renews.'
    : coveredBy === 'discount'
      ? opts?.nextChargeIso
        ? `Your plan renews on ${formatTrialEndDate(opts.nextChargeIso)}, and keeps renewing automatically until you cancel. I'll email you again before your first payment.`
        : "Your plan renews automatically until you cancel. I'll email you again before your first payment."
      : opts?.nextChargeIso
        ? `Your next charge is on ${formatTrialEndDate(opts.nextChargeIso)}, and it renews automatically from there until you cancel.`
        : null;

  const manageSentenceText = alreadyCanceled
    ? `Your invoices and receipts stay on your account page for as long as you need them: ${accountUrl}`
    : `Your invoices, your card, and the cancel button all live on your account page\u00a0- you're free to change or cancel any of it at any time: ${accountUrl}`;

  const thanksSentence = alreadyCanceled
    ? 'Thank you for giving ZeroGEX a run. If you ever want to pick it back up, your account and your API keys will be here waiting.'
    : "Thank you for backing ZeroGEX this early. Paid members are what make it possible for me to keep improving the platform, and I don't take that lightly.";

  // The reply invitation is the whole dispute-deflection budget of this email.
  // For someone who just watched a charge land after canceling it is the most
  // important line in it, so it asks directly rather than hedging. After a
  // discount covered the bill there was no charge, so it does not mention one.
  const questionsSentence = alreadyCanceled
    ? coveredBy === 'discount'
      ? 'If anything here is not what you expected, just reply to this email\u00a0- I read every one, and I would much rather sort it out with you directly.'
      : 'If this charge is not what you expected, just reply to this email\u00a0- I read every one, and I would much rather sort it out with you directly.'
    : coveredBy === 'discount'
      ? "If anything here looks off, or you have a question about your plan, just reply to this email\u00a0- I read every one and I'm happy to sort it out."
      : "If anything about this charge looks off, or you have a question about your plan, just reply to this email\u00a0- I read every one and I'm happy to sort it out.";

  const text = [
    'Hello,',
    '',
    `${openerSentence} ${accessSentence}`,
    '',
    ...(nextChargeSentence ? [nextChargeSentence, ''] : []),
    manageSentenceText,
    '',
    `Jump back into the live dashboard: ${dashboardUrl}`,
    '',
    thanksSentence,
    '',
    questionsSentence,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(openerSentence)} ${escapeHtml(accessSentence)}</p>
      ${nextChargeSentence ? `<p>${escapeHtml(nextChargeSentence)}</p>` : ''}
      ${alreadyCanceled
        ? `<p>Your invoices and receipts stay on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a> for as long as you need them.</p>`
        : `<p>Your invoices, your card, and the cancel button all live on your <a href="${safeAccountUrl}" style="color: #f5b400; font-weight: 600;">account page</a>\u00a0- you're free to change or cancel any of it at any time.</p>`}
      <p style="margin: 24px 0;">
        <a href="${safeDashboardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open the live dashboard</a>
      </p>
      <p>${escapeHtml(thanksSentence)}</p>
      <p>${escapeHtml(questionsSentence)}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  return { subject, html, text };
}

// Sends the trial-conversion confirmation. Thin wrapper over
// buildTrialConvertedEmail so the wire copy and any preview never drift.
export async function sendTrialConvertedEmail(to: string, opts?: TrialConvertedEmailOptions) {
  const { subject, html, text } = buildTrialConvertedEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Sent on the past_due → active recovery — the bookend to
// sendPaymentFailedEmail. Fires when a failed renewal is finally resolved
// (Stripe's Smart Retry succeeds on a later attempt, or the member updates
// their card), which re-promotes the account out of the dunning downgrade.
// This is reassurance, not urgency, so unlike the payment-failed nudge it
// carries the FOH footer like the other positive subscriber touchpoints.
// Latched in the webhook (payment_recovery_pending) so it only fires after a
// real failure, never on an ordinary renewal.
export type OpenInvoiceRecoveryEmailOptions = {
  /** Formatted amount still owed on the invoice, e.g. "$29.00". */
  amountFormatted: string;
  /**
   * buildPayUrl() for the invoice — the thing that makes this email useful. Our
   * own signed link, which redirects to Stripe's payment page at click time;
   * never the Stripe URL itself (see core/payLink.ts).
   */
  payUrl: string;
  /** "Pro monthly", when the plan is resolvable. Null keeps the copy generic. */
  planLabel: string | null;
  /** How long ago the invoice was raised, e.g. "in July". Null omits it. */
  raisedLabel: string | null;
  /**
   * What the bank said, from the decline ledger (categoryFromStoredDeclines in
   * core/declineReason.ts). Null when it is not known, which gets both
   * instructions and no stated reason.
   */
  declineCategory?: DeclineCategory | null;
};

/**
 * Pure builder for the open-invoice recovery nudge: a member whose subscription
 * lapsed because a payment never completed, whose invoice Stripe has STOPPED
 * retrying but has not voided — so it is still sitting there, payable, on a
 * hosted page that stays live indefinitely.
 *
 * It says what the dunning emails say, for the same reason: the version before
 * this opened with "I'm not writing to chase you" and closed with "you don't
 * need to do anything at all", which is an email nobody acts on. So it opens
 * with what happened and the instruction the bank's reason calls for
 * (core/declineEmailCopy.ts, in its `lapsed` form: no card is left on file to
 * fix, so every button pays the invoice), then the button.
 *
 * What it still never does: guess a reason it does not have, invent a deadline
 * (the invoice has been sitting there for weeks), or imply a debt. The
 * subscription has ended and nothing more will be charged, so it says so, and
 * that somebody who does not want the product back need do nothing at all.
 */
export function buildOpenInvoiceRecoveryEmail(opts: OpenInvoiceRecoveryEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const plan = opts.planLabel ? `your ${opts.planLabel} subscription` : 'your subscription';
  const raised = opts.raisedLabel ? ` ${opts.raisedLabel}` : '';
  // No fallback, unlike the dunning emails: a lapsed member's account page never
  // mentions the invoice, so an email without a working pay link is not worth
  // sending. Refuse loudly instead of linking Stripe or a dead end.
  const payUrl = onSitePayUrl(getAppUrl(), opts.payUrl);
  if (!payUrl) {
    throw new Error('Open-invoice recovery email needs a /pay link on our own domain (buildPayUrl).');
  }

  const copy = buildDeclineEmailCopy({
    category: opts.declineCategory ?? null,
    nextAttemptLabel: null,
    retriesExhausted: false,
    trialConversion: false,
    lapsed: true,
  });
  const opener = `The ${opts.amountFormatted} payment for ${plan} didn't go through${raised}, so your ZeroGEX access ended.`;
  const headline = [opener, copy.reason, copy.remedy].filter(Boolean).join(' ');
  const restoreSentence = 'Your access comes back as soon as the payment goes through.';
  const leaveSentence =
    "If you'd rather not come back, there's nothing you need to do: nothing more will be charged, and this is the only email you'll get about it.";

  const text = [
    'Hello,',
    '',
    headline,
    '',
    `${copy.ctaLabel}:`,
    payUrl,
    '',
    restoreSentence,
    '',
    leaveSentence,
    '',
    DUNNING_QUESTIONS_LINE,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(headline)}</p>
      <p style="margin: 24px 0;">
        ${dunningButtonHtml(payUrl, copy.ctaLabel)}
      </p>
      <p>${escapeHtml(restoreSentence)}</p>
      <p>${escapeHtml(leaveSentence)}</p>
      <p>${escapeHtml(DUNNING_QUESTIONS_LINE)}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject: copy.subject, html, text };
}

export async function sendOpenInvoiceRecoveryEmail(to: string, opts: OpenInvoiceRecoveryEmailOptions) {
  const { subject, html, text } = buildOpenInvoiceRecoveryEmail(opts);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export async function sendPaymentRecoveredEmail(to: string) {
  const subject = "You're all set - your ZeroGEX payment went through";
  const dashboardUrl = `${getAppUrl()}/dashboard`;
  const safeDashboardUrl = escapeHtml(dashboardUrl);

  const text = [
    'Hello,',
    '',
    "Good news\u00a0- the subscription payment we had trouble with earlier just went through, so your ZeroGEX account is fully active again. There's nothing more you need to do.",
    '',
    "If your access was interrupted while the charge sorted itself out, it's all restored now, and you can jump straight back into the data:",
    dashboardUrl,
    '',
    "Sorry for the small bump. If you have any questions about the charge, just reply to this email\u00a0- I'm happy to help.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...renderFohFooterTextLines(),
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>Good news\u00a0- the subscription payment we had trouble with earlier just went through, so your ZeroGEX account is fully active again. There's nothing more you need to do.</p>
      <p>If your access was interrupted while the charge sorted itself out, it's all restored now, and you can jump straight back into the data.</p>
      <p style="margin: 24px 0;">
        <a href="${safeDashboardUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Open the live dashboard</a>
      </p>
      <p>Sorry for the small bump. If you have any questions about the charge, just reply to this email\u00a0- I'm happy to help.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${renderFohFooterHtml()}
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Sent when a customer clicks Cancel and Stripe flips cancel_at_period_end
// from false → true. They still have full access until periodEndIso — this
// is the retention window, not a farewell. The exception is a member whose
// payment had already failed: their cancel ends the plan on the spot, the
// in-app cancel flow sends this itself, and paymentFailed below decides the copy.
//
// The 25% save is offered exactly once, by the one-click /save button, and
// there is no second route. The email used to carry a manual one as well
// ("reply 'discount' and I'll set it up"), which read as a different deal on
// different terms and, worse, invited a member who had already clicked the
// button to ask again — at which point the shared one-shot latch in
// core/retentionOffer refuses them and the reply goes unanswered.
//
// So a null saveUrl now means NO discount offer, not a manual one. That only
// happens when ZEROGEX_END_USER_TOKEN_SECRET is unset, which is a broken
// deployment rather than a mode worth writing copy for: the same missing secret
// already disables the trial-conversion offer and every unsubscribe link. Fix
// the secret, not the email. The cancellation survey still goes out either way,
// so the reply that actually matters is never the one being dropped here.
export type CancellationEmailOptions = {
  // End of the period the member keeps access through (ISO), or null when the
  // subscription did not expose one.
  periodEndIso: string | null;
  // One-click 25%-off save link, or null when the token secret is unset.
  saveUrl?: string | null;
  // True when a trial-conversion charge for this period is already in flight —
  // the member canceled after their trial expired but before Stripe finalized
  // the draft cycle invoice, so a charge lands on them within the hour.
  // See core/trialDunning.hasConversionChargeInFlight.
  //
  // Without this the email tells them "nothing changes yet on your end" and
  // then bills them thirty minutes later. That sentence is the single most
  // expensive false statement we make: it is what turns a charge the member
  // arguably owes into one they are certain was a mistake.
  conversionChargePending?: boolean;
  // True when they canceled during their free trial (subscription status
  // 'trialing'). "You've been a real part of what I've been building" is not
  // something to say to someone who tried it for a few days and never paid, so
  // a trial cancel opens by confirming the trial is canceled and nothing will be
  // charged. Ignored when conversionChargePending is set: that member's trial is
  // over and a charge is landing, so "you won't be charged" would be false.
  trialing?: boolean;
  // Stripe's cancellation feedback token, when the member picked a reason.
  // 'too_complex' adds a paragraph pointing at My Dashboard (keep only the views
  // you want) and the Education hub. The modal showed the same thing before the
  // cancel went through; this is the copy they can come back to.
  cancellationFeedback?: string | null;
  // What they typed in the cancel survey's free-text box, if anything. Only its
  // presence matters: a member who already told us why in their own words is
  // thanked, not asked again.
  cancellationComment?: string | null;
  // Percent off the save link applies: 25 by default, 50 when the reason was
  // "Too expensive" (core/cancelAck picks the matching link).
  savePercent?: number;
  // Set when they canceled a subscription whose payment had already failed
  // (past_due or unpaid). That cancel ends the subscription on the spot
  // (core/pastDueCancel.ts), so "full access until …" would be false: the
  // payment-grace cutoff has usually removed access already, and the cancel
  // ends whatever was left. It also overrides trialing and
  // conversionChargePending, and drops the save offer, because app/save only
  // un-cancels a live subscription and this one has ended.
  //   neverPaid  — no payment ever cleared on this subscription: a trial whose
  //                first charge was declined. Opens the way a trial cancel does,
  //                not with thanks for being "a real part" of the business.
  //   billVoided — its open bill was voided, so nothing more can be charged.
  //                The email says so only when this is true.
  paymentFailed?: { neverPaid: boolean; billVoided: boolean } | null;
  // The plan's billing period (priceIdToSku on the subscription's price, passed
  // through core/cancelAck.ts), or null when the price maps to no plan. Only
  // 'annual' changes the copy: the save offer is worded about the renewal. On a
  // yearly plan the save coupon is a one-time discount on the next invoice
  // (core/retentionOffer.ts) and nothing is charged when it is claimed, but
  // "keep your access at 25% off" read to a yearly member who canceled in week
  // one as an offer to buy the year they had already paid for
  // (docs/outreach/2026-11-09-michasbausrl-yellow-button-annual.md).
  cadence?: BillingCadence | null;
};

// Pure builder for the cancellation acknowledgment: subject + text + HTML from
// already-resolved inputs, no Resend I/O. Split from the sender on the same
// rationale as buildTrialConvertedEmail — the branch matrix is unit-testable
// (tests/cancellationEmail.test.ts) and a preview renders the exact wire copy.
// The one question the acknowledgment asks once the member has already picked a
// reason. Asking "what made you cancel?" after they just told us reads as a form
// letter nobody looked at, so a known reason gets a narrower question about that
// reason instead, and the generic "common ones I hear" list is only for members
// who skipped the survey.
//
// Shared by the cancellation email and the money-back refund email (both reach
// a member who is leaving), so each question reads right after either one.
const CANCEL_REASON_QUESTIONS: Record<string, string> = {
  too_complex:
    'One question, if you have a minute: which part felt like too much\u00a0- the ideas behind the charts, the amount on the screen, or knowing what to do with what you saw? One word back is enough.',
  too_expensive:
    'One question, if you have a minute: what would ZeroGEX need to cost to be worth it for how you trade? One line back is enough.',
  missing_features:
    'One question, if you have a minute: what was missing? Even one line back helps me decide what to build next.',
  unused:
    "One question, if you have a minute: was it timing (not trading much right now), or did ZeroGEX just not fit how you trade? One line back is enough.",
  switched_service:
    'One question, if you have a minute: what did you switch to, and what does it do better? One line back helps me a lot.',
  customer_service:
    "I'm sorry the support side let you down. If you reply and tell me what happened, I'll put it right.",
  low_quality:
    "One question, if you have a minute: what fell short\u00a0- the data, the levels, or something that didn't work? One line back helps me fix it.",
  other:
    'You picked "Other" as your reason. If you have a minute, what was it? Even one sentence back helps me a lot.',
};

// Said once in every email to a leaving member, beside its question: ZeroGEX is
// new and founder-run, which is what makes a one-line answer worth sending.
// The operator alerts lean on these emails to ask "why" so the founder only
// writes by hand when the member typed something (core/cancellationAlert.ts).
const FOUNDER_LINE =
  "ZeroGEX is new and founder-run, so there's no support team in between: I read every reply myself.";

// A member who typed their reason is thanked for it instead of being asked.
const COMMENT_THANKS =
  "Thank you for telling me why in your own words. ZeroGEX is new and founder-run, so it came straight to me, and I read it myself. If there's anything you'd like to add, just reply.";

// The paragraph a leaving member's email asks them with: thanks for a typed
// reason, else the picked reason's question, with the founder line. Null when
// they gave no reason at all; each email has its own open ask for that.
function leavingAsk(feedback: string | null, commentGiven: boolean): string | null {
  if (commentGiven) return COMMENT_THANKS;
  if (!feedback || feedback === 'none') return null;
  const question =
    CANCEL_REASON_QUESTIONS[feedback] ??
    'If you have a minute, tell me a bit more about what made you leave. Even one sentence back helps me a lot.';
  return `${question} ${FOUNDER_LINE}`;
}

export function buildCancellationEmail(opts: CancellationEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const feedback = opts.cancellationFeedback?.trim() || null;
  const reasonGiven = feedback !== null && feedback !== 'none';
  const commentGiven = Boolean(opts.cancellationComment?.trim());
  // Only a member who told us nothing is asked why, in the subject or the body.
  const subject = reasonGiven || commentGiven
    ? 'Sorry to see you go'
    : 'Sorry to see you go - mind sharing why?';
  // In their own words beats any question we could ask; a picked reason gets
  // its own question; nothing at all gets the open ask and the list.
  const reasonQuestion = leavingAsk(reasonGiven ? feedback : null, commentGiven);
  const periodEndDate = opts.periodEndIso
    ? formatTrialEndDate(opts.periodEndIso)
    : 'the end of your current billing period';
  const failed = opts.paymentFailed ?? null;
  // The save link un-cancels a live subscription (app/save). After a
  // failed-payment cancel there is none left to keep.
  const saveUrl = failed ? null : (opts.saveUrl ?? null);
  const chargePending = !failed && opts.conversionChargePending === true;
  const trialCancel = failed ? failed.neverPaid : opts.trialing === true && !chargePending;
  const openingSentence = trialCancel
    ? failed
      ? // Whether anything can still be charged is the next paragraph's to say.
        'I saw you just canceled your ZeroGEX trial.'
      : "I saw you just canceled your ZeroGEX trial, so you won't be charged anything."
    : "I saw you just canceled your ZeroGEX subscription\u00a0- first, thank you. You've been a real part of what I've been building here, and I don't take that lightly.";
  const tooComplex = feedback === 'too_complex';
  const tooExpensive = feedback === 'too_expensive';
  const savePct = opts.savePercent ?? 25;
  // A yearly member's save offer is about the renewal (see cadence above).
  // "Nothing is charged today" is left out when a charge IS landing today, from
  // the trial conversion already in flight, so the box can't contradict the
  // paragraph that discloses it.
  const yearlySave = opts.cadence === 'annual';
  const nothingToday = chargePending ? '' : ' Nothing is charged today.';
  const saveOfferText = yearlySave
    ? `keep ZeroGEX going after ${periodEndDate}, at ${savePct}% off your next year.${nothingToday} No re-subscribe, no re-entering a card:`
    : `claim ${savePct}% off for a full year and keep your access\u00a0- no re-subscribe, no re-entering a card:`;
  const saveOfferHtml = yearlySave
    ? `keep ZeroGEX going after ${escapeHtml(periodEndDate)}, at <strong>${savePct}% off your next year</strong>, in one click.${nothingToday} No re-subscribe, no re-entering a card.`
    : `keep your access at <strong>${savePct}% off for a full year</strong>, in one click. No re-subscribe, no re-entering a card.`;
  const saveButtonHtml = yearlySave ? `Renew at ${savePct}% off` : `Keep my access &amp; claim ${savePct}% off`;
  const dashboardUrl = `${getAppUrl()}/my-dashboard`;
  const educationUrl = `${getAppUrl()}/education`;
  const linkStyle = 'color: #f5b400; font-weight: 600;';

  // The one paragraph that has to be true about money. When a conversion charge
  // is already in flight, leading with it is the whole point — the member finds
  // out from us, before their bank, and knows it is the last one.
  //
  // After a failed payment the cancel has already ended the plan, so it says
  // that instead, and it says nothing more will be charged only when the bill
  // was actually voided.
  //
  // An ordinary paid cancel says the period is already paid for and nothing
  // more will be charged. "Nothing changes yet on your end" never said so, and a
  // yearly member who canceled in week one took it to mean they still owed for
  // the year they were using. A trial cancel keeps "nothing changes yet": it has
  // no payment to point to.
  const failedEnded = failed
    ? failed.neverPaid
      ? "The payment due when your trial ended didn't go through, so your plan ended when you canceled"
      : "Your last payment didn't go through, so your plan ended when you canceled instead of running to the end of the billing period"
    : '';
  const failedNoCharge = failed?.neverPaid ? "You won't be charged anything" : 'Nothing more will be charged';
  const billingSentenceText = failed
    ? failed.billVoided
      ? `${failedEnded}, and I've canceled that unpaid bill. ${failedNoCharge}, and the payment won't be tried again.`
      : `${failedEnded}.`
    : chargePending
      ? `First, so it doesn't catch you out: your trial had already ended when you canceled, so the payment for this billing period was already in motion and will go through shortly. That is your final charge\u00a0- nothing renews after it\u00a0- and you keep full access until ${periodEndDate}.`
      : trialCancel
        ? `You still have full access until ${periodEndDate}, so nothing changes yet on your end. I just wanted to reach out personally before that day comes.`
        : `You've already paid through ${periodEndDate}, so you keep full access until then and won't be charged again. I just wanted to reach out personally before that day comes.`;

  const billingSentenceHtml = failed
    ? failed.billVoided
      ? `${failedEnded}, and I've canceled that unpaid bill. <strong>${failedNoCharge}</strong>, and the payment won't be tried again.`
      : `${failedEnded}.`
    : chargePending
      ? `First, so it doesn't catch you out: your trial had already ended when you canceled, so the payment for this billing period was already in motion and will go through shortly. <strong>That is your final charge</strong>\u00a0- nothing renews after it\u00a0- and you keep full access until <strong>${escapeHtml(periodEndDate)}</strong>.`
      : trialCancel
        ? `You still have full access until <strong>${escapeHtml(periodEndDate)}</strong>, so nothing changes yet on your end. I just wanted to reach out personally before that day comes.`
        : `You've already paid through <strong>${escapeHtml(periodEndDate)}</strong>, so you keep full access until then and <strong>won't be charged again</strong>. I just wanted to reach out personally before that day comes.`;

  const text = [
    'Hello,',
    '',
    openingSentence,
    '',
    billingSentenceText,
    '',
    ...(tooComplex
      ? [
          'You said ZeroGEX felt too complex. That one is on me, and it is fixable: you don\'t have to use every chart. In My Dashboard you pick exactly what is on your screen\u00a0- start with one or two views and add more only when you want them:',
          dashboardUrl,
          '',
          'And if it is the ideas that feel heavy, the Education hub explains every chart in plain English:',
          educationUrl,
          '',
        ]
      : []),
    ...(saveUrl
      ? [
          tooExpensive
            ? `You said price was the reason, so here's the one-click version: ${saveOfferText}`
            : `If it comes down to price, here's the one-click version: ${saveOfferText}`,
          saveUrl,
          '',
        ]
      : []),
    ...(reasonQuestion
      ? [reasonQuestion, '']
      : [
          "If you have a minute, I'd love to know what made you cancel. Even one sentence back on this email helps me a lot. Common ones I hear:",
          '',
          "  - The data wasn't what I expected",
          '  - Price is too high for how I trade',
          "  - I'm not trading as much right now",
          '  - Something specific was missing or broken',
          '  - Just trying it out for a stretch',
          '',
          `Whatever the reason, I'd genuinely like to hear it. ${FOUNDER_LINE}`,
          '',
        ]),
    'Either way\u00a0- thanks for giving ZeroGEX a shot. If you ever come back, your account will be here waiting.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(openingSentence)}</p>
      <p>${billingSentenceHtml}</p>
      ${tooComplex
        ? `<p>You said ZeroGEX felt too complex. That one is on me, and it is fixable: you don't have to use every chart. In <a href="${escapeHtml(dashboardUrl)}" style="${linkStyle}">My Dashboard</a> you pick exactly what is on your screen\u00a0- start with one or two views and add more only when you want them.</p>
      <p>And if it is the ideas that feel heavy, the <a href="${escapeHtml(educationUrl)}" style="${linkStyle}">Education hub</a> explains every chart in plain English.</p>`
        : ''}
      ${saveUrl
        ? `<div style="background: #f4fbf6; border: 1px solid #bfe6cf; border-radius: 10px; padding: 16px 18px; margin: 20px 0; text-align: center;">
        <p style="margin: 0 0 12px; font-size: 15px; color: #1a1a1a;">${tooExpensive ? 'You said price was the reason, so' : 'If it comes down to price\u00a0-'} ${saveOfferHtml}</p>
        <a href="${escapeHtml(saveUrl)}" style="display: inline-block; padding: 12px 22px; background: #f5b400; color: #000; font-weight: 700; text-decoration: none; border-radius: 8px;">${saveButtonHtml}</a>
      </div>`
        : ''}
      ${reasonQuestion
        ? `<p>${escapeHtml(reasonQuestion)}</p>`
        : `<p>If you have a minute, I'd love to know what made you cancel. Even one sentence back on this email helps me a lot. Common ones I hear:</p>
      <ul style="padding-left: 20px; margin: 12px 0;">
        <li>The data wasn't what I expected</li>
        <li>Price is too high for how I trade</li>
        <li>I'm not trading as much right now</li>
        <li>Something specific was missing or broken</li>
        <li>Just trying it out for a stretch</li>
      </ul>
      <p>Whatever the reason, I'd genuinely like to hear it. ${escapeHtml(FOUNDER_LINE)}</p>`}
      <p>Either way\u00a0- thanks for giving ZeroGEX a shot. If you ever come back, your account will be here waiting.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, html, text };
}

// Thin wrapper over buildCancellationEmail so the wire copy and any preview
// never drift.
export async function sendCancellationEmail(to: string, opts: CancellationEmailOptions) {
  const { subject, html, text } = buildCancellationEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// One-off follow-up to members whose recent cancel gave "Too expensive" or
// "Too complex / hard to use", answering it the way the in-app cancel modal now
// does (scripts/send-cancel-reason-followup.mts picks who and which version; see
// core/cancelReasonFollowup.ts). Four versions:
//   too_expensive + pending → one-click 50% save link (app/save?o=price)
//   too_expensive + lapsed  → 50% off coming back (/pricing?winback=1)
//   too_complex   + pending → My Dashboard + Education hub, keep the plan from /account
//   too_complex   + lapsed  → the same two links, and /pricing to come back
export type CancelReasonFollowupOptions = {
  reason: 'too_expensive' | 'too_complex';
  state: 'pending' | 'lapsed';
  // When access ends (pending only); null falls back to generic wording.
  periodEndIso: string | null;
  // too_expensive only: the signed 50% save link (pending) or the win-back
  // pricing link (lapsed).
  offerUrl: string | null;
  unsubUrl: string;
};

export function buildCancelReasonFollowupEmail(opts: CancelReasonFollowupOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const appUrl = getAppUrl();
  const dashboardUrl = `${appUrl}/my-dashboard`;
  const educationUrl = `${appUrl}/education`;
  const accountUrl = `${appUrl}/account`;
  const pricingUrl = `${appUrl}/pricing`;
  const linkStyle = 'color: #f5b400; font-weight: 600;';
  const buttonStyle =
    'display: inline-block; padding: 12px 22px; background: #f5b400; color: #000; font-weight: 700; text-decoration: none; border-radius: 8px;';
  const endDate = opts.periodEndIso ? formatTrialEndDate(opts.periodEndIso) : null;
  const pending = opts.state === 'pending';

  // Each paragraph as [text, html]. Paragraphs are joined with blank lines.
  const paras: Array<[string, string]> = [];
  let subject: string;

  if (opts.reason === 'too_expensive') {
    subject = 'Half price, if that helps';
    const offerUrl = opts.offerUrl ?? pricingUrl;
    paras.push([
      'When you canceled ZeroGEX recently, you said it was too expensive. Fair enough, and thank you for telling me.',
      'When you canceled ZeroGEX recently, you said it was too expensive. Fair enough, and thank you for telling me.',
    ]);
    if (pending) {
      const when = endDate ? `from ${endDate}` : 'from the end of your current period';
      const whenHtml = endDate ? `from <strong>${escapeHtml(endDate)}</strong>` : 'from the end of your current period';
      paras.push([
        `So here's my best offer: keep your plan at 50% off for the next 12 months. One click and your access just continues, with no re-subscribing and no new card. You'd be charged the discounted rate ${when}.`,
        `So here's my best offer: keep your plan at <strong>50% off for the next 12 months</strong>. One click and your access just continues, with no re-subscribing and no new card. You'd be charged the discounted rate ${whenHtml}.`,
      ]);
      paras.push([`Keep my access at 50% off: ${offerUrl}`, `<a href="${escapeHtml(offerUrl)}" style="${buttonStyle}">Keep my access at 50% off</a>`]);
      paras.push([
        `If it's still not the right fit, you don't need to do anything. Your cancellation stands${endDate ? ` and you keep full access until ${endDate}` : ''}.`,
        `If it's still not the right fit, you don't need to do anything. Your cancellation stands${endDate ? ` and you keep full access until ${escapeHtml(endDate)}` : ''}.`,
      ]);
    } else {
      paras.push([
        "So here's an offer: if you'd like to come back, it's 50% off for your first 12 months. Your account is exactly as you left it, and the discount is applied automatically at checkout from this link (log in with the same email if it asks):",
        "So here's an offer: if you'd like to come back, it's <strong>50% off for your first 12 months</strong>. Your account is exactly as you left it, and the discount is applied automatically at checkout from this link (log in with the same email if it asks):",
      ]);
      paras.push([`Come back at 50% off: ${offerUrl}`, `<a href="${escapeHtml(offerUrl)}" style="${buttonStyle}">Come back at 50% off</a>`]);
      paras.push(["And if not, that's completely fine. This is the only time I'll ask.", "And if not, that's completely fine. This is the only time I'll ask."]);
    }
  } else {
    subject = 'ZeroGEX can be a lot simpler';
    paras.push([
      pending
        ? `When you canceled ZeroGEX recently, you said it felt too complex or hard to use. That one is on me, and I wanted to show you two things before your access ends${endDate ? ` on ${endDate}` : ''}.`
        : 'When you canceled ZeroGEX recently, you said it felt too complex or hard to use. That one is on me, and I wanted to show you two things in case you ever want to give it another go.',
      pending
        ? `When you canceled ZeroGEX recently, you said it felt too complex or hard to use. That one is on me, and I wanted to show you two things before your access ends${endDate ? ` on <strong>${escapeHtml(endDate)}</strong>` : ''}.`
        : 'When you canceled ZeroGEX recently, you said it felt too complex or hard to use. That one is on me, and I wanted to show you two things in case you ever want to give it another go.',
    ]);
    paras.push([
      `1. You don't have to use every chart. In My Dashboard you pick exactly what's on your screen: start with one or two views, like the key levels and a single chart, and add more only when you want them. ${dashboardUrl}`,
      `<strong>1. You don't have to use every chart.</strong> In <a href="${escapeHtml(dashboardUrl)}" style="${linkStyle}">My Dashboard</a> you pick exactly what's on your screen: start with one or two views, like the key levels and a single chart, and add more only when you want them.`,
    ]);
    paras.push([
      `2. If it's the ideas that feel heavy, the Education hub explains every chart in plain English, starting from what gamma exposure is and why it moves price. ${educationUrl}`,
      `<strong>2. If it's the ideas that feel heavy,</strong> the <a href="${escapeHtml(educationUrl)}" style="${linkStyle}">Education hub</a> explains every chart in plain English, starting from what gamma exposure is and why it moves price.`,
    ]);
    paras.push(
      pending
        ? [
            `If that changes things, you can keep your plan with one click: open your account page and choose "Keep my plan". If not, you don't need to do anything.\n${accountUrl}`,
            `If that changes things, you can keep your plan with one click (<strong>Keep my plan</strong>) on your <a href="${escapeHtml(accountUrl)}" style="${linkStyle}">account page</a>. If not, you don't need to do anything.`,
          ]
        : [
            `Your account is exactly as you left it. If you'd like to come back, the plans are here: ${pricingUrl}`,
            `Your account is exactly as you left it. If you'd like to come back, the plans are <a href="${escapeHtml(pricingUrl)}" style="${linkStyle}">here</a>.`,
          ],
    );
    paras.push([
      'And if there was a specific screen that lost you, reply and tell me which one. I read every reply.',
      'And if there was a specific screen that lost you, reply and tell me which one. I read every reply.',
    ]);
  }

  const text = [
    'Hello,',
    '',
    ...paras.flatMap(([t]) => [t, '']),
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    '—',
    "You're receiving this because you have a ZeroGEX account. Unsubscribe from emails like this:",
    opts.unsubUrl,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.55;">
      <p>Hello,</p>
      ${paras.map(([, h]) => `<p>${h}</p>`).join('\n      ')}
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="font-size: 12px; color: #999; margin-top: 28px; border-top: 1px solid #eee; padding-top: 14px; line-height: 1.5;">
        You're receiving this because you have a ZeroGEX account.
        <a href="${escapeHtml(opts.unsubUrl)}" style="color: #999; text-decoration: underline;">Unsubscribe from emails like this</a>.
      </p>
    </div>
  `.trim();

  return { subject, html, text };
}

export async function sendCancelReasonFollowupEmail(to: string, opts: CancelReasonFollowupOptions) {
  const { subject, html, text } = buildCancelReasonFollowupEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Win-back email sent ~a month AFTER a subscription actually lapsed (not the
// click-cancel moment — sendCancellationEmail already owns that). This is the
// churned-cohort reactivation pitch: "here's what you've missed, you're missing
// out, come back at a discount — no pressure." Fired by scripts/send-winback.mts,
// which anchors the ~1-month timing on the user's most-recent
// stripe_subscription_deleted audit event and dedupes via
// users.winback_email_sent_at (cleared on re-subscribe so a future re-churn can
// re-fire, mirroring cancel_ack_email_sent_at).
//
// Two discount variants, resolved by the caller and ranked auto > promo. Both
// redeem themselves at checkout; an offer this email cannot honor on its own is
// not offered at all:
//   - winbackAutoApply → the fully-automated one-click coupon. The CTA links to
//     /pricing?winback=1 and the checkout route attaches STRIPE_COUPON_WINBACK_*
//     for this eligible churner (verified server-side). No code, no reply.
//   - promoDeadlineLabel → the live limited-time public promo (auto-applies at
//     /pricing) with a time-boxed deadline. Fallback when no win-back coupon is
//     configured but a public promo happens to be running.
//   - neither → NO discount paragraph. There used to be a manual third variant
//     here ("reply 'discount' and I'll set it up by hand"), which put the member
//     on different terms from everyone else and made a promise no system could
//     keep — the coupon plumbing it was standing in for is exactly what wasn't
//     configured. The email still has plenty to say: what shipped since they
//     left, and an open door. It just stops pricing a deal it can't apply.
// discountLabel (e.g. "25% off your first year") is shown in the auto copy and
// MUST match the actual STRIPE_COUPON_WINBACK_* value.
//
// A discount pitch to someone who left is marketing, so it carries a real
// marketing unsubscribe, like the reactivation and return-intent sends: a
// footer opt-out link plus the one-click List-Unsubscribe header (RFC 8058).
// `unsubUrl` is the signed per-user link the caller builds via
// core/unsubToken.ts buildUnsubUrl(); scripts/send-winback.mts skips anyone
// already opted out (users.marketing_unsubscribed_at) and names them. The
// footer used to point at self-service account deletion instead, so the only
// way out of this email was closing the account.

export type WinbackHighlight = { title: string; body: string };

// "What's new since you left" — the default marquee list. scripts/send-winback.mts
// overrides this from content/winback-highlights.json so the copy stays evergreen
// without a code change; this constant is the fallback when that file is absent
// or unreadable. Keep it current if you ever edit it directly.
export const DEFAULT_WINBACK_HIGHLIGHTS: WinbackHighlight[] = [
  {
    title: 'Gamma Chart',
    body:
      'a live price-and-dealer-gamma terminal with the Gamma Flip, Call/Put Walls, and Max Pain drawn right on SPY, QQQ, SPX, and NDX\u00a0- plus session rewind to replay how a level held.',
  },
  {
    title: 'My Dashboard',
    body:
      'a customizable board you build from the pieces of ZeroGEX you use most\u00a0- arrange the charts and cards how you like, and it saves your layout, settings, and symbols.',
  },
  {
    title: 'Trade Bias',
    body:
      'one signed read of dealer positioning and flow that combines the gamma and volatility regime with live price action, flow, tape, and momentum\u00a0- for a multi-day swing or a same-day 0DTE read.',
  },
  {
    title: 'NDX coverage',
    body:
      'the Nasdaq-100 now gets the same gamma read as SPY, SPX, and QQQ across every tool.',
  },
];

export type WinbackEmailOptions = {
  winbackAutoApply?: boolean;
  discountLabel?: string;
  promoDeadlineLabel?: string | null;
  // Override the "what's new" bullets (evergreen list from the caller).
  highlights?: WinbackHighlight[];
  // Signed per-user opt-out link (core/unsubToken.ts buildUnsubUrl).
  unsubUrl: string;
};

// Pure render — no network. Returns the subject + text + html so the same
// content can be sent to a churner (sendWinbackEmail) or embedded in the
// founder's weekly review digest (sendWinbackDigestEmail) without drift.
export function renderWinbackEmail(opts: WinbackEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  const auto = opts.winbackAutoApply === true;
  // Promo copy is a fallback only — the automated win-back coupon always wins
  // when it's configured, since it's the targeted per-user offer.
  const promo = !auto ? opts.promoDeadlineLabel ?? null : null;
  const label = opts.discountLabel?.trim() || '25% off your first year';
  const highlights =
    opts.highlights && opts.highlights.length > 0 ? opts.highlights : DEFAULT_WINBACK_HIGHLIGHTS;

  // Auto variant sends them through the ?winback=1 link so the coupon attaches
  // at checkout; the other variants land on plain /pricing.
  const ctaHref = auto ? `${getAppUrl()}/pricing?winback=1` : `${getAppUrl()}/pricing`;
  const safeCtaHref = escapeHtml(ctaHref);
  const safeUnsubUrl = escapeHtml(opts.unsubUrl);

  const subject = auto
    ? `A lot has changed at ZeroGEX - and your discount's ready`
    : promo
      ? `Your ZeroGEX intro rate is open again - through ${promo}`
      : 'A lot has changed at ZeroGEX since you left';

  // Null when neither coupon is configured — see the variant note above. Both
  // surviving variants describe a discount that applies itself at checkout.
  const discountLineText = auto
    ? `And to make coming back easy, I've set aside ${label} for you\u00a0- it's already on your account, so when you tap the button below you'll see the lower price before you confirm anything. No code to type, nothing to reply to.`
    : promo
      ? `And on price: our limited-time introductory pricing is open again right now\u00a0- the discounted rate applies automatically at checkout, but only through ${promo}. If cost was part of why you left, this is the moment.`
      : null;

  const discountLineHtml = auto
    ? `And to make coming back easy, I've set aside <strong>${escapeHtml(label)}</strong> for you\u00a0- it's already on your account, so when you tap the button below you'll see the lower price before you confirm anything. No code to type, nothing to reply to.`
    : promo
      ? `And on price: our <strong>limited-time introductory pricing is open again</strong> right now\u00a0- the discounted rate applies automatically at checkout, but only through <strong>${escapeHtml(promo)}</strong>. If cost was part of why you left, this is the moment.`
      : null;

  const ctaLabel = auto
    ? 'Come back at a discount'
    : promo
      ? 'Come back\u00a0- see the new pricing'
      : 'See what you\'ve missed';

  const text = [
    'Hello,',
    '',
    "It's been about a month since your ZeroGEX subscription ended, and I wanted to reach out personally\u00a0- no hard sell, just a genuine note. I don't like losing people, and I'd rather hear from you than not.",
    '',
    "A fair amount has changed since you left. A few of the bigger ones:",
    '',
    ...highlights.map((h) => `  • ${h.title}\u00a0- ${h.body}`),
    '',
    "I'll be honest: if you still trade the way you used to, I think a couple of these would genuinely change your workflow, and it's a little bit of a shame to be missing them.",
    '',
    ...(discountLineText ? [discountLineText, ''] : []),
    "No pressure at all, though. If the timing isn't right, just ignore this and I won't keep nudging you. But your account is still here exactly as you left it, the door's open, and I'd love to have you back.",
    '',
    'If anything specific pushed you away\u00a0- a missing feature, a bug, a pricing thing\u00a0- just hit reply and tell me. I read every message myself, and it genuinely shapes what I build next.',
    '',
    `Come back whenever you're ready: ${ctaHref}`,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    '—',
    "You're receiving this because you created a ZeroGEX account. Unsubscribe from emails like this:",
    opts.unsubUrl,
  ].join('\n');

  const highlightsHtml = highlights
    .map(
      (h) =>
        `<li style="margin: 0 0 10px;"><strong>${escapeHtml(h.title)}</strong>\u00a0- ${escapeHtml(h.body)}</li>`,
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.55;">
      <p>Hello,</p>
      <p>It's been about a month since your ZeroGEX subscription ended, and I wanted to reach out personally\u00a0- no hard sell, just a genuine note. I don't like losing people, and I'd rather hear from you than not.</p>
      <p>A fair amount has changed since you left. A few of the bigger ones:</p>
      <ul style="padding-left: 20px; margin: 12px 0;">${highlightsHtml}</ul>
      <p>I'll be honest: if you still trade the way you used to, I think a couple of these would genuinely change your workflow, and it's a little bit of a shame to be missing them.</p>
      ${discountLineHtml
        ? `<p style="background: #fff8e1; border-left: 3px solid #f5b400; padding: 12px 14px; margin: 20px 0;">${discountLineHtml}</p>`
        : ''}
      <p style="margin: 24px 0;">
        <a href="${safeCtaHref}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">${escapeHtml(ctaLabel)}</a>
      </p>
      <p>No pressure at all, though. If the timing isn't right, just ignore this and I won't keep nudging you. But your account is still here exactly as you left it, the door's open, and I'd love to have you back.</p>
      <p>If anything specific pushed you away\u00a0- a missing feature, a bug, a pricing thing\u00a0- just hit reply and tell me. I read every message myself, and it genuinely shapes what I build next.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="font-size: 12px; color: #999; margin-top: 28px; border-top: 1px solid #eee; padding-top: 14px; line-height: 1.5;">
        You're receiving this because you created a ZeroGEX account.
        <a href="${safeUnsubUrl}" style="color: #999; text-decoration: underline;">Unsubscribe from emails like this</a>.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendWinbackEmail(to: string, opts: WinbackEmailOptions) {
  const { subject, text, html } = renderWinbackEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // One-click unsubscribe (RFC 8058), same as the reactivation and
    // return-intent sends: this is a discount pitch, so opting out must be one
    // tap for the recipient and machine-readable for the mailbox provider.
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Operator alert: one email per cancellation, the moment we notice one, carrying
// the reason the member typed on their way out. Sent by
// scripts/send-cancellation-alerts.mts (see there for the sweep + latch), never
// to a customer — `to` is always the founder's own address.
//
// The point of this email is a DECISION, not a record: everything needed to
// judge "is this one savable, and what do I say?" sits above the fold — the
// verbatim comment first (it is the only part no dashboard can reconstruct),
// then tenure and the save-window deadline, then the three commands you would
// otherwise go dig out of the Makefile.
//
// Deliberately no Folds of Honor footer and no unsubscribe: this is internal
// operational mail, not a subscriber touchpoint.
/**
 * Operator alert: members who paid and were left with nothing.
 *
 * Deliberately plain and command-first. This is not a marketing email; it is a
 * work order that lands in an inbox, and the only thing it has to do is make
 * the next action copy-pasteable. Every command it prints is a DRY RUN — the
 * alert cannot itself change anybody's tier, and neither can acting on it
 * without adding YES=1.
 */
export function buildOrphanPaymentAlertEmail(alert: OrphanAlert): {
  subject: string;
  html: string;
  text: string;
} {
  const groups = groupByBucket(alert.findings);
  const total = alert.findings.length;
  const lead =
    `${total} paid invoice${total === 1 ? '' : 's'} left the member with no access. `
    + 'Stripe took the money; the account did not get what it bought.';

  const textLines: string[] = [lead, ''];
  for (const group of groups) {
    textLines.push(group.headline.toUpperCase(), '');
    for (const f of group.findings) {
      textLines.push(`  ${f.email}`);
      textLines.push(`    ${f.invoiceId}  ${f.amount}  paid ${f.paidAt}  covers through ${f.coveredThrough}`);
      if (f.detail) textLines.push(`    ${f.detail}`);
      textLines.push(`    ${f.command}`);
      textLines.push('');
    }
  }
  textLines.push(
    'Every command above is a dry run — it prints the plan and writes nothing. Add YES=1 to apply.',
    '',
    'Restoring access for a period that has already elapsed is a pricing decision, not a',
    'mechanical one, and nothing here makes it for you.',
    '',
    `Admin: ${getAppUrl()}/admin/monitoring`,
  );

  const htmlGroups = groups
    .map(
      (group) => `
      <h3 style="font-size:14px;margin:20px 0 6px;">${escapeHtml(group.headline)}</h3>
      ${group.findings
        .map(
          (f) => `
        <div style="margin:0 0 14px;padding:10px 12px;background:#f6f7f9;border-radius:6px;">
          <div style="font-weight:600;">${escapeHtml(f.email)}</div>
          <div style="font-size:13px;color:#555;">${escapeHtml(f.invoiceId)} &middot; ${escapeHtml(f.amount)} &middot; paid ${escapeHtml(f.paidAt)} &middot; covers through ${escapeHtml(f.coveredThrough)}</div>
          ${f.detail ? `<div style="font-size:13px;color:#555;">${escapeHtml(f.detail)}</div>` : ''}
          <code style="display:block;margin-top:6px;font-size:12px;">${escapeHtml(f.command)}</code>
        </div>`,
        )
        .join('')}`,
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color:#1a1a1a; max-width:640px; margin:0 auto; padding:24px; line-height:1.5;">
      <p>${escapeHtml(lead)}</p>
      ${htmlGroups}
      <p style="font-size:13px;color:#555;">Every command above is a dry run &mdash; it prints the plan and writes nothing. Add <code>YES=1</code> to apply.</p>
      <p style="font-size:13px;color:#555;">Restoring access for a period that has already elapsed is a pricing decision, not a mechanical one, and nothing here makes it for you.</p>
      <p style="font-size:13px;"><a href="${escapeHtml(getAppUrl())}/admin/monitoring">Admin dashboard</a></p>
    </div>
  `.trim();

  return { subject: alert.subject, html, text: textLines.join('\n') };
}

export async function sendOrphanPaymentAlertEmail(to: string, alert: OrphanAlert) {
  const { subject, html, text } = buildOrphanPaymentAlertEmail(alert);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// The operator's cancellation alert (scripts/send-cancellation-alerts.mts),
// rendered from core/cancellationAlert.ts's buildChurnAlert. Split from the send
// so the copy can be tested without a transport.
export function buildCancellationAlertEmail(alert: ChurnAlert): {
  subject: string;
  html: string;
  text: string;
} {
  // A cancel on a failed payment is a `pending` row too, but it ended the plan
  // on the spot, so it is not dressed as savable. Nor is one followed by a
  // money-back refund: finished, it ended the plan; pending, the member has
  // asked for their money back.
  const ended = alert.endedOnFailedPayment;
  const refund = alert.refund;
  const savable = alert.kind === 'pending' && !ended && !refund;
  const appUrl = getAppUrl();
  const adminUrl = `${appUrl}/admin/monitoring`;

  const factLines = alert.facts.map((f) => `  ${f.label.padEnd(18)} ${f.value}`).join('\n');
  const commandLines = alert.commands.map((c) => `  ${c}`).join('\n');
  const badge = refund
    ? refund.status === 'completed'
      ? 'Canceled and refunded &mdash; access ended'
      : 'Canceled &mdash; refund not finished'
    : ended
      ? 'Plan ended &mdash; payment had failed'
      : alert.kind !== 'pending'
        ? 'Subscription ended'
        : alert.billing === 'paying'
          ? 'Paying member canceled &mdash; still has access'
          : alert.billing === 'trial'
            ? 'Trial canceled &mdash; never charged'
            : 'Canceled &mdash; still has access';

  // Under the name: the save deadline, or for a plan that already ended, what
  // happened to its bill. A bill left open is the one to act on.
  const noteHtml = alert.saveWindowNote
    ? `<p style="margin: 0 0 18px; color: #8a6100; font-size: 13px; font-weight: 600;">${escapeHtml(alert.saveWindowNote)}</p>`
    : alert.billNote
      ? `<p style="margin: 0 0 18px; font-size: 13px; ${
          ended?.billVoided ? 'color: #666;' : 'color: #8a6100; font-weight: 600;'
        }">${escapeHtml(alert.billNote)}</p>`
      : '<div style="height: 14px;"></div>';

  const text = [
    alert.headline,
    ...(alert.saveWindowNote ? ['', alert.saveWindowNote] : []),
    ...(alert.billNote ? ['', alert.billNote] : []),
    '',
    'WHY THEY LEFT',
    `  Survey reason: ${alert.reasonLabel}`,
    alert.comment ? `  In their words: "${alert.comment}"` : '  They typed nothing.',
    '',
    'MEMBER',
    factLines,
    '',
    'NEXT',
    commandLines,
    '',
    `Admin dashboard: ${adminUrl}`,
    '',
    alert.replyNote,
  ].join('\n');

  // The comment gets a pull-quote because it is the highest-value string in the
  // whole email — the one thing that tells you what to actually build or say.
  const commentHtml = alert.comment
    ? `<blockquote style="margin: 0 0 18px; padding: 14px 16px; background: #fff8e1; border-left: 3px solid #f5b400; font-size: 15px; line-height: 1.5; color: #1a1a1a;">&ldquo;${escapeHtml(alert.comment)}&rdquo;</blockquote>`
    : `<p style="margin: 0 0 18px; padding: 14px 16px; background: #f5f5f5; border-left: 3px solid #ccc; font-size: 14px; color: #666;">They typed nothing &mdash; only the survey reason above.</p>`;

  const factsHtml = alert.facts
    .map(
      (f) =>
        `<tr>
           <td style="padding: 5px 14px 5px 0; color: #777; font-size: 13px; white-space: nowrap; vertical-align: top;">${escapeHtml(f.label)}</td>
           <td style="padding: 5px 0; color: #1a1a1a; font-size: 13px; vertical-align: top;">${escapeHtml(f.value)}</td>
         </tr>`,
    )
    .join('');

  const commandsHtml = alert.commands
    .map(
      (c) =>
        `<div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; background: #f5f5f5; padding: 7px 10px; border-radius: 6px; margin: 0 0 6px; color: #1a1a1a;">${escapeHtml(c)}</div>`,
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 620px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <div style="display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; padding: 4px 9px; border-radius: 5px; margin-bottom: 12px; ${
        savable ? 'background: #fff8e1; color: #8a6100;' : 'background: #f1f1f1; color: #666;'
      }">${badge}</div>
      <h1 style="font-size: 19px; margin: 0 0 4px;">${escapeHtml(alert.email)}</h1>
      <p style="margin: 0 0 4px; color: #444; font-size: 14px;">${escapeHtml(alert.reasonLabel)} &middot; after ${escapeHtml(alert.tenure)}</p>
      ${noteHtml}
      ${commentHtml}
      <h2 style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #777; margin: 22px 0 6px;">Member</h2>
      <table style="border-collapse: collapse; width: 100%;">${factsHtml}</table>
      <h2 style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #777; margin: 22px 0 8px;">Next</h2>
      ${commandsHtml}
      <p style="margin: 18px 0 0; font-size: 13px; ${
        alert.noReplyNeeded ? 'color: #444;' : 'color: #1a1a1a; font-weight: 600;'
      }">${escapeHtml(alert.replyNote)}</p>
      <p style="margin: 20px 0 0; font-size: 12px; color: #999; border-top: 1px solid #eee; padding-top: 12px;">
        <a href="${escapeHtml(adminUrl)}" style="color: #999;">Admin dashboard</a>
        &middot; sent by <code style="font-size: 11.5px;">make cancellation-alerts</code>
      </p>
    </div>
  `.trim();

  return { subject: alert.subject, html, text };
}

export async function sendCancellationAlertEmail(to: string, alert: ChurnAlert) {
  const { subject, html, text } = buildCancellationAlertEmail(alert);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Weekly review digest to the founder (scripts/send-winback.mts --digest). It
// lists exactly who the win-back WOULD go to this run, and who it skipped and
// why, and embeds the rendered draft, but sends nothing to those users — the
// actual send is a separate, deliberate `make winback YES=1`. This is the
// "email me the draft + the list it will be sent to before it goes" step.
export async function sendWinbackDigestEmail(
  to: string,
  opts: {
    recipients: string[];
    // Churned members the run held out, with the reason in words: opted out of
    // marketing, or not a customer (core/excludedAccounts.ts).
    skipped: Array<{ email: string; reason: string }>;
    // 'none' is scripts/send-winback.mts's ranking when neither the automated
    // coupon nor a live public promo is configured. Rendered as a label only.
    mode: 'auto' | 'promo' | 'manual' | 'none';
    sendCommand: string;
    draft: { subject: string; text: string; html: string };
  },
) {
  const { recipients, skipped, mode, sendCommand, draft } = opts;
  const count = recipients.length;
  const subject = `[ZeroGEX] Win-back review — ${count} churned member${count === 1 ? '' : 's'} ready (${mode})`;

  const listText = recipients.length > 0 ? recipients.map((e) => `  - ${e}`).join('\n') : '  (none)';
  const text = [
    `${count} churned member${count === 1 ? '' : 's'} are eligible for the win-back email this week.`,
    `Discount variant: ${mode}.`,
    '',
    'Nothing has been sent yet. To send to the recipients below, run:',
    `  ${sendCommand}`,
    '',
    `Recipients (${count}):`,
    listText,
    '',
    ...(skipped.length > 0
      ? [`Skipped (${skipped.length}), not emailed:`, ...skipped.map((s) => `  - ${s.email}: ${s.reason}`), '']
      : []),
    '======================================================',
    'DRAFT that will be sent (subject + body):',
    `Subject: ${draft.subject}`,
    '======================================================',
    '',
    draft.text,
  ].join('\n');

  const safeList =
    recipients.length > 0
      ? recipients.map((e) => `<li style="margin:2px 0;">${escapeHtml(e)}</li>`).join('')
      : '<li style="margin:2px 0; color:#999;">(none)</li>';
  const skippedHtml =
    skipped.length > 0
      ? `<h2 style="font-size: 14px; margin: 18px 0 6px;">Skipped (${skipped.length}), not emailed</h2>
      <ul style="padding-left: 18px; margin: 0 0 20px; font-size: 13px; color: #333;">${skipped
        .map((s) => `<li style="margin:2px 0;">${escapeHtml(s.email)}: ${escapeHtml(s.reason)}</li>`)
        .join('')}</ul>`
      : '';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 640px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <h1 style="font-size: 18px; margin: 0 0 6px;">Win-back review — ${count} eligible</h1>
      <p style="margin: 0 0 4px; color: #444;">Discount variant: <strong>${escapeHtml(mode)}</strong>. Nothing has been sent yet.</p>
      <p style="margin: 0 0 16px; color: #444;">To send to the recipients listed, run:<br>
        <code style="display:inline-block; margin-top:6px; background:#f5f5f5; padding:6px 10px; border-radius:6px; font-size:13px;">${escapeHtml(sendCommand)}</code>
      </p>
      <h2 style="font-size: 14px; margin: 18px 0 6px;">Recipients (${count})</h2>
      <ul style="padding-left: 18px; margin: 0 0 20px; font-size: 13px; color: #333;">${safeList}</ul>
      ${skippedHtml}
      <div style="border: 1px solid #e5e5e5; border-radius: 10px; overflow: hidden;">
        <div style="background: #f5b400; color: #000; font-weight: 700; font-size: 13px; padding: 8px 12px;">
          DRAFT PREVIEW &mdash; Subject: ${escapeHtml(draft.subject)}
        </div>
        <div style="padding: 4px 8px;">${draft.html}</div>
      </div>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Founder-voice nudge to a user who signed up + verified their email but never
// opened checkout. Fired ~2h after signup by scripts/send-verified-never-paid.mts.
// One-shot per account (idempotency latch on users.verified_never_paid_email_sent_at).
// Deliberately no discount — the pitch is that the free trial removes the
// financial risk, so a coupon would just muddy the ask.
//
// Still a sales pitch, so it carries a marketing unsubscribe like the
// reactivation email that follows it: a footer opt-out link plus the one-click
// List-Unsubscribe header (RFC 8058). scripts/send-verified-never-paid.mts
// skips anyone already opted out (users.marketing_unsubscribed_at).
/**
 * The AI-assistant edition of the 2-hour note: a sign-up whose first touch was
 * ChatGPT (or another assistant, core/aiAssistantSource.ts). They sign up
 * readily but start a trial and pay at about half the usual rate, so this
 * edition leads with three free ways to get value, the free levels page, the
 * daily levels email and the levels inside the assistant itself, and keeps the
 * trial for the end. `joinUrl` is the signed one-click link to the daily levels
 * email (core/levelsEmail.ts buildLevelsJoinUrl), or null when the inbox is
 * already on it or opted out of it.
 */
export type VerifiedNeverPaidAssistant = { name: string; joinUrl: string | null };

export type VerifiedNeverPaidEmailOptions = {
  // Signed per-user opt-out link (core/unsubToken.ts buildUnsubUrl).
  unsubUrl: string;
  // noCardTrial: new Basic trials start without a card (core/noCardTrial.ts,
  // BILLING_NO_CARD_TRIAL), so the trial paragraph says so instead of
  // describing a card on file. The caller reads the flag.
  noCardTrial?: boolean;
  aiAssistant?: VerifiedNeverPaidAssistant | null;
};

/** Pure render, so the tests and a preview see exactly what is sent. */
export function renderVerifiedNeverPaidEmail(opts: VerifiedNeverPaidEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = 'Quick note from Michael at ZeroGEX';
  const trialParagraph = opts.noCardTrial
    ? "If you've been weighing it up: you can start with a 7-day free trial on Basic with no card at all, or pick any other plan with a 7-day money-back guarantee. The Basic trial asks for nothing up front: if you want to keep it, you add a card before it ends, and if you don't, it simply ends and nothing is ever charged. Any other plan is billed when you subscribe, and if it's not the right fit you can request a full refund from your account page within 7 days of your first payment."
    : "If you've been weighing it up: you can start with a 7-day free trial on Basic (no charge until the trial ends), or pick any other plan with a 7-day money-back guarantee. On the Basic trial your card is on file but won't be charged until day 8, we send a heads-up email 48 hours before the first payment so the conversion is never a surprise, and if it's not the right fit you can cancel from your account page before then and you won't be charged. Any other plan is billed when you subscribe, and if it's not the right fit you can request a full refund from your account page within 7 days of your first payment.";
  // Land them on the trial-continuation pricing hero ("You're almost done…")
  // rather than the generic pricing intro, so the email and the page tell one
  // consistent "start your trial" story.
  const pricingUrl = `${getAppUrl()}/pricing?trial=1`;
  const safePricingUrl = escapeHtml(pricingUrl);
  const footerText = [
    '\u2014',
    "You're receiving this because you created a ZeroGEX account. Unsubscribe from emails like this:",
    opts.unsubUrl,
  ];
  const footerHtml = `<p style="font-size: 12px; color: #999; margin-top: 28px; border-top: 1px solid #eee; padding-top: 14px; line-height: 1.5;">
        You're receiving this because you created a ZeroGEX account.
        <a href="${escapeHtml(opts.unsubUrl)}" style="color: #999; text-decoration: underline;">Unsubscribe from emails like this</a>.
      </p>`;

  const assistant = opts.aiAssistant ?? null;
  if (assistant) {
    const site = getAppUrl();
    // MCP connectors are a ChatGPT and Claude feature; for any other assistant
    // the step names the two it works in.
    const inside = assistant.name === 'ChatGPT' || assistant.name === 'Claude' ? assistant.name : 'ChatGPT or Claude';
    const steps: Array<{ lead: string; links: Array<{ href: string; label: string; before?: string }> }> = [
      {
        lead: "Today's levels: the gamma flip, call wall, put wall and max pain for SPX, SPY, QQQ, NDX, ES and NQ, on one page.",
        links: [
          { href: `${site}/spx-gamma-levels`, label: "See today's levels" },
          {
            href: `${site}/education/how-to-read-a-gamma-flip`,
            label: 'How to read a gamma flip',
            before: 'New to gamma levels? This short read explains what the flip and the walls mean:',
          },
        ],
      },
      ...(assistant.joinUrl
        ? [{
            lead: 'The same levels in your inbox before every open. One click:',
            links: [{ href: assistant.joinUrl, label: 'Send me the daily levels' }],
          }]
        : []),
      {
        lead: `The levels inside ${inside}. Add our free connector and it reads the real numbers instead of guessing at them:`,
        links: [{ href: `${site}/education/gamma-levels-in-claude`, label: `Set it up in ${inside}` }],
      },
    ];

    const text = [
      'Hello,',
      '',
      `I'm Michael, the founder of ZeroGEX. Looks like ${assistant.name} pointed you our way, so here are the quickest ways to get something out of it, all free:`,
      '',
      ...steps.flatMap((step, i) => [
        `${i + 1}. ${step.lead}`,
        ...step.links.flatMap((l) => (l.before ? [`   ${l.before}`, `   ${l.href}`] : [`   ${l.href}`])),
        '',
      ]),
      `When you want the live picture, levels that move with the market plus dealer flow and the signals, that's what the paid plans add. ${trialParagraph}`,
      pricingUrl,
      '',
      'If you have a question, just hit reply. I read every message myself.',
      '',
      'Best,',
      'Michael',
      'Founder, ZeroGEX',
      '',
      ...footerText,
    ].join('\n');

    const stepsHtml = steps
      .map(
        (step, i) => `<p style="margin: 0 0 14px;"><strong>${i + 1}.</strong> ${escapeHtml(step.lead)}<br>${step.links
          .map((l) =>
            l.before
              ? `<span style="color:#555;">${escapeHtml(l.before)}</span> <a href="${escapeHtml(l.href)}" style="color:#12283c; font-weight:600;">${escapeHtml(l.label)} &rarr;</a>`
              : `<a href="${escapeHtml(l.href)}" style="color:#12283c; font-weight:600;">${escapeHtml(l.label)} &rarr;</a>`,
          )
          .join('<br>')}</p>`,
      )
      .join('\n      ');

    const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>I'm Michael, the founder of ZeroGEX. Looks like ${escapeHtml(assistant.name)} pointed you our way, so here are the quickest ways to get something out of it, all free:</p>
      ${stepsHtml}
      <p>When you want the live picture, levels that move with the market plus dealer flow and the signals, that's what the paid plans add. ${escapeHtml(trialParagraph)}</p>
      <p style="margin: 24px 0;">
        <a href="${safePricingUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">See the plans</a>
      </p>
      <p>If you have a question, just hit reply. I read every message myself.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${footerHtml}
    </div>
  `.trim();
    return { subject, text, html };
  }

  const text = [
    'Hello,',
    '',
    "I'm Michael, the founder of ZeroGEX. I noticed you signed up for an account but haven't tried the full product yet\u00a0- wanted to reach out personally rather than route you through a generic marketing flow.",
    '',
    trialParagraph,
    '',
    "If you have a question, a hesitation, or feedback on what's missing\u00a0- just hit reply. I read every message myself, and customer notes are a big part of how I decide what to build next.",
    '',
    "If you're ready to get started:",
    pricingUrl,
    '',
    'Either way, thanks for giving ZeroGEX a look.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    ...footerText,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>I'm Michael, the founder of ZeroGEX. I noticed you signed up for an account but haven't tried the full product yet\u00a0- wanted to reach out personally rather than route you through a generic marketing flow.</p>
      <p>${escapeHtml(trialParagraph)}</p>
      <p>If you have a question, a hesitation, or feedback on what's missing\u00a0- just hit reply. I read every message myself, and customer notes are a big part of how I decide what to build next.</p>
      <p style="margin: 24px 0;">
        <a href="${safePricingUrl}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Choose your plan</a>
      </p>
      <p>Either way, thanks for giving ZeroGEX a look.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      ${footerHtml}
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendVerifiedNeverPaidEmail(to: string, opts: VerifiedNeverPaidEmailOptions) {
  const { subject, text, html } = renderVerifiedNeverPaidEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // One-click unsubscribe (RFC 8058), as on the reactivation email.
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Second-touch reactivation email for a verified-never-paid signup who ignored
// the first ~2h nudge (sendVerifiedNeverPaidEmail). Fired ~3 weeks later by
// scripts/send-reactivation.mts. One-shot per account (latch on
// users.reactivation_email_sent_at). This is the inactive-signup analog of the
// churned win-back: the first touch pitched the standard 7-day trial and didn't
// convert, so this one CHANGES the offer to an extended trial (`trialDays`,
// granted server-side at checkout for the ?reactivate=1 arrival) — the longer
// trial is the incentive, so there is deliberately no discount to muddy it.
//
// Unlike the transactional lifecycle nudges, this is a re-engagement send to
// someone who already passed once, so it carries a real marketing-unsubscribe
// affordance: a footer opt-out link plus the one-click List-Unsubscribe header
// (RFC 8058). `unsubUrl` is the signed per-user link the caller builds via
// core/unsubToken.ts buildUnsubUrl(); the sender excludes anyone already
// opted out before we ever get here.
export type ReactivationEmailOptions = { trialDays: number; unsubUrl: string };

// Pure render — no network. Returns subject + text + html so the same content
// can be delivered to a cold signup (sendReactivationEmail) or embedded in the
// founder's pre-send review digest (sendReactivationDigestEmail) without drift.
// Mirrors renderWinbackEmail.
export function renderReactivationEmail(opts: ReactivationEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  const trialDays = Math.max(1, Math.floor(opts.trialDays));
  const chargeDay = trialDays + 1;
  const ctaHref = `${getAppUrl()}/pricing?trial=1&reactivate=1`;
  const safeCtaHref = escapeHtml(ctaHref);
  const safeUnsub = escapeHtml(opts.unsubUrl);

  const subject = `I extended your ZeroGEX free trial to ${trialDays} days`;

  // Every recipient has never started a trial and never entered a card, so the
  // copy must not read as if either were already done. It used to say "I've set
  // your trial to a full 30 days" and "your card is on file", and a recipient
  // signed in, found no trial on the account, and wrote in asking where it was.
  // Say plainly that nothing runs until they activate, and that the card is
  // added at that step.
  //
  // The feature list names only what Basic includes. The extended trial
  // attaches to whichever plan they pick, so a Pro-only feature here (the
  // backtester and the TradeWorkz bots used to be) is a promise a Basic
  // trialer finds locked. Names match the Main Dashboard's own labels.
  const text = [
    'Hello,',
    '',
    "It's Michael, the founder of ZeroGEX. A little while back you created an account but never started the trial\u00a0- no worries, life gets busy. I'm reaching out one more time because I don't think 7 days was a fair test, and I'd rather fix that than lose you over it.",
    '',
    `So I've extended your free trial to a full ${trialDays} days. It hasn't started yet\u00a0- the clock starts only when you activate it below.`,
    '',
    "Same full access\u00a0- the live gamma flip, pin strike, and call and put walls for SPY, SPX, QQQ, NDX, ES and NQ; the Gamma Chart that draws them right on price; live options flow; and Today's Read, which tells you in plain English whether dealer hedging is likely to pin price or amplify its moves\u00a0- just a lot more room to see whether it earns a place in your routine.",
    '',
    'How the trial works, so nothing catches you off guard:',
    `  • ${trialDays} days of full access, starting the moment you activate.`,
    `  • You add a card when you activate, but it is NOT charged until day ${chargeDay}.`,
    '  • We email you 48 hours before that first charge\u00a0- it is never a surprise.',
    "  • If it's not for you, cancel from your account page before then and you won't be charged a cent.",
    '',
    `Start your ${trialDays}-day trial: ${ctaHref}`,
    '',
    "And if something specific held you back\u00a0- a missing feature, a question, price, or it just wasn't the right week\u00a0- hit reply and tell me. I read every message myself, and it genuinely shapes what I build next.",
    '',
    'Either way, thanks for giving ZeroGEX a look.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    '---',
    'You are receiving this because you created a ZeroGEX account.',
    `Unsubscribe from these emails: ${opts.unsubUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.55;">
      <p>Hello,</p>
      <p>It's Michael, the founder of ZeroGEX. A little while back you created an account but never started the trial\u00a0- no worries, life gets busy. I'm reaching out one more time because I don't think 7 days was a fair test, and I'd rather fix that than lose you over it.</p>
      <p style="background: #fff8e1; border-left: 3px solid #f5b400; padding: 12px 14px; margin: 20px 0; font-size: 17px;">So I've extended your free trial to a full <strong>${trialDays} days</strong>.<br><span style="font-size: 15px;">It hasn't started yet\u00a0- the clock starts only when you activate it below.</span></p>
      <p>Same full access\u00a0- the live gamma flip, pin strike, and call and put walls for SPY, SPX, QQQ, NDX, ES and NQ; the Gamma Chart that draws them right on price; live options flow; and Today's Read, which tells you in plain English whether dealer hedging is likely to pin price or amplify its moves\u00a0- just a lot more room to see whether it earns a place in your routine.</p>
      <p style="margin: 16px 0 4px;">How the trial works, so nothing catches you off guard:</p>
      <ul style="padding-left: 20px; margin: 4px 0 16px;">
        <li style="margin: 0 0 8px;"><strong>${trialDays} days</strong> of full access, starting the moment you activate.</li>
        <li style="margin: 0 0 8px;">You add a card when you activate, but it is <strong>not charged until day ${chargeDay}</strong>.</li>
        <li style="margin: 0 0 8px;">We email you <strong>48 hours before</strong> that first charge\u00a0- it is never a surprise.</li>
        <li style="margin: 0 0 8px;">If it's not for you, cancel from your account page before then and you won't be charged a cent.</li>
      </ul>
      <p style="margin: 24px 0;">
        <a href="${safeCtaHref}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Start my ${trialDays}-day trial</a>
      </p>
      <p>And if something specific held you back\u00a0- a missing feature, a question, price, or it just wasn't the right week\u00a0- hit reply and tell me. I read every message myself, and it genuinely shapes what I build next.</p>
      <p>Either way, thanks for giving ZeroGEX a look.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="margin: 28px 0 0; padding-top: 14px; border-top: 1px solid #e8e8e8; font-size: 12px; color: #8a8a8a; line-height: 1.5;">
        You're receiving this because you created a ZeroGEX account.
        <a href="${safeUnsub}" style="color: #8a8a8a; text-decoration: underline;">Unsubscribe from these emails</a>.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendReactivationEmail(to: string, opts: ReactivationEmailOptions) {
  const { subject, text, html } = renderReactivationEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // One-click unsubscribe (RFC 8058) — this is a re-engagement send, so make
    // opting out a single tap for the recipient and the mailbox provider alike.
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Pre-send review digest to the founder (scripts/send-reactivation.mts
// --digest). Lists exactly who the reactivation email WOULD go to this run and
// embeds the rendered draft, but sends nothing to those users — the real send is
// a separate, deliberate `make reactivation YES=1`. Mirrors sendWinbackDigestEmail.
export async function sendReactivationDigestEmail(
  to: string,
  opts: {
    recipients: string[];
    sendCommand: string;
    trialDays: number;
    draft: { subject: string; text: string; html: string };
  },
) {
  const { recipients, sendCommand, trialDays, draft } = opts;
  const count = recipients.length;
  const subject = `[ZeroGEX] Reactivation review — ${count} cold signup${count === 1 ? '' : 's'} ready (${trialDays}-day trial)`;

  const listText =
    recipients.length > 0 ? recipients.map((e) => `  - ${e}`).join('\n') : '  (none)';
  const text = [
    `${count} cold verified-never-paid signup${count === 1 ? '' : 's'} are eligible for the reactivation email this run.`,
    `Offer: extended ${trialDays}-day free trial.`,
    '',
    'Nothing has been sent yet. To send to everyone below, run:',
    `  ${sendCommand}`,
    '',
    `Recipients (${count}):`,
    listText,
    '',
    '======================================================',
    'DRAFT that will be sent (subject + body):',
    `Subject: ${draft.subject}`,
    '======================================================',
    '',
    draft.text,
  ].join('\n');

  const safeList =
    recipients.length > 0
      ? recipients.map((e) => `<li style="margin:2px 0;">${escapeHtml(e)}</li>`).join('')
      : '<li style="margin:2px 0; color:#999;">(none)</li>';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 640px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <h1 style="font-size: 18px; margin: 0 0 6px;">Reactivation review &mdash; ${count} eligible</h1>
      <p style="margin: 0 0 4px; color: #444;">Offer: extended <strong>${trialDays}-day</strong> free trial. Nothing has been sent yet.</p>
      <p style="margin: 0 0 16px; color: #444;">To send to everyone listed, run:<br>
        <code style="display:inline-block; margin-top:6px; background:#f5f5f5; padding:6px 10px; border-radius:6px; font-size:13px;">${escapeHtml(sendCommand)}</code>
      </p>
      <h2 style="font-size: 14px; margin: 18px 0 6px;">Recipients (${count})</h2>
      <ul style="padding-left: 18px; margin: 0 0 20px; font-size: 13px; color: #333;">${safeList}</ul>
      <div style="border: 1px solid #e5e5e5; border-radius: 10px; overflow: hidden;">
        <div style="background: #f5b400; color: #000; font-weight: 700; font-size: 13px; padding: 8px 12px;">
          DRAFT PREVIEW &mdash; Subject: ${escapeHtml(draft.subject)}
        </div>
        <div style="padding: 4px 8px;">${draft.html}</div>
      </div>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Nudge for a user who registered but never clicked the verification link.
// Copy is deliberately about VERIFICATION, not a discount or a hard trial
// pitch: an unverified account is procedurally blocked from checkout (see
// app/api/billing/checkout/route.ts), so the single next step that unlocks
// everything — including the free trial — is confirming the email. `verifyUrl`
// is a freshly-minted, 24h single-use verify link (the original signup token
// has almost certainly expired by the time this fires). Sent at most once per
// account; see scripts/send-verify-reminders.mts.
export async function sendVerifyReminderEmail(
  to: string,
  verifyUrl: string,
  // New Basic trials start without a card (core/noCardTrial.ts). The caller
  // reads BILLING_NO_CARD_TRIAL.
  opts: { noCardTrial?: boolean } = {},
) {
  const safeLink = escapeHtml(verifyUrl);
  const subject = 'Finish setting up your ZeroGEX account';
  const trialParagraph = opts.noCardTrial
    ? 'Confirming your email unlocks everything. You can then start with a 7-day free trial on Basic with no card needed (add one before it ends to keep your plan, or let it end and pay nothing), or pick any other plan with a 7-day money-back guarantee.'
    : 'Confirming your email unlocks everything. You can then start with a 7-day free trial on Basic (no charge until the trial ends: card on file but not charged until day 8, a heads-up email 48 hours before the first payment, and one-click cancel any time inside the trial), or pick any other plan with a 7-day money-back guarantee.';

  const text = [
    'Hello,',
    '',
    "I'm Michael, the founder of ZeroGEX. You created an account but the email address was never confirmed, so the account is still only half-set-up\u00a0- and right now that's the one thing standing between you and the product.",
    '',
    trialParagraph,
    '',
    'Confirm your email with this link (it expires in 24 hours):',
    verifyUrl,
    '',
    "If you didn't create a ZeroGEX account, you can safely ignore this\u00a0- nothing further will happen. And if something went wrong or you have a question, just hit reply; I read every message myself.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>I'm Michael, the founder of ZeroGEX. You created an account but the email address was never confirmed, so the account is still only half-set-up\u00a0- and right now that's the one thing standing between you and the product.</p>
      <p>${escapeHtml(trialParagraph)}</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Confirm my email</a>
      </p>
      <p style="font-size: 13px; color: #555;">Or copy this URL into your browser:<br><span style="word-break: break-all;">${safeLink}</span></p>
      <p style="font-size: 13px; color: #555;">This link expires in 24 hours.</p>
      <p>If you didn't create a ZeroGEX account, you can safely ignore this\u00a0- nothing further will happen. And if something went wrong or you have a question, just hit reply; I read every message myself.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

/**
 * The free pre-open levels digest.
 *
 * A thin wrapper: everything about what the email SAYS is decided by
 * core/dailyLevelsDigest.ts, which is pure and unit-tested. This adds only the
 * transport and the one-click unsubscribe headers.
 *
 * List-Unsubscribe is NOT optional here, unlike on the confirmation. This is a
 * recurring bulk send to an audience with no account, which is exactly the
 * traffic Gmail and Apple Mail expect those headers on; without them the
 * native "Unsubscribe" button does not appear and a reader who wants out
 * reaches for "report spam" instead. A complaint costs the sending domain's
 * reputation, and that domain also carries the receipts, trial reminders and
 * payment-failure mail this business depends on.
 *
 * Throws a ResendSendError rather than a bare Error so the send script can
 * tell a 429 (wait and retry) from a bad address (don't). Same message text.
 */
/**
 * Today's Read before the open, to a member (scripts/send-preopen-read.mts;
 * the words are core/preopenRead.ts). The List-Unsubscribe pair points at the
 * member's own signed stop link, whose POST is the RFC 8058 one-click endpoint
 * (app/preopen-read/stop), so a mail client's native Unsubscribe button stops
 * this email and nothing else. Throws a classified error (resendSendError) so
 * the send loop can tell a 429 worth waiting out from a failure that would
 * repeat.
 */
export async function sendPreopenReadEmail(
  to: string,
  opts: { subject: string; text: string; html: string; stopUrl: string },
) {
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject: opts.subject,
    text: opts.text,
    html: opts.html,
    headers: {
      'List-Unsubscribe': `<${opts.stopUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw resendSendError(result.error, result.headers);
  }
}

export async function sendDailyLevelsEmail(
  to: string,
  opts: { subject: string; text: string; html: string; unsubUrl: string },
) {
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject: opts.subject,
    text: opts.text,
    html: opts.html,
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw resendSendError(result.error, result.headers);
  }
}

/**
 * Double opt-in confirmation for the free daily levels email.
 *
 * TRANSACTIONAL IN TONE AND CONTENT. No Folds of Honor footer, no trial pitch,
 * no product tour — this is the one message we are allowed to send an address
 * that has not yet consented, so it does exactly one job and asks for exactly
 * one click. Anything else in here would be marketing sent without permission,
 * which is the thing double opt-in exists to avoid.
 *
 * Also deliberately absent: any statement of who subscribed or from where. The
 * address may have been typed by someone else, and this mail is what lets the
 * real owner refuse. Telling them what was submitted on their behalf is the
 * only useful thing it can say; naming an IP or a name would just be leaking
 * whatever the submitter typed.
 *
 * No List-Unsubscribe header. There is nothing to unsubscribe from yet — the
 * subscription does not exist until the link below is clicked, and ignoring
 * this email IS the opt-out. The digest itself carries the header.
 */
export async function sendLevelsConfirmationEmail(to: string, confirmUrl: string) {
  const safeLink = escapeHtml(confirmUrl);
  const subject = 'Confirm your free ZeroGEX daily levels email';

  const text = [
    'Someone asked for the free ZeroGEX daily levels email to be sent to this address.',
    '',
    'If that was you, confirm with this link:',
    confirmUrl,
    '',
    'What you get: one email each trading morning before the open, with the gamma flip, call wall, put wall, max pain and net GEX for SPX, SPY, QQQ, NDX, ES and NQ. Free, and you can unsubscribe from the bottom of any one of them.',
    '',
    "If this wasn't you, ignore this email. Nothing was subscribed and nothing further will be sent\u00a0- the address is only added once the link above is clicked.",
    '',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Someone asked for the free ZeroGEX daily levels email to be sent to this address.</p>
      <p>If that was you, confirm below:</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Confirm and start receiving it</a>
      </p>
      <p style="font-size: 13px; color: #555;">Or copy this URL into your browser:<br><span style="word-break: break-all;">${safeLink}</span></p>
      <p><strong>What you get:</strong> one email each trading morning before the open, with the gamma flip, call wall, put wall, max pain and net GEX for SPX, SPY, QQQ, NDX, ES and NQ. Free, and you can unsubscribe from the bottom of any one of them.</p>
      <p style="font-size: 13px; color: #555;">If this wasn't you, ignore this email. Nothing was subscribed and nothing further will be sent\u00a0- the address is only added once the link above is clicked.</p>
      <p>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export async function sendPasswordResetEmail(to: string, link: string) {
  const safeLink = escapeHtml(link);
  const subject = 'Reset your ZeroGEX password';
  const text = [
    'Someone requested a password reset for your ZeroGEX account.',
    '',
    'If that was you, open this link to set a new password:',
    link,
    '',
    'This link expires in 30 minutes and can only be used once.',
    '',
    "If you didn't request this, you can safely ignore this email\u00a0- your password will not change.",
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h1 style="font-size: 20px; margin: 0 0 16px;">Reset your ZeroGEX password</h1>
      <p>Someone requested a password reset for your ZeroGEX account.</p>
      <p>If that was you, click the button below to set a new password:</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Reset password</a>
      </p>
      <p style="font-size: 13px; color: #555;">Or copy this URL into your browser:<br><span style="word-break: break-all;">${safeLink}</span></p>
      <p style="font-size: 13px; color: #555;">This link expires in 30 minutes and can only be used once.</p>
      <p style="font-size: 13px; color: #555;">If you didn't request this, you can safely ignore this email\u00a0- your password will not change.</p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

/**
 * Notification email for a TradeWorkz bot entering or exiting a position.
 *
 * Called by scripts/tradeworkz-notify-deliver.mts once per queued
 * ``tw_notifications_log`` row with ``channel='email'``. The payload
 * shape mirrors what the reconciler writes on entry / exit — see
 * src/tradeworkz/reconciler.py. The email is intentionally short —
 * followers ask for an alert, not a novel — and links back to
 * /trading-signals for the full drilldown.
 */
export type TradeworkzEventType = 'entry' | 'exit' | 'add' | 'cut' | 'stopped' | 'target';

export interface TradeworkzEmailPayload {
  underlying?: string;
  direction?: 'bullish' | 'bearish' | string;
  strategy_type?: string;
  outcome?: 'win' | 'loss' | 'scratch' | string;
  realized_pnl?: number;
  pnl_percent?: number;
  reason?: string;
  contracts?: number;
  entry_price?: number;
  exit_price?: number;
  target_price?: number;
  stop_price?: number;
  conviction?: number;
  rationale?: string;
}

function tw_fmtMoneySigned(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '+';
  // Promote to M once the rounded K representation would hit 1000.00
  // — same rounding-boundary rule as fmtMoney in app/trading-signals/
  // format.ts, so a $999,999.99 amount reads "$1.00M" instead of the
  // visually-indistinguishable "$1000.00K".
  if (abs >= 999_995) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

function tw_fmtPct(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

function tw_fmtPrice(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  return `$${v.toFixed(2)}`;
}

function tw_outcomeChip(outcome: string | undefined): { label: string; color: string; bg: string } {
  if (outcome === 'win') return { label: 'WIN', color: '#0F7A3A', bg: '#DBF3E4' };
  if (outcome === 'loss') return { label: 'LOSS', color: '#A31226', bg: '#FBE1E5' };
  return { label: 'SCRATCH', color: '#374151', bg: '#E5E7EB' };
}

export async function sendTradeworkzNotification(
  to: string,
  args: {
    botId: string;
    botDisplayName: string;
    eventType: TradeworkzEventType | string;
    payload: TradeworkzEmailPayload;
    dashboardUrl?: string;
  },
) {
  const { botDisplayName, eventType, payload } = args;
  const dashboardUrl = args.dashboardUrl ?? `${getAppUrl()}/trading-signals`;
  const isExit = eventType === 'exit' || eventType === 'stopped' || eventType === 'target';
  const isEntry = eventType === 'entry';
  const dirText =
    payload.direction === 'bullish'
      ? 'LONG'
      : payload.direction === 'bearish'
        ? 'SHORT'
        : (payload.direction || 'NEUTRAL').toUpperCase();
  const underlying = payload.underlying ?? 'SPY';

  const subject = isExit
    ? `${botDisplayName} closed ${dirText} ${underlying} ${tw_fmtMoneySigned(payload.realized_pnl ?? null)} (${tw_fmtPct(payload.pnl_percent ?? null)})`
    : isEntry
      ? `${botDisplayName} opened ${dirText} ${underlying} · ${payload.contracts ?? '?'} contracts @ ${tw_fmtPrice(payload.entry_price ?? null)}`
      : `${botDisplayName} - ${eventType.toUpperCase()} on ${underlying}`;

  const textLines: string[] = [];
  textLines.push(`${botDisplayName} · ${eventType.toUpperCase()}`);
  textLines.push('');
  textLines.push(`Underlying: ${underlying}`);
  textLines.push(`Direction: ${dirText}`);
  if (payload.strategy_type) textLines.push(`Structure: ${payload.strategy_type}`);
  if (payload.contracts !== undefined) textLines.push(`Contracts: ${payload.contracts}`);
  if (isEntry) {
    if (payload.entry_price !== undefined) textLines.push(`Entry: ${tw_fmtPrice(payload.entry_price)}`);
    if (payload.target_price !== undefined) textLines.push(`Target: ${tw_fmtPrice(payload.target_price)}`);
    if (payload.stop_price !== undefined) textLines.push(`Stop: ${tw_fmtPrice(payload.stop_price)}`);
    if (payload.conviction !== undefined) textLines.push(`Conviction: ${(payload.conviction * 100).toFixed(0)}%`);
  }
  if (isExit) {
    if (payload.entry_price !== undefined) textLines.push(`Entry: ${tw_fmtPrice(payload.entry_price)}`);
    if (payload.exit_price !== undefined) textLines.push(`Exit: ${tw_fmtPrice(payload.exit_price)}`);
    textLines.push(`P&L: ${tw_fmtMoneySigned(payload.realized_pnl ?? null)} (${tw_fmtPct(payload.pnl_percent ?? null)})`);
    if (payload.outcome) textLines.push(`Outcome: ${payload.outcome.toUpperCase()}`);
    if (payload.reason) textLines.push(`Reason: ${payload.reason}`);
  }
  if (payload.rationale) {
    textLines.push('');
    textLines.push(payload.rationale);
  }
  textLines.push('');
  textLines.push(`Open the dashboard: ${dashboardUrl}`);
  textLines.push('');
  textLines.push('You are receiving this because you followed this bot on TradeWorkz™. Manage or unfollow from the dashboard.');

  const outcome = tw_outcomeChip(payload.outcome);
  const safeUrl = escapeHtml(dashboardUrl);
  const safeBotName = escapeHtml(botDisplayName);
  const safeReason = payload.reason ? escapeHtml(payload.reason) : null;
  const safeStrategy = payload.strategy_type ? escapeHtml(payload.strategy_type) : null;
  const safeRationale = payload.rationale ? escapeHtml(payload.rationale) : null;
  const headline = isExit
    ? `${safeBotName} closed a ${dirText} ${escapeHtml(underlying)} trade`
    : isEntry
      ? `${safeBotName} opened a ${dirText} ${escapeHtml(underlying)} trade`
      : `${safeBotName}\u00a0- ${eventType.toUpperCase()} on ${escapeHtml(underlying)}`;
  const headerColor = isExit && payload.outcome
    ? payload.outcome === 'win' ? '#0F7A3A' : payload.outcome === 'loss' ? '#A31226' : '#374151'
    : '#003F5C';

  const rows: Array<{ label: string; value: string; tone?: string }> = [];
  if (payload.strategy_type) rows.push({ label: 'Structure', value: safeStrategy! });
  if (payload.contracts !== undefined) rows.push({ label: 'Contracts', value: String(payload.contracts) });
  if (isEntry) {
    if (payload.entry_price !== undefined) rows.push({ label: 'Entry', value: tw_fmtPrice(payload.entry_price) });
    if (payload.target_price !== undefined) rows.push({ label: 'Target', value: tw_fmtPrice(payload.target_price) });
    if (payload.stop_price !== undefined) rows.push({ label: 'Stop', value: tw_fmtPrice(payload.stop_price) });
    if (payload.conviction !== undefined) rows.push({ label: 'Conviction', value: `${(payload.conviction * 100).toFixed(0)}%` });
  } else if (isExit) {
    if (payload.entry_price !== undefined) rows.push({ label: 'Entry', value: tw_fmtPrice(payload.entry_price) });
    if (payload.exit_price !== undefined) rows.push({ label: 'Exit', value: tw_fmtPrice(payload.exit_price) });
    rows.push({
      label: 'Realized P&L',
      value: `${tw_fmtMoneySigned(payload.realized_pnl ?? null)} (${tw_fmtPct(payload.pnl_percent ?? null)})`,
      tone: (payload.realized_pnl ?? 0) >= 0 ? '#0F7A3A' : '#A31226',
    });
    if (safeReason) rows.push({ label: 'Reason', value: safeReason });
  }

  const rowsHtml = rows
    .map(
      (r) => `
        <tr>
          <td style="padding:6px 0; color:#6b7280; font-size:13px; width:120px;">${r.label}</td>
          <td style="padding:6px 0; color:${r.tone ?? '#111827'}; font-size:13px; font-weight:500; text-align:right; font-variant-numeric: tabular-nums;">${r.value}</td>
        </tr>`,
    )
    .join('');

  const outcomeBadge = isExit && payload.outcome
    ? `<span style="display:inline-block; margin-left:8px; padding:2px 8px; border-radius:9999px; background:${outcome.bg}; color:${outcome.color}; font-size:11px; font-weight:600; letter-spacing:0.03em;">${outcome.label}</span>`
    : '';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <div style="border-top: 3px solid ${headerColor}; padding-top: 20px;">
        <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #6b7280; margin-bottom: 6px;">
          TradeWorkz&trade; ${eventType.toUpperCase()}${outcomeBadge}
        </div>
        <h1 style="font-size: 18px; font-weight: 600; color: #111827; margin: 0 0 16px;">${headline}</h1>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">${rowsHtml}</table>
        ${safeRationale ? `<p style="font-size: 13px; color: #4b5563; border-left: 3px solid #e5e7eb; padding-left: 10px; margin: 16px 0;">${safeRationale}</p>` : ''}
        <p style="margin: 24px 0;">
          <a href="${safeUrl}" style="display: inline-block; padding: 10px 18px; background: ${headerColor}; color: #ffffff; font-weight: 600; text-decoration: none; border-radius: 8px; font-size: 14px;">Open dashboard</a>
        </p>
      </div>
      <p style="font-size: 11px; color: #9ca3af; margin-top: 32px; line-height: 1.5;">
        You are receiving this because you followed ${safeBotName} on TradeWorkz&trade;. Manage channels or unfollow from the bot card on the dashboard.
      </p>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text: textLines.join('\n'),
    html,
  });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Wall alerts — a member's Call/Put Wall hit / break / hold alerts, batched per
// member per delivery pass. The copy is built by core/wallAlertEmail.ts (pure,
// unit-tested in tests/wallAlerts.test.ts); this adds only the transport.
//
// Carries the RFC 8058 one-click unsubscribe headers: an alert stream is
// exactly the recurring mail Gmail and Apple expect them on, and a reader who
// cannot find "unsubscribe" reaches for "report spam" instead, which costs the
// domain that also carries receipts and payment mail. The link switches off
// wall-alert EMAIL only (app/alerts/unsubscribe); in-app alerts and every
// other email are untouched.
//
// Throws a ResendSendError so scripts/wall-alerts-deliver.mts can tell a
// retryable failure (429, 5xx, no response) from one that will never succeed.
// ---------------------------------------------------------------------------
export async function sendWallAlertEmail(
  to: string,
  opts: Omit<WallAlertEmailOptions, 'appUrl'> & { appUrl?: string },
) {
  const { subject, text, html } = buildWallAlertEmail({ ...opts, appUrl: opts.appUrl ?? getAppUrl() });
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw resendSendError(result.error, result.headers);
  }
}

// ---------------------------------------------------------------------------
// Return-intent — the reply to a churned member who came back to the site on
// their own. Sent by scripts/send-return-intent.mts; see core/returnIntent.ts
// for the eligibility matrix and for why this one throttles on a COOLDOWN
// rather than latching once per account like every other nudge.
//
// Two deliberate omissions, both of which would be easy points to add and both
// of which would make this worse:
//
//   NO DISCOUNT. This member walked back to the site unprompted. Paying someone
//   to do a thing they are already doing erodes margin on the most likely
//   conversion in the book — the same reasoning core/trialOffer.ts uses to
//   refuse stacking a second coupon on a member who already has an intro rate.
//   The 25% save (core/retentionOffer.ts) stays available for a later touch if
//   this one doesn't land.
//
//   NO CLAIM ABOUT WHAT THEY LOOKED AT. The sweep knows they logged in; it does
//   not know which page they wanted, because proxy.ts redirects at the edge
//   before any page renders. The returning-member wall names it (it has the
//   ?path= param); this email doesn't, and says nothing it can't stand behind.
// ---------------------------------------------------------------------------

export type ReturnIntentEmailOptions = {
  // Which objection to answer, derived from the member's own cancellation
  // survey by core/returnIntent.ts returnIntentAngle(). 'neutral' addresses
  // none, which is correct when they never told us.
  angle: ReturnAngle;
  // Already filtered to what shipped after THIS member left, newest first, by
  // core/winbackHighlights.ts. The mailer does no date logic of its own.
  highlights: WinbackHighlight[];
  // How many of the above are genuinely new to them. Governs the subject line
  // and the framing: claiming "here's what's changed" to someone who left last
  // week is a promise the bullets underneath immediately break.
  freshCount: number;
  // A redeemed founding rate survives a lapse and is re-applied at checkout
  // (core/foundingRestore.ts). Most lapsed founders have no idea.
  foundingMember: boolean;
  // Signed per-user opt-out link from core/unsubToken.ts buildUnsubUrl().
  unsubUrl: string;
};

// The one paragraph that answers the reason they gave on the way out. Returns
// null for 'neutral' — an email that invents an objection tells the reader it
// is automated and wrong, which is worse than one that addresses none.
function returnAngleParagraph(angle: ReturnAngle): { text: string; html: string } | null {
  switch (angle) {
    case 'price':
      return {
        text:
          "You said the price was the problem, so I'll be straight about it: the monthly rate is what it is, but annual billing brings the effective monthly cost down a long way, and the side-by-side is right there on the pricing page. I'd rather have you on the plan that actually fits than not have you here at all.",
        html:
          "You said the price was the problem, so I'll be straight about it: the monthly rate is what it is, but <strong>annual billing</strong> brings the effective monthly cost down a long way, and the side-by-side is right there on the pricing page. I'd rather have you on the plan that actually fits than not have you here at all.",
      };
    case 'features':
      return {
        text:
          "You left because something you needed wasn't there. Some of it may be now\u00a0- the list below is what's shipped since. If the specific thing you wanted still isn't on it, hit reply and tell me what it is. That's not a courtesy line; it is genuinely how I pick what to build next.",
        html:
          "You left because something you needed wasn't there. Some of it may be now\u00a0- the list below is what's shipped since. If the specific thing you wanted still isn't on it, <strong>hit reply and tell me what it is</strong>. That's not a courtesy line; it is genuinely how I pick what to build next.",
      };
    case 'complexity':
      return {
        text:
          "You said it was more than you needed, and that's fair\u00a0- there is a lot on the screen. If you do come back, start with Today's Read on the dashboard and ignore everything else: one screen, one paragraph, the levels that actually matter for the session. The rest is there when you want it and invisible when you don't.",
        html:
          "You said it was more than you needed, and that's fair\u00a0- there is a lot on the screen. If you do come back, start with <strong>Today's Read</strong> on the dashboard and ignore everything else: one screen, one paragraph, the levels that actually matter for the session. The rest is there when you want it and invisible when you don't.",
      };
    case 'unused':
      return {
        text:
          "You said you weren't really using it, which is the most honest reason to leave and the one I can argue with least. The one thing I'd point you at is the Daily Gamma Forecast\u00a0- it lands before the open and takes a minute to read, so it earns its keep on the days you never open the charts at all.",
        html:
          "You said you weren't really using it, which is the most honest reason to leave and the one I can argue with least. The one thing I'd point you at is the <strong>Daily Gamma Forecast</strong>\u00a0- it lands before the open and takes a minute to read, so it earns its keep on the days you never open the charts at all.",
      };
    case 'switched':
      return {
        text:
          "You moved to something else. If it's working, genuinely\u00a0- stay. I'd rather you had the right tool than the loyal one. If it's only mostly working, here's what's changed on our side since you left.",
        html:
          "You moved to something else. If it's working, genuinely\u00a0- stay. I'd rather you had the right tool than the loyal one. If it's only <em>mostly</em> working, here's what's changed on our side since you left.",
      };
    default:
      return null;
  }
}

// Pure render — no network. Returns subject + text + html so the same content
// can go to a member (sendReturnIntentEmail) or be embedded in the founder's
// pre-send review digest (sendReturnIntentDigestEmail) without drift. Mirrors
// renderWinbackEmail / renderReactivationEmail.
export function renderReturnIntentEmail(opts: ReturnIntentEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  const hasFresh = opts.freshCount > 0;
  const ctaHref = `${getAppUrl()}/pricing`;
  const safeCtaHref = escapeHtml(ctaHref);
  const safeUnsubUrl = escapeHtml(opts.unsubUrl);

  const subject = hasFresh
    ? "What's changed at ZeroGEX since you left"
    : 'Your ZeroGEX account is still here';

  const angle = returnAngleParagraph(opts.angle);

  const foundingText = opts.foundingMember
    ? "One thing you may not know: you're a Founding Member, and that rate is still yours. It re-applies automatically if you resubscribe\u00a0- founding pricing closed to new members, but it never closed to the people who took it."
    : null;
  const foundingHtml = opts.foundingMember
    ? "One thing you may not know: <strong>you're a Founding Member, and that rate is still yours.</strong> It re-applies automatically if you resubscribe\u00a0- founding pricing closed to new members, but it never closed to the people who took it."
    : null;

  const listHeadingText = hasFresh
    ? "Here's what's shipped since you left:"
    : "In case it's useful, here's what we've been building:";

  const text = [
    'Hello,',
    '',
    "I noticed your ZeroGEX account was active again recently, and I'd rather reach out myself than let you bump into a paywall and quietly leave.",
    '',
    "Your account is exactly as you left it\u00a0- the layouts, the symbols, the settings are all still on it. Nothing was deleted when the subscription ended, and resubscribing turns it all back on as it was.",
    ...(angle ? ['', angle.text] : []),
    ...(foundingText ? ['', foundingText] : []),
    '',
    listHeadingText,
    '',
    ...opts.highlights.map((h) => `  • ${h.title}\u00a0- ${h.body}`),
    '',
    `Pick up where you left off: ${ctaHref}`,
    '',
    "And if the answer is no, that's completely fine\u00a0- no follow-up sequence, no countdown timer. You can reply to this and tell me what's missing, or ignore it entirely and I'll leave you alone.",
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
    '',
    '—',
    "You're receiving this because you have a ZeroGEX account. Unsubscribe from emails like this:",
    opts.unsubUrl,
  ].join('\n');

  const highlightsHtml = opts.highlights
    .map(
      (h) =>
        `<li style="margin: 0 0 10px;"><strong>${escapeHtml(h.title)}</strong>\u00a0- ${escapeHtml(h.body)}</li>`,
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.55;">
      <p>Hello,</p>
      <p>I noticed your ZeroGEX account was active again recently, and I'd rather reach out myself than let you bump into a paywall and quietly leave.</p>
      <p>Your account is exactly as you left it\u00a0- the layouts, the symbols, the settings are all still on it. Nothing was deleted when the subscription ended, and resubscribing turns it all back on as it was.</p>
      ${angle ? `<p>${angle.html}</p>` : ''}
      ${foundingHtml ? `<p style="background: #fff8e1; border-left: 3px solid #f5b400; padding: 12px 14px; margin: 20px 0;">${foundingHtml}</p>` : ''}
      <p>${escapeHtml(listHeadingText)}</p>
      <ul style="padding-left: 20px; margin: 12px 0;">${highlightsHtml}</ul>
      <p style="margin: 24px 0;">
        <a href="${safeCtaHref}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #000; font-weight: 600; text-decoration: none; border-radius: 8px;">Pick up where you left off</a>
      </p>
      <p>And if the answer is no, that's completely fine\u00a0- no follow-up sequence, no countdown timer. You can reply to this and tell me what's missing, or ignore it entirely and I'll leave you alone.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
      <p style="font-size: 12px; color: #999; margin-top: 28px; border-top: 1px solid #eee; padding-top: 14px; line-height: 1.5;">
        You're receiving this because you have a ZeroGEX account.
        <a href="${safeUnsubUrl}" style="color: #999; text-decoration: underline;">Unsubscribe from emails like this</a>.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendReturnIntentEmail(to: string, opts: ReturnIntentEmailOptions) {
  const { subject, text, html } = renderReturnIntentEmail(opts);

  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // One-click unsubscribe (RFC 8058), same as the reactivation send: this is
    // re-engagement mail, so opting out must be one tap for the recipient and
    // machine-readable for the mailbox provider.
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// Pre-send review digest to the founder (scripts/send-return-intent.mts
// --digest). Lists exactly who would be mailed this run, with the reason each
// member gave when they left, and embeds one rendered draft. Sends nothing to
// those members — the real send is a separate, deliberate `make return-intent YES=1`.
// Mirrors sendWinbackDigestEmail / sendReactivationDigestEmail.
export async function sendReturnIntentDigestEmail(
  to: string,
  opts: {
    recipients: Array<{ email: string; angle: string; lastLoginAt: string; churnedAt: string }>;
    sendCommand: string;
    draft: { subject: string; text: string; html: string };
  },
) {
  const { recipients, sendCommand, draft } = opts;
  const count = recipients.length;
  const subject = `[ZeroGEX] Return-intent review — ${count} returning member${count === 1 ? '' : 's'} ready`;

  const describe = (r: (typeof recipients)[number]) =>
    `${r.email} — left ${r.churnedAt.slice(0, 10)}, back ${r.lastLoginAt.slice(0, 10)}, angle: ${r.angle}`;
  const listText = count > 0 ? recipients.map((r) => `  - ${describe(r)}`).join('\n') : '  (none)';

  const text = [
    `${count} churned member${count === 1 ? ' has' : 's have'} logged back in and not been answered.`,
    '',
    'Nothing has been sent yet. To send to everyone below, run:',
    `  ${sendCommand}`,
    '',
    `Recipients (${count}):`,
    listText,
    '',
    '======================================================',
    'DRAFT that will be sent (subject + body shown for the first recipient;',
    'the angle paragraph and the highlight list vary per member):',
    `Subject: ${draft.subject}`,
    '======================================================',
    '',
    draft.text,
  ].join('\n');

  const safeList =
    count > 0
      ? recipients.map((r) => `<li style="margin:2px 0;">${escapeHtml(describe(r))}</li>`).join('')
      : '<li style="margin:2px 0; color:#999;">(none)</li>';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 640px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <h1 style="font-size: 18px; margin: 0 0 6px;">Return-intent review &mdash; ${count} eligible</h1>
      <p style="margin: 0 0 16px; color: #444;">These members churned, came back to the site, and have not been answered. Nothing has been sent yet. To send to everyone listed, run:<br>
        <code style="display:inline-block; margin-top:6px; background:#f5f5f5; padding:6px 10px; border-radius:6px; font-size:13px;">${escapeHtml(sendCommand)}</code>
      </p>
      <h2 style="font-size: 14px; margin: 18px 0 6px;">Recipients (${count})</h2>
      <ul style="padding-left: 18px; margin: 0 0 20px; font-size: 13px; color: #333;">${safeList}</ul>
      <div style="border: 1px solid #e5e5e5; border-radius: 10px; overflow: hidden;">
        <div style="background: #f5b400; color: #000; font-weight: 700; font-size: 13px; padding: 8px 12px;">
          DRAFT PREVIEW &mdash; Subject: ${escapeHtml(draft.subject)}
        </div>
        <div style="padding: 4px 8px;">${draft.html}</div>
      </div>
    </div>
  `.trim();

  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// ---------------------------------------------------------------------------
// 7-day money-back guarantee
// ---------------------------------------------------------------------------

export type MoneyBackRefundEmailOptions = {
  // "$115.00" — what was refunded, formatted by the caller from the refunds
  // Stripe actually created.
  amountFormatted: string;
  // "Pro (quarterly)".
  planLabel: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  // The reason they picked when asking for the refund (a Stripe feedback enum
  // value), and anything they typed. They decide the email's closing question.
  feedback?: string | null;
  comment?: string | null;
};

// Confirmation to the member that the guarantee was honored: how much, to
// which card, that the plan is canceled and access has ended, and — because
// the guarantee is once per customer — that a future subscription is paid
// without it. Deliberately no pitch to stay: they asked to leave. It closes on
// the same question their reason gets in the cancellation email (leavingAsk),
// so nobody has to write to them by hand unless they typed something.
export function buildMoneyBackRefundEmail(opts: MoneyBackRefundEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  const brand = opts.cardBrand ? opts.cardBrand.charAt(0).toUpperCase() + opts.cardBrand.slice(1) : null;
  const card = opts.cardLast4 ? `your ${brand ?? 'card'} ending in ${opts.cardLast4}` : 'your original payment method';
  const subject = 'Your ZeroGEX refund is on its way';
  const refundLine = `We've refunded ${opts.amountFormatted} to ${card} under our 7-day money-back guarantee. Depending on your bank it usually appears within 5-10 business days.`;
  const cancelLine = `Your ${opts.planLabel} subscription has been canceled and your paid access has ended. Nothing further will be charged.`;
  const onceLine = "The guarantee is one refund per customer, so if you subscribe again in the future that plan won't include it. You're always welcome back, and the free public pages stay open to you in the meantime.";
  const askLine =
    leavingAsk(opts.feedback?.trim() || null, Boolean(opts.comment?.trim())) ??
    `If you have a minute, I'd genuinely like to know what didn't work for you\u00a0- just reply to this email. ${FOUNDER_LINE}`;

  const text = [
    'Hello,',
    '',
    refundLine,
    '',
    cancelLine,
    '',
    onceLine,
    '',
    askLine,
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(refundLine)}</p>
      <p>${escapeHtml(cancelLine)}</p>
      <p>${escapeHtml(onceLine)}</p>
      <p>${escapeHtml(askLine)}</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendMoneyBackRefundEmail(to: string, opts: MoneyBackRefundEmailOptions) {
  const { subject, text, html } = buildMoneyBackRefundEmail(opts);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export type MoneyBackOperatorAlert = {
  // 'issued' for a clean refund; 'attention' when a step needs a human (a
  // refund that failed part-way, a subscription Stripe would not cancel).
  kind: 'issued' | 'attention';
  email: string;
  planLabel: string;
  amountFormatted: string;
  source: 'self_serve' | 'operator';
  reason: string | null;
  comment: string | null;
  // Whether their refund confirmation (which asks why they left) reached them.
  // Only then does the alert say no reply is needed. Absent = not known.
  memberEmailed?: boolean;
  // Plain-language lines describing anything that still needs doing.
  problems: string[];
  subscriptionId: string;
  refundIds: string[];
};

// Operator notice for every guarantee refund. A clean one is informational (who
// left, why, how much); an 'attention' one names what the flow could not finish
// — most importantly a subscription that is refunded but still live in Stripe,
// which would bill the member again at renewal unless someone cancels it.
export function buildMoneyBackOperatorAlertEmail(alert: MoneyBackOperatorAlert): {
  subject: string;
  text: string;
  html: string;
} {
  // Whether the founder has to write by hand (core/replyTriage.ts): the subject
  // says so too, "they wrote:" before a typed note and "no reply needed" after
  // a refund whose confirmation already asked why.
  const triage = replyTriage({
    comment: alert.comment,
    feedback: alert.reason,
    memberAsked: alert.memberEmailed === true,
    emailName: 'refund',
  });
  const typed = alert.comment?.trim() ?? '';
  const subjectTag = typed
    ? ` — ${THEY_WROTE_PREFIX}${typed.length <= 60 ? typed : `${typed.slice(0, 59)}…`}`
    : triage.noReplyNeeded
      ? NO_REPLY_NEEDED_TAG
      : '';
  const subject =
    alert.kind === 'attention'
      ? `[ZeroGEX] ACTION NEEDED — money-back refund for ${alert.email}`
      : `[ZeroGEX] Money-back refund issued — ${alert.email} (${alert.amountFormatted})${subjectTag}`;
  const facts = [
    `Member:        ${alert.email}`,
    `Plan:          ${alert.planLabel}`,
    `Refunded:      ${alert.amountFormatted}`,
    `Requested via: ${alert.source === 'self_serve' ? 'Account page (self-serve)' : 'operator script'}`,
    `Reason:        ${alert.reason ?? 'none given'}`,
    `In their words: ${alert.comment ? `"${alert.comment}"` : '(nothing typed)'}`,
    `Subscription:  ${alert.subscriptionId}`,
    `Refund ids:    ${alert.refundIds.join(', ') || 'none'}`,
  ];
  const text = [
    alert.kind === 'attention'
      ? 'A money-back refund did not complete cleanly and needs a human:'
      : 'A member used the 7-day money-back guarantee.',
    triage.note,
    '',
    ...(alert.problems.length ? ['NEEDS DOING', ...alert.problems.map((p) => `  • ${p}`), ''] : []),
    ...facts,
    '',
    `Re-run safely (resumes, never double-refunds): make money-back-refund EMAIL=${alert.email}`,
  ].join('\n');
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color:#1a1a1a; max-width:640px; margin:0 auto; padding:24px; line-height:1.5;">
      <pre style="font-family: ui-monospace, Menlo, monospace; font-size: 13px; white-space: pre-wrap;">${escapeHtml(text)}</pre>
    </div>
  `.trim();
  return { subject, text, html };
}

export async function sendMoneyBackOperatorAlertEmail(to: string, alert: MoneyBackOperatorAlert) {
  const { subject, text, html } = buildMoneyBackOperatorAlertEmail(alert);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Renewal reminder (quarterly / annual)
// ---------------------------------------------------------------------------

export type RenewalReminderEmailOptions = {
  // "Pro (annual)".
  planLabel: string;
  // When the renewal charge will be attempted (users.current_period_end).
  renewalIso: string;
  // The exact amount Stripe will charge, from its upcoming-invoice preview, or
  // null when that could not be read — the email then names no figure rather
  // than guess one.
  amountFormatted: string | null;
  // Set when the coming charge is the member's first payment: a 100%-off
  // promotion code covered the plan's first quarter or year (from signup, or
  // after a trial), and nothing on the subscription has taken money yet
  // (awaitingFirstCharge, core/freePeriodReminder.ts). Stripe calls the coming
  // charge a renewal, but to the member it is their first payment, so the email
  // says that instead: the free period ends, the first payment is charged,
  // cancel before it and nothing is charged.
  // `cadence` names the period ("your free year"); `moneyBack` says the
  // subscription was sold under the 7-day guarantee (Stripe metadata
  // money_back=1), which this first payment starts. `severalPeriods` says the
  // free time ran longer than one billing period (a code 100% off for more than
  // a quarter or a year, settled at $0 at each renewal inside it), so the email
  // says "your free period" instead.
  freeFirstPeriod?: { cadence: BillingCadence; moneyBack: boolean; severalPeriods?: boolean } | null;
};

// The advance notice for a prepaid plan's automatic renewal
// (core/renewalReminder.ts): what renews, when, for how much, and how to stop
// it — plainly, with no retention pitch in the way of the cancel instructions.
export function buildRenewalReminderEmail(opts: RenewalReminderEmailOptions): {
  subject: string;
  text: string;
  html: string;
} {
  if (opts.freeFirstPeriod) return buildFirstPaymentReminderEmail(opts, opts.freeFirstPeriod);
  const when = formatTrialEndDateTime(opts.renewalIso);
  const day = formatTrialEndDate(opts.renewalIso);
  const accountUrl = `${getAppUrl()}/account`;
  const subject = `Your ZeroGEX ${opts.planLabel} plan renews on ${day}`;
  const renewLine = opts.amountFormatted
    ? `Your ZeroGEX ${opts.planLabel} subscription renews automatically on ${when}, and ${opts.amountFormatted} will be charged to your payment method on file.`
    : `Your ZeroGEX ${opts.planLabel} subscription renews automatically on ${when}, at your plan's current rate, charged to your payment method on file.`;
  const keepLine = "If you'd like to keep it, there's nothing to do\u00a0- your access simply continues.";
  const changeLine = `To cancel, use the Cancel subscription link on your account page (${accountUrl}) any time before then; to switch plans, use Manage Subscription on the same page. Canceling stops the renewal; you keep access until the end of the period you've already paid for.`;

  const text = [
    'Hello,',
    '',
    renewLine,
    '',
    keepLine,
    '',
    changeLine,
    '',
    'Questions about your plan? Just reply to this email.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(renewLine)}</p>
      <p>${escapeHtml(keepLine)}</p>
      <p>To cancel, use the <strong>Cancel subscription</strong> link on your <a href="${escapeHtml(accountUrl)}" style="color: #f5b400; font-weight: 600;">account page</a> any time before then; to switch plans, use Manage Subscription on the same page. Canceling stops the renewal; you keep access until the end of the period you've already paid for.</p>
      <p>Questions about your plan? Just reply to this email.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, text, html };
}

// The renewal reminder for a quarterly or annual plan whose first period was
// free. Same timing, same facts and the same cancel route as the renewal
// wording, minus the two things that are not true here: nothing "renews" from
// the member's side (this is their first payment), and they have not "already
// paid for" the period they keep after canceling. The 48h reminder after a
// free month (buildFreePeriodReminderEmail) leaves these plans to this email.
function buildFirstPaymentReminderEmail(
  opts: RenewalReminderEmailOptions,
  free: { cadence: BillingCadence; moneyBack: boolean; severalPeriods?: boolean },
): { subject: string; text: string; html: string } {
  const when = formatTrialEndDateTime(opts.renewalIso);
  const day = formatTrialEndDate(opts.renewalIso);
  const accountUrl = `${getAppUrl()}/account`;
  const noun = free.severalPeriods ? 'period' : FREE_PERIOD_NOUN[free.cadence];
  const subject = `Your free ${noun} of ZeroGEX ends on ${day}`;
  const firstChargeLine = opts.amountFormatted
    ? `The free ${noun} on your ZeroGEX ${opts.planLabel} subscription ends on ${when}. Your first payment, ${opts.amountFormatted}, will be charged automatically then to your payment method on file.`
    : `The free ${noun} on your ZeroGEX ${opts.planLabel} subscription ends on ${when}. Your first payment will be charged automatically then, at your plan's current rate, to your payment method on file.`;
  const keepLine = "If you'd like to keep it, there's nothing to do - your access simply continues.";
  const cancelEnd = `to switch plans, use Manage Subscription on the same page. If you cancel, you keep access until your free ${noun} ends.`;
  const moneyBack = free.moneyBack ? firstPaymentMoneyBack(accountUrl) : null;

  const text = [
    'Hello,',
    '',
    firstChargeLine,
    '',
    keepLine,
    '',
    `To cancel, use the Cancel subscription link on your account page (${accountUrl}) any time before then and you won't be charged; ${cancelEnd}`,
    '',
    ...(moneyBack ? [moneyBack.text, ''] : []),
    'Questions about your plan? Just reply to this email.',
    '',
    'Best,',
    'Michael',
    'Founder, ZeroGEX',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hello,</p>
      <p>${escapeHtml(firstChargeLine)}</p>
      <p>${escapeHtml(keepLine)}</p>
      <p>To cancel, use the <strong>Cancel subscription</strong> link on your <a href="${escapeHtml(accountUrl)}" style="color: #f5b400; font-weight: 600;">account page</a> any time before then and you won't be charged; ${escapeHtml(cancelEnd)}</p>
      ${moneyBack ? `<p>${moneyBack.html}</p>` : ''}
      <p>Questions about your plan? Just reply to this email.</p>
      <p>Best,<br>Michael<br>Founder, ZeroGEX</p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendRenewalReminderEmail(to: string, opts: RenewalReminderEmailOptions) {
  const { subject, text, html } = buildRenewalReminderEmail(opts);
  const client = getClient();
  const result = await client.emails.send({ from: getFromAddress(), to, subject, text, html });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export type PlanOfferEmailOptions = {
  // "Pro" or "Basic".
  tierLabel: string;
  // The first renewal the member is approaching (users.current_period_end).
  renewalIso: string;
  // Longer periods on the member's tier, longest first, at list price:
  // { label: 'annual', price: '$299 a year', perMonth: '$24.92' }.
  offers: Array<{ label: string; price: string; perMonth: string }>;
  // The pricing page on the annual plan, through /login so the member arrives
  // signed in, tagged so a switch it produces is recorded as coming from here.
  switchUrl: string;
  // Signed per-user opt-out link (core/unsubToken.ts buildUnsubUrl).
  unsubUrl: string;
};

// The first-month plan offer (core/planOffer.ts): a few days before a monthly
// member's first renewal, the longer plans on their tier and what they cost per
// month. No pressure and no deadline: if monthly suits them, nothing changes.
export function buildPlanOfferEmail(opts: PlanOfferEmailOptions): { subject: string; text: string; html: string } {
  const day = formatTrialEndDate(opts.renewalIso);
  const longest = opts.offers[0]?.label ?? 'annual';
  const subject = `A cheaper way to keep ZeroGEX ${opts.tierLabel}: go ${longest}`;
  const opening = `Your first month of ZeroGEX ${opts.tierLabel} is almost up: your plan renews on ${day}. Thanks for giving it a real try.`;
  const pitch = "If you're planning to keep using it, a longer plan costs less per month:";
  const how =
    "You'd pay for the new plan today, less a credit for the rest of this month, and you'll see the exact amount before you confirm anything.";
  const stay = `If monthly suits you better, there's nothing to do. Your plan renews on ${day} as usual.`;
  const offerLine = (o: PlanOfferEmailOptions['offers'][number]) =>
    `${opts.tierLabel} ${o.label}: ${o.price}, about ${o.perMonth} a month`;

  const text = [
    'Hi,',
    '',
    opening,
    '',
    pitch,
    '',
    ...opts.offers.map((o) => `  • ${offerLine(o)}`),
    '',
    `${how} Switch here: ${opts.switchUrl}`,
    '',
    stay,
    '',
    'Questions? Just reply. I read every email.',
    '',
    'Michael',
    'Founder, ZeroGEX',
    '',
    `Prefer fewer emails like this? Unsubscribe: ${opts.unsubUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hi,</p>
      <p>${escapeHtml(opening)}</p>
      <p>${escapeHtml(pitch)}</p>
      <ul style="padding-left: 20px; margin: 0 0 16px;">
        ${opts.offers.map((o) => `<li style="margin: 0 0 6px;">${escapeHtml(offerLine(o))}</li>`).join('')}
      </ul>
      <p>${escapeHtml(how)}</p>
      <p style="margin: 22px 0;">
        <a href="${escapeHtml(opts.switchUrl)}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #111; font-weight: 700; text-decoration: none; border-radius: 8px;">See the longer plans</a>
      </p>
      <p>${escapeHtml(stay)}</p>
      <p>Questions? Just reply. I read every email.</p>
      <p>Michael<br>Founder, ZeroGEX</p>
      <p style="margin-top: 24px; font-size: 12px; color: #888;">Prefer fewer emails like this? <a href="${escapeHtml(opts.unsubUrl)}" style="color: #888;">Unsubscribe</a>.</p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendPlanOfferEmail(to: string, opts: PlanOfferEmailOptions) {
  const { subject, text, html } = buildPlanOfferEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // An offer, so opting out is one tap (RFC 8058).
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}

export type ProInterestEmailOptions = {
  // "Pro is $59 a month, $20 more than Basic." (core/proWall.ts proWallCopy)
  priceLine: string;
  // What switching would mean for this member today, in the locked Pro
  // screen's own words (core/proWall.ts proWallCopy).
  termsLine: string;
  // Pro annual as a monthly figure, or null where it would not help.
  annualLine: string | null;
  // What Pro adds (core/proWall.ts PRO_FEATURES).
  features: readonly string[];
  // Through /login to the pricing page with the Pro switch open
  // (proSwitchPath('pro_interest')), so a switch it produces is recorded as such.
  switchUrl: string;
  // Through /login to the pricing page on Pro annual.
  annualUrl: string;
  // Signed per-user opt-out link (core/unsubToken.ts buildUnsubUrl).
  unsubUrl: string;
};

// The Pro interest email (core/proInterest.ts): a founder note to a Basic
// member who tried to open Pro pages. What Pro adds, what it costs next to
// Basic, and what switching would mean for them today. Full price, sent once,
// and it honors the marketing opt-out.
export function buildProInterestEmail(opts: ProInterestEmailOptions): { subject: string; text: string; html: string } {
  const subject = 'About the Pro pages you tried to open';
  const opening =
    "Michael here, the founder of ZeroGEX. I saw you tried to open some of the Pro pages, so here's what Pro adds and how switching works, in case it helps.";
  const terms = `${opts.priceLine} ${opts.termsLine}`;
  const close =
    'If you have a question about any of it, or about whether Pro fits how you trade, just reply. I read every email.';

  const text = [
    'Hi,',
    '',
    opening,
    '',
    'Pro adds:',
    '',
    ...opts.features.map((feature) => `  • ${feature}`),
    '',
    terms,
    '',
    `Switch to Pro: ${opts.switchUrl}`,
    '',
    ...(opts.annualLine ? [`${opts.annualLine} See it here: ${opts.annualUrl}`, ''] : []),
    close,
    '',
    'Michael',
    'Founder, ZeroGEX',
    '',
    `Prefer fewer emails like this? Unsubscribe: ${opts.unsubUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 560px; margin: 0 auto; padding: 24px; line-height: 1.5;">
      <p>Hi,</p>
      <p>${escapeHtml(opening)}</p>
      <p style="margin-bottom: 6px;">Pro adds:</p>
      <ul style="padding-left: 20px; margin: 0 0 16px;">
        ${opts.features.map((feature) => `<li style="margin: 0 0 6px;">${escapeHtml(feature)}</li>`).join('')}
      </ul>
      <p>${escapeHtml(terms)}</p>
      <p style="margin: 22px 0;">
        <a href="${escapeHtml(opts.switchUrl)}" style="display: inline-block; padding: 12px 20px; background: #f5b400; color: #111; font-weight: 700; text-decoration: none; border-radius: 8px;">Switch to Pro</a>
      </p>
      ${opts.annualLine ? `<p>${escapeHtml(opts.annualLine)} <a href="${escapeHtml(opts.annualUrl)}" style="color: #f5b400; font-weight: 600;">See Pro annual</a></p>` : ''}
      <p>${escapeHtml(close)}</p>
      <p>Michael<br>Founder, ZeroGEX</p>
      <p style="margin-top: 24px; font-size: 12px; color: #888;">Prefer fewer emails like this? <a href="${escapeHtml(opts.unsubUrl)}" style="color: #888;">Unsubscribe</a>.</p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendProInterestEmail(to: string, opts: ProInterestEmailOptions) {
  const { subject, text, html } = buildProInterestEmail(opts);
  const client = getClient();
  const result = await client.emails.send({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
    // Marketing, so opting out is one tap (RFC 8058).
    headers: {
      'List-Unsubscribe': `<${opts.unsubUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }
}
