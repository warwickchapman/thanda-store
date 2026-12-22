// RUN_COMMERCE_DB_TESTS=1 DATABASE_URL=<disposable local PostgreSQL> node test/quote-delivery.integration.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { ensureCommerceSchema } from '../src/lib/commerce/schema.mjs';
import { recordQuoteRequest, resumeQuoteRequest } from '../src/lib/commerce/quote-requests.mjs';
import { runNotifications } from '../src/lib/commerce/notifications.mjs';
import { QuotePdfError } from '../src/lib/commerce/quote-pdf.mjs';

if (process.env.RUN_COMMERCE_DB_TESTS !== '1' || !process.env.DATABASE_URL ||
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname)) {
  throw new Error('Set RUN_COMMERCE_DB_TESTS=1 and DATABASE_URL for a disposable local database.');
}

test('Store quotation delivery through the PostgreSQL outbox', async t => {
  const schema = `quote_delivery_${randomUUID().replaceAll('-', '')}`;
  const config = { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 };
  const admin = new pg.Pool(config);
  const pool = new pg.Pool({ ...config, options: `-c search_path=${schema}` });
  const user = { id: 1, organisationId: 1, xeroContactId: randomUUID() };
  const buyerEmail = 'buyer@example.test';
  const salesEmail = 'sales@example.test';
  const baseUrl = 'https://store.example.test';
  const pdf = Buffer.from('%PDF-1.7\nSynthetic quotation\n%%EOF\n');
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.RESEND_API_KEY;
  let unexpectedRequests = 0;
  globalThis.fetch = async () => { unexpectedRequests++; throw new Error('Real network access forbidden'); };
  process.env.RESEND_API_KEY = 'synthetic-test-key';
  let created = false;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    await pool.end();
    try { if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`); }
    finally { await admin.end(); }
    assert.equal(unexpectedRequests, 0);
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  created = true;
  assert.equal((await pool.query('SELECT current_schema()')).rows[0].current_schema, schema);
  await pool.query(`
    CREATE TABLE organisations(id BIGINT PRIMARY KEY, name TEXT, xero_contact_id TEXT);
    CREATE TABLE portal_users(id BIGINT PRIMARY KEY, organisation_id BIGINT REFERENCES organisations(id),
      email TEXT, role TEXT DEFAULT 'buyer', is_active BOOLEAN DEFAULT true, archived_at TIMESTAMPTZ);
    CREATE TABLE user_supplier_discounts(user_id BIGINT, supplier TEXT, discount_percent NUMERIC);
    CREATE TABLE portal_activity_log(user_id BIGINT, organisation_id BIGINT, action TEXT, resource_type TEXT,
      resource_id TEXT, metadata JSONB);
    CREATE TABLE xero_customer_documents(contact_id TEXT, document_type TEXT, document_id TEXT,
      document_number TEXT, status TEXT, document_date DATE, reference TEXT, currency_code TEXT,
      total NUMERIC, payload JSONB, synced_at TIMESTAMPTZ, PRIMARY KEY(contact_id,document_type,document_id));
  `);
  await pool.query("INSERT INTO organisations VALUES(1,'Synthetic buyer',$1),(2,'Other buyer',$2)",
    [user.xeroContactId, randomUUID()]);
  await pool.query('INSERT INTO portal_users(id,organisation_id,email) VALUES(1,1,$1)', [buyerEmail]);
  await ensureCommerceSchema(pool);

  t.beforeEach(async () => {
    await pool.query(`TRUNCATE portal_quote_requests, portal_quote_notifications, portal_quote_pdf_attempts,
      portal_activity_log, xero_customer_documents;
      UPDATE portal_notification_state SET next_allowed_at=NULL, last_response='{}'`);
    await pool.query('UPDATE portal_users SET organisation_id=1, is_active=true, archived_at=NULL, email=$1', [buyerEmail]);
  });

  async function fixture({ status = 'SENT', legacy = false, source = 'cart', number = 'QU-123' } = {}) {
    const id = randomUUID();
    const requested = { Contact: { ContactID: user.xeroContactId }, Status: status, Reference: 'Job 123',
      LineItems: [{ Quantity: 1, Description: 'Synthetic charger', ItemCode: 'ITEM', UnitAmount: 100 }] };
    const quote = { ...requested, QuoteID: randomUUID(), QuoteNumber: number, DateString: '2026-12-21',
      CurrencyCode: 'ZAR', SubTotal: 100, TotalTax: 15, Total: 115 };
    await recordQuoteRequest(pool, user, id, { Quotes: [requested] }, {
      source, companyName: 'Synthetic buyer', buyerEmail, salesEmail, baseUrl,
      ...(source === 'cart' ? { actingAdminId: 9, actingAdminEmail: 'admin@example.test' } : {}),
    });
    if (legacy) await pool.query("UPDATE portal_quote_requests SET context=context-'quotePdf' WHERE id=$1", [id]);
    const writes = [];
    const resume = () => resumeQuoteRequest(pool, user, id, async (path, init) => {
      writes.push({ path, key: init.headers['Idempotency-Key'] });
      return Response.json({ Quotes: [quote] });
    });
    const result = await resume();
    assert.equal(result.quoteId, quote.QuoteID);
    const jobs = async () => {
      const { rows } = await pool.query('SELECT * FROM portal_quote_notifications WHERE request_id=$1', [id]);
      assert.equal(rows.length, 2);
      return Object.fromEntries(rows.map(row => [row.audience, row]));
    };
    const due = () => pool.query('UPDATE portal_quote_notifications SET next_attempt_at=now() WHERE request_id=$1', [id]);
    const reads = [], sends = [], polls = [];
    const worker = ({ pdfError, timeout = false } = {}) => runNotifications(pool, {
      pause: async () => {},
      fetchPdf: async ({ quoteId, contactId, userId }) => {
        reads.push({ quoteId, contactId, userId: Number(userId) });
        if (pdfError) throw pdfError;
        return pdf;
      },
      fetcher: async (url, init) => {
        if (init.method === 'GET') {
          polls.push(url);
          return Response.json({ last_event: 'delivered' });
        }
        const payload = JSON.parse(init.body);
        sends.push({ key: init.headers['Idempotency-Key'], body: init.body, payload });
        if (timeout && payload.to === buyerEmail) throw new Error('Synthetic uncertain submission');
        return Response.json({ id: randomUUID() });
      },
    });
    return { id, quote, jobs, due, reads, sends, polls, writes, worker, resume };
  }

  await t.test('impersonated checkout freezes the priced PDF and link for an uncertain send and later replay', async () => {
    const f = await fixture();
    const initial = await f.jobs();
    assert.equal(initial.buyer.state, 'preparing');
    assert.equal(initial.sales.state, 'pending');
    await f.worker({ timeout: true });
    const afterTimeout = await f.jobs();
    assert.equal(afterTimeout.buyer.state, 'pending');
    assert.equal(afterTimeout.buyer.attempts, 1);
    assert.equal(afterTimeout.sales.state, 'accepted');
    const buyer = f.sends.find(s => s.payload.to === buyerEmail);
    const sales = f.sends.find(s => s.payload.to === salesEmail);
    assert.equal(sales.payload.attachments, undefined);
    assert.match(sales.payload.text, /Acting administrator: admin@example\.test/);
    assert.equal(buyer.key, `quote-${f.id}-buyer`);
    assert.match(buyer.payload.text, /on your behalf/);
    assert.doesNotMatch(buyer.payload.text, /admin@example\.test|send the final quotation shortly/);
    assert.ok(buyer.payload.text.includes(`${baseUrl}/accounts?quote=${f.quote.QuoteID}`));
    assert.equal(buyer.payload.attachments.length, 1);
    assert.match(buyer.payload.attachments[0].filename, /QU-123.*\.pdf$/i);
    assert.deepEqual(Buffer.from(buyer.payload.attachments[0].content, 'base64'), pdf);
    assert.deepEqual(afterTimeout.buyer.email_payload, buyer.payload);
    await f.resume();
    assert.deepEqual(await f.jobs(), afterTimeout);
    await f.due();
    await f.worker();
    const accepted = await f.jobs();
    assert.equal(accepted.buyer.state, 'accepted');
    assert.equal(accepted.buyer.attempts, 2);
    await f.due();
    await f.worker();
    const delivered = await f.jobs();
    assert.equal(delivered.buyer.state, 'delivered');
    assert.equal(delivered.sales.state, 'delivered');
    await f.resume();
    await f.worker();
    assert.deepEqual(await f.jobs(), delivered);
    assert.deepEqual(f.writes, [{ path: '/Quotes', key: `portal-quote:${f.id}` }]);
    assert.deepEqual(f.reads, [{ quoteId: f.quote.QuoteID, contactId: user.xeroContactId, userId: user.id }]);
    assert.equal(f.sends.length, 3);
    assert.deepEqual(f.sends.filter(s => s.payload.to === buyerEmail), [buyer, buyer]);
    assert.equal(f.polls.length, 2);
  });

  await t.test('temporary PDF failure respects the Hub delay while Sales receives its notification', async () => {
    const f = await fixture({ source: 'quote_copy' });
    await f.worker({ pdfError: new QuotePdfError('Busy', { retryAfterSeconds: 1800 }) });
    const { buyer, sales } = await f.jobs();
    assert.equal(buyer.state, 'preparing');
    assert.equal(buyer.attempts, 0);
    assert.ok(buyer.last_error);
    assert.ok(buyer.next_attempt_at - buyer.updated_at >= 1_799_000);
    assert.equal(sales.state, 'accepted');
    const other = await fixture({ number: 'QU-124' });
    await other.worker();
    const deferred = await other.jobs();
    assert.equal(other.reads.length, 0);
    assert.equal(deferred.buyer.state, 'preparing');
    assert.ok(deferred.buyer.next_attempt_at - buyer.next_attempt_at >= -1000);
    assert.equal(deferred.sales.state, 'accepted');
    assert.equal(f.reads.length, 1);
    assert.deepEqual(f.sends.map(s => s.payload.to), [salesEmail]);
    await pool.query('UPDATE portal_quote_pdf_attempts SET retry_at=now() WHERE notification_id=$1', [buyer.id]);
    await f.due();
    await f.worker();
    assert.equal((await f.jobs()).buyer.state, 'accepted');
    assert.equal(f.reads.length, 2);
    assert.deepEqual(f.sends.map(s => s.payload.to), [salesEmail, buyerEmail]);
    assert.equal(f.sends[1].payload.attachments.length, 1);
    await other.due();
    await other.worker();
    assert.equal((await other.jobs()).buyer.state, 'accepted');
    assert.deepEqual(other.reads.map(r => r.quoteId), [other.quote.QuoteID]);
    assert.deepEqual(other.sends.map(s => s.payload.to), [salesEmail, buyerEmail]);
  });

  await t.test('buyer email changes after an uncertain send stop retries of the saved attachment', async () => {
    const f = await fixture();
    await f.worker({ timeout: true });
    assert.equal((await f.jobs()).buyer.state, 'pending');
    await pool.query("UPDATE portal_users SET email='other@example.test' WHERE id=1");
    await f.due();
    await f.worker();
    const { buyer } = await f.jobs();
    assert.equal(buyer.state, 'unconfirmed');
    assert.equal(buyer.attempts, 1);
    assert.equal(f.reads.length, 1);
    assert.equal(f.sends.length, 2);
  });

  await t.test('a sustained outage exhausts five PDF attempts without starting the email retry window', async () => {
    const f = await fixture();
    for (let n = 0; n < 5; n++) {
      await f.due();
      await f.worker({ pdfError: new QuotePdfError('Temporarily unavailable') });
    }
    await f.due();
    await f.worker();
    const { buyer, sales } = await f.jobs();
    assert.equal(f.reads.length, 5);
    assert.equal(buyer.state, 'failed');
    assert.equal(buyer.attempts, 0);
    assert.equal(buyer.first_attempt_at, null);
    assert.equal(sales.state, 'delivered');
    assert.deepEqual(f.sends.map(s => s.payload.to), [salesEmail]);
  });

  await t.test('the daily PDF budget defers only the buyer attachment until earlier attempts expire', async () => {
    const f = await fixture();
    // Seed the shared ledger with prior buyer jobs, each consuming its five attempts.
    await pool.query(`
      WITH prior AS (
        INSERT INTO portal_quote_requests(id,user_id,contact_id,source,request_payload,context)
        SELECT gen_random_uuid(),1,$1,'cart','{}','{}' FROM generate_series(1,40) RETURNING id
      ), jobs AS (
        INSERT INTO portal_quote_notifications(request_id,audience,email_payload,state)
        SELECT id,'buyer','{}','failed' FROM prior RETURNING id
      )
      INSERT INTO portal_quote_pdf_attempts(notification_id)
      SELECT id FROM jobs CROSS JOIN generate_series(1,5)`, [user.xeroContactId]);
    await f.worker();
    const { buyer, sales } = await f.jobs();
    assert.equal(f.reads.length, 0);
    assert.equal(buyer.state, 'preparing');
    assert.ok(buyer.next_attempt_at - buyer.updated_at > 23 * 3_600_000);
    assert.equal(sales.state, 'accepted');
    await pool.query("UPDATE portal_quote_pdf_attempts SET started_at=now()-interval '25 hours'");
    await f.due();
    await f.worker();
    assert.equal(f.reads.length, 1);
    assert.equal((await f.jobs()).buyer.state, 'accepted');
  });

  await t.test('permanent PDF failure is visible to Sales and never submits incomplete buyer mail', async () => {
    const f = await fixture();
    await f.worker({ pdfError: new QuotePdfError('Invalid PDF', { permanent: true }) });
    await f.due();
    await f.worker();
    const { buyer } = await f.jobs();
    assert.equal(buyer.state, 'failed');
    assert.ok(buyer.last_error);
    assert.equal(buyer.attempts, 0);
    assert.equal(f.reads.length, 1);
    assert.deepEqual(f.sends.map(s => s.payload.to), [salesEmail]);
  });

  for (const [label, settings] of [['draft', { status: 'DRAFT' }], ['legacy SENT', { legacy: true }]]) {
    await t.test(`${label} requests retain the original acknowledgement`, async () => {
      const f = await fixture(settings);
      assert.equal((await f.jobs()).buyer.state, 'pending');
      await f.worker();
      await f.due();
      await f.worker();
      assert.equal((await f.jobs()).buyer.state, 'delivered');
      assert.equal(f.reads.length, 0);
      assert.equal(f.sends.length, 2);
      const { payload } = f.sends.find(s => s.payload.to === buyerEmail);
      assert.match(payload.text, /send the final quotation shortly/);
      assert.doesNotMatch(payload.text, /accounts\?quote=/);
      assert.equal(payload.attachments, undefined);
    });
  }

  for (const [label, change] of [
    ['moved to another contact', 'organisation_id=2'],
    ['email changed', "email='other@example.test'"],
    ['inactive', 'is_active=false'],
    ['archived', 'archived_at=now()'],
  ]) {
    await t.test(`buyer ${label} after checkout blocks attachment retrieval and email`, async () => {
      const f = await fixture();
      await pool.query(`UPDATE portal_users SET ${change} WHERE id=1`);
      await f.worker();
      assert.equal(f.reads.length, 0);
      assert.deepEqual(f.sends.map(s => s.payload.to), [salesEmail]);
      const { buyer } = await f.jobs();
      assert.equal(buyer.state, 'failed');
      assert.ok(buyer.last_error);
    });
  }
});
