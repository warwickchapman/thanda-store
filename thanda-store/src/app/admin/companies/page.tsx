'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CompanyDiscounts, type Company } from '@/components/admin/company-access';
import { XeroPeopleAccess, type AdminUser } from '@/components/admin/user-admin';
import { AddCompany } from '@/components/admin/add-company';
import { useCustomerView, ViewAsCustomer } from '@/components/admin/customer-view';
import { AdminMenu } from '@/components/admin/admin-menu';

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [defaultDiscount, setDefaultDiscount] = useState(30);

  const view = useCustomerView(canManage);

  async function load() {
    const [companyResponse, userResponse] = await Promise.all([
      fetch('/api/admin/companies', { cache: 'no-store' }), fetch('/api/admin/users', { cache: 'no-store' }),
    ]);
    const [companyData, userData] = await Promise.all([companyResponse.json(), userResponse.json()]);
    if (!companyResponse.ok || !userResponse.ok) throw new Error(companyData.error || userData.error || 'Unable to load companies.');
    setCompanies(companyData.companies); setDefaultDiscount(companyData.defaultDiscount); setUsers(userData.users); setCanManage(companyData.canManageUsers); setLoaded(true);
  }
  useEffect(() => {
    async function loadInitialCompanies() {
      try { await load(); }
      catch (error) { setError(error instanceof Error ? error.message : 'Unable to load companies.'); }
    }
    void loadInitialCompanies();
  }, []);
  useEffect(() => {
    if (!loaded || query) return;
    function openLinkedCompany() {
      const id = window.location.hash.slice(1);
      if (id !== 'add-company' && !/^company-\d+$/.test(id)) return;
      const row = document.getElementById(id);
      if (row instanceof HTMLDetailsElement) {
        row.open = true;
        row.scrollIntoView({ block: 'start' });
      }
    }
    openLinkedCompany();
    window.addEventListener('hashchange', openLinkedCompany);
    return () => window.removeEventListener('hashchange', openLinkedCompany);
  }, [loaded, query]);

  const peopleByCompany = useMemo(() => {
    const grouped = new Map<number, AdminUser[]>();
    for (const user of users) {
      const id = Number(user.organisation_id);
      if (!grouped.has(id)) grouped.set(id, []);
      grouped.get(id)!.push(user);
    }
    return grouped;
  }, [users]);
  const term = query.trim().toLowerCase();
  const matching = companies.filter((company) =>
    !term || company.name.toLowerCase().includes(term) || company.xero_contact_id?.toLowerCase().includes(term) ||
    peopleByCompany.get(Number(company.id))?.some((user) => user.email.toLowerCase().includes(term))
  );

  return <main className="min-h-screen bg-zinc-50 text-zinc-950">
    <div className="mx-auto max-w-5xl px-4 py-4 sm:px-6 sm:py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold sm:text-2xl">Companies</h1>
        <AdminMenu />
      </header>
      {error && <div role="alert" className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}<button type="button" className="ml-3 underline" onClick={() => { setError(''); void load().catch((error) => setError(error instanceof Error ? error.message : 'Unable to load companies.')); }}>Retry</button></div>}

      <label className="mb-3 grid grid-cols-1 gap-1 text-sm font-semibold">Search companies
        <input type="search" enterKeyHint="done" onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} autoCapitalize="none" autoCorrect="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Company, email or Xero ID" className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3 font-normal" />
      </label>
      {canManage && <details id="add-company" className="group mb-4 scroll-mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 rounded-md bg-zinc-950 px-3 text-sm font-semibold text-white max-sm:w-full [&::-webkit-details-marker]:hidden">
          Add company <ChevronDown size={17} aria-hidden="true" className="group-open:rotate-180" />
        </summary>
        <AddCompany companies={companies} users={users} defaultDiscount={defaultDiscount} onCreated={async () => { setQuery(''); await load(); }} onOpenCompany={() => setQuery('')} />
      </details>}

      <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white shadow-sm [overflow-wrap:anywhere]">
        {matching.map((company) => {
          const people = peopleByCompany.get(Number(company.id)) ?? [];
          return <details id={`company-${company.id}`} key={company.id} className="group scroll-mt-4">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-3 py-3 hover:bg-zinc-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-zinc-950 sm:px-4 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 font-semibold">{company.name}</span>
              {company.xero_contact_id && <span className="hidden shrink-0 text-sm text-zinc-500 sm:inline">Victron {company.discounts.victron ?? 30}% · Renogy {company.discounts.renogy ?? 30}%</span>}
              <span className="shrink-0 text-sm text-zinc-500">{people.length} {people.length === 1 ? 'user' : 'users'}</span>
              <ChevronDown aria-hidden="true" size={18} className="shrink-0 text-zinc-500 transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-zinc-100 px-3 pb-4 pt-3 sm:px-5">
              <h3 className="mb-1 text-sm font-bold">Portal users</h3>
              {people.length ? <ul className="divide-y divide-zinc-100">{people.map((user) => <li key={user.id} className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{user.email}</p>
                  <p className="text-zinc-600">{user.role === 'admin' ? 'Administrator' : 'Buyer'} · {user.is_active ? 'Active' : 'Disabled'}{user.api_enabled ? ' · API enabled' : ''}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:min-w-64 sm:justify-end">
                  <ViewAsCustomer user={user} view={view} />
                  <Link href={`/admin/users/${user.id}`} className="inline-flex min-h-11 items-center justify-center rounded-md border border-zinc-300 px-3 font-semibold">{canManage ? 'Edit user' : 'View user'}</Link>
                </div>
              </li>)}</ul> : <p className="py-2 text-sm text-zinc-500">No portal users yet.</p>}

              <p className="border-t border-zinc-100 pt-4 text-sm text-zinc-500">{company.xero_contact_id ? `Xero contact: ${company.xero_contact_id}` : 'No Xero contact — staff or unlinked account group'}</p>
              {company.xero_contact_id && (canManage
                ? <CompanyDiscounts key={company.id} company={company} onChanged={load} />
                : <p className="my-4 text-sm">Victron {company.discounts.victron ?? 30}% · Renogy {company.discounts.renogy ?? 30}% company discounts</p>)}
              {canManage && company.xero_contact_id && <XeroPeopleAccess organisationId={Number(company.id)} contactId={company.xero_contact_id} portalUsers={users} onEnabled={load} />}
            </div>
          </details>;
        })}
      </div>
      {!loaded && !error && <p className="py-4 text-sm text-zinc-500">Loading companies…</p>}
      {loaded && !matching.length && <p className="py-4 text-sm text-zinc-500">{companies.length ? 'No companies match your search.' : 'No companies yet.'}</p>}
    </div>
  </main>;
}
