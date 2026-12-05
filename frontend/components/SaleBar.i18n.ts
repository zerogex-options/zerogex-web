import type { PageDictionary } from '@/core/LanguageContext';

// Copy for the site-wide sale bar (components/SaleBar.tsx). {pct} is the
// discount and {deadline} the sale's last day ("Thursday, December 31"), both
// from core/sale.ts; the sale's name comes from core/saleNames.ts. The bar also
// reaches visitors who aren't signed in, some of whom have had a plan before, so
// it says who the sale is for.
export const dict: PageDictionary = {
  en: {
    text: 'New members: {pct}% off your first year of ZeroGEX, on every plan. Ends {deadline}.',
    cta: 'See the sale',
    dismiss: 'Dismiss',
  },
  it: {
    text: 'Nuovi iscritti: {pct}% di sconto sul primo anno di ZeroGEX, su tutti i piani. Termina {deadline}.',
    cta: 'Vedi l’offerta',
    dismiss: 'Chiudi',
  },
  de: {
    text: 'Neue Mitglieder: {pct} % Rabatt auf das erste Jahr ZeroGEX, für jeden Plan. Endet {deadline}.',
    cta: 'Zum Angebot',
    dismiss: 'Schließen',
  },
  es: {
    text: 'Nuevos miembros: {pct} % de descuento en el primer año de ZeroGEX, en todos los planes. Termina el {deadline}.',
    cta: 'Ver la oferta',
    dismiss: 'Cerrar',
  },
  fr: {
    text: 'Nouveaux membres : {pct} % de réduction sur la première année de ZeroGEX, sur toutes les offres. Se termine le {deadline}.',
    cta: 'Voir l’offre',
    dismiss: 'Fermer',
  },
};
