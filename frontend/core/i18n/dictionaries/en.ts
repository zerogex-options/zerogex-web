// English is the source-of-truth dictionary: its keys define the shape every
// other locale must satisfy (see Dictionary below). Keep keys namespaced by
// surface (language.*, menu.*, register.*) so the file stays navigable as the
// translated surface area grows.

export const en = {
  // Language picker
  'language.label': 'Language',
  'language.select': 'Select language',

  // Header account / profile menu
  'menu.openProfile': 'Open profile menu',
  'menu.toggleTheme': 'Toggle theme',
  'menu.account': 'Account',
  'menu.upgrade': 'Upgrade',
  'menu.login': 'Login',
  'menu.logout': 'Logout',
  'menu.logoutMobile': 'Log out',
  'menu.notSignedIn': 'Not signed in',

  // Register / signup page
  'register.title': 'Create your ZeroGEX account',
  'register.referralBanner': '🎉 A friend referred you\u00a0- your discount is applied at checkout.',
  'register.campaignBanner': '🎯 Your discount is applied automatically at checkout.',
  'register.trialInfo':
    'Choose your plan after account creation: 7-day free trial on Basic monthly · 7-day money-back guarantee on every other plan.',
  'register.valueProp':
    'ZeroGEX helps SPY, SPX, QQQ, and NDX traders track live gamma levels, dealer positioning, flow pressure, and market state signals before price gets there.',
  'register.languageLabel': 'Language',
  'register.emailLabel': 'Email',
  'register.passwordLabel': 'Password',
  'register.passwordHint': 'Use a strong password\u00a0- 12 or more characters.',
  'register.submit': 'Create Account & Choose a Plan',
  'register.submitting': 'Creating account…',
  'register.nextStep': 'Next step: choose your plan.',
  'register.termsIntro': 'I agree to the',
  'register.termsLinkText': 'Terms of Service',
  'register.termsAnd': 'and',
  'register.privacyLinkText': 'Privacy Policy',
  'register.termsOutro': '.',
  'register.termsRequired': 'Please accept the Terms of Service and Privacy Policy to continue.',
  'register.haveAccount': 'Already have an account? Sign in',
  'register.csrfError':
    'Couldn’t initialize secure signup. Please refresh and try again. If you’ve blocked cookies for this site, allow them first.',
  'register.genericError': 'Registration failed',

  // Left navigation / sidebar. Section headers and generic entries translate;
  // trading feature names (Max Pain, Smart Money, GEX, Vanna/Charm, …) and
  // tickers stay in English on purpose, so no labelKey is assigned to them.
  'nav.group.main': 'Main',
  'nav.group.signals': 'Signals',
  'nav.group.metrics': 'Metrics',
  'nav.group.strategyTools': 'Strategy Tools',
  'nav.group.receipts': 'Receipts',
  'nav.sessionReplay': 'Session replay',
  'nav.forecastOneDay': 'Forecast - one day',
  'nav.forecastIntraday': 'Forecast - intraday cone',
  'nav.forecastAllTime': 'Forecast - all time',
  'nav.signalsOneDay': 'Signals - one day',
  'nav.group.education': 'Education',
  'nav.group.admin': 'Admin',
  'nav.group.more': 'More',
  'nav.group.favorites': 'Favorites',
  'nav.addFavorite': 'Pin {name} to favorites',
  'nav.removeFavorite': 'Unpin {name} from favorites',
  'nav.dashboard': 'Main Dashboard',
  'nav.myDashboard': 'My Dashboard',
  'nav.liveBulletin': 'Live Bulletin',
  'nav.compositeScore': 'Composite Score',
  'nav.basicSignalDashboard': 'Basic Signal Dashboard',
  'nav.advancedSignalDashboard': 'Advanced Signal Dashboard',
  'nav.botTrading': 'Bot Trading',
  'nav.backtesting': 'Backtesting',
  'nav.patternInsights': 'Pattern Insights',
  'nav.strategyBuilder': 'Strategy Builder',
  'nav.liveOptionsQuotes': 'Live Options Quotes',
  'nav.hub': 'Hub',
  'nav.guides': 'Guides',
  'nav.articles': 'Articles',
  'nav.help': 'Help',
  'nav.quickStarts': 'Quick Starts',
  'nav.platformGuide': 'Platform Guide',
  'nav.gammaTerminalGuide': 'Gamma Terminal Guide',
  'nav.monitoring': 'Monitoring',
  'nav.pageAnalytics': 'Page Analytics',
  'nav.about': 'About',
  'nav.integrations': 'Integrations',
  'nav.support': 'Support',
  'nav.account': 'Account',
  'nav.collapse': 'Collapse {name}',
  'nav.expand': 'Expand {name}',
  'nav.hideSidebar': 'Hide left navigation',
  'nav.showSidebar': 'Show left navigation',
  'nav.menu': 'menu',

  // Footer
  'footer.navigation': 'Navigation',
  'footer.platform': 'Platform',
  'footer.freeGammaLevels': 'Free Gamma Levels',
  'footer.updates': 'Updates',
  'footer.methodology': 'Methodology & Validation',
  'footer.givingBack': 'Giving Back',
  'footer.apiDocs': 'API Docs',
  'footer.privacy': 'Privacy',
  'footer.terms': 'Terms',
  // Column headings for the link grid, plus the entries that only the
  // footer surfaces (the rest reuse their nav.* labels).
  'footer.col.company': 'Company',
  'footer.col.legal': 'Legal',
  'footer.col.learn': 'Learn',
  'footer.pricing': 'Pricing',
  'footer.faqs': 'FAQs',
  'footer.tagline':
    'Real-time gamma exposure and dealer positioning for SPX, SPY, QQQ and NDX traders.',
  'footer.founderBuilt': 'Founder-built and operated by Michael',
  'footer.location': 'Based in Worthington, Ohio, USA',
  'footer.veteransBadge': '3% supports veterans',
  'footer.rights': '© 2026 ZeroGEX, All rights reserved.',
  'footer.disclaimer':
    'ZeroGEX provides options-market analytics and educational content for informational purposes only. It is not investment advice, and ZeroGEX is not a broker-dealer or a registered investment adviser. Options trading involves significant risk and is not suitable for all investors. Past performance is not indicative of future results.',

  // Login page
  'login.title': 'Sign in to ZeroGEX',
  'login.subtitle':
    'Use your account credentials to authenticate. Session tokens are secure, HttpOnly cookies.',
  'login.valueProp': 'ZeroGEX helps traders understand where the market may react before price gets there.',
  'login.submit': 'Sign in',
  'login.submitting': 'Signing in...',
  'login.forgotPassword': 'Forgot password?',
  'login.continueGoogle': 'Continue with Google',
  'login.continueApple': 'Continue with Apple',
  'login.continueAppleSoon': 'Continue with Apple (coming soon)',
  'login.createAccount': 'Create account',
  'login.backToLanding': 'Back to landing',
  'login.csrfError': 'Unable to initialize secure login. Please refresh and try again.',
  'login.genericError': 'Login failed',

  // Terms-of-Service acceptance gate (components/TermsAcceptanceModal). Shown
  // to any signed-in member whose recorded acceptance isn't the published
  // version — accounts created before the signup checkbox, and Google/Apple
  // signups, whose callback has no checkbox to read.
  'termsGate.eyebrow': 'Terms of Service',
  'termsGate.title': 'Please accept our Terms to continue',
  'termsGate.body': 'Your account has no recorded acceptance of our Terms of Service and Privacy Policy. Please review and accept them to carry on using ZeroGEX.',
  'termsGate.titleUpdated': 'We\'ve updated our Terms',
  'termsGate.bodyUpdated': 'We\'ve updated our Terms of Service: purchases made at a sale price are now final, with no money-back guarantee. Nothing else about your plan changes. Please review and accept them to carry on using ZeroGEX.',
  'termsGate.submit': 'Accept and continue',
  'termsGate.submitting': 'Recording…',
  'termsGate.error': 'Could not record your acceptance. Please try again.',
  'termsGate.networkError': 'Network error. Please try again.',
  'termsGate.csrfError': 'Could not initialize a secure request. Please refresh and try again.',
  'termsGate.effective': 'Effective',
  'login.oauthTermsIntro': 'By continuing with Google or Apple you agree to the',
} as const;

export type TranslationKey = keyof typeof en;

// Every non-English dictionary is typed as Dictionary, so a missing or extra
// key is a compile-time error rather than a silent runtime fallback.
export type Dictionary = Record<TranslationKey, string>;
