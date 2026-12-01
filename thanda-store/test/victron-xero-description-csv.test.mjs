import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'csv-parse/sync';
import ts from 'typescript';
import { validCustomerViewOrigin } from '../src/lib/auth/impersonation-origin.mjs';
import { companies } from '../src/lib/victron-catalogue-review.mjs';
import * as csvPreparation from '../src/lib/victron-xero-description-csv.mjs';

const { prepareVictronDescriptionCsv } = csvPreparation;

const columns = ['ItemCode', 'ItemName', 'PurchasesDescription', 'PurchasesUnitPrice', 'PurchasesAccount', 'PurchasesTaxRate',
  'SalesDescription', 'SalesUnitPrice', 'SalesAccount', 'SalesTaxRate', 'InventoryAssetAccount', 'CostofGoodsSoldAccount'];
const header = columns.join(',');
const purchase = 'Supplier text\nwith a second line';
const sales = 'Sales "details", as shown';
const row = code => [code, 'Original name', purchase, '170.4000', '', 'Standard Rate', sales, '199.3790', '201', 'Standard Rate', '631', '311'];
const change = text => ({ current: text, proposed: `Victron ${text}` });
const review = sku => ({ sku, xeroPurchaseDescription: change(purchase), xeroSalesDescription: change(sales), xeroCsvEvidence: {
  name: 'Original name', purchaseDescription: purchase, salesDescription: sales, purchasePrice: 170.4, salesPrice: '199.379',
  purchaseAccount: null, salesAccount: '201', inventoryAccount: '631', cogsAccount: '311',
} });
const encode = values => values.map(value => `"${value.replaceAll('"', '""')}"`).join(',');
const csv = rows => `\uFEFF${header}\r\n${rows.map(encode).join('\r\n')}\r\n`;

test('updates only exact reviewed SKUs and retains the original columns and their values', () => {
  const exact = 'ASS030064900';
  const result = prepareVictronDescriptionCsv(csv([row(exact + 'R'), row(exact), row('OTHER')]), [review(exact)]);
  assert.equal(result.updated, 1);
  assert.equal(result.missing, 0);
  assert.deepEqual(result.staleSkus, []);
  assert.equal(result.csv[0], '\uFEFF');
  assert.deepEqual(parse(result.csv, { bom: true }), [columns,
    row(exact).map((value, index) => [2, 6].includes(index) ? `Victron ${value}` : value)]);
});

test('accepts the current Xero template capitalisation and preserves its COGS header and values', () => {
  const currentColumns = [...columns.slice(0, -1), 'CostOfGoodsSoldAccount'];
  const currentCsv = (headings, values) => `\uFEFF${encode(headings)}\r\n${encode(values)}\r\n`;
  const values = row('SPR10098');
  const reviews = [review(values[0])];
  const result = prepareVictronDescriptionCsv(currentCsv(currentColumns, values), reviews);
  assert.equal(result.updated, 1);
  assert.deepEqual(parse(result.csv, { bom: true }), [currentColumns,
    values.map((value, index) => [2, 6].includes(index) ? `Victron ${value}` : value)]);
  assert.deepEqual(prepareVictronDescriptionCsv(currentCsv(currentColumns, [...values.slice(0, -1), '310']), reviews).staleSkus, [values[0]]);
  assert.throws(() => prepareVictronDescriptionCsv(currentCsv([...currentColumns, 'CostofGoodsSoldAccount'], [...values, '311']), reviews),
    /original columns/);
});

test('preserves a description already updated and skips any SKU with a conflict', () => {
  const stale = row('SPR10098');
  stale[6] = 'Custom sales text entered since the last comparison';
  const partlyUpdated = row('SPR10060');
  partlyUpdated[2] = `Victron ${purchase}`;
  const alreadyUpdated = row('SPR10086');
  alreadyUpdated[2] = `Victron ${purchase}`;
  alreadyUpdated[6] = `Victron ${sales}`;
  const result = prepareVictronDescriptionCsv(csv([stale, partlyUpdated, alreadyUpdated]),
    [review('SPR10098'), review('SPR10060'), review('SPR10086'), review('SPR10044')]);
  assert.equal(result.updated, 1);
  assert.equal(result.missing, 1);
  assert.deepEqual(result.staleSkus, ['SPR10098']);
  assert.deepEqual(parse(result.csv, { bom: true }), [columns, [...partlyUpdated.slice(0, 6), `Victron ${sales}`, ...partlyUpdated.slice(7)]]);
});

test('checks the other description before writing the updated row', () => {
  const source = row('SPR10060');
  const saved = { ...review(source[0]), xeroPurchaseDescription: null };
  source[2] = 'Different purchase text';
  assert.deepEqual(prepareVictronDescriptionCsv(csv([source]), [saved]),
    { csv: '', updated: 0, staleSkus: [source[0]], missing: 0 });
  saved.xeroCsvEvidence.purchaseDescription = source[2];
  const result = prepareVictronDescriptionCsv(csv([source]), [saved]);
  assert.equal(result.updated, 1);
  assert.equal(parse(result.csv, { bom: true })[1][2], source[2]);
  saved.xeroCsvEvidence.purchaseDescription = null;
  source[2] = '';
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 1);
});

test('requires matching evidence from the selected company even when code and descriptions match', () => {
  for (const [column, different] of [[1, 'Renamed item'], [3, '170.4001'], [4, '310'], [7, '199.3791'],
    [8, '0201'], [10, '630'], [11, '310']]) {
    const source = row('SPR10060');
    source[column] = different;
    assert.deepEqual(prepareVictronDescriptionCsv(csv([source]), [review(source[0])]),
      { csv: '', updated: 0, staleSkus: [source[0]], missing: 0 });
  }
  const missingEvidence = review('SPR10060');
  delete missingEvidence.xeroCsvEvidence;
  assert.deepEqual(prepareVictronDescriptionCsv(csv([row('SPR10060')]), [missingEvidence]).staleSkus, ['SPR10060']);
});

