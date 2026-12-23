'use client';

import { useState } from 'react';
import { useStoreSession } from '@/components/store-session';

export function ImpersonationBanner() {
  const { user } = useStoreSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!user?.impersonatedBy) return null;
  async function stop() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/admin/impersonation', { method: 'DELETE' });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true || data.target !== null) {
        throw new Error(data?.error || 'Could not return to your account. Please retry.');
      }
      window.location.replace('/admin/users');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not return to your account.'); setBusy(false); }
  }
  return (
    <aside aria-label="Customer being viewed" className="sticky top-0 z-50 border-b border-amber-300 bg-amber-100 text-amber-950">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <div role="status" className="min-w-0 max-h-[32dvh] overflow-y-auto text-xs sm:text-sm">
          <strong className="block">Viewing as {user.email}</strong>
          <span className="block font-medium sm:inline">{user.organisationName}</span>
          <span className="text-amber-900 sm:ml-3">Acting admin: {user.impersonatedBy.email}</span>
        </div>
        <button type="button" onClick={() => void stop()} disabled={busy}
          className="min-h-11 max-w-24 shrink-0 rounded-lg bg-zinc-950 px-3 py-1 text-sm font-semibold leading-tight text-white disabled:opacity-60 sm:max-w-none">
          {busy ? 'Returning…' : 'Return to admin'}
        </button>
      </div>
      {error && <p role="alert" className="mx-auto max-w-7xl px-4 pb-2 text-sm text-red-900 sm:px-6">{error}</p>}
    </aside>
  );
}
