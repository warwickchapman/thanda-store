import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { planningHealthSignature } from '../src/lib/planning-health-notice.mjs';

const compiled = ts.transpileModule(fs.readFileSync(new URL('../src/app/admin/replenishment/page.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : !node || typeof node !== 'object' ? [] : [node, ...nodes(node.props?.children)];
const text = node => Array.isArray(node) ? node.map(text).join('') : node == null || typeof node === 'boolean' ? '' : typeof node === 'object' ? text(node.props?.children) : String(node);

async function renderReport(report) {
  const state = [], effects = [], calls = [];
  let cursor = 0, mounted = false;
  const modules = {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useRef(initial) { const index = cursor++; return state[index] ||= { current: initial }; },
      useMemo(callback) { return callback(); },
      useEffect(callback) { if (!mounted) effects.push(callback); },
    },
    'react/jsx-runtime': jsx,
    'next/link': { __esModule: true, default: props => jsx.jsx('a', props) },
    'lucide-react': Object.fromEntries(['AlertTriangle', 'ChevronDown', 'ChevronUp', 'Copy', 'FileUp', 'RefreshCw', 'Trash2'].map(name => [name, props => jsx.jsx('svg', props)])),
    '@/components/admin/admin-menu': { AdminMenu: () => null },
    '@/lib/planning-health-notice.mjs': { planningHealthSignature },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, require: name => { assert.ok(name in modules, `Unexpected import ${name}`); return modules[name]; },
    window: { setTimeout: callback => { callback(); return 1; }, clearTimeout() {}, addEventListener() {}, removeEventListener() {} },
    fetch: async (url, options) => {
      calls.push({ url, method: options?.method || 'GET' });
      assert.equal(url, '/api/admin/replenishment');
      return Response.json(report);
    }, Date, Intl,
  });
  cursor = 0; exports.default(); mounted = true;
  for (const effect of effects) effect();
  for (let pass = 0; pass < 4; pass++) await new Promise(resolve => setImmediate(resolve));
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props?.children) } };
  }
  cursor = 0;
  return { tree: expand(exports.default()), calls };
}

const item = (sku, cart120VSkus = []) => ({
  sku, name: 'Victron converter', sales30: 1, sales90: 2, dailyDemand: 0.1,
  localStock: 0, knownLocalStock: 0, localStockObservedAt: null, inbound: 0, backorder: 0,
  provisional: 1, cart120VSkus, reserved: 0, acceptedQuoteLines: [], supplierStock: 1,
  unitPrice: 100, priceBreakQty: null, priceBreakPrice: null, minimumStock: 0, predecessorSkus: [], note: null,
  daysCover: 10, reorderPoint: 1, targetStock: 2, suggestedOrder: 1, status: 'top_up', confidence: 'current',
  reviewReasons: [], itemReviewReasons: [], lastSoldAt: null,
});
const reportFor = (items, unmatchedLines = []) => ({
  items, dataHealth: { checkedAt: '2026-11-30T08:00:00Z', sources: [], sourceIssues: [], warnings: [], provisionalCount: 0, unavailableCount: 0 },
  provisionalCart: { lineCount: items.length + unmatchedLines.length, uploadedAt: null, unmatchedLines },
  acceptedQuotes: { lastSuccessfulSyncAt: null, lastError: null, stats: {}, unmatchedLines: [] },
  agedUnreceivedShipments: [], policy: { leadTimeDays: 5, safetyStockDays: 2, targetCoverDays: 14 },
});

test('cart assessment highlights the matched row and labels the actual 120V basket SKU with an accessible monochrome flag', async () => {
  const old = 'PMP482305010', current = 'PMP482305012';
  const view = await renderReport(reportFor([item(current, [old]), item('ORI121236120')]));
  const rows = nodes(view.tree).filter(node => node.type === 'tr');
  const warning = rows.find(node => text(node).includes(current));
  const normal = rows.find(node => text(node).includes('ORI121236120'));
  assert.match(warning.props.className, /\[&>td\]:bg-pink-100/);
  assert.match(text(warning), /120V AC in E-Order cartPMP482305010/);
  assert.ok(!normal.props.className.includes('pink'));
  assert.ok(!text(normal).includes('120V AC in E-Order cart'));
  const flag = nodes(warning).find(node => node.type === 'svg' && node.props['aria-label'] === 'United States flag');
  assert.equal(flag.props.role, 'img');
  assert.equal(flag.props.stroke, 'currentColor');
  assert.deepEqual(view.calls, [{ url: '/api/admin/replenishment', method: 'GET' }]);
});

test('unmatched 120V basket warnings remain visible outside the collapsed E-Order details and retain quantity', async () => {
  const view = await renderReport(reportFor([], [
    { sku: 'PIN120000001', quantity: 3, is120V: true }, { sku: 'UNKNOWN', quantity: 4, is120V: false },
  ]));
  const eOrder = nodes(view.tree).find(node => node.type === 'section' && text(node).includes('E-Order cart'));
  const warnings = nodes(eOrder).filter(node => node.type === 'li' && node.props.className?.includes('bg-pink-100'));
  assert.equal(warnings.length, 1);
  assert.match(text(warnings[0]), /PIN120000001 × 3/);
  assert.match(text(warnings[0]), /Not matched to a current ordering item/);
  const details = nodes(eOrder).find(node => node.type === 'details');
  assert.ok(!nodes(details).includes(warnings[0]), 'voltage warning remains visible without expanding the saved basket controls');
  assert.ok(!text(warnings[0]).includes('UNKNOWN'));
  assert.deepEqual(view.calls, [{ url: '/api/admin/replenishment', method: 'GET' }]);
});
