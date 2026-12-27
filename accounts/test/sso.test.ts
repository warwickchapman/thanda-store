import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { test } from 'node:test';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import * as oidc from 'openid-client';
import { CookieJar } from 'tough-cookie';
import { signIn, type Credentials } from '../login.ts';
import { createProvider } from '../provider.ts';

const storeCallback = 'https://store.thanda.solar/api/auth/callback';
const liveCallback = 'https://live.thanda.solar/auth/callback';
const resource = 'https://live.thanda.solar/mcp';
const diagnostics = 'fieldops.diagnostics.read';
const secret = () => randomBytes(32).toString('hex');

test('Store, Live and MCP share one sign-in with separate grants over HTTPS', async (t) => {
  const dir = mkdtempSync('/tmp/accounts-sso-');
  const roots = getCACertificates();
  t.after(() => {
    setDefaultCACertificates(roots);
    rmSync(dir, { recursive: true, force: true });
  });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', dir + '/key', '-out', dir + '/cert'], { stdio: 'ignore' });
  const cert = readFileSync(dir + '/cert');
  setDefaultCACertificates([cert]);
  const server = createServer({ key: readFileSync(dir + '/key'), cert });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server[Symbol.asyncDispose]());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const issuer = 'https://127.0.0.1:' + address.port;
  const sub = randomUUID(), email = 'owner@example.test';
  const storeSecret = secret(), liveSecret = secret();
  const mcp = { id: 'test-mcp', redirects: ['http://127.0.0.1:8765/callback/test'], introspectionSecret: secret() };
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const provider = createProvider({
    issuer, jwks: { keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'fixture', use: 'sig', alg: 'RS256' }] },
    cookieKey: secret(), storeSecret, liveSecret, mcp,
    lookup: async id => id === sub ? { email } : undefined,
  });
  const handle = provider.callback();
  const password = secret();
  let logins = 0, consents = 0, challenge: string | undefined;
  const credentials: Credentials = {
    async request(address, value, uid) {
      if (address !== email || value !== password) return false;
      challenge = uid;
      return true;
    },
    async verify(uid, code) {
      if (challenge !== uid || code !== '012345') return;
      challenge = undefined;
      logins++;
      return sub;
    },
  };
  let interactionError: unknown;
  server.on('request', async (req, res) => {
    if (!req.url?.startsWith('/sign-in/')) return handle(req, res);
    try {
      await signIn(provider, req, res, credentials, mcp.id);
    } catch (error) {
      interactionError = error;
      res.writeHead(500).end();
    }
  });

  // Stop at each registered callback. No request leaves the loopback issuer.
  const jar = new CookieJar(undefined, { prefixSecurity: 'strict' });
  async function visit(url: URL) {
    let form: URLSearchParams | undefined;
    for (let hop = 0; hop < 8; hop++) {
      assert.equal(url.origin, issuer);
      const response = await fetch(url, {
        method: form ? 'POST' : 'GET', body: form, redirect: 'manual',
        headers: { cookie: await jar.getCookieString(url.href), ...(form && { origin: issuer }) },
      });
      form = undefined;
      if (interactionError) throw interactionError;
      for (const header of response.headers.getSetCookie()) {
        const cookie = await jar.setCookie(header, url.href);
        assert.ok(cookie?.hostOnly && cookie.secure && cookie.httpOnly);
      }
      const html = await response.text();
      if (response.ok && url.pathname.startsWith('/sign-in/')) {
        if (html.includes('name="password"')) form = new URLSearchParams({ email, password });
        else if (html.includes('name="code"')) form = new URLSearchParams({ code: '012345' });
        else {
          assert.match(html, /name="consent" value="yes"/);
          consents++;
          form = new URLSearchParams({ consent: 'yes' });
        }
        continue;
      }
      const location = response.headers.get('location');
      if (!location) return { status: response.status, url };
      url = new URL(location, url);
      if (url.origin !== issuer) return { status: response.status, url };
    }
    throw new Error('Too many interaction redirects');
  }

  const discover = (id: string, key: string) =>
    oidc.discovery(new URL(issuer), id, key, oidc.ClientSecretBasic(key));
  async function grant(id: string, redirect: string, key?: string) {
    const api = id === mcp.id;
    const config = key ? await discover(id, key) : await oidc.discovery(new URL(issuer), id, {}, oidc.None());
    oidc.enableNonRepudiationChecks(config);
    const state = oidc.randomState(), nonce = oidc.randomNonce(), verifier = oidc.randomPKCECodeVerifier();
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirect, response_type: 'code', state, nonce,
      scope: api ? 'openid ' + diagnostics : 'openid profile email',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      ...(api && { resource }),
    });
    const callback = await visit(url);
    assert.equal(callback.url.origin + callback.url.pathname, redirect);
    assert.equal(callback.url.searchParams.get('error'), null);
    const tokens = await oidc.authorizationCodeGrant(config, callback.url, {
      expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier,
    }, api ? { resource } : undefined);
    const claims = tokens.claims();
    assert.equal(claims?.iss, issuer);
    assert.equal(claims?.sub, sub);
    assert.equal(claims?.aud, id);
    if (!api) assert.equal(claims?.email, email);
    return tokens.access_token;
  }

  const storeToken = await grant('thanda-store', storeCallback, storeSecret);
  assert.equal(logins, 1);
  assert.ok((await jar.getCookies(issuer)).length > 0);
  assert.equal(await jar.getCookieString(storeCallback), '');
  assert.equal(await jar.getCookieString(liveCallback), '');
  await grant('thanda-live', liveCallback, liveSecret);
  assert.equal(logins, 1);

  const access = await grant(mcp.id, mcp.redirects[0]);
  assert.equal(consents, 1);
  assert.equal(logins, 1);
  assert.ok(!access.includes('.'));
  const reader = await discover('thanda-introspection', mcp.introspectionSecret);
  assert.equal(reader.serverMetadata().introspection_endpoint, issuer + '/token/introspection');
  const info = await oidc.tokenIntrospection(reader, access, { token_type_hint: 'access_token' });
  assert.equal(info.active, true);
  assert.equal(info.iss, issuer);
  assert.equal(info.sub, sub);
  assert.equal(info.aud, resource);
  assert.equal(info.client_id, mcp.id);
  assert.ok(info.scope?.split(' ').includes(diagnostics));
  assert.equal(info.token_type?.toLowerCase(), 'bearer');
  assert.ok(info.exp && info.exp > Date.now() / 1000);
  assert.equal((await oidc.tokenIntrospection(reader, storeToken)).active, false);

  const client = await discover('thanda-live', liveSecret);
  const request = oidc.buildAuthorizationUrl(client, { redirect_uri: liveCallback, response_type: 'code', scope: 'openid' });
  const missingPKCE = await visit(request);
  assert.equal(missingPKCE.url.searchParams.get('error'), 'invalid_request');
  assert.equal(missingPKCE.url.searchParams.has('code'), false);
  request.searchParams.set('code_challenge', await oidc.calculatePKCECodeChallenge(oidc.randomPKCECodeVerifier()));
  request.searchParams.set('code_challenge_method', 'S256');
  request.searchParams.set('redirect_uri', storeCallback);
  const wrongCallback = await visit(request);
  assert.equal(wrongCallback.status, 400);
  assert.equal(wrongCallback.url.origin, issuer);
});
