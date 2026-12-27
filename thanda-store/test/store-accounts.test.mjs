// Real OpenID client, synthetic issuer responses and no network or live database.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as next from 'next/server.js';
import ts from 'typescript';
import * as accounts from '../src/lib/auth/accounts.ts';
import * as quoteLogin from '../src/lib/auth/quote-login.mjs';

const { ISSUER, STORE, LOGIN_COOKIE } = accounts;
const redirect = STORE + '/api/auth/callback';
const quote = '/accounts?quote=00000000-1234-4000-8000-123456789abc';
const subject = '12345678-aaaa-4555-bbbb-000000000000';
const secret = 'test-only-client-secret-0123456789';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const digest = (value, encoding = 'hex') => createHash('sha256').update(value).digest(encoding);

function idToken(overrides) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: ISSUER, aud: 'thanda-store', sub: subject, iat: now, exp: now + 600, ...overrides };
  const body = [{ alg: 'RS256', kid: 'fixture' }, payload].map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
  return body + '.' + sign('sha256', Buffer.from(body), privateKey).toString('base64url');
}

function route(name, pool, session = {}) {
  const source = readFileSync(new URL(`../src/app/api/auth/${name}/route.ts`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const deps = { 'next/server': next, '@/lib/db': { default: pool }, '@/lib/auth/accounts': accounts,
    '@/lib/auth/schema': { ensureAuthSchema: async () => {} }, '@/lib/auth/server': { SESSION_COOKIE: 'thanda_session', ...session },
    '@/lib/auth/quote-login.mjs': quoteLogin };
  const exports = {};
  vm.runInNewContext(compiled.outputText, { exports, URL, Response, require: key => deps[key] });
  return exports;
}

test('Store sign-in validates the response before opening a local session and preserves only the quote', async t => {
  const loginRows = new Map();
  let nonce, verifier, tokenOverride, signatureError, linked = true;
  const sessionWrites = [];
  const pool = {
    async query(sql, values) {
      if (sql.startsWith('INSERT INTO portal_oidc_logins')) {
        const [hash, state, savedNonce, savedVerifier, quote_path] = values;
        nonce = savedNonce;
        verifier = savedVerifier;
        loginRows.set(hash, { state, nonce, verifier, quote_path });
      } else if (sql.includes('RETURNING state')) {
        const [hash, state] = values;
        const row = loginRows.get(hash);
        if (row?.state !== state) return { rows: [] };
        loginRows.delete(hash);
        return { rows: [row] };
      } else assert.match(sql, /^DELETE FROM portal_oidc_logins/);
    },
    async connect() {
      return { release() {}, async query(sql, values) {
        if (sql.includes('FOR UPDATE OF u')) {
          assert.deepEqual(values, [subject]);
          return { rows: [{ id: '7' }] };
        }
        if (sql.includes('INSERT INTO portal_sessions')) {
          assert.deepEqual(values.slice(0, 2), [subject, '7']);
          if (linked) sessionWrites.push(values[2]);
          return { rowCount: linked ? 1 : 0 };
        }
        assert.match(sql, /^(BEGIN|COMMIT|ROLLBACK)/);
      } };
    },
  };
  process.env.ACCOUNTS_CLIENT_SECRET = secret;
  t.after(() => { delete process.env.ACCOUNTS_CLIENT_SECRET; });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).origin, ISSUER);
    switch (new URL(url).pathname) {
      case '/.well-known/openid-configuration':
        return Response.json({ issuer: ISSUER, authorization_endpoint: ISSUER + '/auth',
          token_endpoint: ISSUER + '/token', jwks_uri: ISSUER + '/jwks', authorization_response_iss_parameter_supported: true });
      case '/jwks':
        return Response.json({ keys: [{ ...publicKey.export({format: 'jwk'}), kid: 'fixture', alg: 'RS256' }] });
      case '/token': {
        const auth = new Headers(init.headers).get('authorization');
        assert.match(auth, /^Basic /);
        assert.equal(decodeURIComponent(Buffer.from(auth.slice(6), 'base64').toString()), 'thanda-store:' + secret);
        const form = new URLSearchParams(init.body);
        assert.equal(form.get('redirect_uri'), redirect);
        assert.equal(form.get('code_verifier'), verifier);
        const jwt = idToken({ nonce, ...tokenOverride });
        return Response.json({ access_token: 'synthetic', token_type: 'Bearer',
          id_token: signatureError ? jwt.split('.').slice(0, 2).join('.') + '.YWJj' : jwt });
      }
      default: assert.fail('Unexpected Accounts request');
    }
  });
  const login = route('login', pool);
  const callback = route('callback', pool);
  const post = (url, origin = STORE, cookie = '') => new next.NextRequest(STORE + url, { method: 'POST', headers: { origin, cookie } });
  const start = async (target = quote) => {
    const res = await login.POST(post('/api/auth/login?next=' + encodeURIComponent(target)));
    assert.equal(res.status, 303);
    const url = new URL(res.headers.get('location'));
    assert.equal(url.origin, ISSUER);
    assert.equal(url.searchParams.get('redirect_uri'), redirect);
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('scope'), 'openid');
    assert.equal(url.searchParams.get('nonce'), nonce);
    assert.equal(url.searchParams.get('code_challenge'), digest(verifier, 'base64url'));
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(!url.toString().includes(target));
    const params = new URLSearchParams({ code: 'synthetic', state: url.searchParams.get('state'), iss: ISSUER });
    const cookie = res.cookies.get(LOGIN_COOKIE);
    assert.ok(cookie.secure && cookie.httpOnly && !cookie.domain && cookie.path === '/');
    return (browser = cookie.value, override = {}) => callback.GET(new next.NextRequest(
      'http://localhost:3000/api/auth/callback?' + new URLSearchParams({ ...Object.fromEntries(params), ...override }),
      { headers: { cookie: LOGIN_COOKIE + '=' + browser } }));
  };
  assert.equal((await login.POST(post('/api/auth/login', ISSUER))).status, 403);
  const finish = await start();
  for (const failed of [await finish('0'.repeat(64)), await finish(undefined, { state: 'wrong' })]) {
    assert.equal(failed.headers.get('location'), STORE + '/login?error=failed');
  }
  const ok = await finish();
  assert.equal(ok.headers.get('location'), STORE + quote);
  assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
  const session = ok.cookies.get('thanda_session');
  assert.ok(session.secure && session.httpOnly && session.sameSite === 'lax' && !session.domain);
  assert.deepEqual(sessionWrites, [digest(session.value)]);
  assert.equal((await finish()).cookies.get('thanda_session'), undefined);
  for (tokenOverride of [{ nonce: 'wrong' }, { iss: STORE }, { aud: 'thanda-live' }, { exp: 1 }, { sub: 'x' }]) {
    assert.equal((await (await start())()).cookies.get('thanda_session'), undefined);
  }
  tokenOverride = {};
  signatureError = true;
  assert.equal((await (await start())()).cookies.get('thanda_session'), undefined);
  signatureError = false;
  linked = false; // The subject was rotated while acquiring the Store user lock.
  assert.equal((await (await start('//outside.test'))()).headers.get('location'), STORE + '/login?error=access');
  assert.equal(sessionWrites.length, 1);
  linked = true;
  assert.equal((await (await start('//outside.test'))()).headers.get('location'), STORE + '/');

  const removed = [];
  const logout = route('logout', pool, { destroySession: async value => removed.push(value) });
  assert.equal((await logout.POST(post('/api/auth/logout', ISSUER))).status, 403);
  const end = await logout.POST(post('/api/auth/logout', STORE, 'thanda_session=fixture'));
  assert.deepEqual(removed, ['fixture']);
  assert.equal(end.status, 303);
  assert.equal(end.headers.get('location'), ISSUER + '/session/end');
  assert.equal(end.cookies.get('thanda_session').maxAge, 0);
});
