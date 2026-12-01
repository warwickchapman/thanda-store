import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { buildSupplierEnquiry } from '../src/lib/supplier-enquiry.mjs';

test('supplier enquiry asks for status, ZA availability and SKU evidence without assuming retirement', () => {
  const items = [
    { sku: 'RBC50D1S-G6-SA', name: 'CORE 12V 50A DC-DC charger' },
    { sku: 'RBT12100LFP-M-G1-SA', name: 'Core Mini 100Ah battery', replacedBy: 'RBT12100LFP-M-G2-SA' },
    { sku: 'RBT12500LFP-SHBT-G1-SA', name: '500Ah battery' },
  ];
  const before = structuredClone(items);
  const draft = buildSupplierEnquiry({ supplier: 'Renogy', items });
  for (const item of items) assert.ok(draft.includes(item.sku));
  assert.match(draft, /Subject: Product status and South African availability — Renogy/);
  assert.match(draft, /Our records show RBT12100LFP-M-G2-SA as its replacement\. Please confirm/);
  assert.match(draft, /temporarily unavailable, discontinued, or now listed under a different SKU\?/);
  assert.match(draft, /directly replaces the old product or is a different alternative/);
  assert.match(draft, /South African warehouse/);
  assert.match(draft, /more stock expected, and when\?/);
  assert.doesNotMatch(draft, /zero stock|have been discontinued|we will archive|price/i);
  assert.deepEqual(items, before);
});

test('drafts keep exact supplied relationships, deduplicate SKUs and prevent broken email fields', () => {
  const draft = buildSupplierEnquiry({ supplier: 'Renogy\nTeam', items: [
    { sku: ' NEW1 ', name: 'A\nproduct', replaces: 'OLD1' },
    { sku: 'new1', name: 'Duplicate' }, { sku: '' },
  ] });
  assert.match(draft, /Hello Renogy Team team,/);
  assert.match(draft, /- NEW1 — A product\n  Our records show it replaces OLD1\. Please confirm/);
  assert.doesNotMatch(draft, /Duplicate/);
});

const compiled = ts.transpileModule(readFileSync(new URL('../src/components/admin/supplier-enquiry.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
function descendants(node) {
  if (Array.isArray(node)) return node.flatMap(descendants);
  return !node || typeof node !== 'object' ? [] : [node, ...descendants(node.props?.children)];
}
let nextComponentId = 0;
function component(clipboard, { initialItems = [{ sku: 'REN1', name: 'Renogy product' }], compact = false, label } = {}) {
  const state = [], selection = [];
  const id = `draft-test-${++nextComponentId}`;
  let cursor = 0;
  const exports = {};
  const modules = {
    'react/jsx-runtime': jsx,
    react: {
      useState(initial) { const index = cursor++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useId: () => id,
      useRef: () => ({ current: { focus: () => selection.push('focus'), select: () => selection.push('select') } }),
    },
    'lucide-react': { MessageCircle: () => null },
    '@/lib/supplier-enquiry.mjs': { buildSupplierEnquiry },
  };
  vm.runInNewContext(compiled, { exports, require: name => { if (!(name in modules)) throw new Error(`Unexpected module ${name}`); return modules[name]; }, navigator: { clipboard } });
  let items = initialItems;
  const render = () => { cursor = 0; return exports.SupplierEnquiry({ supplier: 'Renogy', items, compact, label }); };
  const nodes = () => descendants(render());
  const button = label => nodes().find(node => node.type === 'button' && node.props.children === label);
  const open = () => nodes().find(node => node.type === 'button').props.onClick();
  return { render, nodes, button, open, selection, setItems: value => { items = value; } };
}

test('draft component copies operator edits and regenerates when the supplier item list changes', async () => {
  const copied = [];
  const view = component({ writeText: async text => copied.push(text) });
  assert.equal(view.nodes().find(node => node.type === 'button').props['aria-expanded'], false);
  view.open();
  view.nodes().find(node => node.type === 'textarea').props.onChange({ target: { value: 'Edited enquiry' } });
  view.button('Copy text').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(copied, ['Edited enquiry']);
  view.setItems([{ sku: 'REN2', replacedBy: 'REN3' }]);
  assert.match(view.nodes().find(node => node.type === 'textarea').props.value, /REN2/);
  assert.doesNotMatch(view.nodes().find(node => node.type === 'textarea').props.value, /Edited enquiry/);
  assert.equal(view.nodes().find(node => node.props?.role === 'status').props.children, '', 'a changed item list must not claim its new draft was already copied');
  view.setItems([]);
  assert.equal(view.render(), null);
});

test('clipboard denial or absence selects the draft for manual copying without losing edits', async () => {
  for (const clipboard of [undefined, { writeText: async () => { throw new Error('Permission denied'); } }]) {
    const view = component(clipboard);
    view.open();
    view.nodes().find(node => node.type === 'textarea').props.onChange({ target: { value: 'Keep this text' } });
    view.button('Copy text').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(view.selection, ['focus', 'select']);
    assert.equal(view.nodes().find(node => node.type === 'textarea').props.value, 'Keep this text');
    assert.match(view.nodes().find(node => node.props?.role === 'status').props.children, /Copy the selected text using your keyboard or browser menu/);
  }
});

test('per-item enquiries have distinct accessible controls and keep item drafts and edits isolated', async () => {
  const copied = [];
  const items = [
    { sku: 'RBC50D1S-G6-SA', name: '50A charger' },
    { sku: 'RBT12100LFP-M-G1-SA', name: 'Core Mini', replacedBy: 'RBT12100LFP-M-G2-SA' },
  ];
  const views = items.map(item => component({ writeText: async text => copied.push(text) }, { initialItems: [item], compact: true }));
  const controls = views.map(view => view.nodes().find(node => node.type === 'button'));
  assert.deepEqual(controls.map(control => control.props['aria-label']), items.map(item => `Draft enquiry for ${item.sku}`));
  assert.notEqual(controls[0].props['aria-controls'], controls[1].props['aria-controls']);
  for (const [index, view] of views.entries()) {
    view.open();
    const nodes = view.nodes();
    const textarea = nodes.find(node => node.type === 'textarea');
    const label = nodes.find(node => node.type === 'label');
    assert(nodes.some(node => node.props?.id === controls[index].props['aria-controls']), 'the disclosure controls its own draft');
    assert.equal(label.props.htmlFor, textarea.props.id);
    assert.equal(textarea.props.rows, 10);
    assert.match(textarea.props.value, new RegExp(items[index].sku));
    assert(!textarea.props.value.includes(items[1 - index].sku), 'the enquiry only includes this product');
    assert.equal(view.button('Copy text').props['aria-label'], `Copy enquiry for ${items[index].sku}`);
  }
  views[0].nodes().find(node => node.type === 'textarea').props.onChange({ target: { value: 'Edited charger enquiry' } });
  assert(!views[1].nodes().find(node => node.type === 'textarea').props.value.includes('Edited charger enquiry'));
  for (const view of views) {
    view.button('Copy text').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(copied[0], 'Edited charger enquiry');
  assert(copied[1].includes('RBT12100LFP-M-G2-SA'), 'the battery draft retains its supplied successor');
  assert(!copied[1].includes('RBC50D1S-G6-SA'));
});
