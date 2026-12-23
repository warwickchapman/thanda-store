'use client';
import { formatCurrency } from "@/lib/utils";
import Link from 'next/link';
import { Package, ShoppingCart, Info, LogOut, ReceiptText, Menu, X } from "lucide-react";
import { useState, useEffect, useRef } from 'react';
import { ProductDetails } from '@/components/product-details';
import { CartDrawer } from '@/components/cart-drawer';
import { useStoreSearch } from '@/components/store-search';
import { useStoreSession } from '@/components/store-session';
import { CatalogueFilters, CatalogueSelect, type SelectedFilters } from '@/components/catalogue-filters';
import { isStorefrontProduct } from '@/lib/catalogue-classification.mjs';
import { catalogueProductMatchesQuery } from '@/lib/catalogue-succession.mjs';
import { sortSearchProducts } from '@/lib/catalogue-search-order.mjs';
import { availabilityOptions, catalogueFacets, filterDefinitions, matchesCatalogueFilters, productAvailability } from '@/lib/catalogue-filters.mjs';

interface Product {
  id: number;
  name: string;
  supplier: string;
  category: string;
  supplier_category?: string;
  price: string | number;
  recommended_retail_ex_vat: number | null;
  your_price_ex_vat: number | null;
  b2b_discount_percent: number;
  sku: string;
  image_url: string;
  thumbnail_url: string;
  stock_on_hand: number | null;
  catalogue_attributes: Record<string, string[]>;
  details: Record<string, string | number | boolean | string[] | null>;
}

type Cart = { lines: Array<{ quantity: number; product: { id: number; name: string; sku: string; your_price_ex_vat: number | null } }>; itemCount: number; subtotalExVat: number };
const ENERTEC_AVAILABILITY = 'Generally available in 1–2 days';

