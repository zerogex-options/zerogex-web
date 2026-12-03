import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TERMS_VERSION, TERMS_EFFECTIVE_DATE_LABEL } from '../core/legalTerms.ts';
import { dict as termsDict } from '../app/terms/Client.i18n.ts';
import { en } from '../core/i18n/dictionaries/en.ts';
import { it } from '../core/i18n/dictionaries/it.ts';
import { de } from '../core/i18n/dictionaries/de.ts';
import { es } from '../core/i18n/dictionaries/es.ts';
import { fr } from '../core/i18n/dictionaries/fr.ts';

// From the Terms of 2026-12-03, a purchase at a sale price is final: no 7-day
// money-back guarantee. Checkout leaves the money_back stamp off, and every
// place a buyer reads about the guarantee says so before they pay. Each piece
// is locked here, so a future sale can't quietly bring the guarantee back on one
// surface while another still promises it.

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('the Terms exclude sale purchases from the guarantee, in every language, under a new version', () => {
  assert.equal(TERMS_VERSION, '2026-12-03');
  assert.equal(TERMS_EFFECTIVE_DATE_LABEL, 'December 3, 2026');
  const exclusion: Record<string, RegExp> = {
    en: /or to a purchase made at a sale price\.$/,
    it: /né agli acquisti a prezzo di offerta\.$/,
    de: /oder für Käufe zum Angebotspreis\.$/,
    es: /ni a compras a precio de oferta\.$/,
    fr: /ni aux achats à prix promotionnel\.$/,
  };
  const byLocale = termsDict as unknown as Record<string, Record<string, string> | undefined>;
  for (const [locale, pattern] of Object.entries(exclusion)) {
    assert.match(byLocale[locale]?.s4GuaranteeBody ?? '', pattern, `${locale} Terms`);
  }
});

test('members who accepted the old Terms are told what changed, not that nothing is on record', () => {
  for (const [locale, words] of Object.entries({ en, it, de, es, fr })) {
    assert.ok(words['termsGate.titleUpdated'], `${locale} title`);
    assert.ok(words['termsGate.bodyUpdated'], `${locale} body`);
    assert.notEqual(words['termsGate.bodyUpdated'], words['termsGate.body'], locale);
  }
  assert.match(en['termsGate.bodyUpdated'], /purchases made at a sale price are now final, with no money-back guarantee/);
  const modal = read('../components/TermsAcceptanceModal.tsx');
  assert.match(modal, /t\(revised \? 'termsGate\.titleUpdated' : 'termsGate\.title'\)/);
  assert.match(modal, /t\(revised \? 'termsGate\.bodyUpdated' : 'termsGate\.body'\)/);
  assert.match(read('../components/ClientLayout.tsx'), /previousVersion=\{authSession\?\.user\?\.termsVersionAccepted \?\? null\}/);
});

test('checkout never covers a sale purchase, and states it is final', () => {
  const route = read('../app/api/billing/checkout/route.ts');
  const covered = route.slice(route.indexOf('const moneyBackCovered ='), route.indexOf('const trialParam ='));
  assert.match(covered, /!saleApplied &&\s+skuHasMoneyBackGuarantee\(\{ tier, cadence \}\)/);
  assert.doesNotMatch(covered, /saleApplied \|\|/);
  assert.match(route, /saleApplied\s+\? \{ kind: 'sale_final', days: MONEY_BACK_GUARANTEE_DAYS \}/);
});

test('the pricing page shows sale cards as final, without the guarantee note', () => {
  const page = read('../app/pricing/Client.tsx');
  const saleTerms = page.slice(page.indexOf('if (saleEligible) {'), page.indexOf('const isCurrentPlan'));
  assert.match(saleTerms, /hasGuarantee: false/);
  assert.match(page, /\{sale && \([\s\S]{0,300}t\('saleFinalNote', \{ days: MONEY_BACK_GUARANTEE_DAYS \}\)/);
});

test('the help pages and the FAQ say a sale price is final', () => {
  const bullets: Record<string, RegExp> = {
    'billing.md': /^- Sale prices are final: a purchase at a sale price, such as the Black Friday sale, isn't covered\.$/m,
    'billing.it.md': /^- I prezzi in offerta sono definitivi:/m,
    'billing.de.md': /^- Angebotspreise sind endgültig:/m,
    'billing.es.md': /^- Los precios de oferta son definitivos:/m,
    'billing.fr.md': /^- Les prix promotionnels sont définitifs :/m,
  };
  for (const [file, pattern] of Object.entries(bullets)) {
    assert.match(read(`../content/help/platform/${file}`), pattern, file);
  }
  assert.match(read('../app/help/faqs/Client.tsx'), /A purchase made at a sale price is final and isn\\'t covered\./);
});
