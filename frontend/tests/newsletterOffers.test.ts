import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { REQUIRED_OFFER_PLACEHOLDERS, buildOfferPlaceholders } from '../core/promoCodeOffer.ts';
import { REQUIRED_SALE_PLACEHOLDERS, buildSaleEmailPlaceholders } from '../core/saleEmail.ts';
import { SALES, getSale } from '../core/sale.ts';

// Guards the two ways a newsletter can promise something the app will not
// deliver. Both have already happened once, in the 2026-08 registrants send:
//
//   1. The CTA carried a raw `&` (?trial=1&reactivate=1). In an HTML attribute
//      that is invalid markup, and a mail client that sanitizes or rewrites
//      links can drop the second parameter — landing the reader on a pricing
//      page that shows the standard trial rather than the extended one they
//      were just promised.
//   2. The campaign promised the extended trial and linked to ?reactivate=1,
//      but the sender never stamped users.reactivation_email_sent_at. That
//      column is the ONLY thing app/api/billing/checkout/route.ts consults
//      before granting the longer trial, so /pricing said 30 days (it renders
//      the number straight off the URL param) and Stripe would have charged
//      after 7.
//
// These are file-level invariants on purpose: they hold for every campaign,
// including ones added later, without anyone remembering to add a test.

const HERE = path.dirname(new URL(import.meta.url).pathname);
const NEWSLETTER_DIR = path.join(HERE, '..', '..', 'docs', 'newsletters');
const SENDER = path.join(HERE, '..', 'scripts', 'send-product-update.mts');

function newsletterHtmlFiles(): string[] {
  return fs
    .readdirSync(NEWSLETTER_DIR)
    .filter((f) => f.endsWith('.html'))
    .sort();
}

test('newsletter files exist (the checks below are worthless against an empty dir)', () => {
  assert.ok(newsletterHtmlFiles().length > 0, `no .html templates found in ${NEWSLETTER_DIR}`);
});

test('every newsletter href separates query parameters with &amp;, not a raw &', () => {
  for (const file of newsletterHtmlFiles()) {
    const html = fs.readFileSync(path.join(NEWSLETTER_DIR, file), 'utf8');
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) {
      // A raw & directly followed by a parameter name. `&amp;` is fine: the
      // `amp;` prefix means the next char is not the start of a bare param.
      const raw = href.match(/&(?!amp;)[A-Za-z_][A-Za-z0-9_]*=/);
      assert.equal(
        raw,
        null,
        `${file}: href "${href}" uses a raw "&" before "${raw?.[0]}". ` +
          'Write it as &amp; — a sanitizing mail client can otherwise drop the parameter.',
      );
    }
  }
});

type CampaignFlags = {
  grantsExtendedTrial: boolean;
  promoCodeOffer: boolean;
  // The sale the campaign announces (core/sale.ts id), or null.
  sale: string | null;
  hasRegistrants: boolean;
  registrantHtml: string | null;
  registrantText: string | null;
};

// Parses the CAMPAIGNS registry out of the sender. Reading the source rather
// than importing it because the sender is a CLI that runs its whole pipeline at
// module scope; there is nothing importable to ask.
function campaignFlags(): Map<string, CampaignFlags> {
  const src = fs.readFileSync(SENDER, 'utf8');
  const registry = src.slice(
    src.indexOf('const CAMPAIGNS'),
    src.indexOf('const DEFAULT_CAMPAIGN'),
  );
  assert.ok(registry.length > 0, 'could not locate the CAMPAIGNS registry in the sender');

  const found = new Map<string, CampaignFlags>();
  // Each campaign is a `'<key>': { ... },` block; split on the key lines.
  const keyRe = /^ {2}'([^']+)': \{$/gm;
  const starts: { key: string; at: number }[] = [];
  for (const m of registry.matchAll(keyRe)) starts.push({ key: m[1], at: m.index! });
  for (let i = 0; i < starts.length; i++) {
    const block = registry.slice(starts[i].at, starts[i + 1]?.at ?? registry.length);
    // From `registrants: {` to the first file name after it. Not a brace match:
    // a subject can carry `{{PLACEHOLDERS}}`, whose braces end a lazy `\{...\}`.
    const html = block.match(/registrants:\s*\{[\s\S]*?html:\s*'([^']+)'/)?.[1] ?? null;
    const text = block.match(/registrants:\s*\{[\s\S]*?text:\s*'([^']+)'/)?.[1] ?? null;
    found.set(starts[i].key, {
      grantsExtendedTrial: /grantsExtendedTrial:\s*true/.test(block),
      promoCodeOffer: /promoCodeOffer:\s*true/.test(block),
      sale: block.match(/^\s+sale:\s*'([^']+)',$/m)?.[1] ?? null,
      hasRegistrants: /registrants:\s*\{/.test(block),
      registrantHtml: html,
      registrantText: text,
    });
  }
  return found;
}

