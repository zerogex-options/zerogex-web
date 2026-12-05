// What each sale (core/sale.ts) is called, in every language the site speaks.
// The pricing page's banner and plan cards, its policy list, the site-wide sale
// bar and the emails all name the sale from here, so a new sale is named in one
// place. Locked down in tests/sale.test.ts: every sale, every language.

import type { Locale } from './i18n/locales.ts';
import type { SaleId } from './sale.ts';

export type SaleNames = {
  // The pricing page banner's label: "[ HOLIDAY SALE ]".
  banner: string;
  // The short name: a plan card's highlight, the site-wide bar's label, and the
  // lead of the sale line in the daily levels email: "Holiday sale".
  short: string;
  // The lead of the sale's entry in the pricing page's policy list.
  policy: string;
};

export const SALE_NAMES: Record<SaleId, Record<Locale, SaleNames>> = {
  holiday_2026: {
    en: { banner: '[ HOLIDAY SALE ]', short: 'Holiday sale', policy: 'Holiday sale.' },
    it: { banner: '[ OFFERTA DELLE FESTE ]', short: 'Offerta delle feste', policy: 'Offerta delle feste.' },
    de: { banner: '[ FEIERTAGSANGEBOT ]', short: 'Feiertagsangebot', policy: 'Feiertagsangebot.' },
    es: { banner: '[ OFERTA DE FIESTAS ]', short: 'Oferta de fiestas', policy: 'Oferta de fiestas.' },
    fr: { banner: '[ OFFRE DES FÊTES ]', short: 'Offre des fêtes', policy: 'Offre des fêtes.' },
  },
  black_friday_2026: {
    en: { banner: '[ BLACK FRIDAY SALE ]', short: 'Black Friday', policy: 'Black Friday sale.' },
    it: { banner: '[ OFFERTA BLACK FRIDAY ]', short: 'Black Friday', policy: 'Offerta Black Friday.' },
    de: { banner: '[ BLACK-FRIDAY-ANGEBOT ]', short: 'Black Friday', policy: 'Black-Friday-Angebot.' },
    es: { banner: '[ OFERTA BLACK FRIDAY ]', short: 'Black Friday', policy: 'Oferta Black Friday.' },
    fr: { banner: '[ OFFRE BLACK FRIDAY ]', short: 'Black Friday', policy: 'Offre Black Friday.' },
  },
};

// The names for this sale in this language, falling back to English for a
// language the site doesn't speak.
export function saleNames(id: SaleId, locale: string): SaleNames {
  const byLocale = SALE_NAMES[id];
  return (byLocale as Record<string, SaleNames>)[locale] ?? byLocale.en;
}
