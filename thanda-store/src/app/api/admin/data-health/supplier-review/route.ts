import { currentUser } from '@/lib/auth/server';
import { validCustomerViewOrigin as validAdminOrigin } from '@/lib/auth/impersonation-origin.mjs';
import pool from '@/lib/db';
import { saveSupplierCatalogueReview, removeSupplierCatalogueReview, SupplierCatalogueReviewError } from '@/lib/supplier-catalogue-review.mjs';

export const runtime = 'nodejs';

async function change(request: Request, removing: boolean) {
  const user = await currentUser();
  if (user?.role !== 'admin' || user.impersonatedBy) return Response.json({ error: 'Admin access required.' }, { status: 403 });
  if (!validAdminOrigin(request, { portalBaseUrl: process.env.PORTAL_BASE_URL, nodeEnv: process.env.NODE_ENV })) {
    return Response.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || (body.supplier !== undefined && body.supplier !== 'renogy')) {
      throw new SupplierCatalogueReviewError('Choose a Renogy product and reload its current supplier status.');
    }
    const identity = { sku: body.sku, expectedEpisode: body.expectedEpisode };
    const result = removing ? await removeSupplierCatalogueReview(pool, identity)
      : await saveSupplierCatalogueReview(pool, { ...identity, decision: body.decision, note: body.note, reviewedBy: String(user.id) });
    const message = removing ? 'Supplier reply removed. This product is back for review.'
      : result.review?.decision === 'temporary' ? 'Temporary unavailability recorded. Review this product again in 90 days, or sooner if it returns to the catalogue.'
      : 'Supplier-confirmed discontinuation recorded for this catalogue absence. Stock quantities and listings are unchanged.';
    return Response.json({ ok: true, ...result, message }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof SupplierCatalogueReviewError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: 'The supplier reply could not be confirmed. Reload Data health to check the saved decision before trying again.' }, { status: 503 });
  }
}

// Local PostgreSQL decisions only: zero provider requests, retries or stock writes.
export const POST = (request: Request) => change(request, false);
export const DELETE = (request: Request) => change(request, true);
