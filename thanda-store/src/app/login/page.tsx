import { quoteReturnPath } from '@/lib/auth/quote-login.mjs';

type Params = Promise<{ next?: string | string[]; error?: string | string[] }>;

export default async function LoginPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const quote = quoteReturnPath(params.next);
  const denied = params.error === 'access';
  const action = quote ? `/api/auth/login?next=${encodeURIComponent(quote)}` : '/api/auth/login';

  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 py-5 text-zinc-950">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex items-center gap-3">
          <img src="/logos/logo_icon_color.png" alt="" className="h-11 w-11" />
          <div>
            <h1 className="text-xl font-bold">THANDA STORE</h1>
            <p className="text-sm text-zinc-600">{quote ? 'Sign in to view your quote' : 'Trade portal sign in'}</p>
          </div>
        </div>
        {params.error && <p role="alert" className="text-sm text-red-800">
          {denied ? 'This account has no Store access. Contact your Store administrator or sign out to use another account.'
            : params.error === 'unavailable' ? 'Sign-in is temporarily unavailable. Please try again later.'
            : 'We couldn’t complete sign-in. Please try again.'}
        </p>}
        <form action={denied ? '/api/auth/logout' : action} method="post">
          <button type="submit" className="min-h-11 w-full rounded-md bg-zinc-950 px-4 py-3 text-sm font-semibold text-white hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2">
            {denied ? 'Sign out of Thanda Accounts' : 'Continue with Thanda Accounts'}
          </button>
        </form>
      </div>
    </main>
  );
}
