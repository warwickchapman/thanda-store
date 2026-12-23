import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const app = new URL('../', import.meta.url);
const token = 'synthetic-hub-token';
const privateValue = 'synthetic-private-data';

test('Xero allowance monitor publishes a minimal local snapshot from its single Hub status read', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'store-allowance-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const alertFile = join(directory, 'CODEX_ALERTS.md');
  const snapshot = join(directory, 'xero-allowance.json');
  const requests = [];
  let response;
  const server = createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization]);
    res.writeHead(response.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response.body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const env = {
    CODEX_ALERT_FILE: alertFile,
    XERO_HUB_URL: `http://127.0.0.1:${server.address().port}`,
    XERO_HUB_TOKEN: token,
  };
  const options = { cwd: app, env, timeout: 10_000 };
  // Use the worker's real HTTP client but forbid any provider destination.
  const localOnly = `const request = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      if (new URL(url).origin !== process.env.XERO_HUB_URL) throw new Error('Unexpected external call');
      return request(url, { ...init, redirect: 'error' });
    };`;
  const preload = '--import=data:text/javascript,' + encodeURIComponent(localOnly);
  async function readSnapshot() {
    const script = `import { readAllowance } from './src/lib/xero/allowance-snapshot.mjs';
      console.log(JSON.stringify(await readAllowance()));`;
    const { stdout } = await execute(process.execPath, [preload, '--input-type=module', '-e', script], options);
    return JSON.parse(stdout);
  }
  async function monitor(budget, { status = 200, expectedCode = 0 } = {}) {
    response = { status, body: {
      budget, tenant_id: privateValue, streams: [{ last_error: privateValue }],
      by_source: [{ source: 'oauth', calls: 123 }, { source: 'sync:Items', calls: 10 }],
    } };
    const before = requests.length;
    const result = await execute(process.execPath, [preload, 'scripts/monitor-xero-allowance.mjs'], options)
      .catch(error => error);
    assert.equal(result.code ?? 0, expectedCode, result.stderr);
    assert.deepEqual(requests.slice(before), [['GET', '/v1/thanda-solar/status', `Bearer ${token}`]]);
    const alert = await readFile(alertFile, 'utf8');
    for (const secret of [token, privateValue]) {
      assert.ok(!(result.stdout + result.stderr + alert).includes(secret));
    }
    return alert;
  }

  await t.test('missing, malformed, incomplete and unreadable files return null without contacting the Hub', async () => {
    assert.equal(await readSnapshot(), null);
    for (const contents of ['{', '{}']) {
      await writeFile(snapshot, contents);
      assert.equal(await readSnapshot(), null);
    }
    await rm(snapshot);
    await mkdir(snapshot);
    assert.equal(await readSnapshot(), null);
    await rm(snapshot, { recursive: true });
    assert.equal(requests.length, 0);
  });

  await t.test('operational warning and critical thresholds stay at 300 and 150 remaining', async () => {
    for (const [remaining, level] of [[301, 'OK'], [300, 'WARNING'], [151, 'WARNING'], [150, 'CRITICAL'], [0, 'CRITICAL']]) {
      const observed = new Date().toISOString();
      const blocked = new Date(Date.now() + 60_000).toISOString();
      const alert = await monitor({
        day_remaining: remaining, minute_remaining: 0, blocked_until: blocked,
        limit_problem: 'minute', observed_at: observed, other_data: privateValue,
      });
      assert.ok(alert.includes(`Status: **${level}**`), alert);
      assert.ok(alert.includes(`Remaining today: ${remaining}`));
      assert.match(alert, /sync:Items: 10 observed calls/);
      const saved = JSON.parse(await readFile(snapshot, 'utf8'));
      assert.ok(Number.isFinite(Date.parse(saved.checked_at)));
      assert.deepEqual(saved, {
        day_limit_remaining: remaining, minute_limit_remaining: 0, next_allowed_at: blocked,
        rate_limit_problem: 'minute', source: 'Xero Hub', observed_at: observed, checked_at: saved.checked_at,
      });
      assert.equal((await stat(snapshot)).mode & 0o007, 0);
    }
    assert.equal((await readSnapshot()).day_limit_remaining, 0);
  });

  await t.test('Hub outage keeps the previous reading and check time while raising an operational warning', async () => {
    await monitor({ day_remaining: 75, observed_at: new Date().toISOString() });
    const before = await readFile(snapshot, 'utf8');
    const alert = await monitor(null, { status: 503, expectedCode: 1 });
    assert.match(alert, /Status: \*\*WARNING\*\*/);
    assert.equal(await readFile(snapshot, 'utf8'), before);
  });

  await t.test('missing Hub budget replaces an old reading with unknown values, never zero', async () => {
    await monitor(null);
    const saved = await readSnapshot();
    assert.equal(saved.observed_at, null);
    assert.equal(saved.day_limit_remaining, null);
    assert.equal(saved.minute_limit_remaining, null);
    assert.equal(saved.next_allowed_at, null);
  });

  await t.test('failed Admin snapshot publication cannot overwrite a critical operational alert', async () => {
    await rm(snapshot, { force: true });
    await mkdir(snapshot);
    const alert = await monitor({ day_remaining: 0, observed_at: new Date().toISOString() }, { expectedCode: 1 });
    assert.match(alert, /Status: \*\*CRITICAL\*\*/);
    assert.match(alert, /allowance is exhausted/);
  });
});
