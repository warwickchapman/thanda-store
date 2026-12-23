import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as allowance from '../src/lib/xero/allowance.mjs';

const now = Date.parse('2026-12-22T07:40:00Z');
const stamp = ms => new Date(ms).toISOString();
const observe = (day_remaining, at = now, checked = now) =>
  allowance.allowanceObservation({ day_remaining, observed_at: stamp(at) }, stamp(checked));

test('use the reported shared daily allowance at the exact thresholds, independent of Hub traffic', () => {
  for (const [remaining, percent, level] of [
    [1000, 0, 'normal'], [929, 7.1, 'normal'], [300, 70, 'normal'], [251, 74.9, 'normal'],
    [250, 75, 'warning'], [150, 85, 'warning'], [101, 89.9, 'warning'],
    [100, 90, 'critical'], [1, 99.9, 'critical'], [0, 100, 'exhausted'],
  ]) {
    const reading = { ...observe(remaining), callsObserved: 99999 };
    assert.deepEqual(allowance.dailyUsage(reading, now), { used: 1000 - remaining, remaining, level, percent });
  }
});

test('unknown, malformed and old readings never produce a current percentage', () => {
  for (const value of [null, undefined, true, '', '0', 1001, -1, 1.5, NaN, Infinity]) {
    assert.deepEqual(allowance.dailyUsage(observe(value), now), { level: 'unknown' });
  }
  for (const value of [null, {}, observe(0, now + 1000), observe(0, now, now + 120000)]) {
    assert.deepEqual(allowance.dailyUsage(value, now), { level: 'unknown' });
  }
  assert.equal(allowance.dailyUsage(observe(0, now - 7200001), now).level, 'stale');
  assert.equal(allowance.dailyUsage(observe(0, now - 900001, now - 900001), now).level, 'stale');
  const midnight = Date.parse('2026-12-22T00:00:00Z');
  assert.equal(allowance.dailyUsage(observe(0, midnight - 1, midnight), midnight).level, 'stale');
  assert.equal(allowance.dailyUsage(observe(1000, midnight, midnight), midnight).level, 'normal');
});

function load(file, dependencies) {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, Response, require: name => {
    if (name === 'react/jsx-runtime') return jsx;
    assert.ok(Object.hasOwn(dependencies, name), 'Unexpected import ' + name);
    return dependencies[name];
  } });
  return exports;
}

test('admin alert response uses only local data, and excludes buyers, impersonation and signed-out requests', async () => {
  let user;
  let reads = 0;
  const { GET } = load('app/api/admin/supplier-auth-alerts/route.ts', {
    '@/lib/auth/server': { currentUser: async () => user },
    '@/lib/db': { default: {} },
    '@/lib/supplier-auth-alerts.mjs': { supplierAuthAlerts: async () => [{ source_id: 'renogy' }] },
    '@/lib/xero/allowance-snapshot.mjs': { readAllowance: async () => { reads++; return observe(100); } },
  });
  for (user of [null, { role: 'buyer' }, { role: 'admin', impersonatedBy: { id: 1 } }]) {
    assert.equal((await GET()).status, 403);
  }
  assert.equal(reads, 0);
  user = { role: 'admin' };
  const result = await GET();
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await result.json(), { alerts: [{ source_id: 'renogy' }], xeroUsage: observe(100) });
  assert.equal(reads, 1);
});

test('admin meter and banner label severity, show new readings, and never claim a minute pause is daily exhaustion', () => {
  let snapshot = null;
  const { XeroUsageBanner, XeroUsageMeter } = load('components/admin/xero-usage.tsx', {
    'next/link': { default: 'a' },
    react: { createContext: () => ({}), useContext: () => snapshot },
    '@/lib/xero/allowance.mjs': { ...allowance, dailyUsage: reading => allowance.dailyUsage(reading, now) },
  });
  const banner = observation => renderToStaticMarkup(XeroUsageBanner({ observation }));
  const meter = latest => renderToStaticMarkup(XeroUsageMeter({ latest }));
  assert.equal(banner(observe(251)), '');
  assert.equal(banner(null), '');
  assert.match(banner(observe(250)), /Warning.*75% used today.*250 calls left.*admin\/settings/);
  assert.match(banner(observe(100)), /Critical.*90% used today/);
  assert.match(banner(observe(0)), /Daily limit reached.*100%/);
  assert.match(meter(null), /unavailable/);
  assert.doesNotMatch(meter(null), /role="meter"/);
  assert.match(meter(observe(10, now - 7200001)), /out of date/);
  const paused = meter({ ...observe(880), next_allowed_at: stamp(now + 60_000) });
  assert.match(paused, /pause until/);
  assert.doesNotMatch(paused, /Daily limit reached/);
  snapshot = observe(100);
  assert.match(meter(observe(600, now - 1000, now - 1000)), /Critical.*90% used/);
  snapshot = observe(100, now - 1000, now - 1000);
  assert.match(meter(observe(600)), /40% used/);
  snapshot = undefined;
  assert.equal(meter(observe(100)), '');
});
