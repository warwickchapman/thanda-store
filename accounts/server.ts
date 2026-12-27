import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { postgresAdapter } from './adapter.ts';
import { createProvider, type Settings } from './provider.ts';
import { credentials, mailer } from './credentials.ts';
import { signIn } from './login.ts';

const config: Settings & { mailKey: string; from: string; otpKey: string } =
  JSON.parse(readFileSync('/etc/thanda-accounts.json', 'utf8'));
if (!config.mailKey || !config.from || !config.otpKey || config.issuer !== 'https://accounts.thanda.solar') {
  throw new Error('Missing Accounts configuration');
}
const db = new Pool({
  host: '/var/run/postgresql', user: 'thanda_accounts', database: 'thanda_store',
  options: '-c search_path=accounts -c statement_timeout=4000', connectionTimeoutMillis: 3000,
});
db.on('error', () => console.warn('Accounts database connection lost'));
await db.query('SELECT subject FROM identities LIMIT 0');
const provider = createProvider({
  ...config, adapter: postgresAdapter(db),
  async lookup(sub) {
    const { rows } = await db.query('SELECT email FROM identities WHERE subject=$1 AND enabled', [sub]);
    return rows[0];
  },
});
provider.proxy = true;
provider.silent = true;
provider.on('server_error', () => console.warn('Accounts request failed'));
const handle = provider.callback();
const auth = credentials(db, config.otpKey, mailer(db, config.mailKey, config.from));

createServer(async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>Thanda Accounts</title>' +
        '<h1>Thanda Accounts</h1><p>Sign in from <a href="https://store.thanda.solar/">Store</a> or ' +
        '<a href="https://live.thanda.solar/">Live</a>.</p>');
    } else if (req.url?.startsWith('/sign-in/')) {
      await signIn(provider, req, res, auth, config.mcp.id);
    } else {
      await handle(req, res);
    }
  } catch {
    console.warn('Sign-in unavailable');
    if (!res.headersSent) res.writeHead(503, { 'Cache-Control': 'no-store' });
    res.end('Sign-in unavailable. Please try again.');
  }
}).listen(3091, '127.0.0.1');
