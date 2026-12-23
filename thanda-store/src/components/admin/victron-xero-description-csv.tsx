'use client';

import { type FormEvent, useId, useState } from 'react';

type Preparation = { csv: string; updated: number; staleSkus: string[]; missing: number };

const button = 'rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-100 disabled:opacity-50';

export function VictronXeroDescriptionCsv({ company, disabled }: { company: string; disabled?: boolean }) {
  return <DescriptionCsvForm key={company} company={company} disabled={disabled} />;
}

function DescriptionCsvForm({ company, disabled }: { company: string; disabled?: boolean }) {
  const id = useId();
  const companyName = company === 'thanda-solar' ? 'Thanda' : 'Sensible';
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setPreparation(null);
    setError('');
    setBusy(true);
    const body = new FormData(event.currentTarget);
    body.set('company', company);
    try {
      const response = await fetch('/api/admin/victron-catalogue/description-csv', { method: 'POST', body });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error || 'The Xero description CSV could not be prepared.');
      setPreparation(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The Xero description CSV could not be prepared.');
    } finally {
      setBusy(false);
    }
  }

  function download(csv: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${company}-victron-description-updates.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <details className="space-y-3 rounded-md border border-zinc-200 bg-white p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Prepare Xero description CSV</summary>
    <p>In {companyName} Xero, go to <strong>Sales → Products and services → Import → Items</strong> and choose <strong>Export items to CSV</strong>. Use the export from {companyName} below.</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={prepare}>
      <div className="min-w-0 max-w-full space-y-1">
        <label htmlFor={id} className="block font-medium">{companyName} Items CSV</label>
        <input id={id} name="file" type="file" accept=".csv,text/csv" required disabled={busy || disabled}
          className="max-w-full rounded-md border border-zinc-200 p-2" onChange={() => { setPreparation(null); setError(''); }} />
      </div>
      <button className={button} type="submit" disabled={busy || disabled}>{busy ? 'Preparing…' : 'Prepare CSV'}</button>
    </form>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {preparation && <div className="space-y-2">
      <div role="status" className="space-y-2">
        <p>{preparation.updated ? `${preparation.updated} ${preparation.updated === 1 ? 'item has' : 'items have'} description updates ready.` : 'No description updates are ready from this export.'}</p>
        {!!preparation.missing && <p>{preparation.missing} reviewed {preparation.missing === 1 ? 'item was' : 'items were'} absent from this export.</p>}
        {!!preparation.staleSkus.length && <p>The export differs from the saved Xero record for {preparation.staleSkus.length} {preparation.staleSkus.length === 1 ? 'item' : 'items'}. Check that you exported from {companyName} and compare saved records again.</p>}
      </div>
      {!!preparation.staleSkus.length && <details className="space-y-1">
        <summary className="cursor-pointer font-medium">View skipped SKUs</summary>
        <p className="max-h-32 overflow-auto break-words">{preparation.staleSkus.join(', ')}</p>
      </details>}
      {!!preparation.updated && <>
        <button type="button" className={button} disabled={disabled} onClick={() => download(preparation.csv)}>Download {companyName} update CSV</button>
        <p>Upload the file under <strong>Items</strong> in {companyName} Xero. Before completing the import, check for {preparation.updated} {preparation.updated === 1 ? 'update' : 'updates'} and zero new items.</p>
      </>}
    </div>}
  </details>;
}
