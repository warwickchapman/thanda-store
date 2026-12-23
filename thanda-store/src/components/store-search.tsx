'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Search, UserRound, RefreshCw, X } from 'lucide-react';
import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useStoreSession } from '@/components/store-session';

type SearchContextValue = { query: string; setQuery: React.Dispatch<React.SetStateAction<string>> };
const SearchContext = createContext<SearchContextValue | null>(null);

export function useStoreSearch() {
  const context = useContext(SearchContext);
  if (!context) throw new Error('Store search must be inside StoreSearchProvider');
  return context;
}

export function StoreSearchProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState('');
  return <SearchContext.Provider value={{ query, setQuery }}>{children}</SearchContext.Provider>;
}

export function StoreHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { query, setQuery } = useStoreSearch();
  const { user, status, reload } = useStoreSession();
  const [searchOpen, setSearchOpen] = useState(false);
  const isCatalogue = pathname === '/';
  const isAuthPage = ['/login', '/forgot-password', '/set-password'].includes(pathname);

  useEffect(() => {
    if (isCatalogue) setQuery(new URLSearchParams(window.location.search).get('q') || '');
  }, [isCatalogue, setQuery]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCatalogue) {
      // Dismiss the phone keyboard so the filtered products are visible.
      event.currentTarget.querySelector('input')?.blur();
      return;
    }
    setSearchOpen(false);
    const search = query.trim();
    router.push(search ? `/?q=${encodeURIComponent(search)}` : '/');
  }

  if (isAuthPage) return null;

  if (pathname === '/request-quote') return <header className="border-b border-zinc-200 bg-white"><div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
    <a href="https://thanda.solar" aria-label="Thanda Solar website" className="flex items-center gap-2"><img src="/logos/logo_icon_color.png" alt="" className="h-10 w-10 object-contain" /><span className="text-sm font-bold tracking-tight sm:text-lg">THANDA SOLAR</span></a>
    <Link href="/login" className="inline-flex shrink-0 items-center text-sm font-semibold text-zinc-600 underline underline-offset-4">Trade sign in</Link>
  </div></header>;

  // Customer view has its own sticky identity and exit. Leave room for forms
  // on other routes and for the keyboard on short landscape screens.
  const customerView = Boolean(user?.impersonatedBy);
  const pinSearch = isCatalogue && !customerView;
  // On other pages give the local search (users, companies, documents) priority.
  const compact = !isCatalogue && !customerView;
  const columns = compact ? 'grid-cols-[auto_minmax(0,1fr)_auto]' : 'grid-cols-[auto_minmax(0,1fr)]';
  return (
    <header className={`border-b border-zinc-200 bg-white ${pinSearch ? 'top-0 z-40 [@media(min-height:36rem)]:sticky' : ''}`}>
      <div className={`mx-auto grid w-full max-w-7xl ${columns} items-center gap-2 px-4 py-2 sm:px-6 md:min-h-16 md:gap-x-6 ${customerView ? '' : 'md:grid-cols-[auto_minmax(12rem,1fr)_minmax(0,auto)]'}`}>
        <Link href="/" className="flex min-h-11 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600" aria-label="Thanda Store home">
          <img src="/logos/logo_icon_color.png" alt="" className="h-9 w-9 shrink-0 object-contain md:h-10 md:w-10" />
          <span className={`whitespace-nowrap text-sm font-bold leading-tight tracking-tight text-zinc-900 sm:text-xl ${customerView ? 'max-[360px]:hidden' : ''}`}>THANDA <span className="max-sm:block">STORE</span></span>
        </Link>
        <form id="store-search" role="search" onSubmit={submitSearch}
          className={`relative min-w-0 md:max-w-xs ${customerView ? '' : 'max-md:order-last max-md:col-span-full'} ${compact && !searchOpen ? 'max-md:hidden' : ''}`}>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input id="store-product-search" type="search" enterKeyHint="search" autoCapitalize="off" autoCorrect="off" placeholder={customerView ? 'Search products' : 'Search SKU or name'} aria-label="Search products" value={query} onChange={(event) => { setQuery(event.target.value); window.dispatchEvent(new Event('store-search-change')); }} className="h-11 w-full rounded-full border border-zinc-200 bg-zinc-50 pl-9 pr-2 text-sm focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600 sm:h-9" />
        </form>
        {!customerView && <div aria-label="Signed-in account" className="min-w-0 max-w-xs justify-self-end text-right text-sm">
          {status === 'signed-in' && user ? <>
            <p className="text-xs text-zinc-600">{user.organisationName}</p>
            <p className="mt-0.5 flex items-start justify-end gap-2 text-xs font-semibold text-zinc-800 sm:text-sm">
              <UserRound className="mt-0.5 hidden h-4 w-4 shrink-0 text-zinc-500 sm:block" aria-hidden="true" />
              <span className="min-w-0 break-all">{user.email}</span>
            </p>
          </> : status === 'error' ? <div role="status" className="flex items-center gap-2 text-xs text-amber-800 sm:justify-end">
            <span>Sign-in details unavailable</span>
            <button type="button" onClick={reload} aria-label="Retry sign-in details" title="Retry sign-in details" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"><RefreshCw className="h-4 w-4" aria-hidden="true" /></button>
          </div> : status === 'loading' ? <p role="status" className="text-xs text-zinc-500">Checking sign-in...</p>
            : <Link href="/login" className="inline-flex shrink-0 items-center text-sm font-semibold text-zinc-600 underline underline-offset-4">Sign in</Link>}
        </div>}
        {compact && <button
          type="button" aria-label={searchOpen ? 'Close product search' : 'Search store products'}
          aria-controls="store-search" aria-expanded={searchOpen}
          onClick={() => {
            setSearchOpen(!searchOpen);
            if (!searchOpen) requestAnimationFrame(() => document.getElementById('store-product-search')?.focus());
          }}
          className="grid size-11 place-items-center rounded-lg border border-zinc-200 hover:bg-zinc-50 md:hidden">
          {searchOpen ? <X size={20} aria-hidden="true" /> : <Search size={20} aria-hidden="true" />}
        </button>}
      </div>
    </header>
  );
}
