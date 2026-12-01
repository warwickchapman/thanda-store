import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { currentUser } from '@/lib/auth/server';
import { validCustomerViewOrigin } from '@/lib/auth/impersonation-origin.mjs';
import { refreshReview } from '@/lib/victron-catalogue-service.mjs';
import { submitCatalogueCommand } from '@/lib/victron-catalogue-command.mjs';
import { ensureReviewSchema, needsAttention, catalogueCounts, recordReviewDecision } from '@/lib/victron-catalogue-review.mjs';
import { stockSku } from '@/lib/victron-sku-family.mjs';
import { requestLocalStockRefresh } from '@/lib/local-stock-refresh.mjs';
import { archiveReadiness } from '@/lib/victron-archive-review.mjs';
export const runtime = 'nodejs';
export const maxDuration = 90;
async function admin() { const user = await currentUser(); return user?.role === 'admin' && !user.impersonatedBy ? user : null; }
async function applyCommand(actor: string, rows: unknown[], batch = false, approvedReview?: Parameters<typeof recordReviewDecision>[2]) {
  const outcome = await submitCatalogueCommand(pool, { actor, rows, batch });
  if (outcome.status === 200) {
    if (rows.some(row => (row as { company?: string; kind?: string }).company === 'thanda-solar'
      && (row as { kind?: string }).kind === 'new')) {
      try { await requestLocalStockRefresh(pool, { afterChange: true });
        outcome.body.message += ' The Store stock update is queued; you do not need to add these products again.';
      } catch { outcome.body.message += ' The stock update could not be queued. The scheduled import will pick it up; do not add the products again.'; }
    }
    if (approvedReview) {
      try { await recordReviewDecision(pool, actor, approvedReview, 'review-approved'); }
      catch { outcome.body.message += ' The eligibility decision could not be saved. Do not repeat the Xero action; compare saved records before resolving the remaining review.'; }
    }
    try { await refreshReview(pool); }
    catch { outcome.body.message += ' The comparison could not be refreshed. Compare saved records before making further changes.'; }
  }
  return NextResponse.json(outcome.body, { status: outcome.status, headers: outcome.headers });
}
export async function GET(request: Request) {
  if (!await admin()) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  try {
    await ensureReviewSchema(pool);
    const state = (await pool.query('SELECT * FROM victron_catalogue_review WHERE id=true')).rows[0];
    const staleTime = (value: unknown, age: number) => {
      const time = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN;
      return !Number.isFinite(time) || Date.now() - time > age || time > Date.now() + 300000;
    };
    const overdue = staleTime(state.checked_at, 26 * 3600000) || staleTime(state.observed_at, 24 * 3600000)
      || state.rows.some((row: { kind?: string; xeroObservedAt?: string }) => row.kind !== 'store-text' && staleTime(row.xeroObservedAt, 24 * 3600000));
    const counts = catalogueCounts(state.rows);
    const attention = Object.values(counts).some(company => company.total > 0);
    if (new URL(request.url).searchParams.get('summary') === '1') return NextResponse.json({ attention, counts });
    const events = (await pool.query('SELECT created_at,actor,action,company,sku,details FROM victron_catalogue_events ORDER BY id DESC LIMIT 50')).rows;
    return NextResponse.json({ ...state, history: undefined, overdue, attention, counts, events });
  } catch { return NextResponse.json({ error: 'Catalogue review is unavailable.' }, { status: 503 }); }
}
export async function POST(request: Request) {
  const user = await admin();
  if (!user || !validCustomerViewOrigin(request, { portalBaseUrl: process.env.PORTAL_BASE_URL, nodeEnv: process.env.NODE_ENV })) return NextResponse.json({ error: 'Same-origin administrator access required' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || !['refresh','acknowledge','apply','apply-selling','apply-batch','apply-selling-batch','apply-create-batch','quarterly','archive-reviewed','resolve-review','ignore-review','unignore-review'].includes(body.action)) return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  try {
    await ensureReviewSchema(pool);
    if (body.action === 'refresh') {
      await refreshReview(pool);
      return NextResponse.json({ message: 'Compared saved supplier and Xero records.' });
    }
    if (body.action === 'acknowledge') {
      await pool.query('UPDATE victron_catalogue_review SET acknowledged_signature=signature WHERE id=true AND signature=$1', [body.signature]);
      return NextResponse.json({ message: 'Current alert acknowledged.' });
    }
    if (body.action === 'quarterly') {
      if (typeof body.note !== 'string' || body.note.trim().length < 10 || body.note.length > 4000) return NextResponse.json({ error: 'Record the quarter, source and discrepancies checked (10–4000 characters).' }, { status: 400 });
      await pool.query("INSERT INTO victron_catalogue_events(actor,action,details) VALUES($1,'quarterly',$2)", [String(user.id), JSON.stringify({ note: body.note.trim() })]);
      return NextResponse.json({ message: 'Quarterly sanity check recorded. E-Order remains the price authority.' });
    }
    // Rebuild from current saved evidence before every approval. No upstream Xero GET here.
    const fresh = await refreshReview(pool);
    if (['apply-batch','apply-selling-batch','apply-create-batch'].includes(body.action)) {
      const creating = body.action === 'apply-create-batch';
      const selling = body.action === 'apply-selling-batch';
      const selectionName = creating ? 'new products' : selling ? 'selling-price changes' : 'cost changes';
      if (!Array.isArray(body.fingerprints) || !body.fingerprints.length || body.fingerprints.length > 50 || body.fingerprints.some((value: unknown) => typeof value !== 'string') || new Set(body.fingerprints).size !== body.fingerprints.length) return NextResponse.json({ error: `Select 1–50 distinct ${selectionName}.` }, { status: 400 });
      const selected = fresh.rows.filter(r => body.fingerprints.includes(r.fingerprint));
      if (selected.length !== body.fingerprints.length) return NextResponse.json({ code: 'STALE_SELECTION', error: `${body.fingerprints.length - selected.length} of ${body.fingerprints.length} selected proposals changed or are no longer available. No Xero changes were made. Review the latest comparison and select the ${creating ? 'products' : 'costs'} again.` }, { status: 409 });
      if (selected.some(r => r.kind !== (creating ? 'new' : selling ? 'selling' : 'price'))) return NextResponse.json({ code: 'STALE_SELECTION', error: `This selection includes products that are not ${selectionName}. No Xero changes were made. Select ${selectionName} from the latest comparison.` }, { status: 409 });
      if (selling && (body.confirmed !== true || selected.some(r => r.reason || r.reviewBlocker))) return NextResponse.json({ code: 'INVALID_SELECTION', error: 'Confirm valid selling-price proposals before updating Xero. No Xero changes were made.' }, { status: 409 });
      if (selected.some(r => r.company !== selected[0].company)) return NextResponse.json({ code: 'INVALID_SELECTION', error: `The selection includes both Thanda and Sensible. No Xero changes were made. Select ${selectionName} for one company at a time.` }, { status: 409 });
      // Packaging variants share stock, but predecessor/successor article codes
      // remain separate definitions. Reuse the same packaging key as the review.
      if (creating && new Set(selected.map(r => stockSku(r.sku))).size !== selected.length) return NextResponse.json({ code: 'INVALID_SELECTION', error: 'The selection contains retail and standard packaging for the same product. No Xero changes were made. Select one packaging version of each product.' }, { status: 409 });
      return await applyCommand(String(user.id), selected, true);
    }
    const row = fresh.rows.find((r: { fingerprint: string }) => r.fingerprint === body.fingerprint);
    if (!row) return NextResponse.json({ code: 'STALE_SELECTION', error: 'This proposal changed or is no longer available. No Xero updates were made. Review the latest comparison before trying again.' }, { status: 409 });
    if (body.action === 'apply-selling') {
      if (row.kind !== 'selling' || row.reason || row.reviewBlocker || body.confirmed !== true) return NextResponse.json({ error: row.reason || 'Confirm one current selling-price proposal before updating Xero.' }, { status: 409 });
      return await applyCommand(String(user.id), [row]);
    }
    if (body.action === 'ignore-review' || body.action === 'unignore-review') {
      if (row.kind !== 'review') return NextResponse.json({ error: 'Only review candidates can be ignored.' }, { status: 409 });
      await recordReviewDecision(pool, String(user.id), row, body.action === 'ignore-review' ? 'review-ignored' : 'review-resumed');
      try { await refreshReview(pool); }
      catch { return NextResponse.json({ message: 'The review decision was saved. Compare saved records to refresh the review list.' }); }
      return NextResponse.json({ message: body.action === 'ignore-review' ? 'Ignored for 90 days in this company. The product remains visible and returns at the next comparison after expiry.' : 'Ignore removed. The product is available for review again.' });
    }
    if (body.action === 'resolve-review') {
      if (row.kind !== 'review' || !needsAttention(row) || !row.reviewAction || !['new','price','keep'].includes(row.reviewAction) || !row.approvalReason || row.reviewBlocker) return NextResponse.json({ error: row.reviewBlocker || 'This item cannot be accepted. Review the latest comparison and its eligibility reason.' }, { status: 409 });
      if (row.reviewAction === 'keep') {
        await recordReviewDecision(pool, String(user.id), row, 'review-approved');
        try { await refreshReview(pool); }
        catch { return NextResponse.json({ message: 'Eligibility accepted for the existing Xero item. Compare saved records to refresh the review list.' }); }
        return NextResponse.json({ message: 'Eligibility accepted. The item is already in Xero at the displayed cost.' });
      }
      // Only the fresh server-derived action can waive eligibility advice. The
      // existing Hub command still checks live IDs, prices, duplicates and consent.
      return await applyCommand(String(user.id), [{ ...row, kind: row.reviewAction, reason: null }], false, row);
    }
    if (body.action === 'archive-reviewed') {
      if (!archiveReadiness(row).ready || body.confirmed !== true) return NextResponse.json({ error: 'Archive checklist requires confirmed supplier retirement evidence, known zero tracked stock, and your confirmation that open orders were checked and archival completed in Xero.' }, { status: 409 });
      await pool.query("INSERT INTO victron_catalogue_events(actor,action,company,sku,details) VALUES($1,'archive-reviewed',$2,$3,$4)", [String(user.id), row.company, row.sku, JSON.stringify(row)]);
      if (row.company === 'thanda-solar') await requestLocalStockRefresh(pool, { afterChange: true }).catch(() => {});
      await refreshReview(pool).catch(() => {});
      return NextResponse.json({ message: 'Manual Xero archive completion recorded.' });
    }
    if (!['price','new'].includes(row.kind)) return NextResponse.json({ error: 'This item needs manual review.' }, { status: 409 });
    return await applyCommand(String(user.id), [row]);
  } catch {
    return NextResponse.json({ error: 'The action could not be completed. Check the saved comparison and audit before trying again.' }, { status: 503 });
  }
}
