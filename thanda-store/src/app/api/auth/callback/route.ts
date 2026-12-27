import { NextRequest, NextResponse } from 'next/server';
import { COOKIE, LOGIN_COOKIE, REDIRECT, STORE, consumeLogin, finishLogin } from '@/lib/auth/accounts';
import { quoteReturnPath } from '@/lib/auth/quote-login.mjs';
import { SESSION_COOKIE } from '@/lib/auth/server';
import pool from '@/lib/db';

export async function GET(request: NextRequest) {
  const retry = new URL('/login?error=failed', STORE);
  const params = request.nextUrl.searchParams;
  try {
    const flow = await consumeLogin(pool, request.cookies.get(LOGIN_COOKIE)?.value, params);
    if (flow) {
      const next = quoteReturnPath(flow.quote_path);
      if (next) retry.searchParams.set('next', next);
      const token = await finishLogin(pool, params, flow);
      if (token) {
        const response = NextResponse.redirect(new URL(next || '/', STORE), REDIRECT);
        response.cookies.set(LOGIN_COOKIE, '', { ...COOKIE, maxAge: 0 });
        response.cookies.set(SESSION_COOKIE, token, { ...COOKIE, maxAge: 14 * 86400 });
        return response;
      }
      retry.searchParams.set('error', 'access');
    }
  } catch {
    // Neither provider replies nor callback parameters belong in logs or error URLs.
  }
  const response = NextResponse.redirect(retry, REDIRECT);
  response.cookies.set(LOGIN_COOKIE, '', { ...COOKIE, maxAge: 0 });
  return response;
}
