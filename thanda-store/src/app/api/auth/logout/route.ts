import { NextRequest, NextResponse } from 'next/server';
import { COOKIE, ISSUER, LOGIN_COOKIE, REDIRECT, STORE } from '@/lib/auth/accounts';
import { destroySession, SESSION_COOKIE } from '@/lib/auth/server';

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== STORE) return new Response(null, { status: 403 });
  await destroySession(request.cookies.get(SESSION_COOKIE)?.value);
  const response = NextResponse.redirect(new URL('/session/end', ISSUER), REDIRECT);
  for (const name of [SESSION_COOKIE, LOGIN_COOKIE]) {
    response.cookies.set(name, '', { ...COOKIE, maxAge: 0 });
  }
  return response;
}
