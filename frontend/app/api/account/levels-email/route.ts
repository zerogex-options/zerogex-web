import { NextRequest, NextResponse } from 'next/server';

import {
  findLevelsSubscriberForMailbox,
  levelsStatusOf,
  subscribeAccountToLevels,
} from '@/core/levelsSubscribers';
import {
  attachSessionCookie,
  getClientIp,
  getSessionFromRequest,
  issueCsrfCookie,
  validateCsrf,
} from '@/core/serverAuth';

// The signed-in side of the free daily levels email: lets the levels-page
// signup (components/LevelsEmailSignup.tsx) offer a signed-in member one click
// instead of a typed address and a confirmation email. The anonymous form at
// /api/levels-email is untouched and still double opt-in.
//
// GET says where the member's own inbox stands, so a member who already gets
// the email is told so rather than asked again. POST subscribes it
// (core/levelsSubscribers.ts subscribeAccountToLevels). Both answer only about
// the session's own account, so neither can be used to ask about anyone else.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Session = NonNullable<Awaited<ReturnType<typeof getSessionFromRequest>>>;

function withSession(response: NextResponse, session: Session): NextResponse {
  response.headers.set('Cache-Control', 'no-store, private');
  issueCsrfCookie(response, session.csrfToken);
  if (session.rotatedToken) attachSessionCookie(response, session.rotatedToken);
  return response;
}

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    const response = NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    response.headers.set('Cache-Control', 'no-store, private');
    return response;
  }
  const row = findLevelsSubscriberForMailbox(session.user.email);
  return withSession(
    NextResponse.json({
      ok: true,
      status: levelsStatusOf(row),
      symbol: row?.symbol ?? null,
      emailVerified: !!session.user.emailVerified,
    }),
    session,
  );
}

export async function POST(request: NextRequest) {
  if (!validateCsrf(request)) {
    return NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403 });
  }
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { symbol?: unknown; source?: unknown };
  const symbol = typeof body.symbol === 'string' ? body.symbol : null;
  const source = typeof body.source === 'string' && body.source.startsWith('/') ? body.source : null;
  const ip = getClientIp(request);

  const { outcome, subscriber } = subscribeAccountToLevels({
    userId: session.user.id,
    symbol,
    source: source ? `account:${source}` : 'account:levels-page',
    ip: ip === 'unknown' ? null : ip,
  });

  if (outcome === 'ineligible') {
    // Signed in but unverified (or the account was deleted mid-session). The
    // levels page keeps its ordinary form for them; say why in one word.
    return withSession(NextResponse.json({ ok: false, error: 'verify-email' }, { status: 409 }), session);
  }
  return withSession(
    NextResponse.json({ ok: true, outcome, status: levelsStatusOf(subscriber), symbol: subscriber?.symbol ?? null }),
    session,
  );
}
