// The sign-in URL is public. Allow only the exact Accounts quote route back
// through sign-in, never an arbitrary "next" URL or additional query parameters.
export function quoteReturnPath(next) {
  return typeof next === 'string' && /^\/accounts\?quote=[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(next)
    ? next : null;
}

export function quoteLoginPath(quoteId) {
  const next = quoteReturnPath(`/accounts?quote=${quoteId}`);
  return next ? `/login?next=${encodeURIComponent(next)}` : null;
}
