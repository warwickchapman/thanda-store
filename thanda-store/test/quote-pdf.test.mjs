import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchQuotePdf, QuotePdfError } from '../src/lib/commerce/quote-pdf.mjs';

const buyer = {
  contactId: '0aa6413f-807b-42f6-8727-b5d0b322e27b',
  quoteId: '1a5ac44c-4a8e-42f2-93dc-ceabc085026f',
  userId: '42',
};
const now = () => Date.parse('2026-11-04T01:00:00Z');
const budget = { observed_at: '2026-11-04T00:59:00Z', day_remaining: 302, minute_remaining: 2 };
const status = (overrides = {}) => Response.json({ connected: true, budget: { ...budget, ...overrides } });
const content = Buffer.from('%PDF-1.7\n%\xff\xfe\n%%EOF\n', 'latin1');
const pdf = (body = content, headers = {}) => new Response(body, {
  headers: { 'Content-Type': 'application/pdf', ...headers },
});

test('worker uses the Thanda Hub only, with buyer ownership, one deadline and an intact binary attachment', async t => {
  const old = { XERO_HUB_URL: process.env.XERO_HUB_URL, XERO_HUB_TOKEN: process.env.XERO_HUB_TOKEN };
  process.env.XERO_HUB_URL = 'http://hub.invalid/';
  process.env.XERO_HUB_TOKEN = 'synthetic';
  t.after(() => {
    for (const key of ['XERO_HUB_URL', 'XERO_HUB_TOKEN']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init });
    return calls.length === 1 ? status() : pdf();
  });
  assert.deepEqual(await fetchQuotePdf(buyer, { now }), content);
  assert.equal(calls.length, 2);
  const [check, read] = calls;
  assert.equal(check.url, 'http://hub.invalid/v1/thanda-solar/status');
  assert.equal(check.method, 'GET');
  assert.equal(read.url, `http://hub.invalid/v1/thanda-solar/documents/Quotes/${buyer.quoteId}/pdf`);
  assert.equal(read.method, 'POST');
  assert.equal(read.headers.Authorization, 'Bearer synthetic');
  assert.equal(read.headers['x-hub-contact'], buyer.contactId);
  assert.equal(read.headers['x-hub-actor'], 'portal-user:42');
  assert.equal(read.headers.accept, 'application/pdf');
  assert.equal(read.redirect, 'error');
  assert.ok(read.signal instanceof AbortSignal);
  assert.equal(check.signal, read.signal);
});

test('bad identities never reach the Hub', async () => {
  let calls = 0;
  const request = async () => { calls++; };
  for (const invalid of [{ quoteId: '../Quotes' }, { contactId: '' }, { userId: '0' }, { userId: '5\nfoo' }]) {
    await assert.rejects(fetchQuotePdf({ ...buyer, ...invalid }, { request }), { name: 'QuotePdfError', permanent: true });
  }
  assert.equal(calls, 0);
});

test('the status check defers on incomplete, stale, low or paused budgets without requesting a PDF', async () => {
  for (const [response, retryAfterSeconds] of [
    [Response.json({ connected: false, budget }), null],
    [Response.json({ connected: true, budget: null }), null],
    [status({ observed_at: '2026-11-03T23:59:59Z' }), null],
    [status({ observed_at: '2026-11-04T01:01:00Z' }), null],
    [status({ observed_at: null }), null],
    [status({ blocked_until: 'bad timestamp' }), null],
    [status({ day_remaining: null }), null],
    [status({ day_remaining: 301 }), 23 * 3600],
    [status({ day_remaining: 0 }), 23 * 3600],
    [status({ minute_remaining: null }), null],
    [status({ app_remaining: 'invalid' }), null],
    [status({ minute_remaining: 1 }), 60],
    [status({ app_remaining: 0 }), 60],
    [status({ blocked_until: '2026-11-04T01:00:22.100Z', reserve_until: '2026-11-04T01:00:55Z' }), 55],
    [status({ blocked_until: '2026-11-04T01:00:22.100Z' }), 23],
  ]) {
    const calls = [];
    const request = async path => { calls.push(path); return response; };
    await assert.rejects(fetchQuotePdf(buyer, { request, now }), { name: 'QuotePdfError', permanent: false, retryAfterSeconds });
    assert.deepEqual(calls, ['status']);
  }
  await assert.rejects(fetchQuotePdf(buyer, { request: async () => status(), now: () => now() + 2 * 3600_000 }), /recent/);
});

test('preserve Hub 503 and 429 cooldowns and stop on ownership or permission errors', async () => {
  for (const [code, header, retryAfterSeconds, permanent] of [
    [503, '7203', 7203, false], [429, 'Wed, 04 Nov 2026 01:00:37 GMT', 37, false],
    [429, null, 60, false], [429, '-1', 60, false], [429, 'invalid', 60, false], [502, null, null, false],
    [404, null, null, true], [403, null, null, true],
  ]) {
    const calls = [];
    const request = async path => {
      calls.push(path);
      if (path === 'status') return status();
      return new Response('secret', { status: code, headers: header ? { 'Retry-After': header } : {} });
    };
    await assert.rejects(fetchQuotePdf(buyer, { request, now }), {
      name: 'QuotePdfError', message: `Quote PDF request failed at Xero Hub (HTTP ${code}).`, permanent, retryAfterSeconds,
    });
    assert.equal(calls.length, 2);
  }
  await assert.rejects(fetchQuotePdf(buyer, { request: async () => { throw new Error('secret'); } }),
    error => error instanceof QuotePdfError && !error.message.includes('secret') && !error.permanent);
});

test('reject incomplete and oversized PDFs including streamed bodies without a length header', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  for (const response of [
    pdf(content, { 'Content-Type': 'text/html' }), pdf('garbage%%EOF'), pdf('%PDF-1.4\ntruncated'), pdf('%PDF-1.4\n%%EOF\ntruncated'),
    pdf(content, { 'Content-Length': String(10 * 1024 * 1024 + 1) }), pdf(stream),
  ]) {
    const request = async path => path === 'status' ? status() : response;
    await assert.rejects(fetchQuotePdf(buyer, { request, now }), { name: 'QuotePdfError', permanent: true });
  }
  assert.equal(cancelled, true);
});
