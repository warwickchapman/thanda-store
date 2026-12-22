import { NextResponse } from 'next/server';
import { quoteLoginPath } from '@/lib/auth/quote-login.mjs';

export default function middleware(request: Request) {
  const url = new URL(request.url);
  const cookie = request.headers.get('cookie') || '';
  const hasSession = /(?:^|;\s*)thanda_session=/.test(cookie);

  if (url.pathname === '/login' || url.pathname === '/forgot-password' || url.pathname === '/set-password' || url.pathname === '/request-quote') {
    return NextResponse.next();
  }

  if (!hasSession) {
    if (url.pathname === '/accounts') {
      const quoteLogin = quoteLoginPath(url.searchParams.get('quote'));
      if (quoteLogin) return NextResponse.redirect(new URL(quoteLogin, request.url));
    }
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', url.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|logos|banners|product-images|file.svg|globe.svg|next.svg|vercel.svg|window.svg).*)'],
};
