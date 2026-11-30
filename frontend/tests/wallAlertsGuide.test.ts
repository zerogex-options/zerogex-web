import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { HELP_ARTICLES, getHelpArticleBySlug } from '../core/helpRegistry.ts';
import { extractHeadings } from '../core/markdownHeadings.ts';
import { WALL_CHANNELS, WALL_PROFILES } from '../core/wallAlerts.ts';
import { dict } from '../app/account/alerts/WallAlertsClient.i18n.ts';

// The help page for wall alerts (content/help/platform/wall-alerts.md).
//
// Wall alerts shipped in October 2026 with no help page, and the page a search
// for "alerts" found, Signal Alerts, said ZeroGEX alerts in-app only and that
// price reaching a wall was not an alert. Someone asking whether they could be
// told when price reaches a level would have read "no". These tests keep the
// guide registered, translated and in step with the alert editor, and keep the
// pages that sent readers the wrong way pointing at it.

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const SLUG = 'wall-alerts';
const HREF = `/help/platform/${SLUG}`;
const LOCALES = ['en', 'de', 'es', 'fr', 'it'] as const;
type Locale = (typeof LOCALES)[number];

const file = (slug: string, locale: Locale) =>
  `../content/help/platform/${slug}${locale === 'en' ? '' : `.${locale}`}.md`;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// The editor's French and Italian labels use typographic apostrophes; the help
// pages use straight ones.
const straight = (text: string) => text.replace(/’/g, "'");

test('the guide is a registered Alerts & Notifications article, listed in the Platform Guide', () => {
  const article = getHelpArticleBySlug(SLUG);
  assert.ok(article, 'the article must be in HELP_ARTICLES or the route 404s');
  assert.equal(article.section, 'Alerts & Notifications');
  assert.equal(HELP_ARTICLES.filter((a) => a.slug === SLUG).length, 1);
  assert.match(read(file(SLUG, 'en')), new RegExp(`^# ${escape(article.title)}\\n`), 'the page H1 and the registry title must agree');
  assert.match(read('../app/help/platform/page.tsx'), new RegExp(`href: '${HREF}'`));
});

test('every language has the guide, with the same sections and working in-page links', () => {
  const english = extractHeadings(read(file(SLUG, 'en')));
  for (const locale of LOCALES) {
    const path = file(SLUG, locale);
    assert.ok(existsSync(new URL(path, import.meta.url)), `the ${locale} guide is missing`);
    const guide = read(path);
    assert.match(guide, /^# \S/, `${locale}: the H1 comes first`);
    const headings = extractHeadings(guide);
    assert.deepEqual(
      headings.map((h) => h.level),
      english.map((h) => h.level),
      `${locale}: the sections should mirror the English guide`,
    );
    // Heading ids come from the heading text, so each language links to its own.
    const ids = new Set(headings.map((h) => h.id));
    const anchors = [...guide.matchAll(new RegExp(`\\]\\(${escape(HREF)}#([^)]+)\\)`, 'g'))].map((m) => m[1]);
    assert.ok(anchors.length > 0, `${locale}: expected an in-page link`);
    for (const id of anchors) assert.ok(ids.has(id), `${locale}: #${id} matches no heading`);
  }
});

test('the noise filters and delivery channels read as the alert editor shows them', () => {
  // A filter whose numbers change, or a channel that is added, should change
  // the guide with it.
  for (const locale of LOCALES) {
    const guide = straight(read(file(SLUG, locale)));
    const table = dict[locale];
    assert.ok(table, `${locale}: the alert editor has no ${locale} copy`);
    const t = (key: string) => straight(table[key]);
    for (const profile of WALL_PROFILES) {
      const row = `| ${t(`profile_${profile}`)} | ${t(`profile_${profile}_desc`)} |`;
      assert.ok(guide.includes(row), `${locale}: no noise-filter row reading ${row}`);
    }
    for (const channel of WALL_CHANNELS) {
      const label = t(`channel_${channel}`);
      assert.match(guide, new RegExp(`^- \\*\\*${escape(label)}\\*\\*`, 'm'), `${locale}: the ${label} channel is not listed`);
    }
  }
});

test('Signal Alerts points to wall alerts above its first section, in every language', () => {
  // It opens with "in-app, not by email", so the pointer has to come before
  // that, not only in the See also list at the bottom.
  for (const locale of LOCALES) {
    const page = read(file('alerts', locale));
    const link = page.indexOf(`](${HREF})`);
    assert.ok(link > 0 && link < page.indexOf('\n## '), `${locale}: Signal Alerts should link to ${HREF} above its first section`);
  }
  // Price reaching a wall can alert, so the page must not say it can't.
  assert.doesNotMatch(read(file('alerts', 'en')), /aren't alerts either/);
});

test('the Gamma Terminal wall bell, Email Preferences and the FAQ point at the guide', () => {
  for (const locale of LOCALES) {
    assert.ok(read(file('gamma-terminal', locale)).includes(`](${HREF})`), `${locale}: Gamma Terminal guide`);
    assert.ok(read(file('email-preferences', locale)).includes(`](${HREF})`), `${locale}: Email Preferences`);
  }
  const faqs = read('../app/help/faqs/Client.tsx');
  const start = faqs.indexOf("id: 'signal-alerts'");
  const end = faqs.indexOf("id: 'signal-accuracy'");
  assert.ok(start >= 0 && end > start, 'the signal-alerts FAQ entry was not found');
  assert.ok(faqs.slice(start, end).includes(`href="${HREF}"`), 'the signal-alerts FAQ answer should point at wall alerts');
});
