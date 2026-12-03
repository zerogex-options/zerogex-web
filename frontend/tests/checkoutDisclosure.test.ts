import test from 'node:test';
import assert from 'node:assert/strict';

// The terms line Stripe Checkout prints above the Subscribe button
// (core/checkoutDisclosure.ts). It is the last thing a customer reads before
// the charge is authorized, so the guarantee's one-refund limit and the
// automatic renewal have to be in it, in every language the site ships.

import { checkoutSubmitMessage, STRIPE_CUSTOM_TEXT_MAX } from '../core/checkoutDisclosure.ts';
import { LOCALES } from '../core/i18n/locales.ts';
import { BILLING_CADENCES } from '../core/billingPlans.ts';

const ONE_REFUND: Record<string, RegExp> = {
  en: /one refund per customer/i,
  it: /un rimborso per cliente/i,
  de: /eine erstattung pro kunde/i,
  es: /un reembolso por cliente/i,
  fr: /un remboursement par client/i,
};

const RENEWS: Record<string, RegExp> = {
  en: /renews automatically/i,
  it: /si rinnova automaticamente/i,
  de: /verlängert sich (dein Plan )?automatisch/i,
  es: /se renueva automáticamente/i,
  fr: /se renouvelle automatiquement/i,
};

test('every variant fits Stripe\'s limit and names the automatic renewal', () => {
  for (const locale of LOCALES) {
    for (const cadence of BILLING_CADENCES) {
      for (const protection of [
        { kind: 'trial' as const, days: 30 },
        { kind: 'trial_no_card' as const, days: 7 },
        { kind: 'money_back' as const, days: 7 },
        { kind: 'sale_final' as const, days: 7 },
        { kind: 'none' as const },
      ]) {
        const message = checkoutSubmitMessage({ locale, cadence, protection });
        assert.ok(message.length > 0);
        assert.ok(message.length <= STRIPE_CUSTOM_TEXT_MAX, `${locale}/${cadence}/${protection.kind} too long`);
        assert.match(message, RENEWS[locale], `${locale}/${cadence}/${protection.kind} omits the renewal`);
      }
    }
  }
});

test('the guarantee states its window and the one-refund limit before payment', () => {
  for (const locale of LOCALES) {
    const message = checkoutSubmitMessage({
      locale,
      cadence: 'annual',
      protection: { kind: 'money_back', days: 7 },
    });
    assert.match(message, /7/, `${locale} omits the window`);
    assert.match(message, ONE_REFUND[locale], `${locale} omits the one-refund limit`);
  }
});

// A sale price is final: no money-back guarantee (Terms of 2026-12-03). Said
// above the Subscribe button, in every language, so nobody pays a sale price
// expecting the refund, and never with a refund offer of its own.
const FINAL: Record<string, RegExp> = {
  en: /Sale purchases are final: they aren't covered by the 7-day money-back guarantee/,
  it: /Gli acquisti in offerta sono definitivi: non sono coperti dalla garanzia soddisfatti o rimborsati di 7 giorni/,
  de: /Käufe zum Angebotspreis sind endgültig: Für sie gilt die 7-Tage-Geld-zurück-Garantie nicht/,
  es: /Las compras en oferta son definitivas: no están cubiertas por la garantía de devolución de 7 días/,
  fr: /Les achats à prix promotionnel sont définitifs : ils ne sont pas couverts par la garantie satisfait ou remboursé de 7 jours/,
};

test('a sale purchase is stated as final, with no guarantee, before payment', () => {
  for (const locale of LOCALES) {
    const message = checkoutSubmitMessage({ locale, cadence: 'monthly', protection: { kind: 'sale_final', days: 7 } });
    assert.match(message, FINAL[locale], `${locale} must say a sale price is final`);
    assert.doesNotMatch(message, ONE_REFUND[locale], `${locale} must not offer a refund on a sale`);
  }
});

test('the trial line names the length actually granted', () => {
  const message = checkoutSubmitMessage({
    locale: 'en',
    cadence: 'monthly',
    protection: { kind: 'trial', days: 30 },
  });
  assert.match(message, /Free for 30 days/);
  assert.match(message, /every month/);
  assert.doesNotMatch(message, /refund/i);
});

test('the renewal period matches the cadence being bought', () => {
  const at = (cadence: 'monthly' | 'quarterly' | 'annual') =>
    checkoutSubmitMessage({ locale: 'en', cadence, protection: { kind: 'none' } });
  assert.match(at('monthly'), /every month/);
  assert.match(at('quarterly'), /every 3 months/);
  assert.match(at('annual'), /every year/);
});

test('amounts are never restated (Stripe shows the charged figures itself)', () => {
  for (const locale of LOCALES) {
    for (const cadence of BILLING_CADENCES) {
      const message = checkoutSubmitMessage({ locale, cadence, protection: { kind: 'money_back', days: 7 } });
      assert.doesNotMatch(message, /\$/, `${locale}/${cadence} quotes a price`);
    }
  }
});

// The trial without a card (core/noCardTrial.ts). The member enters no payment
// details, so the line must say nothing is charged, that a card added before the
// end keeps the plan (and starts the renewal), and what happens without one.
const NO_CARD: Record<string, RegExp> = {
  en: /no card needed/i,
  it: /senza carta/i,
  de: /ohne Karte/i,
  es: /sin tarjeta/i,
  fr: /sans carte/i,
};
const TRIAL_ENDS_WITHOUT: Record<string, RegExp> = {
  en: /Without a card, the trial simply ends/,
  it: /Senza una carta, la prova termina/,
  de: /Ohne Karte endet die Testphase/,
  es: /Sin tarjeta, la prueba simplemente termina/,
  fr: /Sans carte, l'essai prend simplement fin/,
};

test('the no-card trial line says no card, nothing charged, and what happens either way', () => {
  for (const locale of LOCALES) {
    const message = checkoutSubmitMessage({ locale, cadence: 'monthly', protection: { kind: 'trial_no_card', days: 7 } });
    assert.match(message, NO_CARD[locale], `${locale}: no-card line does not say no card is needed`);
    assert.match(message, TRIAL_ENDS_WITHOUT[locale], `${locale}: no-card line does not say what happens without a card`);
    assert.match(message, /\b7\b/, `${locale}: no-card line drops the trial length`);
    // The card trial's "won't be charged until the trial ends" would imply a
    // charge at the end; nothing is charged without a card.
    assert.notEqual(
      message,
      checkoutSubmitMessage({ locale, cadence: 'monthly', protection: { kind: 'trial', days: 7 } }),
    );
  }
});
