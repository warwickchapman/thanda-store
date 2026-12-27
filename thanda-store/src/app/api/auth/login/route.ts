import { NextRequest, NextResponse } from 'next/server';
import { COOKIE, LOGIN_COOKIE, REDIRECT, STORE, startLogin } from '@/lib/auth/accounts';
import { quoteReturnPath } from '@/lib/auth/quote-login.mjs';
import { ensureAuthSchema } from '@/lib/auth/schema';
import pool from '@/lib/db';

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== STORE) return new Response(null, { status: 403 });
  const next = quoteReturnPath(request.nextUrl.searchParams.get('next'));
  try {
    await ensureAuthSchema();
    const { browser, url } = await startLogin(pool, next);
    const response = NextResponse.redirect(url, REDIRECT);
    response.cookies.set(LOGIN_COOKIE, browser, { ...COOKIE, maxAge: 600 });
    return response;
  } catch {
    const retry = new URL('/login?error=unavailable', STORE);
    if (next) retry.searchParams.set('next', next);
    return NextResponse.redirect(retry, REDIRECT);
  }
}