test('CAMPAIGNS registry is parseable and non-empty', () => {
  const flags = campaignFlags();
  assert.ok(flags.size > 0, 'parsed no campaigns — the registry shape changed, update this test');
  assert.ok(flags.has('2026-08'), 'expected the 2026-08 campaign to still be registered');
});

test('a registrants email offering ?reactivate=1 belongs to a grantsExtendedTrial campaign', () => {
  for (const [key, spec] of campaignFlags()) {
    if (!spec.registrantHtml) continue;
    const htmlPath = path.join(NEWSLETTER_DIR, spec.registrantHtml);
    assert.ok(fs.existsSync(htmlPath), `${key}: registrants template ${spec.registrantHtml} missing`);
    const linksReactivate = /reactivate=1/.test(fs.readFileSync(htmlPath, 'utf8'));

    assert.equal(
      linksReactivate,
      spec.grantsExtendedTrial,
      linksReactivate
        ? `${key}: ${spec.registrantHtml} links to ?reactivate=1 but the campaign is not ` +
            'flagged grantsExtendedTrial — recipients would be shown the extended trial and ' +
            'charged after the standard one, because the send never stamps ' +
            'users.reactivation_email_sent_at.'
        : `${key}: campaign is flagged grantsExtendedTrial but ${spec.registrantHtml} never ` +
            'links to ?reactivate=1, so the stamp spends a one-shot offer nobody was made.',
    );
  }
});

test('the 2026-08 registrants CTA carries both trial=1 and reactivate=1', () => {
  // The two params do different jobs and the copy depends on both: trial=1
  // shows the trial hero, reactivate=1 is what /pricing and the checkout route
  // read for the extended-trial length.
  for (const file of [
    '2026-08-product-update-registrants.html',
    '2026-08-product-update-registrants.txt',
  ]) {
    const body = fs.readFileSync(path.join(NEWSLETTER_DIR, file), 'utf8');
    assert.match(body, /\/pricing\?trial=1(&|&amp;)reactivate=1/, `${file}: CTA link changed`);
  }
});

test('every registrants template is found, including ones whose subject carries placeholders', () => {
  const flags = campaignFlags();
  for (const [key, spec] of flags) {
    if (!spec.hasRegistrants) continue;
    assert.ok(spec.registrantHtml && spec.registrantText, `${key}: registrants html/text not parsed`);
  }
  assert.equal(flags.get('2026-11-free-member-offer')?.promoCodeOffer, true);
});

test('a registrants email offering a {{PROMO_CODE}} belongs to a promoCodeOffer campaign, and states the offer', () => {
  // The sender refuses both mismatches at run time; this catches them before
  // anyone gets as far as a dry run.
  for (const [key, spec] of campaignFlags()) {
    if (!spec.registrantHtml || !spec.registrantText) continue;
    const bodies = [spec.registrantHtml, spec.registrantText].map((f) =>
      fs.readFileSync(path.join(NEWSLETTER_DIR, f), 'utf8'),
    );
    const offersCode = bodies.some((b) => b.includes('{{PROMO_CODE}}'));
    assert.equal(
      offersCode,
      spec.promoCodeOffer,
      offersCode
        ? `${key}: the registrants email offers {{PROMO_CODE}} but the campaign is not flagged promoCodeOffer, so no code would be checked`
        : `${key}: flagged promoCodeOffer but the registrants email never states {{PROMO_CODE}}`,
    );
    if (!spec.promoCodeOffer) continue;
    for (const [i, body] of bodies.entries()) {
      for (const placeholder of REQUIRED_OFFER_PLACEHOLDERS) {
        assert.ok(
          body.includes(`{{${placeholder}}}`),
          `${key}: ${[spec.registrantHtml, spec.registrantText][i]} is missing {{${placeholder}}}`,
        );
      }
    }
  }
});

