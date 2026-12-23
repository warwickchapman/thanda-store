'use client';

import Link from 'next/link';
import { KeyRound, MailPlus, Pencil, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { InviteUserForm, type AdminUser, type XeroStatus } from '@/components/admin/user-admin';
import { AdminMenu } from '@/components/admin/admin-menu';
import { useCustomerView, ViewAsCustomer } from '@/components/admin/customer-view';

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [canManageUsers, setCanManageUsers] = useState(false);
  const [xeroStatus, setXeroStatus] = useState<XeroStatus | null>(null);
  const [xeroStatusError, setXeroStatusError] = useState(false);
  const [query, setQuery] = useState('');
  const [addingUser, setAddingUser] = useState(false);
  const [error, setError] = useState('');
  const [emailStatus, setEmailStatus] = useState<{ id: number; message: string; failed: boolean } | null>(null);
  const [sendingUserId, setSendingUserId] = useState<number | null>(null);
  const view = useCustomerView(canManageUsers);

  async function loadUsers() {
    const response = await fetch('/api/admin/users', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to load users.');
    setUsers(data.users || []);
    setCanManageUsers(Boolean(data.canManageUsers));
    setLoaded(true);
  }

  async function loadXeroStatus() {
    const response = await fetch('/api/admin/xero/status', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to load Xero status.');
    setXeroStatus(data);
    setXeroStatusError(false);
  }

  async function sendEmail(user: AdminUser) {
    const invite = Boolean(user.setup_expires_at);
    const kind = invite ? 'setup invitation' : 'password reset';
    if (!window.confirm(`Send a ${kind} email to ${user.email}?`)) return;
    setSendingUserId(user.id);
    setEmailStatus(null);
    try {
      const response = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, action: invite ? 'setup' : 'passwordReset' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Failed to send ${kind}.`);
      setEmailStatus({ id: user.id, message: `A ${kind} email was sent to ${user.email}.`, failed: false });
      await loadUsers().catch(() => setError('Reload this page to refresh the user list.'));
    } catch (err) {
      setEmailStatus({ id: user.id, message: err instanceof Error ? err.message : `Failed to send ${kind}.`, failed: true });
    } finally {
      setSendingUserId(null);
    }
  }

  useEffect(() => {
    let active = true;
    async function loadInitialUsers() {
      try {
        await loadUsers();
        if (active && window.location.hash === '#add-user') setAddingUser(true);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load users.');
      }
    }
    void loadInitialUsers();
    async function loadInitialXeroStatus() {
      try { await loadXeroStatus(); }
      catch { if (active) setXeroStatusError(true); }
    }
    void loadInitialXeroStatus();
    return () => {
      active = false;
    };
  }, []);

  const filteredUsers = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return users;
    return users.filter((user) => [user.organisation_name, user.email, user.xero_contact_name, user.role, user.is_active ? 'active' : 'disabled'].some((value) => value?.toLowerCase().includes(term)));
  }, [query, users]);

  const connected = xeroStatus?.connected && !xeroStatus.reconnectRequired;
  const iconButton = 'inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-zinc-300 text-zinc-900 hover:bg-zinc-100 disabled:opacity-60';

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-950">
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold sm:text-2xl">User Admin</h1>
          <AdminMenu />
        </header>

        {error && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block w-full sm:flex-1">
            <span className="sr-only">Search users</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input type="search" enterKeyHint="done" onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} autoCapitalize="none" autoCorrect="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search company or email" className="h-11 w-full rounded-md border border-zinc-300 bg-white pl-9 pr-3 text-sm" />
          </label>
          {canManageUsers && <>
            <Link href="/admin/companies#add-company" className="inline-flex min-h-11 items-center justify-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold max-sm:flex-1">Add company</Link>
            <button type="button" aria-expanded={addingUser} aria-controls="add-user" onClick={() => setAddingUser(!addingUser)} className="min-h-11 rounded-md bg-zinc-950 px-3 text-sm font-semibold text-white max-sm:flex-1">{addingUser ? 'Close form' : 'Add user'}</button>
          </>}
        </div>

        {canManageUsers && <div id="add-user" hidden={!addingUser} className="my-4"><InviteUserForm onCreated={loadUsers} /></div>}

        <section aria-label="Portal users">
          <div className="my-2 flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-zinc-600">{loaded && `${filteredUsers.length} of ${users.length} users`}</p>
            <Link href="/admin/settings" className="inline-flex min-h-11 items-center" title="View Xero connection details in Settings">
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${connected ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{xeroStatusError ? 'Xero status unavailable' : xeroStatus ? connected ? 'Xero connected' : 'Xero needs attention' : 'Checking Xero…'}</span>
            </Link>
          </div>
          <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white shadow-sm [overflow-wrap:anywhere]">
            <div className="hidden grid-cols-[1fr_1.2fr_0.85fr_18rem] gap-4 rounded-t-lg bg-zinc-50 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-zinc-500 lg:grid">
              <span>Company</span><span>Email</span><span>Access and status</span><span className="text-right">Actions</span>
            </div>
            {filteredUsers.map((user) => <div key={user.id} className="grid grid-cols-1 gap-1 px-3 py-4 sm:px-4 lg:grid-cols-[1fr_1.2fr_0.85fr_18rem] lg:items-center lg:gap-4">
              <div>
                <p className="font-semibold">{user.organisation_name}</p>
                {user.xero_contact_name && user.xero_contact_name !== user.organisation_name && <p className="mt-1 text-xs text-zinc-500">Xero: {user.xero_contact_name}</p>}
              </div>
              <p className="text-sm text-zinc-700">{user.email}</p>
              <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-600">
                <span>{user.role === 'admin' ? user.can_manage_users ? 'Admin · Users' : 'Administrator' : 'Buyer'}</span>
                <span className={`rounded-full px-2 py-1 text-xs font-semibold ${!user.is_active ? 'bg-zinc-200 text-zinc-700' : user.setup_expires_at ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
                  {!user.is_active ? 'Disabled' : user.setup_expires_at ? 'Setup pending' : 'Active'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 lg:mt-0 lg:justify-end">
                <ViewAsCustomer user={user} view={view} />
                <Link href={`/admin/users/${user.id}`} aria-label={`Edit ${user.email}`} title="Edit user" className={iconButton}><Pencil size={18} aria-hidden="true" /></Link>
                {canManageUsers && user.is_active && <button
                  type="button"
                  aria-label={`${user.setup_expires_at ? 'Resend invitation to' : 'Send password reset to'} ${user.email}`}
                  title={user.setup_expires_at ? 'Resend invitation' : 'Send password reset'}
                  disabled={sendingUserId !== null}
                  onClick={() => void sendEmail(user)}
                  className={iconButton}
                >
                  {user.setup_expires_at ? <MailPlus size={18} aria-hidden="true" /> : <KeyRound size={18} aria-hidden="true" />}
                </button>}
              </div>
              {emailStatus?.id === user.id && <p role={emailStatus.failed ? 'alert' : 'status'} className={`text-sm lg:col-span-4 ${emailStatus.failed ? 'text-red-800' : 'text-green-800'}`}>{emailStatus.message}</p>}
            </div>)}
            {!loaded && !error && <p className="p-4 text-sm text-zinc-500">Loading users…</p>}
            {loaded && filteredUsers.length === 0 && <p className="p-4 text-sm text-zinc-500">{users.length ? 'No users match that search.' : 'No users yet.'}</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
