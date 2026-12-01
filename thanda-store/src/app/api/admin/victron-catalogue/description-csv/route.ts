import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { currentUser } from '@/lib/auth/server';
import { validCustomerViewOrigin } from '@/lib/auth/impersonation-origin.mjs';
import { companies } from '@/lib/victron-catalogue-review.mjs';
import { MAX_XERO_ITEMS_CSV_BYTES, prepareVictronDescriptionCsv } from '@/lib/victron-xero-description-csv.mjs';

export const runtime = 'nodejs';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function recent(value: string | Date | null) {
  const age = Date.now() - new Date(value ?? NaN).getTime();
  return age >= -300000 && age <= 86400000;
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (user?.role !== 'admin' || user.impersonatedBy
    || !validCustomerViewOrigin(request, { portalBaseUrl: process.env.PORTAL_BASE_URL, nodeEnv: process.env.NODE_ENV })) {
    return json({ error: 'Same-origin administrator access required.' }, 403);
  }

  const sizeError = 'Select a Xero Items export up to 8 MB. For larger exports, filter the items in Xero and export smaller selections.';
  const maxRequestBytes = MAX_XERO_ITEMS_CSV_BYTES + 64 * 1024;
  if (Number(request.headers.get('content-length')) > maxRequestBytes) return json({ error: sizeError }, 413);
  const invalidForm = 'Select a company and its Xero Items CSV export.';
  const reader = request.body?.getReader();
  if (!reader) return json({ error: invalidForm }, 400);
  let form;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxRequestBytes) {
        await reader.cancel().catch(() => {});
        return json({ error: sizeError }, 413);
      }
      chunks.push(value);
    }
    form = await new Response(Buffer.concat(chunks), { headers: request.headers }).formData();
  } catch {
    return json({ error: invalidForm }, 400);
  }
  const company = form.get('company');
  const file = form.get('file');
  if (typeof company !== 'string' || !companies.includes(company) || !(file instanceof File)
    || !file.name.toLowerCase().endsWith('.csv') || !file.size) return json({ error: invalidForm }, 400);
  if (file.size > MAX_XERO_ITEMS_CSV_BYTES) return json({ error: sizeError }, 413);

  let saved;
  try {
    // Uses the saved Store comparison only. No Hub or Xero calls.
    saved = (await pool.query(`SELECT observed_at, error,
      COALESCE((SELECT jsonb_agg(candidate.value) FROM jsonb_array_elements(review.rows) AS candidate(value)
        WHERE candidate.value->>'kind' = 'xero-description' AND candidate.value->>'company' = $1), '[]'::jsonb) AS changes
      FROM victron_catalogue_review AS review WHERE id = true`, [company])).rows[0];
  } catch {
    return json({ error: 'The saved catalogue comparison is unavailable.' }, 503);
  }
  if (!saved || saved.error || !recent(saved.observed_at)
    || saved.changes.some((row: { xeroObservedAt?: string }) => !recent(row.xeroObservedAt ?? null))) {
    return json({ error: 'Compare recent saved supplier and Xero records before preparing the CSV.' }, 409);
  }

  let csv;
  try {
    csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    return json({ error: 'Upload an unedited UTF-8 Items CSV exported from Xero.' }, 400);
  }
  try {
    return json(prepareVictronDescriptionCsv(csv, saved.changes));
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'The uploaded CSV could not be read.' }, 400);
  }
}
