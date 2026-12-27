import { createHash, randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import type { Pool } from 'pg';
import { quoteReturnPath } from './quote-login.mjs';

export const STORE = 'https://store.thanda.solar';
export const ISSUER = 'https://accounts.thanda.solar';
const CALLBACK = STORE + '/api/auth/callback';
export const LOGIN_COOKIE = '__Host-thanda_store_login';
export const COOKIE = { secure: true, httpOnly: true, sameSite: 'lax', path: '/' } as const;
export const REDIRECT = {
  status: 303,
  headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
};

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const randomToken = () => randomBytes(32).toString('hex');

// One token exchange per sign-in. Cache discovery and the client's signing
// keys between requests. No calls from renders, polling or session checks.
let cached: Promise<oidc.Configuration> | undefined;
async function discover() {
  const secret = process.env.ACCOUNTS_CLIENT_SECRET;
  if (!secret) throw new Error('Store sign-in is not configured');
  const config = await oidc.discovery(new URL(ISSUER), 'thanda-store',
    { id_token_signed_response_alg: 'RS256' }, oidc.ClientSecretBasic(secret),
    { timeout: 5, execute: [oidc.enableNonRepudiationChecks] });
  const metadata = config.serverMetadata();
  if (metadata.issuer !== ISSUER || [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]
    .some(endpoint => !endpoint || new URL(endpoint).origin !== ISSUER)) {
    throw new Error('Unexpected Accounts issuer or endpoint');
  }
  return config;
}

function accounts() {
  return cached ??= discover().catch(error => { cached = undefined; throw error; });
}

export async function startLogin(pool: Pool, next: string | null) {
  const config = await accounts();
  const browser = randomToken();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: CALLBACK, scope: 'openid', state, nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
  });
  await pool.query('DELETE FROM portal_oidc_logins WHERE expires_at <= now()');
  await pool.query(`INSERT INTO portal_oidc_logins (browser_hash, state, nonce, verifier, quote_path, expires_at)
    VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes')`, [hash(browser), state, nonce, verifier, quoteReturnPath(next)]);
  return { browser, url };
}

export async function consumeLogin(pool: Pool, browser: string | undefined, params: URLSearchParams) {
  const state = params.get('state');
  if (!browser || !/^[0-9a-f]{64}$/.test(browser) || !state || params.getAll('state').length !== 1) return;
  const { rows } = await pool.query<{ state: string; nonce: string; verifier: string; quote_path: string | null }>(
    `DELETE FROM portal_oidc_logins WHERE browser_hash=$1 AND state=$2 AND expires_at>now()
     RETURNING state,nonce,verifier,quote_path`, [hash(browser), state]);
  return rows[0];
}

export async function finishLogin(pool: Pool, params: URLSearchParams, flow: {
  state: string; nonce: string; verifier: string;
}) {
  // The reverse proxy's internal URL must never influence the redirect URI.
  const callback = new URL(CALLBACK);
  callback.search = params.toString();
  const tokens = await oidc.authorizationCodeGrant(await accounts(), callback, {
    expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true,
  });
  const subject = tokens.claims()?.sub;
  if (!subject || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(subject)) {
    throw new Error('Invalid Accounts subject');
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Store edits lock the user and rotate the Accounts subject in a trigger.
    // A wait on that lock may leave the first statement's identity snapshot stale.
    const { rows } = await db.query<{ id: string }>(`
      SELECT u.id FROM portal_users u JOIN accounts.identities i ON i.store_user_id=u.id
      WHERE i.subject=$1 AND i.enabled FOR UPDATE OF u`, [subject]);
    if (rows.length !== 1) {
      await db.query('ROLLBACK');
      return null;
    }
    const token = randomToken();
    const result = await db.query(`
      INSERT INTO portal_sessions(user_id, session_hash, expires_at)
      SELECT u.id, $3, now()+interval '14 days'
      FROM accounts.identities i
      JOIN portal_users u ON u.id=i.store_user_id
      JOIN organisations o ON o.id=u.organisation_id
      WHERE i.subject=$1 AND i.enabled AND u.id=$2 AND u.is_active AND u.archived_at IS NULL
        AND (u.role='admin' OR NULLIF(btrim(o.xero_contact_id),'') IS NOT NULL)
      FOR UPDATE OF o`, [subject, rows[0].id, hash(token)]);
    await db.query(result.rowCount === 1 ? 'COMMIT' : 'ROLLBACK');
    return result.rowCount === 1 ? token : null;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