function displayLabel(value: string) {
  const label = value
    .replace(/_/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(' ');
  return label
    .replace(/\bAnd\b/g, '&')
    .replace(/\bDc\b/gi, 'DC')
    .replace(/\bCtek\b/g, 'CTEK')
    .replace(/\bSmartshunt\b/gi, 'SmartShunt')
    .replace(/\(ev\)/gi, '(EV)');
}

function supplierLabel(supplier: string) {
  const labels: Record<string, string> = {
    hubble: 'Hubble',
    eiot: 'eIoT',
    lora: 'LoRa',
  };
  return labels[supplier.toLowerCase()] || displayLabel(supplier);
}

function numberDetail(value: Product['details'][string]) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function supplierStockLabel(product: Product) {
  if (typeof product.details.supplierStockLabel === 'string') return product.details.supplierStockLabel;
  if (product.supplier === 'renogy') return 'Renogy Warehouse ZA';
  if (product.supplier === 'victron') return 'Victron Warehouse ZA';
  return '';
}

function stockLines(product: Product) {
  const supplier = product.supplier.toLowerCase();
  const localStock = supplier === 'victron' && product.details.stockFamilyLocalStatus === 'unknown'
    ? null : numberDetail(product.details.localStockOnHand);
  const supplierLabelText = supplierStockLabel(product);
  const localPrefix = supplier === 'victron' && product.details.stockFamilyLocalStatus === 'partial' ? 'at least ' : '';
  const supplierFamilyStatus = supplier === 'victron' ? product.details.stockFamilySupplierStatus : null;
  const supplierFamilyKnown = supplierFamilyStatus === 'known' || supplierFamilyStatus === 'partial';
  const supplierPrefix = supplierFamilyStatus === 'partial' ? 'at least ' : '';

  if (supplier === 'lora' || product.details.storeManaged === true) {
    return [localStock === null ? 'Thanda stock unknown' : `${localStock} in stock (KZN)`];
  }

  if (supplier === 'hubble') {
    return [typeof product.details.manualAvailability === 'string' ? `${product.details.manualAvailability} (manually maintained)` : 'Stock unknown'];
  }

  const lines: string[] = [];
  if (supplier === 'victron' && localStock === null) lines.push('Thanda stock unknown');
  if (localStock !== null && localStock > 0) lines.push(`Available now: ${localPrefix}${localStock} in stock (KZN)`);
  const supplierLeadTime = supplier === 'renogy' ? '4-7 working days' : supplier === 'victron' ? '3-5 working days' : null;
  const supplierStock = supplierFamilyStatus === 'unknown' ? null : numberDetail(product.stock_on_hand);
  if (supplierStock === null || (!supplierFamilyKnown && product.details.supplierStockStatus === 'unknown')) {
    lines.push(supplier === 'enertec' ? ENERTEC_AVAILABILITY : `${supplierLabelText || 'Supplier'}: Stock unknown`);
  } else if (supplierLabelText && supplierStock <= 0) {
    if (localStock === null || localStock <= 0) lines.push(`${supplierLabelText}: Out of stock / not available`);
  } else if (supplierLabelText && supplierLeadTime) {
    lines.push(`${supplierLabelText}: ${supplierPrefix}${product.stock_on_hand} in stock (${supplierLeadTime})`);
  } else if (supplierLabelText) {
    lines.push(`${supplierLabelText}: ${supplierPrefix}${product.stock_on_hand} in stock`);
  }
  const familySkus = Array.isArray(product.details.stockFamilySkus)
    ? [...new Set(product.details.stockFamilySkus.filter((sku): sku is string => typeof sku === 'string' && sku.trim() !== ''))] : [];
  if (supplier === 'victron' && familySkus.length > 1) {
    lines.push(`Stock includes replacement codes: ${familySkus.join(', ')}.`);
  }
  return lines;
}

function primaryStockBadge(product: Product) {
  const localStock = product.supplier.toLowerCase() === 'victron' && product.details.stockFamilyLocalStatus === 'unknown'
    ? null : numberDetail(product.details.localStockOnHand);
  const prefix = product.supplier.toLowerCase() === 'victron' && product.details.stockFamilyLocalStatus === 'partial' ? 'At least ' : '';
  if (localStock !== null && localStock > 0) return `${prefix}${localStock} in stock (KZN)`;
  if (productAvailability(product).includes('unknown')) return product.supplier.toLowerCase() === 'enertec' ? ENERTEC_AVAILABILITY : 'Stock unknown';
  if (product.supplier === 'hubble') return typeof product.details.manualAvailability === 'string' ? product.details.manualAvailability : 'Stock unknown';
  if (product.supplier === 'lora' || product.details.storeManaged === true) return `${localStock} in stock (KZN)`;
  if (productAvailability(product).includes('unavailable')) return 'Out of stock';
  return product.supplier === 'renogy' ? '4-7 days' : product.supplier === 'victron' ? '3-5 days' : 'Check stock';
}

function isUnavailable(product: Product) {
  const supplier = product.supplier.toLowerCase();
  if (!['renogy', 'victron'].includes(supplier)) return false;
  return productAvailability(product).includes('unavailable');
}

function ProductImage({ product }: { product: Product }) {
  const [imageIndex, setImageIndex] = useState(0);
  const sources = [product.thumbnail_url, product.image_url].filter(Boolean);
  const src = sources[imageIndex];

  if (!src) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-2xl border-2 border-dashed border-zinc-100 bg-zinc-50/30">
        <Package className="h-16 w-16 text-zinc-200" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={product.name}
      className="h-full w-full object-contain transition-all duration-700 group-hover:scale-105"
      loading="lazy"
      decoding="async"
      onError={() => {
        setImageIndex(imageIndex < sources.length - 1 ? imageIndex + 1 : sources.length);
      }}
    />
  );
}

