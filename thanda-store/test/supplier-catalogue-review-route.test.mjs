import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { validCustomerViewOrigin } from '../src/lib/auth/impersonation-origin.mjs';
import { SupplierCatalogueReviewError } from '../src/lib/supplier-catalogue-review.mjs';

const compiled = ts.transpileModule(fs.readFileSync(new URL('../src/app/api/admin/data-health/supplier-review/route.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
function harness(options = {}) {
  const calls = [];
  const change = async (operation, input) => {
    calls.push({ operation, input });
    if (options.error) throw options.error;
    return { sku: input.sku, review: operation === 'remove' ? null : { decision: input.decision } };
  };
  const modules = {
    '@/lib/auth/server': { currentUser: async () => options.user === undefined ? { id: 7, role: 'admin' } : options.user },
    '@/lib/auth/impersonation-origin.mjs': { validCustomerViewOrigin }, '@/lib/db': {},
    '@/lib/supplier-catalogue-review.mjs': { SupplierCatalogueReviewError,
      saveSupplierCatalogueReview: async (_db, input) => change('save', input),
      removeSupplierCatalogueReview: async (_db, input) => change('remove', input) },
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, Response, process: { env: { NODE_ENV: 'production' } },
    require: name => { assert(Object.hasOwn(modules, name), `Unexpected dependency ${name}`); return modules[name]; } });
  return { calls, async request(method, body = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (options.origin !== null) headers.Origin = options.origin || 'https://store.thanda.solar';
    const response = await exports[method](new Request('https://store.thanda.solar/api/admin/data-health/supplier-review', {
      method, headers, body: options.rawBody ?? JSON.stringify(body) }));
    return { status: response.status, headers: response.headers, body: await response.json() };
  } };
}

test('supplier reply actions require an actual admin and a same-origin request before database I/O', async () => {
  for (const method of ['POST', 'DELETE']) {
    for (const user of [null, { role: 'buyer' }, { role: 'admin', impersonatedBy: { id: 7 } }]) {
      const h = harness({ user });
      assert.equal((await h.request(method)).status, 403);
      assert.equal(h.calls.length, 0);
    }
    for (const origin of [null, 'https://other.example', 'https://store.thanda.solar/path']) {
      const h = harness({ origin });
      assert.equal((await h.request(method)).status, 403);
      assert.equal(h.calls.length, 0);
    }
  }
});

test('malformed bodies and attempts to review another supplier are rejected locally', async () => {
  for (const options of [{ rawBody: '{bad' }, { rawBody: 'null' }, { rawBody: '[]' }]) {
    const h = harness(options);
    assert.equal((await h.request('POST')).status, 400);
    assert.equal(h.calls.length, 0);
  }
  const h = harness();
  assert.equal((await h.request('POST', { supplier: 'victron' })).status, 400);
  assert.equal(h.calls.length, 0);
});

test('review actor comes from the real session and undo remains a separate explicit action', async () => {
  const h = harness();
  const input = { sku: 'RNG-OLD', expectedEpisode: '2026-10-01T00:00:00Z', decision: 'temporary',
    note: 'Supplier expects a new shipment.', reviewedBy: 'forged' };
  const saved = await h.request('POST', input);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('Cache-Control'), 'private, no-store');
  assert.match(saved.body.message, /90 days/);
  assert.equal(h.calls[0].input.reviewedBy, '7');
  assert.equal((await h.request('DELETE', input)).body.review, null);
  assert.equal(h.calls[1].operation, 'remove');
});

test('known conflicts are actionable and unknown errors never disclose internals or invite automatic retries', async () => {
  for (const status of [400, 404, 409]) {
    const h = harness({ error: new SupplierCatalogueReviewError('Reload current evidence.', status) });
    assert.equal((await h.request('POST', {})).status, status);
  }
  const h = harness({ error: new Error('Private database failure') });
  const result = await h.request('POST', {});
  assert.equal(result.status, 503);
  assert.match(result.body.error, /Reload Data health to check the saved decision/);
  assert.doesNotMatch(result.body.error, /Private database/);
});
