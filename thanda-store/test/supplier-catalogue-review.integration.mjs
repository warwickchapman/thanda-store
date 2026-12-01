// Local disposable PostgreSQL only; no supplier or Xero requests.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { ensureProductSchema, upsertProduct } from '../scripts/product-sync-lib.mjs';
import { parseRenogyCatalogueExport, recordRenogyCatalogueMembership } from '../src/lib/renogy-catalogue-lifecycle.mjs';
import { activeSupplierCatalogueReview, catalogueReviewEpisode, saveSupplierCatalogueReview, removeSupplierCatalogueReview } from '../src/lib/supplier-catalogue-review.mjs';

if (process.env.RUN_SUPPLIER_REVIEW_DB_TESTS !== '1' || !process.env.DATABASE_URL) {
  throw new Error('Set RUN_SUPPLIER_REVIEW_DB_TESTS=1 and a local disposable DATABASE_URL.');
}
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Use a local disposable database.');
const schema = `supplier_review_test_${crypto.randomBytes(6).toString('hex')}`;
const root = new pg.Pool({ connectionString: url.toString() });
url.searchParams.set('options', `-c search_path=${schema}`);
const pool = new pg.Pool({ connectionString: url.toString() });
const now = new Date();
const episode = new Date(now.getTime() - 4 * 60 * 60_000).toISOString();
const nextObservedAt = new Date(now.getTime() - 3 * 60 * 60_000).toISOString();
const returnAt = new Date(now.getTime() - 2 * 60 * 60_000).toISOString();
const newAbsenceAt = new Date(now.getTime() - 60 * 60_000).toISOString();
const sku = 'RNG-OLD';
const originalDetails = { hidden: false, localStockOnHand: 2, xeroStockStatus: 'tracked', xeroStockSyncedAt: episode,
  supplierObservedAt: episode, supplierStockStatus: 'known', description: 'Keep editorial content',
  cataloguePresent: false, catalogueObservedAt: episode };
const request = expectedEpisode => ({ sku, expectedEpisode, decision: 'temporary', note: 'Supplier confirms another shipment is expected.', reviewedBy: 'test-admin' });
const exportRows = (skus, observedAt) => parseRenogyCatalogueExport(['Item No,Item Description,Available',
  ...skus.map(code => `${code},Fixture,0`)].join('\n'), observedAt);
const row = async () => (await pool.query("SELECT * FROM products WHERE supplier='renogy' AND sku=$1", [sku])).rows[0];
const preserveStock = product => {
  assert.equal(product.stock_on_hand, 8);
  assert.equal(product.details.localStockOnHand, 2);
  assert.equal(product.details.xeroStockStatus, 'tracked');
  assert.equal(product.details.hidden, false);
  assert.equal(product.details.description, originalDetails.description);
};
const gate = () => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
};

try {
  await root.query(`CREATE SCHEMA ${schema}`);
  await ensureProductSchema(pool);
  await pool.query(`INSERT INTO products(supplier,sku,name,stock_on_hand,details)
    VALUES('renogy',$1,'Fixture original',8,$2)`, [sku, JSON.stringify(originalDetails)]);
  await saveSupplierCatalogueReview(pool, request(episode), { now });
  let saved = await row();
  assert.equal(saved.details.catalogueAbsentSince, episode, 'A first review stabilizes legacy episode evidence.');
  assert.equal(activeSupplierCatalogueReview(saved, now)?.decision, 'temporary');
  preserveStock(saved);

  await recordRenogyCatalogueMembership(pool, exportRows(['RNG-CURRENT'], nextObservedAt), nextObservedAt);
  saved = await row();
  assert.equal(saved.details.catalogueAbsentSince, episode);
  assert.equal(activeSupplierCatalogueReview(saved, now)?.decision, 'temporary');
  preserveStock(saved);
  const beforeMalformed = structuredClone(saved);
  await assert.rejects(recordRenogyCatalogueMembership(pool, [], returnAt));
  assert.deepEqual(await row(), beforeMalformed, 'A malformed export changes neither episode nor reply.');

  // The sync's derived-attribute preread can be older than a new local reply.
  // Only incoming supplier fields are merged, so the newer reply must survive.
  await removeSupplierCatalogueReview(pool, request(episode), { now });
  const syncDb = await pool.connect();
  const preread = gate(), continueSync = gate();
  const sync = upsertProduct({ query: async (sql, values) => {
    const result = await syncDb.query(sql, values);
    if (sql.startsWith('SELECT details')) { preread.release(); await continueSync.promise; }
    return result;
  } }, { supplier: 'renogy', sku, supplier_item_id: 'fixture-old', name: 'Fixture original',
    price: 100, image_url: '', category: 'Other products', stock_on_hand: 8,
    details: { supplierObservedAt: nextObservedAt, supplierStockStatus: 'known' } });
  await preread.promise;
  await saveSupplierCatalogueReview(pool, request(episode), { now });
  continueSync.release();
  await sync; syncDb.release();
  saved = await row();
  assert.equal(activeSupplierCatalogueReview(saved, now)?.decision, 'temporary');
  preserveStock(saved);

  // A reply waiting behind the export's row lock must see the reappearance
  // and refuse the now-stale episode when the export commits.
  const exportDb = await pool.connect();
  await exportDb.query('BEGIN');
  await recordRenogyCatalogueMembership(exportDb, exportRows([sku], returnAt), returnAt);
  const requested = gate();
  const pendingReview = saveSupplierCatalogueReview({ connect: async () => {
    const db = await pool.connect();
    return { release: () => db.release(), query: async (sql, values) => {
      if (sql.includes('FOR UPDATE')) requested.release();
      return db.query(sql, values);
    } };
  } }, request(episode), { now }).then(result => ({ result }), error => ({ error }));
  await requested.promise;
  await exportDb.query('COMMIT'); exportDb.release();
  const blockedReply = await pendingReview;
  assert.equal(blockedReply.error?.status, 409);
  saved = await row();
  assert.equal(saved.details.cataloguePresent, true);
  assert.equal(saved.details.catalogueAbsentSince, undefined);
  assert.equal(activeSupplierCatalogueReview(saved, now), null);
  preserveStock(saved);

  await recordRenogyCatalogueMembership(pool, exportRows(['RNG-CURRENT'], newAbsenceAt), newAbsenceAt);
  saved = await row();
  assert.equal(catalogueReviewEpisode(saved), newAbsenceAt);
  assert.equal(activeSupplierCatalogueReview(saved, now), null, 'Old reply cannot silence a new absence episode.');
  await assert.rejects(saveSupplierCatalogueReview(pool, request(episode), { now }), error => error.status === 409);
  await assert.rejects(removeSupplierCatalogueReview(pool, request(episode), { now }), error => error.status === 409);
  await saveSupplierCatalogueReview(pool, { ...request(newAbsenceAt), decision: 'discontinued', note: 'Supplier confirms this article is discontinued.' }, { now });
  saved = await row();
  assert.equal(activeSupplierCatalogueReview(saved, now)?.decision, 'discontinued');
  assert.equal(saved.details.supplierCatalogueReview.reviewUntil, undefined);
  preserveStock(saved);
  await removeSupplierCatalogueReview(pool, request(newAbsenceAt), { now });
  assert.equal(activeSupplierCatalogueReview(await row(), now), null);
  preserveStock(await row());
  console.log('PASS: durable replies preserve stock and editorial data, use stable absence episodes, survive detail upserts, reject stale/reappeared replies under real row locks, expire temporary replies and never cross a new absence episode. No provider calls.');
} finally {
  await pool.end();
  try { await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await root.end(); }
}
