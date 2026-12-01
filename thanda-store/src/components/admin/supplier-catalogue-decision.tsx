'use client';

import { useId, useRef, useState } from 'react';

type SupplierReply = {
  decision: 'temporary' | 'discontinued';
  note: string;
  reviewedAt: string;
  reviewUntil?: string | null;
};
type Props = {
  sku: string;
  episode: string | null;
  review?: SupplierReply | null;
  onChanged: () => void;
};
const button = 'rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-100 disabled:opacity-50';
const uncertain = 'The result could not be confirmed. Use Check status before trying again.';
const date = (value: string) => {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? `${parsed.toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' })} SAST` : 'Not recorded';
};

async function readResult(response: Response, sku: string, removing: boolean, decision: SupplierReply['decision']) {
  // Never display a raw proxy/error response or a JSON parser exception.
  let text = '';
  const reader = response.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 16_384) {
          void reader.cancel().catch(() => {});
          throw new Error(uncertain);
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } catch { throw new Error(uncertain); }
    finally { reader.releaseLock(); }
  } else {
    text = await response.text().catch(() => { throw new Error(uncertain); });
    if (text.length > 16_384) throw new Error(uncertain);
  }
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error(uncertain); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(uncertain);
  if (!response.ok) throw new Error(typeof payload.error === 'string' && payload.error.length <= 500
    ? payload.error : 'The supplier reply could not be saved. Use Check status before trying again.');
  if (payload.ok !== true || payload.sku !== sku || (removing ? payload.review !== null
    : !payload.review || typeof payload.review !== 'object' || Array.isArray(payload.review)
      || payload.review.decision !== decision || typeof payload.review.note !== 'string' || payload.review.note.trim().length < 5
      || typeof payload.review.reviewedAt !== 'string' || !Number.isFinite(Date.parse(payload.review.reviewedAt)))) {
    throw new Error(uncertain);
  }
  return payload;
}

export function SupplierCatalogueDecision({ sku, episode, review = null, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<'temporary' | 'discontinued'>('temporary');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [completedSource, setCompletedSource] = useState<string | null>(null);
  const pending = useRef(false);
  const id = useId();
  const source = JSON.stringify([sku, episode, review?.decision, review?.reviewedAt]);
  const awaitingReview = completedSource === source;

  async function save(removing = false) {
    if (pending.current || !episode || awaitingReview) return;
    if (!removing && (note.trim().length < 5 || note.trim().length > 2000)) {
      setError('Enter a supplier reply of 5 to 2000 characters.');
      return;
    }
    pending.current = true;
    setBusy(true); setError(''); setMessage('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch('/api/admin/data-health/supplier-review', {
        method: removing ? 'DELETE' : 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku, expectedEpisode: episode, ...(!removing ? { decision, note: note.trim() } : {}) }),
      }).catch(() => { throw new Error(uncertain); });
      await readResult(response, sku, removing, decision);
      const confirmation = removing ? 'Recorded supplier reply removed.' : 'Supplier reply recorded.';
      setMessage(confirmation);
      setCompletedSource(source);
      setOpen(false); setNote('');
      try { await onChanged(); }
      catch { setMessage(`${confirmation} Use Check status to refresh this page. Do not repeat the action.`); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : uncertain);
    } finally {
      clearTimeout(timeout);
      pending.current = false; setBusy(false);
    }
  }

  return <div className="mt-3 space-y-2 text-sm">
    {review ? <div className="space-y-2 rounded-md border border-zinc-200 bg-zinc-50 p-3">
      <p className="font-semibold">{review.decision === 'temporary' ? 'Supplier confirmed temporary unavailability.' : 'Supplier confirmed discontinuation.'}</p>
      <p className="whitespace-pre-wrap break-words text-zinc-700">{review.note}</p>
      <p className="text-xs text-zinc-600">Recorded {date(review.reviewedAt)}.{review.decision === 'temporary' && review.reviewUntil ? ` Review again after ${date(review.reviewUntil)}.` : ''}</p>
      <button type="button" disabled={busy || !episode || awaitingReview} aria-label={`Undo recorded supplier reply for ${sku}`} className={button} onClick={() => void save(true)}>{busy ? 'Saving…' : 'Undo recorded reply'}</button>
    </div> : <>
      <button type="button" disabled={busy || !episode || awaitingReview} aria-label={`Record supplier reply for ${sku}`} aria-expanded={open} aria-controls={id} className={button} onClick={() => { setOpen(value => !value); setError(''); setMessage(''); }}>Record supplier reply</button>
      {open && <form id={id} className="space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-3" onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !episode} className="space-y-3">
          <label className="block font-semibold" htmlFor={`${id}-decision`}>Supplier status for {sku}</label>
          <select id={`${id}-decision`} value={decision} onChange={event => setDecision(event.target.value as 'temporary' | 'discontinued')} className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal">
            <option value="temporary">Temporarily unavailable — review again in 90 days</option>
            <option value="discontinued">Discontinued</option>
          </select>
          <label className="block font-semibold" htmlFor={`${id}-note`}>Supplier reply or reference</label>
          <textarea id={`${id}-note`} required minLength={5} maxLength={2000} rows={4} value={note} onChange={event => setNote(event.target.value)} aria-describedby={`${id}-help`} className="w-full resize-y rounded-md border border-zinc-300 bg-white p-3 font-normal" />
          <p id={`${id}-help`} className="text-xs text-zinc-600">Record what the supplier confirmed, with a date or message reference. Use 5 to 2000 characters.</p>
          <button type="submit" disabled={busy || !episode || note.trim().length < 5} className={button}>{busy ? 'Saving…' : 'Save supplier reply'}</button>
        </fieldset>
      </form>}
    </>}
    <p className="text-xs text-zinc-600">This only records the supplier’s reply. It does not hide a listing, archive an item in Xero, or change stock.</p>
    {!episode && <p className="text-xs text-amber-900">Use Check status to refresh the saved supplier catalogue before recording a reply.</p>}
    {message && <p role="status" aria-live="polite" className="text-sm text-sky-900">{message}</p>}
    {error && <p role="alert" className="text-sm text-amber-900">{error}</p>}
  </div>;
}
