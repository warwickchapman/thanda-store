'use client';

import { Eye } from 'lucide-react';
import { useState } from 'react';
import type { AdminUser } from './user-admin';

// One pending change per page, even when the list contains several buyers.
export function useCustomerView(canManageUsers: boolean) {
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  async function start(user: AdminUser) {
    if (pending !== null || !window.confirm(`View the store as ${user.email} at ${user.organisation_name}? Cart changes and quotes will be recorded on their behalf.`)) return;
    setPending(user.id);
    setError(null);
    try {
      const response = await fetch('/api/admin/impersonation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not start customer view.');
      // Reload the session and cart together, without leaving this admin page in history.
      window.location.replace('/');
    } catch (caught) {
      setError({ id: user.id, message: caught instanceof Error ? caught.message : 'Could not start customer view.' });
      setPending(null);
    }
  }

  return { canManageUsers, pending, error, start };
}

export function ViewAsCustomer({ user, view }: { user: AdminUser; view: ReturnType<typeof useCustomerView> }) {
  if (!view.canManageUsers || user.role !== 'buyer' || !user.is_active || !user.xero_contact_id) return null;

  return <>
    <button
      type="button"
      aria-label={`View as customer ${user.email}`}
      disabled={view.pending !== null}
      onClick={() => void view.start(user)}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-zinc-950 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-60 max-sm:grow"
    >
      <Eye size={17} aria-hidden="true" className="hidden shrink-0 min-[380px]:block" />
      {view.pending === user.id ? 'Opening…' : 'View as customer'}
    </button>
    {view.error?.id === user.id && <p role="alert" className="order-last basis-full text-sm text-red-800">{view.error.message}</p>}
  </>;
}
