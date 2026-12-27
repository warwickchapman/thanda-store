import Provider, { errors, type Configuration, type JWKS } from 'oidc-provider';

const resource = 'https://live.thanda.solar/mcp';
const diagnostics = 'fieldops.diagnostics.read';
const introspector = 'thanda-introspection';

export interface Settings {
  issuer: string;
  jwks: JWKS;
  cookieKey: string;
  storeSecret: string;
  liveSecret: string;
  mcp: { id: string; redirects: string[]; introspectionSecret: string };
}

export function createProvider(options: Settings & {
  lookup: (sub: string) => Promise<{email: string} | undefined>;
  adapter?: Configuration['adapter'];
}) {
  const { issuer, jwks, cookieKey, storeSecret, liveSecret, mcp, adapter, lookup } = options;
  const origin = new URL(issuer);
  const keys = [cookieKey, storeSecret, liveSecret, mcp.introspectionSecret];
  if (origin.protocol !== 'https:' || origin.origin !== issuer || !jwks.keys.length ||
      keys.some(k => !k || k.length < 32) || new Set(keys).size !== keys.length ||
      (!adapter && origin.hostname !== '127.0.0.1')) throw new Error('Invalid Accounts configuration');
  if (!mcp.redirects.length || mcp.redirects.some(uri => {
    const u = new URL(uri);
    return u.hash || u.username || u.password || uri.includes('*') ||
      !(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1'));
  })) throw new Error('Invalid diagnostic callback');
  const web = (client_id: string, client_secret: string, callback: string) => ({
    client_id, client_secret, redirect_uris: [callback], token_endpoint_auth_method: 'client_secret_basic' as const,
  });
  const cookies = { httpOnly: true, secure: true, sameSite: 'lax' as const };
  return new Provider(issuer, {
    adapter, jwks,
    clients: [
      web('thanda-store', storeSecret, 'https://store.thanda.solar/api/auth/callback'),
      web('thanda-live', liveSecret, 'https://live.thanda.solar/auth/callback'),
      {
        client_id: mcp.id, redirect_uris: mcp.redirects,
        application_type: 'native',
        token_endpoint_auth_method: 'none',
      },
      { client_id: introspector, client_secret: mcp.introspectionSecret,
        redirect_uris: [], grant_types: [], response_types: [], token_endpoint_auth_method: 'client_secret_basic' },
    ],
    responseTypes: ['code'],
    clientAuthMethods: ['client_secret_basic', 'none'],
    pkce: { required: () => true },
    claims: { openid: ['sub'], email: ['email'], profile: ['name'] },
    cookies: { keys: [cookieKey], short: cookies, long: cookies,
      names: { session: '__Host-thanda', interaction: '__Secure-thanda-login', resume: '__Secure-thanda-resume' } },
    ttl: { Interaction: 600, Grant: 86400, Session: 86400, AccessToken: 3600, IdToken: 600, AuthorizationCode: 90 },
    interactions: { url: (_ctx, interaction) => '/sign-in/' + interaction.uid },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      introspection: {
        enabled: true,
        allowedPolicy: async (_ctx, client, token) => client.clientId === introspector &&
          token.clientId === mcp.id && token.kind === 'AccessToken' &&
          !!token.accountId && !!(await lookup(token.accountId)),
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: (_ctx, client) => client.clientId === mcp.id ? resource : undefined,
        getResourceServerInfo(_ctx, indicator, client) {
          if (client.clientId !== mcp.id || indicator !== resource) throw new errors.InvalidTarget();
          return { scope: diagnostics, audience: resource, accessTokenFormat: 'opaque', accessTokenTTL: 3600 };
        },
      },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource(ctx, form) {
          ctx.body = '<!doctype html><meta name="viewport" content="width=device-width"><title>Thanda Accounts</title>' +
            form + '<button form="op.logoutForm" name="logout" value="yes">Sign out of Thanda Accounts</button>';
        },
        postLogoutSuccessSource(ctx) {
          ctx.body = '<!doctype html><meta name="viewport" content="width=device-width"><title>Thanda Accounts</title>' +
            '<p>Signed out of Thanda Accounts.</p><a href="https://store.thanda.solar/">Store</a> &middot; <a href="https://live.thanda.solar/">Live</a>';
        },
      },
    },
    renderError(ctx) {
      ctx.type = 'html';
      ctx.body = '<!doctype html><meta name="viewport" content="width=device-width"><title>Thanda Accounts</title>' +
        '<p>We could not complete sign-in. Return to your app and try again.</p>';
    },
    async findAccount(_ctx, sub) {
      const user = await lookup(sub);
      if (!user) return undefined;
      return { accountId: sub, async claims() { return { sub, email: user.email, name: user.email.split('@')[0] }; } };
    },
    // Only the two registered Thanda sites can skip consent. The native
    // diagnostics client still needs a deliberate approval in the browser.
    async loadExistingGrant(ctx) {
      const { client, session, provider, result } = ctx.oidc;
      if (!client || !session?.accountId) return;
      const id = result?.consent?.grantId || session.grantIdFor(client.clientId);
      if (id) {
        const existing = await provider.Grant.find(id);
        if (existing) return existing;
      }
      if (client.clientId !== 'thanda-store' && client.clientId !== 'thanda-live') return;
      const grant = new provider.Grant({ clientId: client.clientId, accountId: session.accountId });
      grant.addOIDCScope('openid profile email');
      await grant.save();
      return grant;
    },
  });
}
