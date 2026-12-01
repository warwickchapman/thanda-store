import { observationTime } from './data-freshness.mjs';

export const SUPPLIER_REVIEW_DAYS = 90;
const reviewDuration = SUPPLIER_REVIEW_DAYS * 24 * 60 * 60_000;
const skuPattern = /^[A-Z0-9][A-Z0-9._-]{1,149}$/;

export class SupplierCatalogueReviewError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// The first absence belongs to an episode. A reappearance ends that episode;
// a later removal must be considered again, even if an old reply is retained.
export function catalogueReviewEpisode(product) {
  if (product?.supplier !== 'renogy' || product.details?.cataloguePresent !== false) return null;
  const since = product.details.catalogueAbsentSince;
  return observationTime(since === undefined || since === null || since === ''
    ? product.details.catalogueObservedAt : since);
}

function reliableEpisode(product, now) {
  const episode = catalogueReviewEpisode(product);
  const observedAt = observationTime(product?.details?.catalogueObservedAt);
  const current = new Date(now).getTime();
  return episode && observedAt && Number.isFinite(current)
    && Date.parse(episode) <= Date.parse(observedAt) && Date.parse(observedAt) <= current ? episode : null;
}

export function activeSupplierCatalogueReview(product, now = new Date()) {
  const episode = reliableEpisode(product, now);
  const review = product?.details?.supplierCatalogueReview;
  if (!episode || !review || typeof review !== 'object' || Array.isArray(review)
    || !['temporary', 'discontinued'].includes(review.decision)
    || observationTime(review.episode) !== episode
    || typeof review.note !== 'string' || review.note.trim().length < 5 || review.note.length > 2000
    || typeof review.reviewedBy !== 'string' || !review.reviewedBy.trim() || review.reviewedBy.length > 200) return null;
  const reviewedAt = observationTime(review.reviewedAt);
  const current = new Date(now).getTime();
  if (!reviewedAt || Date.parse(reviewedAt) < Date.parse(episode) || Date.parse(reviewedAt) > current) return null;
  if (review.decision === 'temporary') {
    const reviewUntil = observationTime(review.reviewUntil);
    if (!reviewUntil || Date.parse(reviewUntil) !== Date.parse(reviewedAt) + reviewDuration
      || Date.parse(reviewUntil) <= current) return null;
  } else if (review.reviewUntil !== undefined && review.reviewUntil !== null) return null;
  return review;
}

function inputIdentity(input) {
  const sku = typeof input?.sku === 'string' ? input.sku.trim().toUpperCase() : '';
  const expectedEpisode = observationTime(input?.expectedEpisode);
  if (!skuPattern.test(sku) || !expectedEpisode
    || (input?.supplier !== undefined && input.supplier !== 'renogy')) {
    throw new SupplierCatalogueReviewError('Choose a Renogy product and reload its current supplier status.');
  }
  return { sku, expectedEpisode };
}

async function changeReview(pool, input, reviewInput, now) {
  const { sku, expectedEpisode } = inputIdentity(input);
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) throw new SupplierCatalogueReviewError('The review time is unavailable.');
  const db = await pool.connect();
  let inTransaction = false;
  try {
    await db.query('BEGIN'); inTransaction = true;
    // The complete-export UPDATE locks the same product row. Reading and
    // writing under this lock prevents a reply crossing a reappearance.
    const result = await db.query("SELECT id,supplier,sku,details FROM products WHERE supplier='renogy' AND UPPER(TRIM(sku))=$1 FOR UPDATE", [sku]);
    if (result.rows.length !== 1) throw new SupplierCatalogueReviewError('A unique Renogy product was not found. Reload Data health.', 404);
    const product = result.rows[0];
    const episode = reliableEpisode(product, current);
    if (!episode || episode !== expectedEpisode) throw new SupplierCatalogueReviewError('This product’s supplier status changed. Reload Data health before recording the reply.', 409);
    const review = reviewInput ? { ...reviewInput, reviewedAt: current.toISOString(), episode,
      ...(reviewInput.decision === 'temporary' ? { reviewUntil: new Date(current.getTime() + reviewDuration).toISOString() } : {}) } : null;
    const patch = { catalogueAbsentSince: episode, ...(review ? { supplierCatalogueReview: review } : {}) };
    const updated = await db.query(`UPDATE products SET details = (COALESCE(details,'{}'::jsonb) - 'supplierCatalogueReview') || $2::jsonb
      WHERE id=$1 AND supplier='renogy' AND details IS NOT DISTINCT FROM $3::jsonb RETURNING sku`,
    [product.id, JSON.stringify(patch), JSON.stringify(product.details)]);
    if (updated.rowCount !== 1) throw new SupplierCatalogueReviewError('This product changed while the reply was being recorded. Reload Data health.', 409);
    await db.query('COMMIT'); inTransaction = false;
    return { sku: product.sku, review };
  } catch (error) {
    if (inTransaction) await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { db.release(); }
}

export async function saveSupplierCatalogueReview(pool, input, { now = new Date() } = {}) {
  const note = typeof input?.note === 'string' ? input.note.trim() : '';
  const reviewedBy = typeof input?.reviewedBy === 'string' ? input.reviewedBy.trim() : '';
  if (!['temporary', 'discontinued'].includes(input?.decision) || note.length < 5 || note.length > 2000
    || !reviewedBy || reviewedBy.length > 200) {
    throw new SupplierCatalogueReviewError('Choose a supplier reply and add a note of 5–2,000 characters.');
  }
  return changeReview(pool, input, { decision: input.decision, note, reviewedBy }, now);
}

export async function removeSupplierCatalogueReview(pool, input, { now = new Date() } = {}) {
  return changeReview(pool, input, null, now);
}
