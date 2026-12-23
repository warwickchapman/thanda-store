'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';

type Detail = {
  description: string;
  specifications: Array<{ label: string; value: string }>;
  links: Array<{ kind: string; title: string; url: string }>;
  replaces: string[];
  replacedBy: string[];
};
type Product = { id: number; name: string; sku: string; your_price_ex_vat: number | null };

export function ProductDetails({ product, stock, onClose }: { product: Product; stock: string[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    const focus = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => {
      element?.close();
      focus?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/products/${product.id}`, { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load product details.');
      setDetail(data);
    }).catch(error => {
      if (error.name !== 'AbortError') setError(error.message);
    });
    return () => controller.abort();
  }, [product.id]);

  return (
    <dialog ref={dialog} aria-labelledby="product-title" onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-xl border-0 bg-white p-0 text-zinc-900 shadow-xl backdrop:bg-black/30">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
          <p className="font-semibold">Product details</p>
          <button type="button" autoFocus aria-label="Close product details" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-zinc-100">
            <X aria-hidden="true" size={20} />
          </button>
        </header>
        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
          <section>
            <p className="text-sm font-semibold text-zinc-500">{product.sku}</p>
            <h2 id="product-title" className="mt-1 text-xl font-bold">{product.name}</h2>
            <p className="mt-4 text-sm text-zinc-600">Your company price excluding VAT</p>
            <p className="mt-1 text-2xl font-bold text-amber-700">{product.your_price_ex_vat === null ? 'Price on request' : formatCurrency(product.your_price_ex_vat)}</p>
            <div className="mt-3 space-y-1 text-sm text-zinc-600">{stock.map(line => <p key={line}>{line}</p>)}</div>
          </section>
          {error && <p role="alert">{error}</p>}
          {!detail && !error && <p role="status">Loading product details…</p>}
          {detail && <>
            {(detail.replaces.length > 0 || detail.replacedBy.length > 0) && (
              <section className="rounded-lg bg-zinc-50 p-3 text-sm">
                {detail.replaces.length > 0 && <p>Replaces {detail.replaces.join(', ')}</p>}
                {detail.replacedBy.length > 0 && <p>Replaced by {detail.replacedBy.join(', ')}</p>}
              </section>
            )}
            <section>
              <h3 className="font-bold">Description</h3>
              <p className="mt-2 whitespace-pre-line text-sm leading-6">{detail.description}</p>
            </section>
            {detail.specifications.length > 0 && (
              <section>
                <h3 className="mb-2 font-bold">Specifications</h3>
                <dl className="divide-y">
                  {detail.specifications.map((spec, index) => (
                    <div key={`${spec.label}-${index}`} className="grid gap-1 py-2 text-sm sm:grid-cols-2 sm:gap-4">
                      <dt className="text-zinc-600">{spec.label}</dt>
                      <dd>{spec.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            <section>
              <h3 className="font-bold">Product resources</h3>
              {detail.links.length ? (
                <ul className="mt-2 divide-y text-sm">
                  {detail.links.map(link => (
                    <li key={link.url}>
                      <a href={link.url} target="_blank" rel="noopener noreferrer" className="block min-h-11 py-3 underline">
                        <span className="font-semibold">{link.kind === 'product' ? 'Product page' : link.kind === 'datasheet' ? 'Datasheet' : 'Manual'}:</span> {link.title}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-sm text-zinc-500">No datasheets or manufacturer links are available for this product yet.</p>}
            </section>
          </>}
        </div>
      </div>
    </dialog>
  );
}
