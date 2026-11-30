import Link from 'next/link';
import {
  ArrowRight,
  BookOpenCheck,
  LayoutDashboard,
  Radio,
  Gauge,
  LineChart,
  Calculator,
  UserCircle,
  Bell,
  Key,
  Sparkles,
  Compass,
} from 'lucide-react';

export const metadata = {
  title: 'ZeroGEX Platform Guide: Feature-by-Feature Walkthroughs',
  description:
    'Step-by-step help for the ZeroGEX platform\u00a0- the main pages, panels and charts explained: Dashboard, Live Bulletin, Signals, Metrics and Strategy Tools.',
  alternates: { canonical: '/help/platform' },
};

type GuideEntry = { href: string; title: string; blurb: string };

/**
 * A subcategory inside a section, mirroring the nav's subgroups. Only Metrics
 * has them today — fifteen routes behind one menu entry is a wall, so the menu
 * splits them and the guide follows, using the same three labels.
 */
type GuideGroup = { title: string; entries: GuideEntry[] };

type Section = {
  title: string;
  eyebrow: string;
  icon: typeof LayoutDashboard;
  /** A flat section. Mutually exclusive with `groups`. */
  entries?: GuideEntry[];
  /** A section split into subcategories. Mutually exclusive with `entries`. */
  groups?: GuideGroup[];
};

function renderEntry(entry: GuideEntry) {
  return (
    <Link
      key={entry.href}
      href={entry.href}
      className="zg-feature-shell group flex flex-col gap-2 p-5 transition hover:border-[var(--color-warning-soft)] sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="flex-1">
        <h3
          className="mb-1 text-base font-semibold text-[var(--color-text-primary)]"
          dangerouslySetInnerHTML={{ __html: entry.title }}
        />
        <p
          className="text-sm leading-6 text-[var(--color-text-secondary)]"
          dangerouslySetInnerHTML={{ __html: entry.blurb }}
        />
      </div>
      <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-warning)] transition group-hover:text-[var(--heat-low)] sm:pt-1">
        Read
        <ArrowRight size={14} />
      </span>
    </Link>
  );
}

