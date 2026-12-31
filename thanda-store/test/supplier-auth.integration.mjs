// Local disposable schema, fake Renogy and fake Resend only.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { recordRenogyAuthFailure, resolveRenogyAuthFailure, supplierAuthAlerts } from '../src/lib/supplier-auth-alerts.mjs';
import { runSupplierAuthNotifications } from '../src/lib/supplier-auth-notifications.mjs';

if (process.env.RUN_SUPPLIER_AUTH_DB_TESTS !== '1' || !process.env.DATABASE_URL) throw new Error('Set RUN_SUPPLIER_AUTH_DB_TESTS=1 with a local disposable DATABASE_URL.');
const url = new URL(process.env.DATABASE_URL);
if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Use a local disposable database.');
const schema = `supplier_auth_test_${crypto.randomBytes(5).toString('hex')}`;
const root = new pg.Pool({ connectionString: url.toString() });
url.searchParams.set('options', `-c search_path=${schema}`);
const pool = new pg.Pool({ connectionString: url.toString() });
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'renogy-auth-test-'));
const tokenFile = path.join(directory, 'token.json');
const email = 'test@example.test';
const password = ' SYNTHETIC_SECRET with spaces ';
const ticket = 'synthetic-prelogin-ticket';
const uuid = 'synthetic-account-uuid';
const freshToken = 'fresh-test-token';
const expiredToken = 'expired-test-token';
const expiredCachedToken = 'expired-cached-test-token';
const accountRoutes = {
  info: '/api/sc/portal/account/info',
  prelogin: '/api/sc/portal/account/h7q3v9x2d5k8n4p',
  list: '/api/sc/portal/account/c8n4p6w1y7r3f9z',
  session: '/api/sc/portal/account/b5t9j3l8s2v6q4x',
};
const renewalRequests = [accountRoutes.info, accountRoutes.prelogin, accountRoutes.list, accountRoutes.session, accountRoutes.info];
let mode = 'success';
const requests = [];
const identityTokens = [];
const server = http.createServer(async (request, response) => {
  requests.push(request.url);
  response.setHeader('Content-Type', 'application/json');
  const send = (body, status = 200) => {
    response.statusCode = status;
    response.end(JSON.stringify(body));
  };
  if (mode === 'rate_limit' || (mode === 'login_rate_limit' && request.url === accountRoutes.list)) {
    response.setHeader('Retry-After', '600');
    return send({}, 429);
  }
  if (mode === 'outage') return send({}, 503);
  if (mode === 'not_found') return send({}, 404);
  if (request.url === accountRoutes.info) {
    assert.equal(request.method, 'GET');
    identityTokens.push(request.headers.authorization);
    if (request.headers.authorization !== freshToken) return send({ code: 3000108 });
    if (mode === 'rejected_renewal') return send({ code: 401 }, 401);
    return send({ code: 200, data: mode === 'missing_id' ? {} : { id: 'test-contact' } });
  }
  assert.equal(request.method, 'POST');
  let text = '';
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  if (request.url === '/api/pp/report/item/export' && mode === 'reject_export') {
    assert.equal(request.headers.authorization, freshToken);
    return send({ code: 401 }, 401);
  }
  assert.equal(request.headers.authorization, undefined, 'A rejected token must not be forwarded to the login endpoints.');
  if (request.url === accountRoutes.prelogin) {
    assert.deepEqual(body, { email, password }, 'Passwords must retain meaningful spaces.');
    if (mode === 'login_server_error') return send({ msg: password }, 500);
    if (mode === 'invalid_login') return send({ code: 401, msg: password });
    if (mode !== 'missing_ticket') response.setHeader('X-Portal-Prelogin-Ticket', ticket);
    return send({ code: 200, data: { total: mode === 'ambiguous_prelogin' ? 2 : 1 } });
  }
  assert.equal(request.headers['x-portal-prelogin-ticket'], ticket);
  if (request.url === accountRoutes.list) {
    assert.deepEqual(body, { companyName: '', pageNum: 1, pageSize: 1, email });
    const rows = [{ data: { uuid } }];
    if (mode === 'ambiguous_accounts') rows.push({ data: { uuid: 'another-account' } });
    return send({ code: 200, data: { rows, total: rows.length } });
  }
  assert.equal(request.url, accountRoutes.session);
  assert.deepEqual(body, { uuid, email });
  return send({ code: 200, data: { token: freshToken } });
});
async function run({ credentials = false, authOnly = true } = {}) {
  const env = { ...process.env, DATABASE_URL: url.toString(), RENOGY_PRODUCT_SOURCE: 'export', RENOGY_BASE_URL: `http://127.0.0.1:${server.address().port}/api/sc/portal`,
    RENOGY_TOKEN_CACHE_FILE: tokenFile, RENOGY_BEARER_TOKEN: expiredToken, RENOGY_EMAIL: credentials ? email : '', RENOGY_PASSWORD: credentials ? password : '' };
  const child = spawn(process.execPath, ['scripts/sync-renogy-products.mjs', ...(authOnly ? ['--check-auth'] : [])], { env, stdio: ['ignore','pipe','pipe'] });
  let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  for (const secret of [password, ticket, freshToken, expiredToken, expiredCachedToken]) {
    assert.ok(!output.includes(secret), 'Credentials must not appear in logs.');
  }
  return { code, output };
}
async function failedCheck(expectedRequests) {
  const before = requests.length;
  const result = await run({ credentials: true });
  assert.equal(result.code, 1, result.output);
  assert.deepEqual(requests.slice(before), expectedRequests);
}
async function incident() { return (await pool.query("SELECT * FROM supplier_auth_incidents WHERE source_id='renogy'")).rows[0]; }
async function due() { await pool.query("UPDATE supplier_auth_emails SET next_attempt_at=NOW() WHERE state IN ('pending','accepted')"); }
const midnight = "(date_trunc('day', NOW() AT TIME ZONE 'Africa/Johannesburg') AT TIME ZONE 'Africa/Johannesburg')";
async function moveSendsToYesterday() {
  await pool.query(`UPDATE supplier_auth_emails SET first_attempt_at=${midnight}-interval '1 second',
    last_send_attempt_at=${midnight}-interval '1 second' WHERE first_attempt_at IS NOT NULL`);
}
const emails = [];
const delivered = async (endpoint, init) => {
  assert.ok(endpoint.startsWith('https://api.resend.com/emails'));
  if (init.method === 'POST') { emails.push({ key: init.headers['Idempotency-Key'], payload: JSON.parse(init.body) }); return Response.json({ id: crypto.randomUUID() }); }
  return Response.json({ last_event: 'delivered' });
};
const worker = (fetcher = delivered) => runSupplierAuthNotifications(pool, { fetcher, pause: async () => {} });
try {
  await root.query(`CREATE SCHEMA ${schema}`);
  await pool.query(`CREATE TABLE portal_users(id BIGINT PRIMARY KEY,email TEXT,role TEXT,is_active BOOLEAN DEFAULT true,archived_at TIMESTAMPTZ);
    INSERT INTO portal_users(id,email,role,is_active) VALUES (1,'admin1@example.test','admin',true),(2,'admin2@example.test','admin',true),
    (3,'inactive@example.test','admin',false),(4,'buyer@example.test','buyer',true);`);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const failed = await run({ authOnly: false });
  assert.equal(failed.code, 1, failed.output);
  assert.match(failed.output, /Renogy authentication failed/);
  assert.deepEqual(requests, [accountRoutes.info], 'A rejected session without credentials must stop before export.');
  const first = await incident();
  await Promise.all([recordRenogyAuthFailure(pool), recordRenogyAuthFailure(pool)]);
  assert.equal((await incident()).incident_id, first.incident_id);
  const sync = (await pool.query("SELECT last_error FROM data_sync_status WHERE source_id='renogy'")).rows[0];
  assert.match(sync.last_error, /authentication failed/);
  assert.equal((await pool.query("SELECT to_regclass('products') AS name")).rows[0].name, null, 'Failed authentication must not create or rewrite catalogue stock.');
  process.env.RESEND_API_KEY = 'synthetic-email-key';
  const simultaneous = await Promise.all([worker(), worker()]);
  assert.equal(simultaneous[0].calls + simultaneous[1].calls, 2, 'Overlapping workers share one send per administrator.');
  assert.deepEqual(emails.map(e => e.payload.to).sort(), ['admin1@example.test','admin2@example.test']);
  assert.equal((await worker()).calls, 0, 'Repeated worker runs do not repeat emails.');
  await due(); assert.equal((await worker()).calls, 2);
  assert.equal((await supplierAuthAlerts(pool))[0].email_accepted, 2);
  assert.equal((await worker()).calls, 0);
  const expiredCache = JSON.stringify({ token: expiredCachedToken });
  await fs.writeFile(tokenFile, expiredCache, { mode: 0o600 });
  const before = requests.length;
  const recovered = await run({ credentials: true });
  assert.equal(recovered.code, 0, recovered.output);
  assert.deepEqual(requests.slice(before), renewalRequests, 'A rejected cached token uses one renewal and verifies the new session.');
  assert.deepEqual(identityTokens, [expiredToken, expiredCachedToken, freshToken]);
  assert.ok((await incident()).resolved_at);
  assert.equal((await supplierAuthAlerts(pool)).length, 0);
  assert.equal((await fs.stat(tokenFile)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await fs.readFile(tokenFile, 'utf8')).token, freshToken);
  const renewed = requests.length;
  assert.equal((await run()).code, 0);
  assert.deepEqual(requests.slice(renewed), [accountRoutes.info], 'Fresh cached token wins over the expired environment token.');
  mode = 'outage'; await failedCheck([accountRoutes.info]);
  assert.equal((await supplierAuthAlerts(pool)).length, 0, 'An HTTP outage is not reported as an auth rejection.');
  mode = 'not_found'; await failedCheck([accountRoutes.info]);
  assert.equal((await supplierAuthAlerts(pool)).length, 0, 'A missing endpoint is not reported as an auth rejection.');
  mode = 'rate_limit';
  await failedCheck([accountRoutes.info]);
  const rateRequests = requests.length;
  assert.equal((await run({ credentials: true })).code, 75);
  assert.equal(requests.length, rateRequests, 'Renogy Retry-After survives job restarts and skips locally.');
  assert.equal((await supplierAuthAlerts(pool)).length, 0);
  await pool.query('UPDATE renogy_retry_state SET next_allowed_at=NULL');

  // Reproduce the live failure: account verification succeeds, but even the
  // renewed session cannot export. A five-minute retry must keep the incident.
  mode = 'reject_export';
  const exportPath = '/api/pp/report/item/export';
  let exportIncident;
  for (let i = 0; i < 2; i++) {
    const start = requests.length;
    assert.equal((await run({ credentials: true, authOnly: false })).code, 1);
    assert.deepEqual(requests.slice(start), [accountRoutes.info, exportPath, ...renewalRequests.slice(1), exportPath]);
    const current = await incident();
    assert.equal(current.resolved_at, null);
    exportIncident ??= current.incident_id;
    assert.equal(current.incident_id, exportIncident);
  }
  // Upgrade a pre-limit outbox with sends at the very start of the SAST day.
  await pool.query(`ALTER TABLE supplier_auth_emails DROP COLUMN last_send_attempt_at;
    UPDATE supplier_auth_emails SET first_attempt_at=${midnight};
    UPDATE portal_users SET email=upper(email) WHERE id=1;`);
  assert.equal((await worker()).calls, 0, 'Earlier sends today count across incidents and email casing changes.');
  assert.equal((await supplierAuthAlerts(pool))[0].email_pending, 2);
  await pool.query('UPDATE portal_users SET is_active=true WHERE id=3');
  assert.equal((await worker()).calls, 1, 'An administrator without an earlier alert can still receive one.');
  assert.equal(emails.at(-1).payload.to, 'inactive@example.test');
  await due();
  assert.equal((await worker()).calls, 1, 'Delivery polling is independent of the send limit.');
  assert.equal(emails.length, 3);
  await pool.query('UPDATE portal_users SET is_active=false WHERE id=3');
  await resolveRenogyAuthFailure(pool);
  assert.equal((await worker()).calls, 0);
  const cancelled = await pool.query("SELECT id FROM supplier_auth_emails WHERE incident_id=$1 AND state='cancelled' AND attempts=0", [exportIncident]);
  assert.equal(cancelled.rowCount, 2, 'Recovery cancels deferred emails without contacting Resend.');

  await fs.writeFile(tokenFile, expiredCache, { mode: 0o600 });
  mode = 'invalid_login';
  await failedCheck(renewalRequests.slice(0, 2));
  assert.notEqual((await incident()).incident_id, first.incident_id);
  assert.equal((await supplierAuthAlerts(pool)).length, 1);
  for (const [failureMode, requestCount] of [
    ['login_server_error', 2],
    ['missing_ticket', 2],
    ['ambiguous_prelogin', 2],
    ['ambiguous_accounts', 3],
    ['missing_id', 5],
    ['rejected_renewal', 5],
    ['login_rate_limit', 3],
  ]) {
    mode = failureMode;
    await failedCheck(renewalRequests.slice(0, requestCount));
    assert.equal(await fs.readFile(tokenFile, 'utf8'), expiredCache, `${mode} must preserve the cached token.`);
    assert.equal((await incident()).resolved_at, null, `${mode} must not clear an unresolved incident.`);
  }
  const requestsAfterLimit = requests.length;
  assert.equal((await run({ credentials: true })).code, 75);
  assert.equal(requests.length, requestsAfterLimit, 'A cooldown during renewal must skip further requests.');
  assert.equal((await worker()).calls, 0, 'Reopening again today cannot bypass the limit.');
  await moveSendsToYesterday();
  const limited = await worker(async () => Response.json({ name: 'rate_limit_exceeded' }, { status: 429, headers: { 'Retry-After': '120' } }));
  assert.equal(limited.calls, 1);
  assert.ok(new Date((await pool.query('SELECT next_allowed_at FROM portal_notification_state')).rows[0].next_allowed_at).getTime() > Date.now() + 110_000);
  assert.equal((await worker()).calls, 0, 'Shared provider cooldown prevents any further requests.');
  await pool.query("UPDATE portal_notification_state SET next_allowed_at=NULL; UPDATE portal_users SET is_active=false WHERE id=2");
  await due();
  let firstKey, firstBody;
  await worker(async (_endpoint, init) => { firstKey = init.headers['Idempotency-Key']; firstBody = init.body; throw new Error('Synthetic ambiguous timeout'); });
  await due();
  await worker(async (_endpoint, init) => { assert.equal(init.headers['Idempotency-Key'], firstKey); assert.equal(init.body, firstBody); return Response.json({ id: crypto.randomUUID() }); });
  await due(); await worker(async () => Response.json({ last_event: 'bounced' }));
  assert.equal((await supplierAuthAlerts(pool))[0].email_failed, 1, 'Delivery failure is visible with the incident.');
  await resolveRenogyAuthFailure(pool); await recordRenogyAuthFailure(pool);
  assert.equal((await worker()).calls, 0, 'A bounce does not trigger a new message today.');
  await moveSendsToYesterday();
  const timeout = async () => { throw new Error('Synthetic timeout'); };
  assert.equal((await worker(timeout)).calls, 1, 'An unresolved deferred alert becomes eligible after midnight.');
  await moveSendsToYesterday();
  await due();
  // Keep the simulated retry within 23 hours, even if the test runs late at night.
  const { rows: [clock] } = await pool.query(`SELECT ${midnight} + interval '1 hour' AS morning`);
  const retry = await runSupplierAuthNotifications(pool, { fetcher: timeout, pause: async () => {}, now: () => clock.morning.getTime() });
  assert.equal(retry.calls, 1);
  await resolveRenogyAuthFailure(pool); await recordRenogyAuthFailure(pool);
  assert.equal((await worker()).calls, 0, 'A prior-day job retried today may have succeeded despite a timeout.');
  await moveSendsToYesterday();
  assert.equal((await worker(timeout)).calls, 1);
  await pool.query("UPDATE supplier_auth_emails SET first_attempt_at=NOW()-interval '24 hours',next_attempt_at=NOW() WHERE state='pending'");
  assert.equal((await worker()).calls, 0, 'Do not retry outside provider idempotency retention.');
  await resolveRenogyAuthFailure(pool); await worker();
  assert.equal((await supplierAuthAlerts(pool)).length, 0);
  console.log('PASS: Renogy job renewal, export rejection, incident recovery, daily email limits, delivery checks, Retry-After, uncertain retries and expiry. No live provider calls.');
} finally {
  await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true });
  await pool.end(); await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await root.end();
}
