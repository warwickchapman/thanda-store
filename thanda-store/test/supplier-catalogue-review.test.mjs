import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSupplierCatalogueReview, catalogueReviewEpisode, saveSupplierCatalogueReview, removeSupplierCatalogueReview,
  SupplierCatalogueReviewError } from '../src/lib/supplier-catalogue-review.mjs';

const episode = '2026-10-01T00:00:00.000Z';
const observedAt = '2026-10-23T08:00:00.000Z';
const now = new Date('2026-10-23T09:00:00.000Z');
const product = (details = {}) => ({ id: 7, supplier: 'renogy', sku: 'RNG-PREVIOUS', stock_on_hand: 8,
  details: { hidden: false, localStockOnHand: 2, supplierStockStatus: 'known', cataloguePresent: false,
    catalogueObservedAt: observedAt, catalogueAbsentSince: episode, ...details } });
const reply = (overrides = {}) => ({ decision: 'temporary', note: 'Supplier confirmed temporary unavailability.',
  reviewedAt: now.toISOString(), reviewedBy: 'admin-7', episode,
  reviewUntil: '2027-01-21T09:00:00.000Z', ...overrides });
const input = (overrides = {}) => ({ sku: 'RNG-PREVIOUS', expectedEpisode: episode,
  decision: 'temporary', note: 'Supplier expects a new shipment.', reviewedBy: 'admin-7', ...overrides });

test('active reviews are bound to a reliable Renogy absence episode and temporary replies expire after 90 days', () => {
  const review = reply();
  assert.deepEqual(activeSupplierCatalogueReview(product({ supplierCatalogueReview: review }), now), review);
  assert.equal(activeSupplierCatalogueReview(product({ supplierCatalogueReview: review }), new Date(review.reviewUntil)), null);
  assert.equal(activeSupplierCatalogueReview(product({ supplierCatalogueReview: reply({ reviewUntil: '2027-02-01T09:00:00Z' }) }), now), null);
  assert.equal(activeSupplierCatalogueReview(product({ supplierCatalogueReview: reply({ episode: observedAt }) }), now), null);
  assert.equal(activeSupplierCatalogueReview(product({ cataloguePresent: true, supplierCatalogueReview: review }), now), null);
  assert.equal(activeSupplierCatalogueReview(product({ catalogueAbsentSince: observedAt, supplierCatalogueReview: review }), now), null);
  assert.equal(activeSupplierCatalogueReview({ ...product({ supplierCatalogueReview: review }), supplier: 'victron' }, now), null);
  assert.equal(catalogueReviewEpisode(product({ catalogueAbsentSince: null })), observedAt, 'legacy absences use the last known complete observation');
});

test('discontinued replies persist only for the same episode and invalid or future metadata never suppresses review', () => {
  const discontinued = reply({ decision: 'discontinued', reviewUntil: undefined });
  assert.deepEqual(activeSupplierCatalogueReview(product({ supplierCatalogueReview: discontinued }), new Date('2028-01-01')), discontinued);
  for (const changed of [
    { catalogueObservedAt: '2099-01-01T00:00:00Z' }, { catalogueAbsentSince: 'not-a-date' },
    { catalogueAbsentSince: '2026-10-23T10:00:00Z' },
    { supplierCatalogueReview: reply({ reviewedAt: '2099-01-01T00:00:00Z' }) },
    { supplierCatalogueReview: reply({ reviewedAt: '2026-09-01T00:00:00Z' }) },
    { supplierCatalogueReview: reply({ note: '' }) }, { supplierCatalogueReview: reply({ reviewedBy: '' }) },
    { supplierCatalogueReview: reply({ decision: 'discontinued' }) },
  ]) assert.equal(activeSupplierCatalogueReview(product({ supplierCatalogueReview: discontinued, ...changed }), now), null);
});

