'use client';

import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

const groups = [
  { label: 'People & sales', destinations: [
    { href: '/admin/companies', label: 'Companies' },
    { href: '/admin/users', label: 'Users' },
    { href: '/admin/quote-requests', label: 'Quote requests' },
    { href: '/admin/guest-quote-requests', label: 'Website enquiries' },
  ] },
  { label: 'Stock & planning', destinations: [
    { href: '/admin/products', label: 'Products' },
    { href: '/admin/replenishment', label: 'Inventory planning' },
    { href: '/admin/data-health', label: 'Data health' },
    { href: '/admin/victron-catalogue', label: 'Victron catalogue review' },
  ] },
  { label: 'System', destinations: [
    { href: '/admin/settings', label: 'Settings' },
  ] },
  { label: 'Your account', destinations: [
    { href: '/api-access', label: 'Your API access' },
  ] },
];

export function AdminMenu() {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [catalogueAlert, setCatalogueAlert] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const refreshAlert = () => fetch('/api/admin/victron-catalogue?summary=1', { signal: controller.signal, cache: 'no-store' })
      .then(async response => { if (response.ok) setCatalogueAlert(Boolean((await response.json()).attention)); })
      .catch(() => {});
    refreshAlert();
    window.addEventListener('victron-catalogue-changed', refreshAlert);
    return () => { controller.abort(); window.removeEventListener('victron-catalogue-changed', refreshAlert); };
  }, []);

  function close() {
    dialog.current?.close();
  }

  return <div className="shrink-0">
    <button type="button" aria-haspopup="dialog" aria-controls="admin-navigation" onClick={() => dialog.current?.showModal()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-900 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900">
      <Menu size={18} aria-hidden="true" />
      Admin menu{catalogueAlert && <span aria-label="Victron catalogue needs review" className="h-2 w-2 rounded-full bg-amber-600" />}
    </button>
    <dialog ref={dialog} id="admin-navigation" aria-label="Admin menu"
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto overscroll-contain rounded-xl bg-white text-zinc-950 shadow-xl backdrop:bg-zinc-950/40"
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="sticky top-0 flex items-center justify-between border-b bg-white py-1 pl-4 pr-2">
        <h2 className="font-bold">Admin menu</h2>
        <button type="button" onClick={close} aria-label="Close admin menu" className="grid size-11 place-items-center rounded-md hover:bg-zinc-100"><X size={20} aria-hidden="true" /></button>
      </div>
      <nav aria-label="Admin navigation" className="grid gap-3 p-3 sm:grid-cols-2">
        {groups.map(group => <div key={group.label}>
          <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{group.label}</p>
          {group.destinations.map(({ href, label }) => {
            const current = pathname === href || (href === '/admin/users' && pathname.startsWith('/admin/users/'));
            return <Link key={href} href={href} aria-current={current ? 'page' : undefined} onClick={close} className={`flex min-h-11 flex-wrap items-center gap-x-2 rounded-md px-2 text-sm font-medium hover:bg-zinc-100 focus-visible:bg-zinc-100 ${current ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-700'}`}>{label}{href === '/admin/victron-catalogue' && catalogueAlert && <span className="text-xs text-amber-800">Needs review</span>}</Link>;
          })}
        </div>)}
        <Link href="/" onClick={close} className="flex min-h-11 items-center justify-center rounded-lg border text-sm font-semibold hover:bg-zinc-100 sm:col-span-2">Back to store</Link>
      </nav>
    </dialog>
  </div>;
}
