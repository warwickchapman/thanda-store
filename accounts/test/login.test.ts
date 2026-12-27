import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import type Provider from 'oidc-provider';
import { errors } from 'oidc-provider';
import { signIn, type Credentials } from '../login.ts';

const issuer = 'https://accounts.example.test';
const path = '/sign-in/fixture_1';
const formType = 'application/x-www-form-urlencoded;charset=UTF-8';
const resource = 'https://live.thanda.solar/mcp';
const scope = 'fieldops.diagnostics.read';

function fixture(prompt = 'login', mcpId?: string, params = { client_id: 'mcp', resource, scope }, accountId = 'account') {
  const requests: string[][] = [];
  const verifications: string[][] = [];
  const results: unknown[] = [];
  const grants: unknown[] = [];
  const provider = {
    issuer,
    Grant: class {
      constructor(properties: unknown) { grants.push(properties); }
      addOIDCScope(name: string) { grants.push(name); }
      addResourceScope(uri: string, name: string) { grants.push([uri, name]); }
      async save() { return 'fixture-grant'; }
    },
    async interactionDetails(req: IncomingMessage) {
      if (req.headers.cookie !== 'session=fixture') throw new errors.SessionNotFound('expired');
      return { uid: 'fixture_1', prompt: { name: prompt }, session: { accountId }, params };
    },
    async interactionFinished(_: IncomingMessage, res: ServerResponse, result: unknown, options: unknown) {
      results.push({ result, options });
      res.statusCode = 303;
      res.end();
    },
  } as unknown as Provider;
  const credentials: Credentials = {
    async request(email, password, uid) {
      requests.push([email, password, uid]);
      return password === ' padded ';
    },
    async verify(uid, code) {
      verifications.push([uid, code]);
      return code === '001234' && requests.length ? 'subject' : undefined;
    },
  };

  async function send(body?: string, changes: Partial<IncomingMessage> = {}) {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
      method: body === undefined ? 'GET' : 'POST', url: path,
      headers: { cookie: 'session=fixture', origin: issuer, 'content-type': formType },
    }, changes) as IncomingMessage;
    let html = '';
    const headers = new Map<string, string>();
    const res = {
      setHeader(name: string, value: string) { headers.set(name, value); },
      end(value = '') { html = value; },
    } as unknown as ServerResponse;
    await signIn(provider, req, res, credentials, mcpId);
    assert.equal(headers.get('Cache-Control'), 'no-store');
    return { html, status: res.statusCode };
  }
  return { send, results, requests, verifications, grants };
}

test('only a verified code completes sign-in and only the backend supplies the subject', async () => {
  const { send, results, requests, verifications } = fixture();
  const login = await send();
  assert.match(login.html, /autocomplete="current-password"/);
  assert.match(login.html, /https:\/\/store.thanda.solar\/forgot-password/);
  const challenge = await send('email=Test%40example.test&password=+padded+');
  assert.deepEqual(requests, [['test@example.test', ' padded ', 'fixture_1']]);
  assert.match(challenge.html, /autocomplete="one-time-code"/);
  assert.match(challenge.html, /href="\/sign-in\/fixture_1"/);
  assert.doesNotMatch(challenge.html, /padded|example.test|name="email"|name="password"/);
  assert.equal((await send('code=000000')).status, 400);
  assert.deepEqual(results, []);
  assert.equal((await send('code=001234')).status, 303);
  assert.deepEqual(verifications, [['fixture_1', '000000'], ['fixture_1', '001234']]);
  assert.deepEqual(results, [{
    result: { login: { accountId: 'subject', amr: ['pwd', 'otp'] } },
    options: { mergeWithLastSubmission: false },
  }]);
});

test('reject invalid origin, cookie, URL, body and methods before checking credentials', async () => {
  const { send, results, requests, verifications } = fixture();
  const form = 'email=test%40example.test&password=+padded+';
  const headers = { cookie: 'session=fixture', 'content-type': formType };
  assert.equal((await send(form, { headers })).status, 403);
  assert.equal((await send(form, { headers: { ...headers, origin: issuer + '.invalid' } })).status, 403);
  assert.equal((await send(form, { headers: { origin: issuer } })).status, 400);
  assert.equal((await send(form, { headers: { ...headers, origin: issuer, cookie: 'expired' } })).status, 400);
  assert.equal((await send(form, { headers: { ...headers, origin: issuer, 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await send(form, { url: '/sign-in/other' })).status, 400);
  assert.equal((await send(form, { url: path + '?x=1' })).status, 400);
  assert.equal((await send(form, { method: 'PUT' })).status, 405);
  assert.equal((await send(form + 'x'.repeat(8192))).status, 413);
  for (const body of [form + '&email=other', 'code=123456&code=123456', 'code=123456&subject=x', 'code=abc']) {
    assert.equal((await send(body)).status, 400);
  }
  assert.deepEqual([results, requests, verifications], [[], [], []]);
});

test('credential rejection neither echoes values nor submits a login', async () => {
  const { send, results } = fixture();
  const response = await send('email=test%40example.test&password=private');
  assert.equal(response.status, 400);
  assert.match(response.html, /role="alert"/);
  assert.doesNotMatch(response.html, /example.test|private|one-time-code/);
  assert.deepEqual(results, []);
});

test('an unexpected consent prompt is denied', async () => {
  const { send, results, requests } = fixture('consent');
  await send();
  assert.deepEqual(requests, []);
  assert.deepEqual(results, [{ result: { error: 'access_denied' }, options: { mergeWithLastSubmission: false } }]);
});

test('MCP consent requires explicit approval and grants only read-only Live diagnostics', async () => {
  const { send, results, grants } = fixture('consent', 'mcp', { client_id: 'mcp', resource, scope: 'openid ' + scope });
  const page = await send();
  assert.match(page.html, /read gateway diagnostics/);
  assert.match(page.html, /name="consent" value="yes"/);
  assert.match(page.html, /name="consent" value="no"/);
  assert.deepEqual([grants, results], [[], []]);
  assert.equal((await send('consent=yes')).status, 303);
  assert.deepEqual(grants, [{ accountId: 'account', clientId: 'mcp' }, 'openid', [resource, scope]]);
  assert.deepEqual(results, [{
    result: { consent: { grantId: 'fixture-grant' } }, options: { mergeWithLastSubmission: true },
  }]);
});

test('MCP consent fails closed on decline, extra input, missing session, wrong client, scope or resource', async () => {
  for (const [flow, body] of [
    [fixture('consent', 'mcp'), 'consent=no'],
    [fixture('consent', 'mcp'), 'consent=yes&accountId=other'],
    [fixture('consent', 'mcp', undefined, ''), 'consent=yes'],
    [fixture('consent', 'other'), 'consent=yes'],
    [fixture('consent', 'mcp', { client_id: 'mcp', resource, scope: scope + ' email' }), 'consent=yes'],
    [fixture('consent', 'mcp', { client_id: 'mcp', resource: issuer, scope }), 'consent=yes'],
  ] as const) {
    await flow.send(body);
    assert.deepEqual(flow.grants, []);
    assert.deepEqual(flow.results, [{ result: { error: 'access_denied' }, options: { mergeWithLastSubmission: false } }]);
  }
});