const sections: Section[] = [
  {
    title: 'Getting Started',
    eyebrow: 'Start here',
    icon: Compass,
    entries: [
      {
        href: '/help/platform/getting-started',
        title: 'Your First 15 Minutes with ZeroGEX',
        blurb:
          'A guided tour from sign-up to your first read of the dashboard: where to look first, and which page to open next.',
      },
      {
        href: '/help/platform/tiers-and-access',
        title: 'Tiers, Access &amp; What Unlocks Where',
        blurb:
          'A clear map of which pages are public, Basic, and Pro\u00a0- and what changes between tiers on each page.',
      },
      {
        href: '/help/platform/navigating-the-app',
        title: 'Navigating the App',
        blurb:
          'The sidebar, the symbol picker, the timeframe selector, and the theme toggles.',
      },
    ],
  },
  {
    title: 'Core Pages',
    eyebrow: 'Daily-use surfaces',
    icon: LayoutDashboard,
    entries: [
      {
        href: '/help/platform/dashboard',
        title: 'Reading the Dashboard',
        blurb:
          "The first page you open every morning. The Key Levels strip, Today's Read, the Gamma Chart and every card below them, and how to read it all in 30 seconds.",
      },
      {
        href: '/help/platform/gamma-terminal',
        title: 'Using the Gamma Terminal',
        blurb:
          'The Key Levels strip, the gamma ladders and Strike Panel, and every overlay on the chart: what each line and shade means, how to read it, and what it leaves out.',
      },
      {
        href: '/help/platform/fuseline-radar',
        title: 'Using the Fuseline Radar',
        blurb:
          'Your Fuse, targets and route on the Gamma Chart, and the ladder beside it: every control and toggle, how to read the bars, outlines and arrows, and what the ladder does not measure.',
      },
      {
        href: '/help/platform/live-bulletin',
        title: 'Using the Live Bulletin',
        blurb:
          'A live, share-ready snapshot of dealer gamma positioning: the regime, the key levels (flip, walls, max pain), net GEX, and the expected-range band on one card you can export.',
      },
    ],
  },
  {
    title: 'Signals',
    eyebrow: 'Composite & per-signal',
    icon: Sparkles,
    entries: [
      {
        href: '/help/platform/signals-overview',
        title: 'How Signals Work End-to-End',
        blurb:
          'The full signal model\u00a0- Advanced (Pro; event-driven, with triggers) vs. Basic (continuous, advisory, outside the composite). How they relate to the Composite Score and what the cards show you.',
      },
      {
        href: '/help/platform/composite-score',
        title: 'Composite Score',
        blurb:
          'The 0-100 regime gauge built from six components\u00a0- what each band means, why a high reading is not a bullish call, and how to use it as a filter rather than a forecast.',
      },
      {
        href: '/help/platform/basic-signals-dashboard',
        title: 'Basic Signal Dashboard',
        blurb:
          'The six continuous reads\u00a0- Tape Flow Bias, Skew Delta, Vanna/Charm Flow, Dealer Delta Pressure, GEX Gradient, Positioning Trap\u00a0- continuous, advisory reads that sit alongside the composite rather than feeding it.',
      },
      {
        href: '/help/platform/advanced-signals-dashboard',
        title: 'Advanced Signal Dashboard',
        blurb:
          'The event-driven signals\u00a0- Volatility Expansion, EOD Pressure, Squeeze Setup, Trap Detection, 0DTE Position Imbalance, Gamma/VWAP Confluence, Range Break Imminence, Market Pressure.',
      },
    ],
  },
  {
    title: 'Metrics',
    eyebrow: 'Market structure',
    icon: Gauge,
    groups: [
      {
        title: 'Positioning',
        entries: [
          {
            href: '/help/platform/dealer-positioning',
            title: 'Dealer Positioning',
            blurb:
              'The full GEX surface\u00a0- net GEX at spot, the gamma flip, call wall and put wall, and how to read the term structure.',
          },
          {
            href: '/help/platform/gex-summary',
            title: 'GEX Summary',
            blurb:
              'The headline GEX numbers and the levels they imply\u00a0- net GEX at spot, the flip, the walls, max pain, the pin strike, and the call/put split. What each tile is, why it matters, and what changes intraday.',
          },
          {
            href: '/help/platform/max-pain',
            title: 'Max Pain',
            blurb:
              'How max pain is calculated, when it acts as a magnet versus a coincidence, and how to read it next to the gamma profile.',
          },
          {
            href: '/help/platform/pin-strike',
            title: 'Pin Strike',
            blurb:
              'The pin score and the Strong / Moderate / Weak label explained\u00a0- including why a big, isolated gamma peak can still read Weak.',
          },
        ],
      },
      {
        title: 'Options Flow',
        entries: [
          {
            href: '/help/platform/flow-analysis',
            title: 'Flow Analysis',
            blurb:
              'Contracts bought and sold on each side, net premium and the put/call on one clock, and how the aggressor split is read.',
          },
          {
            href: '/help/platform/hedging-flow',
            title: 'Hedging Flow',
            blurb:
              "Estimated dealer hedging pressure from today's trades, against price\u00a0- the two views, what a flip is, and why put activity often reads as buying.",
          },
          {
            href: '/help/platform/forced-flow',
            title: 'Forced Flow',
            blurb:
              'The stock dealers would have to trade to stay hedged if price, time or vol moves\u00a0- The Read, the reprice curve, the full-session Field, magnets vs pivots, and the forecast track record.',
          },
          {
            href: '/help/platform/smart-money',
            title: 'Smart Money',
            blurb:
              'The smart-money screen\u00a0- what qualifies a trade as smart-money, how the call/put notional split is computed, and how to use the bias intraday.',
          },
        ],
      },
      {
        title: 'Market Context',
        entries: [
          {
            href: '/help/platform/technicals',
            title: 'Technicals',
            blurb:
              'The intraday price picture the option book sits on\u00a0- VWAP, the opening range, unusual volume spikes, and momentum divergence.',
          },
          {
            href: '/help/platform/spread-monitor',
            title: 'Spread Monitor',
            blurb:
              'Quoted bid/ask width and liquidity across the chain\u00a0- which side of the book is expensive to trade, where it thins out, and whether today is unusual.',
          },
        ],
      },
    ],
  },
  {
    title: 'Strategy Tools',
    eyebrow: 'Build & test',
    icon: Calculator,
    entries: [
      {
        href: '/help/platform/options-calculator',
        title: 'Strategy Builder',
        blurb:
          'Price any of 44 preset single- and multi-leg strategies at live quotes. How each leg is priced, and how to read the profit/loss-at-expiration chart and the breakevens.',
      },
      {
        href: '/help/platform/option-contracts',
        title: 'Live Options Quotes',
        blurb:
          'Look up any single contract by expiration, strike, and call/put: its intraday price, volume bought and sold each minute, open interest, IV, delta, and theta.',
      },
      {
        href: '/help/platform/backtesting',
        title: 'Backtesting',
        blurb:
          'How to test a catalog strategy or your own rule on historical option data, the parameter knobs, and how to read the results and trade log.',
      },
    ],
  },
  {
    title: 'Account &amp; Billing',
    eyebrow: 'User & subscription',
    icon: UserCircle,
    entries: [
      {
        href: '/help/platform/account',
        title: 'Account Settings',
        blurb:
          'Email, password, linked sign-in providers (Google/Apple), tier and plan status, and how to manage them safely.',
      },
      {
        href: '/help/platform/billing',
        title: 'Billing &amp; Stripe Portal',
        blurb:
          'How billing works through Stripe, the difference between monthly, quarterly, and annual, switching tiers, payment methods, and invoices.',
      },
      {
        href: '/help/platform/referrals',
        title: 'Referrals',
        blurb:
          'How the referral program works\u00a0- your code, your link, what counts as a referral, and how earned months land on your bill.',
      },
    ],
  },
  {
    title: 'Alerts &amp; Notifications',
    eyebrow: 'Stay informed',
    icon: Bell,
    entries: [
      {
        href: '/help/platform/wall-alerts',
        title: 'Wall Alerts',
        blurb:
          'Set an alert on a call or put wall and hear when price hits it, breaks through it or bounces off it: in the app, by email, or in your own Discord or Slack channel. Included with every paid plan.',
      },
      {
        href: '/help/platform/alerts',
        title: 'Signal Alerts',
        blurb:
          'How signal triggers surface inside the platform, what fires versus what stays quiet, and where to look back at past triggers.',
      },
      {
        href: '/help/platform/email-preferences',
        title: 'Email Preferences',
        blurb:
          'Marketing vs. transactional email, how verification works, and the safe way to turn each category on or off.',
      },
    ],
  },
  {
    title: 'API &amp; Data Access',
    eyebrow: 'For developers',
    icon: Key,
    entries: [
      {
        href: '/help/platform/api-access',
        title: 'API Access &amp; Keys (Pro)',
        blurb:
          'How to read the API docs, what your Pro tier unlocks, and the basic auth + rate-limit model.',
      },
      {
        href: '/help/platform/mcp-server',
        title: 'The ZeroGEX MCP Server (free, no key)',
        blurb:
          'Connect Claude, ChatGPT, Cursor or any other MCP client to the free delayed gamma levels\u00a0- no key, no account, nothing to install.',
      },
      {
        href: '/help/platform/mcp-integration',
        title: 'Building an MCP Server on the ZeroGEX API',
        blurb:
          'The consolidated levels endpoint, tool definitions to start from, and how to stop a language model quoting stale levels as if they were live.',
      },
      {
        href: '/help/platform/data-coverage',
        title: 'Data Coverage &amp; Refresh',
        blurb:
          'Supported symbols, market hours behavior, how often each surface updates, and what happens around holidays and half-days.',
      },
      {
        href: '/help/platform/futures-contract-months',
        title: 'Why Our Futures Price Can Differ From Another Platform',
        blurb:
          'ES and NQ trade as dated contracts that roll every quarter, and providers roll on their own schedules. Why two charts both labeled &ldquo;NQ&rdquo; can sit a few hundred points apart, and how to line them up.',
      },
    ],
  },
  {
    title: 'Charts &amp; Reading the Data',
    eyebrow: 'Visual literacy',
    icon: LineChart,
    entries: [
      {
        href: '/help/platform/reading-charts',
        title: 'How to Read ZeroGEX Charts',
        blurb:
          'A shared visual vocabulary\u00a0- colors, scales, hover behavior, legends, and the chart-specific notes for GEX profile, walls, and heatmaps.',
      },
      {
        href: '/help/platform/score-line',
        title: 'Reading the -100 to +100 Score Line',
        blurb:
          'Every signal score lives on the same number line. What sign and magnitude mean, when a 0 is a non-answer, and when to act.',
      },
    ],
  },
  {
    title: 'Streaming &amp; Performance',
    eyebrow: 'Under the hood',
    icon: Radio,
    entries: [
      {
        href: '/help/platform/streaming-and-performance',
        title: 'Streaming &amp; Performance',
        blurb:
          'How real-time updates reach your browser, what to do if a page feels stale, and the simple fixes for a slow connection.',
      },
      {
        href: '/help/platform/troubleshooting',
        title: 'Troubleshooting',
        blurb:
          'The short list\u00a0- sign-in problems, missing data, stale charts, payment issues, browser caches, and when to email support.',
      },
    ],
  },
];

