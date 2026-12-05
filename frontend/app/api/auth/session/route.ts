import { NextRequest, NextResponse } from 'next/server';
import {
  REFERRAL_COOKIE_NAME,
  attachSessionCookie,
  getSessionFromRequest,
  issueCsrfCookie,
  saleOfferForVisitor,
} from '@/core/serverAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);

  if (!session) {
    // A visitor who isn't signed in still sees the site-wide sale bar while a
    // sale is on (components/SaleBar.tsx): the sale ads land them on free
    // pages, and the offer has to be on the page they land on. Whether it's
    // for them depends on their own zgx_ref cookie, which is one more reason
    // this response must never be cached.
    const anon = NextResponse.json(
      {
        authenticated: false,
        sale: saleOfferForVisitor(request.cookies.get(REFERRAL_COOKIE_NAME)?.value),
      },
      { status: 200 },
    );
    anon.headers.set('Cache-Control', 'no-store, private');
    return anon;
  }

  const response = NextResponse.json({
    authenticated: true,
    user: session.user,
    expiresAt: session.expiresAt,
  });

  // User-specific payload; nginx's /api/ cache key isn't partitioned by the
  // session cookie, so we must opt out explicitly.
  response.headers.set('Cache-Control', 'no-store, private');
  issueCsrfCookie(response, session.csrfToken);
  if (session.rotatedToken) {
    attachSessionCookie(response, session.rotatedToken);
  }

  return response;
}
