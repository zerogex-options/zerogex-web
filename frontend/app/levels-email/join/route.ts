import { NextRequest } from 'next/server';

import { LEVELS_JOIN_PATH, verifyLevelsToken } from '@/core/levelsEmail';
import { normalizeLevelsSymbol, subscribeAccountToLevels } from '@/core/levelsSubscribers';
import { getClientIp } from '@/core/serverAuth';
import { levelsEmailPage } from '../shell';

// The "Send me the daily levels" link in email to free accounts
// (scripts/send-free-weekly.mts, and the 2-hour welcome note for people who
// arrived from an AI assistant). One click puts the account's own verified
// address on the free daily levels email, confirmed, with no second email
// (core/levelsSubscribers.ts subscribeAccountToLevels says why).
//
// GET only ASKS; it changes nothing. Corporate mail scanners and link
// previewers open every URL in a message, and a join that fired on GET would
// subscribe people whose company filter opened the email. The button POSTs.
// app/preopen-read/stop/route.ts makes the same choice for the same reason.
//
// Anonymous on purpose (core/auth.ts lists /levels-email/* as public): the
// link authenticates itself with an HMAC over the account id, and someone
// reading on their phone is usually signed out.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const LEVELS_LIST =
  'the gamma flip, call wall, put wall, max pain and net GEX for SPX, SPY, QQQ, NDX, ES and NQ';

async function readParams(
  request: NextRequest,
): Promise<{ u: string | null; t: string | null; sym: string | null }> {
  const { searchParams } = new URL(request.url);
  let u = searchParams.get('u');
  let t = searchParams.get('t');
  let sym = searchParams.get('sym');
  if (request.method === 'POST') {
    try {
      const form = new URLSearchParams(await request.text());
      u = u ?? form.get('u');
      t = t ?? form.get('t');
      sym = sym ?? form.get('sym');
    } catch {
      /* malformed body: the query string may still carry the params */
    }
  }
  return { u, t, sym };
}

function invalid(): Response {
  return levelsEmailPage({
    status: 400,
    heading: 'This link looks invalid',
    body: 'We couldn&rsquo;t verify this link. It may have been cut short by your mail client. You can sign up from the free levels page instead, or reply to any ZeroGEX email and I&rsquo;ll add you.',
    cta: { href: '/spx-gamma-levels', label: 'Go to the free levels page' },
  });
}

export async function GET(request: NextRequest) {
  const { u, t, sym } = await readParams(request);
  if (!u || !verifyLevelsToken('join', u, t)) return invalid();
  const symbol = normalizeLevelsSymbol(sym);
  return levelsEmailPage({
    status: 200,
    heading: 'Get the levels every trading morning?',
    body: `One free email before the open with ${LEVELS_LIST}, ${symbol} first. It goes to the address on your ZeroGEX account, and every one has an unsubscribe link at the bottom.`,
    form: {
      action: LEVELS_JOIN_PATH,
      fields: { u, t: t!, sym: symbol },
      label: 'Yes, send me the daily levels',
    },
  });
}

export async function POST(request: NextRequest) {
  const { u, t, sym } = await readParams(request);
  if (!u || !verifyLevelsToken('join', u, t)) return invalid();
  const ip = getClientIp(request);

  let outcome: ReturnType<typeof subscribeAccountToLevels>['outcome'];
  try {
    ({ outcome } = subscribeAccountToLevels({
      userId: u,
      symbol: sym,
      source: 'account:email-link',
      ip: ip === 'unknown' ? null : ip,
    }));
  } catch (err) {
    console.error('[levels-email-join] write failed', err);
    return levelsEmailPage({
      status: 503,
      heading: 'That didn&rsquo;t go through',
      body: 'Something went wrong on our side. Please try again in a minute.',
      form: { action: LEVELS_JOIN_PATH, fields: { u, t: t!, sym: normalizeLevelsSymbol(sym) }, label: 'Try again' },
    });
  }

  if (outcome === 'ineligible') {
    return levelsEmailPage({
      status: 200,
      heading: 'Let&rsquo;s do this from the levels page',
      body: 'We couldn&rsquo;t add this account automatically, usually because its email address hasn&rsquo;t been verified yet. You can sign up for the free daily email from the levels page in a few seconds.',
      cta: { href: '/spx-gamma-levels', label: 'Go to the free levels page' },
    });
  }

  return levelsEmailPage({
    status: 200,
    heading: "You're on the list",
    body: `Your first levels email arrives before the open on the next trading day, with ${LEVELS_LIST}. Every one of them has an unsubscribe link at the bottom.`,
    cta: { href: '/spx-gamma-levels', label: "See today's levels now" },
  });
}
