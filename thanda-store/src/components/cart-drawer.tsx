'use client';

import { Minus, Plus, Trash2, X } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { useEffect, useRef, useState } from 'react';

type CartLine = {
  quantity: number;
  product: { id: number; name: string; sku: string; your_price_ex_vat: number | null; details?: { replacedBy?: string[] } };
};

type Cart = { lines: CartLine[]; itemCount: number; subtotalExVat: number };

export function CartDrawer({ cart, open, onClose, onChange, userId, customer }: {
  cart: Cart;
  userId?: number;
  customer: { email: string; organisationName: string } | null;
  open: boolean;
  onClose: () => void;
  onChange: (cart: Cart) => void;
}) {
  const [quoteMessage, setQuoteMessage] = useState('');
  const [quoteReference, setQuoteReference] = useState('');
  const [creatingQuote, setCreatingQuote] = useState(false);
  const [draft, setDraft] = useState<{ id: number; value: string } | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<{ id: number; message: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [open]);

  function closeCart() {
    setDraft(null);
    onClose();
  }

  async function update(productId: number, quantity?: number) {
    const remove = quantity === undefined;
    setUpdating(true);
    setUpdateError(null);
    try {
      const response = await fetch(remove ? `/api/cart?productId=${productId}` : '/api/cart', {
        method: remove ? 'DELETE' : 'PATCH',
        headers: remove ? undefined : { 'Content-Type': 'application/json' },
        body: remove ? undefined : JSON.stringify({ productId, quantity }),
      });
      const data = await response.json();
      if (!response.ok) {
        setUpdateError({ id: productId, message: data.error || 'Unable to update the cart.' });
        return;
      }
      onChange(data);
      setDraft(null);
    } catch {
      setUpdateError({ id: productId, message: 'Could not confirm the update. Reload to check the quantity.' });
    } finally {
      setUpdating(false);
    }
  }

  async function createQuote() {
    const reference = quoteReference.trim();
    if (!reference) {
      setQuoteMessage('Enter your quote reference before requesting a quote.');
      referenceInput.current?.focus();
      return;
    }
    setCreatingQuote(true);
    setQuoteMessage('');
    try {
      if (!userId) throw new Error('Your session is loading. Please try again.');
      const storageKey = `thanda-cart-request-${userId}`;
      const requestId = sessionStorage.getItem(storageKey) || crypto.randomUUID();
      sessionStorage.setItem(storageKey, requestId);
      const response = await fetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quoteReference: reference, requestId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to confirm quote request');
      onChange(data.cart);
      sessionStorage.removeItem(storageKey);
      const params = new URLSearchParams({ requestId: data.requestId });
      window.location.assign(`/quotes/confirmation?${params.toString()}`);
    } catch (error) {
      setQuoteMessage(error instanceof Error ? error.message : 'Unable to confirm quote request');
    } finally { setCreatingQuote(false); }
  }

  if (!open) return null;
  const busy = updating || creatingQuote;
  const quantityButton = 'grid h-11 w-11 place-items-center rounded-md hover:bg-zinc-100 disabled:opacity-40';
  return (
    <dialog ref={dialog} aria-label="Shopping cart" onCancel={closeCart}
      onClick={event => { if (event.target === event.currentTarget) closeCart(); }}
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-md bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-zinc-950/30">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-2">
          <div><h2 className="text-lg font-bold">Cart</h2><p className="text-xs text-zinc-600">Prices exclude VAT</p></div>
          <button type="button" aria-label="Close cart" onClick={closeCart} className={quantityButton}><X aria-hidden="true" size={20} /></button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <div className="min-h-36 flex-1 space-y-4 overflow-y-auto p-4 [@media(max-height:34rem)]:flex-none [@media(max-height:34rem)]:overflow-visible">
            {cart.lines.length === 0 && <p className="text-sm text-zinc-600">Your cart is empty.</p>}
            {cart.lines.map(({ product, quantity }) => {
              const editing = draft?.id === product.id;
              return (
                <div key={product.id} className="border-b border-zinc-100 pb-4 last:border-0 last:pb-0">
                  <p className="text-xs font-semibold text-zinc-500">{product.sku}</p>
                  <p className="mt-1 text-sm font-semibold">{product.name}</p>
                  {!!product.details?.replacedBy?.length && <p className="mt-1 text-sm text-amber-800">Replaced by {product.details.replacedBy.join(', ')}. Availability and current pricing are checked when you request a quote.</p>}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <form className="flex items-center rounded-lg border border-zinc-300" onSubmit={event => {
                      event.preventDefault();
                      if (editing && !busy) void update(product.id, Number(draft.value));
                    }}>
                      <button type="button" disabled={busy || !!draft} onClick={() => void update(product.id, quantity === 1 ? undefined : quantity - 1)}
                        className={quantityButton} aria-label="Decrease quantity"><Minus aria-hidden="true" size={16} /></button>
                      <input type="text" inputMode="numeric" enterKeyHint="done" maxLength={3} pattern="[1-9][0-9]{0,2}" title="Enter a quantity from 1 to 999" required
                        aria-label={`Quantity for ${product.name}`} disabled={busy || (!!draft && !editing)}
                        className="h-11 w-12 border-x border-zinc-200 text-center text-base font-semibold"
                        value={editing ? draft.value : quantity} onFocus={event => event.target.select()}
                        onChange={event => {
                          const value = event.target.value;
                          setDraft(value === String(quantity) ? null : { id: product.id, value });
                        }} />
                      <button type="button" disabled={busy || !!draft || quantity >= 999} onClick={() => void update(product.id, quantity + 1)}
                        className={quantityButton} aria-label="Increase quantity"><Plus aria-hidden="true" size={16} /></button>
                      {editing && <button type="submit" disabled={busy} className="min-h-11 rounded-md bg-zinc-900 px-3 text-sm font-semibold text-white">Save</button>}
                    </form>
                    {editing ? (
                      <button type="button" disabled={busy} onClick={() => { setDraft(null); setUpdateError(null); }} className="min-h-11 text-sm font-medium underline">Cancel</button>
                    ) : (
                      <div className="ml-auto flex items-center gap-2">
                        <span className="text-right text-sm font-bold">{product.your_price_ex_vat === null ? 'POA' : formatCurrency(product.your_price_ex_vat * quantity)}</span>
                        <button type="button" disabled={busy || !!draft} onClick={() => void update(product.id)} className={`${quantityButton} shrink-0 text-zinc-600 hover:text-red-700`} aria-label="Remove from cart"><Trash2 aria-hidden="true" size={18} /></button>
                      </div>
                    )}
                  </div>
                  {updateError?.id === product.id && <p role="alert" className="mt-2 text-sm text-red-800">{updateError.message}</p>}
                </div>
              );
            })}
          </div>
          {cart.lines.length > 0 && (
            <div className="shrink-0 space-y-3 border-t border-zinc-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {customer && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
                Quoting for <strong>{customer.organisationName}</strong><br />{customer.email}
              </p>}
              <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
                <span className="font-semibold">Subtotal excl. VAT</span>
                <span className="text-lg font-bold text-amber-700">{formatCurrency(cart.subtotalExVat)}</span>
              </div>
              <label className="block text-sm font-semibold text-zinc-800" htmlFor="quote-reference">
                Your quote reference
                <input
                  ref={referenceInput}
                  id="quote-reference"
                  enterKeyHint="done"
                  value={quoteReference}
                  onChange={event => setQuoteReference(event.target.value)}
                  maxLength={255}
                  required
                  disabled={creatingQuote}
                  placeholder="PO or project reference"
                  className="mt-1 h-11 w-full rounded-lg border border-zinc-300 px-3 text-base font-normal outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
                />
              </label>
              {draft && <p role="status" className="text-sm text-amber-900">Save or cancel the quantity change before requesting a quote.</p>}
              {quoteMessage && <p role="alert" className="text-sm text-red-800">{quoteMessage}</p>}
              <button type="button" disabled={busy || !!draft} onClick={() => void createQuote()} className="min-h-11 w-full rounded-lg bg-zinc-950 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:text-zinc-700">
                {creatingQuote ? 'Submitting quote request...' : 'Quote me!'}
              </button>
              <p className="text-xs text-zinc-600">This creates a quote request in Xero using your reference. Your cart is kept until Xero confirms it.</p>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
