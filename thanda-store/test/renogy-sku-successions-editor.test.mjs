import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

const compiled = ts.transpileModule(readFileSync(new URL('../src/components/admin/renogy-sku-successions.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const previous = 'RBT12100LFP-M-G1-SA';
const replacement = 'RBT12100LFP-M-G2-SA';
const listing = { products: [{ sku: previous, name: 'Core Mini G1', hidden: false },
  { sku: replacement, name: 'Core Mini G2', hidden: false }], successions: [] };

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  return !node || typeof node !== 'object' ? [] : [node, ...nodes(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  return !node || typeof node !== 'object' ? String(node ?? '') : text(node.props?.children);
}
const settle = () => new Promise(resolve => setImmediate(resolve));

function editor(search = '', saved = listing) {
  const state = [], refs = [], effects = [], calls = [];
  let stateIndex = 0, refIndex = 0, tree, open = false;
  const details = {
    get open() { return open; },
    set open(value) {
      if (value === open) return;
      open = value;
      // Native details dispatches toggle after the open property changes.
      queueMicrotask(() => tree.props.onToggle({ currentTarget: details }));
    },
  };
  const modules = {
    'react/jsx-runtime': jsx,
    react: {
      useState(initial) {
        const index = stateIndex++;
        if (!(index in state)) state[index] = initial;
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useRef(initial) { return refs[refIndex++] ||= { current: initial }; },
      useEffect(callback) { effects.push(callback); },
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, URLSearchParams, window: { location: { search } },
    require: name => { assert(Object.hasOwn(modules, name), `Unexpected dependency ${name}`); return modules[name]; },
    fetch: async (url, options) => {
      calls.push({ url, method: options?.method || 'GET', body: options?.body });
      return { ok: true, json: async () => structuredClone(saved) };
    },
  });
  const render = () => {
    stateIndex = 0; refIndex = 0;
    tree = exports.RenogySkuSuccessions();
    tree.props.ref.current = details;
    return tree;
  };
  return { calls, render,
    async mount() { render(); effects[0](); await settle(); return render(); },
    async open() { details.open = true; await settle(); return render(); },
    get isOpen() { return details.open; },
  };
}
const input = (tree, placeholder) => nodes(tree).find(node => node.type === 'input' && node.props.placeholder === placeholder);

test('a valid diagnostic link opens the replacement editor, prefills only the old SKU, and reads saved data', async () => {
  const view = editor(`?renogySku=${previous.toLowerCase()}`);
  const tree = await view.mount();
  assert.equal(tree.props.id, 'renogy-sku-successions');
  assert.equal(view.isOpen, true);
  assert.equal(input(tree, 'Search previous item').props.value, previous);
  assert.equal(input(tree, 'Search current item').props.value, '');
  assert.deepEqual(view.calls, [{ url: '/api/admin/renogy-sku-successions', method: 'GET', body: undefined }]);
  assert.match(text(tree), /Stock, prices and sales history remain under their original SKUs/);
});

test('invalid diagnostic SKUs do not open or load the editor', async () => {
  for (const sku of ['', 'A', 'SKU/OTHER', 'SKU WITH SPACE', '-SKU', 'A'.repeat(151)]) {
    const view = editor(`?renogySku=${encodeURIComponent(sku)}`);
    await view.mount();
    assert.equal(view.isOpen, false, sku);
    assert.equal(view.calls.length, 0, sku);
    const tree = await view.open();
    assert.equal(input(tree, 'Search previous item').props.value, '');
    assert.equal(view.calls.length, 1, 'normal manual opening still loads the saved list');
  }
});

test('refreshing saved data preserves the operator’s predecessor and successor selections', async () => {
  const view = editor(`?renogySku=${previous}`);
  let tree = await view.mount();
  input(tree, 'Search current item').props.onChange({ target: { value: replacement } });
  tree = view.render();
  const refresh = nodes(tree).find(node => node.type === 'button' && text(node) === 'Refresh');
  refresh.props.onClick();
  await settle();
  tree = view.render();
  assert.equal(input(tree, 'Search previous item').props.value, previous);
  assert.equal(input(tree, 'Search current item').props.value, replacement);
  assert.equal(view.calls.length, 2);
  assert(view.calls.every(call => call.method === 'GET'));
});

test('a syntactically valid link is not proof that the old SKU exists in the saved catalogue', async () => {
  const view = editor('?renogySku=UNKNOWN-RENOGY-SKU');
  let tree = await view.mount();
  assert.equal(input(tree, 'Search previous item').props.value, 'UNKNOWN-RENOGY-SKU');
  input(tree, 'Search current item').props.onChange({ target: { value: replacement } });
  tree = view.render();
  nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  tree = view.render();
  assert.match(text(tree), /Choose two different Renogy SKUs from the saved catalogue/);
  assert(view.calls.every(call => call.method === 'GET'), 'invalid selection never submits a replacement');
});