export default function Home() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogueError, setCatalogueError] = useState('');
  const [favouritesError, setFavouritesError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const { query, setQuery } = useStoreSearch();
  const [activeSupplier, setActiveSupplier] = useState('all');
  const [activeCategory, setActiveCategory] = useState('');
  const [attributeFilters, setAttributeFilters] = useState<SelectedFilters>({});
  const [availability, setAvailability] = useState<string[]>([]);
  const [homeTab, setHomeTab] = useState<'mine' | 'thanda'>('mine');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [favourites, setFavourites] = useState<{ mine: Product[]; thanda: Product[]; popularProductIds: number[] }>({ mine: [], thanda: [], popularProductIds: [] });
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartLoadFailed, setCartLoadFailed] = useState(false);
  const [cartAttempt, setCartAttempt] = useState(0);
  const [cartOpen, setCartOpen] = useState(false);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [addError, setAddError] = useState<{ id: number; message: string } | null>(null);
  const [detailProduct, setDetailProduct] = useState<Product|null>(null);
  const { user: sessionUser } = useStoreSession();
  const [showDetailsHint, setShowDetailsHint] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) setMobileMenuOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onResize = () => { if (desktop.matches) setMobileMenuOpen(false); };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    desktop.addEventListener('change', onResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      desktop.removeEventListener('change', onResize);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/cart', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Unable to load cart');
      const data = await response.json();
      // An add may have already returned a newer cart over a slow connection.
      setCart(current => current ?? data);
    }).catch(() => { if (!controller.signal.aborted) setCartLoadFailed(true); });
    return () => controller.abort();
  }, [cartAttempt]);

  useEffect(() => {
    if (!sessionUser) return;
    const frame = requestAnimationFrame(() => {
      try {
        setShowDetailsHint(localStorage.getItem(`thanda-product-details-hint:${sessionUser.id}`) !== 'seen');
      } catch {
        setShowDetailsHint(true);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [sessionUser]);

  function dismissDetailsHint() {
    setShowDetailsHint(false);
    if (sessionUser) {
      try { localStorage.setItem(`thanda-product-details-hint:${sessionUser.id}`, 'seen'); } catch { /* Storage may be unavailable. */ }
    }
  }

  function openProductDetails(product: Product) {
    setDetailProduct(product);
    if (showDetailsHint) dismissDetailsHint();
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/products', { signal: controller.signal, cache: 'no-store' })
      .then(res => {
        if (res.status === 401) {
          window.location.href = '/login';
          return null;
        }
        if (!res.ok) throw new Error('Unable to load products. Please try again.');
        return res.json();
      })
      .then(data => {
        if (data === null) return;
        if (!Array.isArray(data)) throw new Error('Unable to load products. Please try again.');
        setProducts(data);
        setLoading(false);
      })
      .catch(err => {
        if (err.name === 'AbortError') return;
        setCatalogueError('Unable to load products. Please try again.');
        setLoading(false);
      });
    fetch('/api/favourites', { signal: controller.signal, cache: 'no-store' }).then((res) => {
      if (!res.ok) throw new Error('Unable to load favourites.');
      return res.json();
    }).then((data) => {
      if (!Array.isArray(data.mine) || !Array.isArray(data.thanda)) throw new Error('Unable to load favourites.');
      setFavourites({ mine: data.mine, thanda: data.thanda,
        popularProductIds: Array.isArray(data.popularProductIds) ? data.popularProductIds.filter((id: unknown) => Number.isSafeInteger(id)) : [] });
    }).catch((err) => { if (err.name !== 'AbortError') setFavouritesError('Unable to load favourites and popular products. Browse a brand or try again.'); });
    return () => controller.abort();
  }, [loadAttempt]);

  function retryCatalogue() {
    setLoading(true);
    setCatalogueError('');
    setFavouritesError('');
    setLoadAttempt(attempt => attempt + 1);
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  async function addToCart(productId: number) {
    setAddingId(productId);
    setAddError(null);
    try {
      const response = await fetch('/api/cart', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAddError({ id: productId, message: data.error || 'Unable to add this product to the cart.' });
        return;
      }
      setCart(data);
      setCartOpen(true);
    } catch {
      setAddError({ id: productId, message: 'Could not confirm the update. Check your cart before trying again.' });
    } finally {
      setAddingId(null);
    }
  }

  useEffect(() => {
    const handleGlobalSearch = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable = target?.tagName === 'INPUT'
        || target?.tagName === 'TEXTAREA'
        || target?.isContentEditable;
      if (isEditable || target?.closest('button, select, a, dialog') || document.querySelector('dialog[open]') || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === 'Escape') {
        setQuery('');
        setActiveCategory('');
        setAttributeFilters({});
        document.getElementById('store-product-search')?.blur();
        return;
      }

      if (event.key === 'Backspace') {
        event.preventDefault();
        document.getElementById('store-product-search')?.focus();
        setQuery((current) => current.slice(0, -1));
        setActiveCategory('');
        setAttributeFilters({});
        return;
      }

      if (event.key.length !== 1) return;
      event.preventDefault();
      document.getElementById('store-product-search')?.focus();
      setQuery((current) => `${current}${event.key}`);
      setActiveCategory('');
      setAttributeFilters({});
    };

    window.addEventListener('keydown', handleGlobalSearch);
    return () => window.removeEventListener('keydown', handleGlobalSearch);
  }, [setQuery]);

  useEffect(() => {
    const clearSearchFilters = () => {
      setActiveCategory('');
      setAttributeFilters({});
      // A sticky search field can be used from far down the catalogue.
      if (window.scrollY > 0) window.scrollTo(0, 0);
    };
    window.addEventListener('store-search-change', clearSearchFilters);
    return () => window.removeEventListener('store-search-change', clearSearchFilters);
  }, []);

  const catalogueProducts = products.filter(isStorefrontProduct);
  const visibleProducts = catalogueProducts;
  const searchMatches = visibleProducts.filter(product => catalogueProductMatchesQuery(product, query));
  const filteredProducts = query.trim() ? sortSearchProducts(searchMatches, favourites.popularProductIds) : searchMatches;
  const supplierProducts = filteredProducts.reduce<Record<string, Product[]>>((groups, product) => {
    const supplier = product.supplier || 'unknown';
    groups[supplier] = groups[supplier] || [];
    groups[supplier].push(product);
    return groups;
  }, {});
  const allSuppliers = Array.from(new Set(visibleProducts.map((product) => product.supplier || 'unknown')));
  const supplierTabs = allSuppliers.map((supplier) => ({
    supplier,
    count: supplierProducts[supplier]?.length || 0,
  }));
  const selectedSupplier = activeSupplier === 'home' && query.trim() ? 'all' : activeSupplier;
  const productsInSupplier = selectedSupplier === 'all' ? filteredProducts : supplierProducts[selectedSupplier] || [];
  const groupedProducts = productsInSupplier.reduce<Record<string, Product[]>>((groups, product) => {
    const category = product.category || 'uncategorized';
    groups[category] = groups[category] || [];
    groups[category].push(product);
    return groups;
  }, {});
  const allCategories = Array.from(new Set(productsInSupplier.map((product) => product.category || 'uncategorized')));
  const categoryTabs = allCategories.map((category) => ({
    category,
    count: groupedProducts[category]?.length || 0,
  }));
  const selectedCategory = activeCategory;
  const categoryProducts = selectedCategory ? groupedProducts[selectedCategory] || [] : productsInSupplier;
  const selectedProducts = categoryProducts.filter((product) =>
    (showUnavailable || !isUnavailable(product)) && matchesCatalogueFilters(product, attributeFilters, availability));
  const facets = catalogueFacets(categoryProducts, attributeFilters, availability);
  const stockOptions = availabilityOptions.map((option) => ({
    ...option,
    label: selectedSupplier === 'enertec' && option.key === 'unknown' ? ENERTEC_AVAILABILITY : option.label,
    count: categoryProducts.filter((product) => matchesCatalogueFilters(product, attributeFilters, [option.key])).length,
  }));
  const chooseCategory = (category: string) => {
    setActiveCategory(category);
    setAttributeFilters({});
  };
  const chooseSupplier = (supplier: string) => {
    setActiveSupplier(supplier);
    setActiveCategory('');
    setAttributeFilters({});
    setAvailability([]);
    if (supplier === 'home') setQuery('');
  };
  const activeFilterChips = [
    ...availability.map((key) => ({ key: `stock-${key}`, label: stockOptions.find((option) => option.key === key)?.label || key,
      remove: () => setAvailability(availability.filter((value) => value !== key)) })),
    ...Object.entries(attributeFilters).flatMap(([key, values]) => values.map((value) => ({ key: `${key}-${value}`,
      label: `${filterDefinitions.find((definition) => definition.key === key)?.label || key}: ${value}`,
      remove: () => setAttributeFilters({ ...attributeFilters, [key]: values.filter((item) => item !== value) }) }))),
  ];
  const selectedHomeProducts = (homeTab === 'mine' ? favourites.mine : favourites.thanda)
    .filter(isStorefrontProduct)
    .filter((product) => showUnavailable || !isUnavailable(product));
  const priceLabel = (amount: number | null) => amount === null ? 'POA' : formatCurrency(amount);
  const results = selectedSupplier === 'home' ? selectedHomeProducts : selectedProducts;
  const navLink = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-200 px-3 hover:bg-zinc-50';

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 font-sans text-zinc-900">
      <header ref={headerRef} className="sticky bottom-0 z-30 order-last max-h-[70dvh] overflow-y-auto overscroll-contain border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] lg:static lg:order-first lg:max-h-none lg:overflow-visible lg:border-t-0 lg:border-b lg:pb-0">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 lg:justify-end">
          <button ref={menuButtonRef} type="button" aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={mobileMenuOpen} aria-controls="store-navigation" onClick={() => setMobileMenuOpen(open => !open)}
            className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-zinc-200 px-2 text-sm font-medium hover:bg-zinc-50 lg:hidden">
            {mobileMenuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            <span className={sessionUser?.canManageUsers ? 'hidden min-[370px]:inline' : ''}>Menu</span>
          </button>
          <nav id="store-navigation" aria-label="Main navigation" onClick={event => { if ((event.target as Element).closest('a, button')) setMobileMenuOpen(false); }}
            className={`${mobileMenuOpen ? 'grid' : 'hidden'} order-first w-full grid-cols-2 gap-2 border-b border-zinc-200 pb-2 text-sm font-medium lg:order-none lg:flex lg:w-auto lg:flex-wrap lg:border-0 lg:pb-0`}>
            {sessionUser && <>
              <Link href="/accounts" className={navLink}><ReceiptText aria-hidden="true" size={16} /> Accounts</Link>
              <Link href="/api-access" className={navLink}>API access</Link>
            </>}
            {sessionUser?.role === 'admin' && <>
              <a href="/admin/replenishment" className={navLink}><Package aria-hidden="true" size={16} /> Inventory</a>
              <Link href="/admin/users" className={navLink}><Info aria-hidden="true" size={16} /> Admin</Link>
            </>}
            <button type="button" onClick={logout} className={navLink}><LogOut aria-hidden="true" size={16} /> Logout</button>
          </nav>
          {sessionUser?.role === 'admin' && sessionUser.canManageUsers && !sessionUser.impersonatedBy && (
            <Link href="/admin/users" className="inline-flex min-h-11 items-center rounded-lg border border-amber-300 bg-amber-50 px-2 text-center text-sm font-semibold text-amber-950 hover:bg-amber-100 sm:px-3">
              View as customer
            </Link>
          )}
          <button type="button" onClick={() => {
            setMobileMenuOpen(false);
            if (cart) setCartOpen(true);
            else { setCartLoadFailed(false); setCartAttempt(attempt => attempt + 1); }
          }} aria-haspopup={cart ? 'dialog' : undefined} disabled={addingId !== null || (!cart && !cartLoadFailed)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-2 text-sm font-semibold text-white hover:bg-zinc-800 sm:px-4">
            <ShoppingCart className="h-4 w-4" aria-hidden="true" />
            {cart ? `Cart (${cart.itemCount})` : cartLoadFailed ? 'Retry cart' : 'Cart…'}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 p-3 sm:p-6">
        <h1 className="max-lg:sr-only text-3xl font-bold tracking-tight">Dealer Portal</h1>
        <p className="mb-6 hidden text-zinc-500 lg:block">Premium inventory from top-tier brands.</p>

        {/* Product Grid */}
        {loading ? (
          <div className="rounded-lg border border-zinc-200 bg-white p-8 text-sm text-zinc-500">
            Loading products...
          </div>
        ) : catalogueError ? (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950">
            <p>{catalogueError}</p>
            <button type="button" onClick={retryCatalogue} className="mt-3 min-h-11 rounded-lg border border-amber-300 bg-white px-4 font-semibold">Retry loading products</button>
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white p-8 text-sm text-zinc-500">
            The catalogue is currently empty.
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:grid-cols-2 lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-5">
            <div className={`min-w-0 lg:hidden ${selectedSupplier === 'home' ? 'col-span-full' : ''}`}>
              <CatalogueSelect label="Product brand" value={selectedSupplier} onChange={chooseSupplier} options={[
                { value: 'home', label: 'Home · Favourites' },
                { value: 'all', label: `All brands (${filteredProducts.length})` },
                ...supplierTabs.map(({ supplier, count }) => ({ value: supplier, label: `${supplierLabel(supplier)} (${count})` })),
              ]} />
            </div>
            <nav aria-label="Product brands" className="col-span-full hidden flex-wrap gap-2 border-b border-zinc-200 lg:flex">
                <button type="button" aria-pressed={selectedSupplier === 'home'} onClick={() => chooseSupplier('home')} className={`flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${selectedSupplier === 'home' ? 'border-zinc-950 text-zinc-950' : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900'}`}>
                  <span>Home</span>
                </button>
                <button type="button" aria-pressed={selectedSupplier === 'all'} onClick={() => chooseSupplier('all')} className={`flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${selectedSupplier === 'all' ? 'border-zinc-950 text-zinc-950' : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900'}`}>
                  <span>All</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${selectedSupplier === 'all' ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-500'}`}>{filteredProducts.length}</span>
                </button>
                {supplierTabs.map(({ supplier, count }) => {
                  const isActive = supplier === selectedSupplier;
                  return (
                    <button
                      key={supplier}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => chooseSupplier(supplier)}
                      className={`flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${
                        isActive
                          ? 'border-zinc-950 text-zinc-950'
                          : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900'
                      }`}
                    >
                      <span>{supplierLabel(supplier)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isActive ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-500'
                      }`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
            </nav>

            {selectedSupplier === 'home' ? (
              <div className="col-span-full flex flex-wrap gap-2 border-b border-zinc-200">
                  <button type="button" onClick={() => setHomeTab('mine')} className={`border-b-2 px-3 py-3 text-sm font-semibold ${homeTab === 'mine' ? 'border-amber-600 text-zinc-950' : 'border-transparent text-zinc-500'}`}>My favourites</button>
                  <button type="button" onClick={() => setHomeTab('thanda')} className={`border-b-2 px-3 py-3 text-sm font-semibold ${homeTab === 'thanda' ? 'border-amber-600 text-zinc-950' : 'border-transparent text-zinc-500'}`}>Popular</button>
              </div>
            ) : null}
            {selectedSupplier === 'home' && favouritesError && <div role="alert" className="col-span-full rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p>{favouritesError}</p><button type="button" onClick={retryCatalogue} className="mt-2 min-h-11 font-semibold underline">Retry loading favourites</button>
            </div>}

            {selectedSupplier !== 'home' && <CatalogueFilters
              key={selectedSupplier}
              categories={[{ category: '', label: 'All categories', count: productsInSupplier.length },
                ...categoryTabs.map((tab) => ({ ...tab, label: displayLabel(tab.category) })).sort((a, b) => a.label.localeCompare(b.label))]}
              category={selectedCategory} onCategory={chooseCategory}
              facets={facets} selected={attributeFilters} onSelected={setAttributeFilters}
              availabilityOptions={stockOptions} availability={availability} onAvailability={(next) => {
                setAvailability(next);
                if (next.includes('unavailable')) setShowUnavailable(true);
              }}
              resultCount={selectedProducts.length}
            />}
            <section className={`col-span-full min-w-0 space-y-3 lg:space-y-4 ${selectedSupplier === 'home' ? '' : 'lg:col-span-1'}`}>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-zinc-200 pb-1 lg:pb-3">
                <div>
                  <p className="hidden text-xs font-semibold uppercase tracking-widest text-zinc-500 lg:block">{selectedSupplier === 'home' ? 'Home' : selectedSupplier === 'all' ? 'All brands' : supplierLabel(selectedSupplier)}</p>
                  <h2 className="text-base font-bold tracking-tight text-zinc-900 sm:text-xl">{selectedSupplier === 'home' ? (homeTab === 'mine' ? 'My favourites' : 'Popular') : (selectedCategory ? displayLabel(selectedCategory) : 'All categories')}</h2>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 max-sm:w-full">
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-zinc-600">
                    <input type="checkbox" role="switch" checked={showUnavailable}
                      onChange={(event) => {
                        setShowUnavailable(event.target.checked);
                        if (!event.target.checked) setAvailability((current) => current.filter((value) => value !== 'unavailable'));
                      }} className="peer sr-only" />
                    <span aria-hidden="true" className="relative h-5 w-9 shrink-0 rounded-full bg-zinc-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-amber-600 peer-checked:after:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-amber-600" />
                    Show unavailable
                  </label>
                  <span aria-live="polite" className="text-sm font-medium text-zinc-600">
                    {results.length} {results.length === 1 ? 'product' : 'products'}
                  </span>
                </div>
              </div>
              {showDetailsHint && results.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 pl-3 pr-1 text-sm text-amber-950">
                  <p className="py-2">Tap a product for specifications, stock and manuals.</p>
                  <button type="button" onClick={dismissDetailsHint} aria-label="Dismiss product details tip" className="grid h-11 w-11 shrink-0 place-items-center rounded hover:bg-amber-100"><X aria-hidden="true" size={18} /></button>
                </div>
              )}
              {selectedSupplier !== 'home' && activeFilterChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" aria-label="Applied filters">
                  {activeFilterChips.map((chip) => <button key={chip.key} type="button" onClick={chip.remove}
                    aria-label={`Remove ${chip.label} filter`} className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900">
                    {chip.label} <X className="shrink-0" aria-hidden="true" size={16} />
                  </button>)}
                  <button type="button" onClick={() => { setAttributeFilters({}); setAvailability([]); }} className="px-2 text-xs font-semibold text-zinc-600 underline">Clear filters</button>
                </div>
              )}
              {selectedSupplier !== 'home' && selectedProducts.length === 0 && (
                <p role="status" className="rounded-lg border border-zinc-200 bg-white p-5 text-sm text-zinc-600">No products match these filters.{!showUnavailable && ' Unavailable products are hidden.'}</p>
              )}
              <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-5 ${selectedSupplier === 'home' ? 'lg:grid-cols-3 xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
                {results.map((product) => {
                  const unavailable = isUnavailable(product);
                  const priceOnRequest = product.your_price_ex_vat === null;
                  const unknownStock = productAvailability(product).includes('unknown');
                  const action = priceOnRequest ? 'Price on request' : unknownStock ? 'Confirm availability with sales' : unavailable ? 'Not available to order' : 'Add to cart';
                  return (
                    <div key={product.id} className="group grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-start gap-x-3 rounded-xl border border-zinc-200 bg-white p-3 sm:flex sm:flex-col sm:items-stretch sm:overflow-hidden sm:rounded-2xl sm:p-0 sm:hover:shadow-lg">
                      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-zinc-50/50 p-1 sm:rounded-none sm:p-6">
                        <button type="button" onClick={() => openProductDetails(product)} aria-label={`View details for ${product.name}`} className="h-full w-full"><ProductImage product={product} /></button>
                        {unavailable && (
                          <span className="pointer-events-none absolute -right-10 top-7 z-20 hidden w-40 rotate-45 bg-red-700 py-1.5 text-center text-[10px] font-black uppercase tracking-[0.18em] text-white shadow-sm sm:block">
                            Not available
                          </span>
                        )}
                        <div className="pointer-events-none absolute left-4 top-4 hidden max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 sm:flex">
                          <span className="rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-zinc-600 shadow-sm">
                            {displayLabel(product.category)}
                          </span>
                          <span className="max-w-full rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-zinc-700 shadow-sm">
                            {primaryStockBadge(product)}
                          </span>
                          {product.details.is120vAc === true && (
                            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">120V AC</span>
                          )}
                        </div>
                      </div>
                      <div className="contents sm:flex sm:flex-1 sm:flex-col sm:p-5">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-500">
                            {product.sku}<span className="sm:hidden"> · {displayLabel(product.category)}</span>
                          </p>
                          {Array.isArray(product.details.replaces) && product.details.replaces.length > 0 && <p className="mt-1 text-xs text-zinc-600">Replaces {product.details.replaces.join(', ')}</p>}
                          <h3 className="mt-1 font-bold leading-snug text-zinc-900">
                            <button type="button" onClick={() => openProductDetails(product)} className="min-h-11 text-left hover:underline">{product.name}</button>
                          </h3>
                          <button type="button" onClick={() => openProductDetails(product)} className="hidden min-h-11 text-sm font-semibold text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-amber-700 sm:block">View details</button>
                        </div>
                        <div className="col-span-full my-3 space-y-1 text-sm text-zinc-600 sm:mt-0">
                          {stockLines(product).map(line => <div key={line}>{line}</div>)}
                          {product.details.is120vAc === true && <div className="font-semibold text-amber-800">Note: 120V AC</div>}
                        </div>
                        <div className="col-span-full mt-auto flex flex-wrap items-start justify-between gap-3 border-t border-zinc-200 pt-3">
                          <div>
                            <span className="text-xs text-zinc-600">Your Price Excl. VAT</span>
                            <div className="text-xl font-bold tracking-tight text-amber-700">{priceLabel(product.your_price_ex_vat)}</div>
                          </div>
                          {product.supplier !== 'enertec' && <div>
                            <span className="text-xs text-zinc-600">List Price Excl. VAT</span>
                            <div className="text-sm font-semibold leading-7">{priceLabel(product.recommended_retail_ex_vat)}</div>
                          </div>}
                          <button
                            type="button" onClick={() => void addToCart(product.id)}
                            aria-label={priceOnRequest ? `Request a price for ${product.name} from sales` : unknownStock ? `Confirm availability of ${product.name} with sales` : unavailable ? `${product.name} is not available` : `Add ${product.name} to cart`}
                            disabled={priceOnRequest || unavailable || unknownStock || addingId !== null}
                            title={action}
                            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-100 disabled:text-zinc-600"
                          >
                            {!(priceOnRequest || unavailable || unknownStock) && <ShoppingCart aria-hidden="true" size={18} />}
                            {addingId === product.id ? 'Adding…' : action}
                          </button>
                          {addError && addError.id === product.id && <p role="alert" className="text-sm text-red-800">{addError.message}</p>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {selectedSupplier === 'home' && !favouritesError && selectedHomeProducts.length === 0 && (
                <p className="rounded-lg border border-zinc-200 bg-white p-5 text-sm text-zinc-500">
                  {homeTab === 'mine' ? 'No qualifying sales in the last 12 months yet. Browse Popular products for common products.' : 'No sales history has been synced yet.'}
                </p>
              )}
            </section>
          </div>
        )}
      </main>
      {detailProduct && <ProductDetails key={detailProduct.id} product={detailProduct} stock={stockLines(detailProduct)} onClose={() => setDetailProduct(null)} />}
      {cart && <CartDrawer userId={sessionUser?.id} customer={sessionUser?.impersonatedBy ? sessionUser : null} cart={cart} open={cartOpen} onClose={() => setCartOpen(false)} onChange={setCart} />}

      <footer className="mt-12 bg-white">
        <div className="w-full h-24 overflow-hidden opacity-50 grayscale hover:grayscale-0 transition-all duration-700">
          <img 
            src="/banners/banner_wide.png" 
            alt="Thanda Brand Banner" 
            className="w-full h-full object-cover"
          />
        </div>
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 flex flex-col items-center gap-6">
          <img 
            src="/logos/logo_wordmark.png" 
            alt="Thanda Store" 
            className="h-12 object-contain brightness-0"
          />
          <p className="text-sm text-zinc-500">
            &copy; {new Date().getFullYear()} Thanda Store Dealer Portal. 
            Warehouse: 1000m² Operations Hub.
          </p>
        </div>
      </footer>
    </div>
  );
}