function database(initial = product(), { changedAtLock, failCas = false } = {}) {
  let row = structuredClone(initial), snapshot;
  const calls = [];
  const db = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === 'BEGIN') { snapshot = structuredClone(row); return { rows: [], rowCount: 0 }; }
      if (sql === 'COMMIT') return { rows: [], rowCount: 0 };
      if (sql === 'ROLLBACK') { row = snapshot; return { rows: [], rowCount: 0 }; }
      if (sql.startsWith('SELECT')) {
        assert.match(sql, /supplier='renogy'.*FOR UPDATE/);
        if (changedAtLock) row = structuredClone(changedAtLock);
        return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
      }
      assert.match(sql, /^UPDATE products SET details =/);
      assert.doesNotMatch(sql, /SET[\s\S]*\bstock_on_hand\s*=/);
      assert.match(sql, /details IS NOT DISTINCT FROM/);
      assert.deepEqual(JSON.parse(values[2]), row.details);
      if (failCas) return { rows: [], rowCount: 0 };
      const { supplierCatalogueReview: _old, ...details } = row.details;
      row.details = { ...details, ...JSON.parse(values[1]) };
      return { rows: [{ sku: row.sku }], rowCount: 1 };
    },
    release() { calls.push({ release: true }); },
  };
  return { pool: { connect: async () => db }, calls, row: () => row };
}

test('saving and undoing use a locked compare-and-set and preserve all quantities and unrelated product data', async () => {
  const legacy = product({ catalogueAbsentSince: null });
  const db = database(legacy);
  const result = await saveSupplierCatalogueReview(db.pool, input({ expectedEpisode: observedAt }), { now });
  assert.equal(result.review.episode, observedAt);
  assert.equal(result.review.reviewUntil, '2027-01-21T09:00:00.000Z');
  assert.equal(db.row().details.catalogueAbsentSince, observedAt, 'recording stabilizes a legacy absence episode');
  assert.equal(db.row().stock_on_hand, 8);
  assert.equal(db.row().details.localStockOnHand, 2);
  assert.equal(db.row().details.hidden, false);
  assert.equal(db.row().details.supplierStockStatus, 'known');
  assert.equal(activeSupplierCatalogueReview(db.row(), now)?.decision, 'temporary');
  await removeSupplierCatalogueReview(db.pool, input({ expectedEpisode: observedAt }), { now });
  assert(!Object.hasOwn(db.row().details, 'supplierCatalogueReview'));
  assert.equal(db.row().details.catalogueAbsentSince, observedAt);
  assert.equal(db.row().stock_on_hand, legacy.stock_on_hand);
});

test('stale, reappeared and concurrently changed products reject a reply or undo before any successful write', async () => {
  for (const changed of [product({ cataloguePresent: true }), product({ catalogueAbsentSince: observedAt }),
    product({ catalogueObservedAt: '2099-01-01T00:00:00Z' })]) {
    for (const operation of [saveSupplierCatalogueReview, removeSupplierCatalogueReview]) {
      const db = database(product(), { changedAtLock: changed });
      await assert.rejects(operation(db.pool, input(), { now }), error => error instanceof SupplierCatalogueReviewError && error.status === 409);
      assert(!db.calls.some(call => call.sql?.startsWith('UPDATE')));
      assert(db.calls.some(call => call.sql === 'ROLLBACK'));
    }
  }
  const db = database(product(), { failCas: true });
  await assert.rejects(saveSupplierCatalogueReview(db.pool, input(), { now }), error => error.status === 409);
  assert(!db.calls.some(call => call.sql === 'COMMIT'));
});

test('invalid decisions, actor evidence, note lengths or non-Renogy inputs never acquire a database connection', async () => {
  const pool = { connect: () => assert.fail('Invalid input must be rejected locally.') };
  for (const changed of [{ decision: 'retired' }, { note: 'tiny' }, { note: 'a'.repeat(2001) }, { reviewedBy: '' },
    { supplier: 'victron' }, { sku: 'invalid/sku' }, { expectedEpisode: 'invalid' }]) {
    await assert.rejects(saveSupplierCatalogueReview(pool, input(changed), { now }), SupplierCatalogueReviewError);
  }
});