test('a registrants email stating a sale belongs to a campaign that names the sale, and states it', () => {
  // The sender checks the sale is on and fills its rate, deadline and prices
  // only for a campaign that names a sale; an unflagged template would ship raw
  // braces, and a flagged one that never states the rate and deadline promises
  // nothing.
  const flags = campaignFlags();
  assert.equal(flags.get('2026-11-black-friday')?.sale, 'black_friday_2026');
  assert.equal(flags.get('2026-11-black-friday-last-call')?.sale, 'black_friday_2026');
  assert.equal(flags.get('2026-12-holiday-sale')?.sale, 'holiday_2026');
  assert.equal(flags.get('2026-12-holiday-sale-last-call')?.sale, 'holiday_2026');
  for (const [key, spec] of flags) {
    if (spec.sale) assert.ok(getSale(spec.sale), `${key}: sale ${spec.sale} is not defined in core/sale.ts`);
    if (!spec.registrantHtml || !spec.registrantText) continue;
    const bodies = [spec.registrantHtml, spec.registrantText].map((f) =>
      fs.readFileSync(path.join(NEWSLETTER_DIR, f), 'utf8'),
    );
    const statesSale = bodies.some((b) => b.includes('{{SALE_PERCENT}}'));
    assert.equal(
      statesSale,
      spec.sale !== null,
      statesSale
        ? `${key}: the registrants email states {{SALE_PERCENT}} but the campaign names no sale`
        : `${key}: names sale ${spec.sale} but the registrants email never states {{SALE_PERCENT}}`,
    );
    if (!spec.sale) continue;
    for (const [i, body] of bodies.entries()) {
      for (const placeholder of REQUIRED_SALE_PLACEHOLDERS) {
        assert.ok(
          body.includes(`{{${placeholder}}}`),
          `${key}: ${[spec.registrantHtml, spec.registrantText][i]} is missing {{${placeholder}}}`,
        );
      }
    }
  }
});

test('a sale email sent under the 2026-12-03 Terms says the sale price is final', () => {
  // From the Terms of 2026-12-03 on, a purchase at a sale price is final: not
  // covered by the money-back guarantee, and checkout leaves the stamp off.
  // Black Friday went out before that and said the opposite; every later sale
  // email must state the new terms and never promise a refund.
  for (const [key, spec] of campaignFlags()) {
    if (!spec.sale || spec.sale === 'black_friday_2026') continue;
    if (!spec.registrantHtml || !spec.registrantText) continue;
    for (const file of [spec.registrantHtml, spec.registrantText]) {
      const body = fs
        .readFileSync(path.join(NEWSLETTER_DIR, file), 'utf8')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/&rsquo;/g, '’')
        .replace(/\s+/g, ' ');
      assert.match(
        body,
        /it['’]s final: sale purchases aren['’]t covered by our 7-day money-back guarantee/,
        `${key}: ${file} must say the sale price is final`,
      );
      assert.doesNotMatch(body, /covered by our 7-day money-back guarantee instead|full refund/, `${key}: ${file} promises a refund`);
    }
  }
});

test('every {{PLACEHOLDER}} in a newsletter is one the sender fills', () => {
  // A misspelled placeholder ships as literal braces. The sender refuses to send
  // one, but only once someone is about to send; this fails at test time.
  const offerKeys = Object.keys(
    buildOfferPlaceholders({
      promo: {
        id: 'promo_x',
        code: 'CODE',
        active: true,
        livemode: true,
        expires_at: Date.parse('2026-11-16T04:59:00Z') / 1000,
        max_redemptions: null,
        times_redeemed: 0,
        customer: null,
        restrictions: { first_time_transaction: true, minimum_amount: null },
        coupon: {
          id: 'c',
          valid: true,
          percent_off: 40,
          amount_off: null,
          currency: null,
          duration: 'repeating',
          duration_in_months: 12,
          redeem_by: null,
          max_redemptions: null,
          times_redeemed: 0,
        },
      },
      prices: {
        basicMonthly: { amount: 3900, currency: 'usd' },
        proMonthly: { amount: 5900, currency: 'usd' },
        basicAnnual: { amount: 19900, currency: 'usd' },
        proAnnual: { amount: 29900, currency: 'usd' },
      },
      trialPlans: new Set(['basic:monthly']),
    }),
  );
  const saleKeys = SALES.flatMap((sale) =>
    Object.keys(buildSaleEmailPlaceholders(sale, Date.parse(sale.defaults.endAt))),
  );
  const known = new Set(['UNSUB_URL', 'DISCOUNT_LABEL', 'DISCOUNT_SHORT', ...offerKeys, ...saleKeys]);
  const files = fs.readdirSync(NEWSLETTER_DIR).filter((f) => f.endsWith('.html') || f.endsWith('.txt'));
  for (const file of files) {
    const body = fs.readFileSync(path.join(NEWSLETTER_DIR, file), 'utf8');
    for (const [, name] of body.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)) {
      assert.ok(known.has(name), `${file}: {{${name}}} is not a placeholder the sender fills`);
    }
  }
});

test('the sender claims the reactivation latch for a grantsExtendedTrial registrants send', () => {
  // The whole point of the flag. If this UPDATE is ever dropped, the campaign
  // silently goes back to promising a trial checkout will not grant.
  const src = fs.readFileSync(SENDER, 'utf8');
  assert.match(
    src,
    /audience === 'registrants' && campaignSpec\.grantsExtendedTrial[\s\S]{0,200}UPDATE users SET reactivation_email_sent_at/,
    'send-product-update.mts no longer stamps reactivation_email_sent_at for these sends',
  );
});
