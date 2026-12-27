import type { IncomingMessage, ServerResponse } from 'node:http';
import type Provider from 'oidc-provider';
import { errors } from 'oidc-provider';

export type Credentials = {
  request(email: string, password: string, uid: string): Promise<boolean>;
  verify(uid: string, code: string): Promise<string | undefined>;
};

const maxBytes = 8192;
const resource = 'https://live.thanda.solar/mcp';
const diagnostics = 'fieldops.diagnostics.read';

function page(res: ServerResponse, title: string, content: string, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Thanda Accounts</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:1rem;min-height:100dvh;display:grid;place-items:center;background:#f5f6f7;color:#192229;font:1rem/1.45 system-ui,sans-serif}
main{width:min(100%,24rem);padding:clamp(1.25rem,6vw,2rem);border:1px solid #dfe3e6;border-radius:1rem;background:white;box-shadow:0 4px 24px #172a3609}
strong{color:#006257;font-size:.95rem}
h1{font-size:1.6rem;letter-spacing:-.03em;margin:.35rem 0 1rem}
p{color:#46535b}
[role=alert]{color:#9b221b}
label{display:block;font-size:.92rem;font-weight:600;margin:1rem 0 .35rem}
input,button{font:inherit;width:100%;padding:.72rem;border:1px solid #93a0a7;border-radius:.45rem}
input[name=code]{font-size:1.25rem;letter-spacing:.25em}
button{margin-top:1.35rem;background:#005f55;color:white;font-weight:600;border:0;cursor:pointer}
button:hover{background:#004940}
button[value=no]{background:white;color:#005f55;border:1px solid #93a0a7;margin-top:.6rem}
a{color:#005f55;display:block;text-align:center;font-size:.92rem;margin-top:.5rem;padding:.7rem 0}
:focus-visible{outline:3px solid #007cce;outline-offset:2px}
</style></head>
<body><main><strong>Thanda Accounts</strong><h1>${title}</h1>${content}</main></body></html>`);
}

function passwordForm(res: ServerResponse, failed = false) {
  page(res, 'Sign in', `
    ${failed ? '<p role="alert">We couldn’t send a code. Check your email and password or try again later.</p>' : ''}
    <form method="post">
      <label for="email">Email</label>
      <input id="email" type="email" name="email" autocomplete="username" required>
      <label for="password">Password</label>
      <input id="password" type="password" name="password" autocomplete="current-password" required>
      <button>Send sign-in code</button>
    </form>
    <a href="https://store.thanda.solar/forgot-password">Forgot password?</a>`, failed ? 400 : 200);
}

function codeForm(res: ServerResponse, uid: string, failed = false) {
  page(res, 'Check your email', `
    ${failed ? '<p role="alert">That code is incorrect or expired. Try again or start over.</p>' :
      '<p>Enter the six-digit code we sent to your email address.</p>'}
    <form method="post">
      <label for="code">Sign-in code</label>
      <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code"
             maxlength="6" pattern="[0-9]{6}" required autofocus>
      <button>Sign in</button>
    </form>
    <a href="/sign-in/${uid}">Change email or start over</a>`, failed ? 400 : 200);
}

function consentForm(res: ServerResponse) {
  page(res, 'Allow access to Live diagnostics?', `
    <p>The connected MCP client can read gateway diagnostics for your Thanda Live account.</p>
    <p>This access is read-only. The client cannot change settings or operate equipment.</p>
    <form method="post">
      <button name="consent" value="yes">Allow read-only access</button>
      <button name="consent" value="no">Decline</button>
    </form>`);
}

async function readForm(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      return;
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function signIn(
  provider: Provider, req: IncomingMessage, res: ServerResponse, credentials: Credentials,
  mcpId?: string,
) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  const stop = (status: number) => page(res, 'Start sign-in again',
    '<p>Return to the app where you started and sign in again.</p>', status);
  const issuer = new URL(provider.issuer);
  if (issuer.protocol !== 'https:') return stop(503);
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return stop(405);
  }
  if (req.method === 'POST' && req.headers.origin !== issuer.origin) return stop(403);
  if (!req.headers.cookie || !/^\/sign-in\/[A-Za-z0-9_-]+$/.test(req.url ?? '')) return stop(400);

  try {
    // The provider checks the interaction cookie and any existing session.
    const { uid, prompt, result, params, session } = await provider.interactionDetails(req, res);
    if (req.url !== `/sign-in/${uid}` || result) return stop(400);
    let form: URLSearchParams | undefined;
    if (req.method === 'POST') {
      const type = req.headers['content-type'] ?? '';
      if (!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(type)) return stop(415);
      if (Number(req.headers['content-length']) > maxBytes) return stop(413);
      form = await readForm(req);
      if (!form) return stop(413);
    }

    const deny = () => provider.interactionFinished(req, res, { error: 'access_denied' },
      { mergeWithLastSubmission: false });
    if (prompt.name !== 'login') {
      if (prompt.name !== 'consent' || !mcpId || params.client_id !== mcpId || !session?.accountId ||
          params.resource !== resource || params.claims || params.authorization_details) return await deny();
      const scopes = typeof params.scope === 'string' ? params.scope.split(' ') : [];
      if (!scopes.includes(diagnostics) || scopes.some(s => s !== 'openid' && s !== diagnostics)) return await deny();
      if (!form) return consentForm(res);
      if (form.size !== 1 || form.get('consent') !== 'yes') return await deny();
      const grant = new provider.Grant({ accountId: session.accountId, clientId: mcpId });
      grant.addOIDCScope('openid');
      grant.addResourceScope(resource, diagnostics);
      await provider.interactionFinished(req, res, { consent: { grantId: await grant.save() } },
        { mergeWithLastSubmission: true });
      return;
    }

    if (!form) return passwordForm(res);
    const email = form.get('email')?.trim().toLowerCase();
    const password = form.get('password');
    if (form.size === 2 && email && password) {
      if (!await credentials.request(email, password, uid)) return passwordForm(res, true);
      return codeForm(res, uid);
    }

    const code = form.get('code');
    if (form.size !== 1 || code === null) return stop(400);
    if (!/^[0-9]{6}$/.test(code)) return codeForm(res, uid, true);
    const accountId = await credentials.verify(uid, code);
    if (!accountId) return codeForm(res, uid, true);
    await provider.interactionFinished(req, res, { login: { accountId, amr: ['pwd', 'otp'] } },
      { mergeWithLastSubmission: false });
  } catch (error) {
    if (error instanceof errors.SessionNotFound) return stop(400);
    throw error;
  }
}