export default function PlatformGuidePage() {
  return (
    <div className="mx-auto max-w-4xl px-5 py-6 sm:px-6 sm:py-12">
      <Link href="/help" className="mb-8 inline-block text-sm font-semibold text-[var(--color-warning)] hover:text-[var(--heat-low)]">
        ← Back to Help Center
      </Link>

      <div className="zg-feature-shell mb-10 p-8">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--color-warning-soft)] bg-[var(--color-warning-soft)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-warning)]">
          <BookOpenCheck size={14} />
          Platform Guide
        </div>
        <h1 className="mb-3 text-3xl font-bold text-[var(--color-text-primary)]">Platform Guide</h1>
        <p className="max-w-2xl text-sm leading-7 text-[var(--color-text-secondary)]">
          Feature-by-feature walkthroughs of the platform&apos;s main pages. Start at the top if you&apos;re
          new&nbsp;- the order roughly mirrors how a working day flows on ZeroGEX. Already know what you
          need? Skip straight to the right section.
        </p>
      </div>

      <div className="space-y-10">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <section key={section.title}>
              <div className="mb-4 flex items-center gap-3">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--color-warning-soft)] bg-[var(--color-warning-soft)] text-[var(--color-warning)]">
                  <Icon size={18} />
                </span>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-warning)]">{section.eyebrow}</div>
                  <h2 className="text-xl font-semibold text-[var(--color-text-primary)]" dangerouslySetInnerHTML={{ __html: section.title }} />
                </div>
              </div>

              {section.entries ? (
                <div className="space-y-3">{section.entries.map(renderEntry)}</div>
              ) : null}

              {/* A subcategorised section (Metrics). Each group is labelled with
                  the same string the nav files those pages under and the pages
                  themselves print as their eyebrow, so the three surfaces agree. */}
              {section.groups ? (
                <div className="space-y-6">
                  {section.groups.map((group) => (
                    <div key={group.title}>
                      <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-text-secondary)]">
                        {group.title}
                      </h3>
                      <div className="space-y-3">{group.entries.map(renderEntry)}</div>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
