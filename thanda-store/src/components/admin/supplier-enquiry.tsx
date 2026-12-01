'use client';

import { useId, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { buildSupplierEnquiry, type SupplierEnquiryItem } from '@/lib/supplier-enquiry.mjs';

const button = 'inline-flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-100 disabled:opacity-50';

export function SupplierEnquiry({ supplier, items, compact = false, label = 'Draft enquiry' }: {
  supplier: string;
  items: SupplierEnquiryItem[];
  compact?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ source: string; text: string } | null>(null);
  const [message, setMessage] = useState<{ source: string; text: string } | null>(null);
  const [copying, setCopying] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const generated = buildSupplierEnquiry({ supplier, items });
  const text = draft?.source === generated ? draft.text : generated;
  const subject = items.length === 1 ? items[0].sku : `${supplier} (${items.length} products)`;

  async function copyDraft() {
    setCopying(true);
    setMessage(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setMessage({ source: generated, text: 'Draft copied. Paste it into your email or message to the supplier.' });
    } catch {
      textarea.current?.focus();
      textarea.current?.select();
      setMessage({ source: generated, text: 'Automatic copying is not available. Copy the selected text using your keyboard or browser menu.' });
    } finally {
      setCopying(false);
    }
  }

  if (!items.length) return null;
  return <div className={compact ? 'mt-2' : 'mt-3'}>
    <button type="button" aria-label={`${label} for ${subject}`} aria-expanded={open} aria-controls={id} className={button} onClick={() => { setOpen(value => !value); setMessage(null); }}>
      <MessageCircle size={17} aria-hidden="true" />{label}
    </button>
    {open && <div id={id} className="mt-3 space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
      <p className="text-sm text-zinc-600">Edit and copy this enquiry to send to {supplier}. Nothing is sent from this page.</p>
      <label htmlFor={`${id}-text`} className="block text-sm font-semibold">Enquiry to {supplier}{items.length === 1 ? ` about ${items[0].sku}` : ''}</label>
      <textarea ref={textarea} id={`${id}-text`} rows={compact ? 10 : 16} value={text} onChange={event => { setDraft({ source: generated, text: event.target.value }); setMessage(null); }} className="w-full resize-y rounded-md border border-zinc-300 bg-white p-3 text-sm text-zinc-950" />
      <button type="button" aria-label={`Copy enquiry for ${subject}`} disabled={copying || !text.trim()} className={button} onClick={() => void copyDraft()}>{copying ? 'Copying…' : 'Copy text'}</button>
      <p role="status" aria-live="polite" className="text-sm text-zinc-600">{message?.source === generated ? message.text : ''}</p>
    </div>}
  </div>;
}