test('compares decimal prices without rounding and distinguishes a missing price from zero', () => {
  const source = row('SPR10060');
  const saved = review(source[0]);
  source[7] = '9007199254740992.0001';
  saved.xeroCsvEvidence.salesPrice = '9007199254740992.0000';
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 0);
  saved.xeroCsvEvidence.salesPrice = '9007199254740992.0001';
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 1);
  source[7] = '';
  saved.xeroCsvEvidence.salesPrice = null;
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 1);
  source[7] = '0.0000';
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 0);
  saved.xeroCsvEvidence.salesPrice = 0;
  assert.equal(prepareVictronDescriptionCsv(csv([source]), [saved]).updated, 1);
});

test('rejects incomplete and malformed exports and duplicate or missing codes', () => {
  assert.throws(() => prepareVictronDescriptionCsv('ItemCode,SalesDescription,PurchasesDescription\nTest,one,two', []), /original columns/);
  assert.throws(() => prepareVictronDescriptionCsv(`${header}\n"unfinished`, []), /unedited UTF-8/);
  assert.throws(() => prepareVictronDescriptionCsv(csv([row('SPR10060'), row('SPR10060')]), []), /duplicate item code/);
  assert.throws(() => prepareVictronDescriptionCsv(csv([row('')]), []), /missing or duplicate item code/);
});

test('accepts Xero’s 6,000-row import limit and rejects a larger export', () => {
  const rows = Array.from({ length: 6000 }, (_, index) => row(`ITEM-${index}`));
  const result = prepareVictronDescriptionCsv(csv(rows), [review('ITEM-5999')]);
  assert.equal(result.updated, 1);
  assert.throws(() => prepareVictronDescriptionCsv(csv([...rows, row('ITEM-6000')]), []), /6,000 items/);
});

const source = readFileSync(new URL('../src/app/api/admin/victron-catalogue/description-csv/route.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
} }).outputText;

function route({ user = { role: 'admin' }, xeroObservedAt = new Date().toISOString() } = {}) {
  const queries = [];
  const exports = {};
  const modules = {
    'next/server': { NextResponse: Response },
    '@/lib/auth/server': { currentUser: async () => user },
    '@/lib/auth/impersonation-origin.mjs': { validCustomerViewOrigin },
    '@/lib/victron-catalogue-review.mjs': { companies },
    '@/lib/victron-xero-description-csv.mjs': csvPreparation,
    '@/lib/db': { query: async (sql, parameters) => {
      queries.push({ sql, parameters });
      const changes = parameters[0] === 'thanda-solar' ? [review('SPR10060')] : [review('SPR10098')];
      return { rows: [{ observed_at: new Date(), error: null, changes: changes.map(row => ({ ...row, xeroObservedAt })) }] };
    } },
  };
  runInNewContext(compiled, { exports, File, Response, Buffer, Error, TextDecoder, process: { env: { NODE_ENV: 'production' } }, require: name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected route dependency: ${name}`);
    return modules[name];
  } });
  return { queries, POST: exports.POST, async post(company, origin = 'https://store.thanda.solar') {
    const body = new FormData();
    body.append('company', company);
    body.append('file', new File([csv([row('SPR10060'), row('SPR10098')])], 'items.csv'));
    return exports.POST(new Request('https://store.thanda.solar/api/admin/victron-catalogue/description-csv', { method: 'POST', body, headers: { Origin: origin } }));
  } };
}

test('checks the selected company in a read-only query before preparing a download', async () => {
  const admin = route();
  const result = await admin.post('sensible-solar');
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const body = await result.json();
  assert.equal(body.updated, 1);
  assert.equal(parse(body.csv, { bom: true })[1][0], 'SPR10098');
  assert.deepEqual(admin.queries.map(query => query.parameters[0]), ['sensible-solar']);
  assert.match(admin.queries[0].sql, /^SELECT.*\n.*\n.*'xero-description'.*'company' = \$1/);
});

test('blocks impersonation, foreign origins, unknown companies and old Xero evidence', async () => {
  const impersonated = route({ user: { role: 'admin', impersonatedBy: 4 } });
  assert.equal((await impersonated.post('thanda-solar')).status, 403);
  assert.equal(impersonated.queries.length, 0);
  const admin = route();
  assert.equal((await admin.post('thanda-solar', 'https://example.com')).status, 403);
  assert.equal((await admin.post('unknown-company')).status, 400);
  assert.equal(admin.queries.length, 0);
  const stale = route({ xeroObservedAt: '2022-01-01T00:00:00Z' });
  assert.equal((await stale.post('thanda-solar')).status, 409);
  assert.equal(stale.queries.length, 1);
});

test('bounds multipart bytes before parsing even without an accurate Content-Length', async () => {
  const admin = route();
  const body = new FormData();
  body.append('company', 'thanda-solar');
  body.append('file', new File([csv([row('SPR10060')])], 'items.csv'));
  body.append('extra', 'a'.repeat(csvPreparation.MAX_XERO_ITEMS_CSV_BYTES + 64 * 1024));
  for (const bytes of [null, '12']) {
    const headers = { Origin: 'https://store.thanda.solar' };
    if (bytes) headers['Content-Length'] = bytes;
    const request = new Request('https://store.thanda.solar/api/admin/victron-catalogue/description-csv', { method: 'POST', body, headers });
    assert.equal(request.headers.get('content-length'), bytes);
    assert.equal((await admin.POST(request)).status, 413);
  }
  assert.equal(admin.queries.length, 0);
});
