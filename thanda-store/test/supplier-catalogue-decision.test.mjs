import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

const compiled = ts.transpileModule(readFileSync(new URL('../src/components/admin/supplier-catalogue-decision.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const settle = () => new Promise(resolve => setImmediate(resolve));
function descendants(node) {
  if (Array.isArray(node)) return node.flatMap(descendants);
  return !node || typeof node !== 'object' ? [] : [node, ...descendants(node.props?.children)];
}
function content(node) {
  if (Array.isArray(node)) return node.map(content).join('');
  if (!node || typeof node !== 'object') return String(node ?? '');
  return content(node.props?.children);
}
const success = (_url, options = {}) => {
  const request = options.body ? JSON.parse(options.body) : {};
  return { ok: true, text: async () => JSON.stringify({ ok: true, sku: request.sku || 'REN-OLD',
    review: options.method === 'DELETE' ? null : { decision: request.decision || 'temporary',
      note: request.note || 'Supplier confirmed temporary unavailability.', reviewedAt: '2026-10-23T10:00:00Z' } }) };
};
let nextId = 0;
function component({ episode = 'absence-1', review = null, onChanged = () => {}, fetcher = success } = {}) {
  const state = [], calls = [], timers = new Map();
  const id = `supplier-reply-${++nextId}`;
  let cursor = 0, timerId = 0, currentReview = review;
  const exports = {};
  const modules = {
    'react/jsx-runtime': jsx,
    react: {
      useState(initial) { const index = cursor++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useId: () => id,
      useRef: initial => { const index = cursor++; return state[index] ||= { current: initial }; },
    },
  };
  vm.runInNewContext(compiled, { exports, AbortController, Date, TextDecoder,
    fetch: async (url, options) => { calls.push({ url, options }); return fetcher(url, options); },
    setTimeout: (callback, delay) => { const key = ++timerId; timers.set(key, { callback, delay }); return key; },
    clearTimeout: key => timers.delete(key),
    require: name => { if (!(name in modules)) throw new Error(`Unexpected dependency ${name}`); return modules[name]; },
  });
  const render = () => { cursor = 0; return exports.SupplierCatalogueDecision({ sku: 'REN-OLD', episode, review: currentReview, onChanged }); };
  const nodes = () => descendants(render());
  const button = text => nodes().find(node => node.type === 'button' && content(node) === text);
  const open = () => button('Record supplier reply').props.onClick();
  const enter = note => nodes().find(node => node.type === 'textarea').props.onChange({ target: { value: note } });
  const submit = () => nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  return { render, nodes, calls, timers, button, open, enter, submit, setReview: value => { currentReview = value; } };
}

test('record reply form has SKU-specific accessible fields and posts a trimmed temporary reply once', async () => {
  let changed = 0;
  let finish;
  const view = component({ onChanged: () => { changed += 1; }, fetcher: () => new Promise(resolve => { finish = resolve; }) });
  const action = view.button('Record supplier reply');
  assert.equal(action.props['aria-label'], 'Record supplier reply for REN-OLD');
  assert.equal(action.props['aria-expanded'], false);
  view.open();
  const form = view.nodes().find(node => node.type === 'form');
  assert.equal(form.props.id, action.props['aria-controls']);
  const textarea = view.nodes().find(node => node.type === 'textarea');
  assert(view.nodes().some(node => node.type === 'label' && node.props.htmlFor === textarea.props.id));
  assert.equal(textarea.props.minLength, 5);
  assert.equal(textarea.props.maxLength, 2000);
  assert.equal(view.button('Save supplier reply').props.disabled, true);
  view.enter('  Supplier email 23 October: more stock expected in January.  ');
  view.submit();
  view.submit();
  assert.equal(view.calls.length, 1, 'double submission cannot create two mutations');
  assert.equal(view.calls[0].url, '/api/admin/data-health/supplier-review');
  assert.equal(view.calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(view.calls[0].options.body), {
    sku: 'REN-OLD', expectedEpisode: 'absence-1', decision: 'temporary', note: 'Supplier email 23 October: more stock expected in January.',
  });
  assert.equal(view.nodes().find(node => node.type === 'fieldset').props.disabled, true);
  assert.equal([...view.timers.values()][0].delay, 15_000);
  finish(success());
  await settle();
  assert.equal(changed, 1);
  assert.equal(view.timers.size, 0);
  assert.match(content(view.render()), /Supplier reply recorded/);
  assert.equal(view.button('Record supplier reply').props.disabled, true, 'wait for refreshed source before offering another write');
  assert(!view.nodes().some(node => node.type === 'form'));
});

test('discontinued reply is an explicit choice and does not archive, hide, or change stock', async () => {
  const view = component();
  view.open();
  view.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'discontinued' } });
  view.enter('Renogy support confirmed this SKU is discontinued.');
  view.submit();
  await settle();
  assert.equal(JSON.parse(view.calls[0].options.body).decision, 'discontinued');
  assert.equal(view.calls.length, 1);
  assert.match(content(view.render()), /does not hide a listing, archive an item in Xero, or change stock/);
});

test('recorded supplier reply shows its note and review deadline and can be undone for the same episode', async () => {
  const view = component({ review: { decision: 'temporary', note: 'Supplier ref ABC: delivery due February.', reviewedAt: '2026-10-23T10:00:00Z', reviewUntil: '2027-01-21T10:00:00Z' } });
  assert.match(content(view.render()), /Supplier confirmed temporary unavailability/);
  assert.match(content(view.render()), /Supplier ref ABC/);
  assert.match(content(view.render()), /Review again after/);
  assert.match(content(view.render()), /SAST/);
  const undo = view.button('Undo recorded reply');
  assert.equal(undo.props['aria-label'], 'Undo recorded supplier reply for REN-OLD');
  undo.props.onClick();
  await settle();
  assert.equal(view.calls[0].options.method, 'DELETE');
  assert.deepEqual(JSON.parse(view.calls[0].options.body), { sku: 'REN-OLD', expectedEpisode: 'absence-1' });
  assert.match(content(view.render()), /Recorded supplier reply removed/);
  assert.equal(view.button('Undo recorded reply').props.disabled, true);
  view.setReview(null);
  assert.equal(view.button('Record supplier reply').props.disabled, false, 'a refreshed removal enables a new decision');
});

test('a failed refresh callback preserves confirmed success and does not offer a repeat mutation', async () => {
  const view = component({ onChanged: () => { throw new Error('Refresh failed'); } });
  view.open(); view.enter('Renogy confirmed a temporary supply interruption.'); view.submit();
  await settle();
  assert.match(content(view.render()), /Supplier reply recorded. Use Check status to refresh this page. Do not repeat the action/);
  assert(!view.nodes().some(node => node.props?.role === 'alert'));
  assert.equal(view.button('Record supplier reply').props.disabled, true);
  assert.equal(view.calls.length, 1);
  view.setReview({ decision: 'temporary', note: 'Renogy confirmed a temporary supply interruption.', reviewedAt: '2026-10-23T10:00:00Z' });
  assert.equal(view.button('Undo recorded reply').props.disabled, false);
});

test('missing catalogue episode or invalid note cannot dispatch a supplier reply', async () => {
  const missing = component({ episode: null });
  assert.equal(missing.button('Record supplier reply').props.disabled, true);
  assert.match(content(missing.render()), /refresh the saved supplier catalogue/);
  missing.open(); missing.enter('Supplier confirmed temporary unavailability.'); missing.submit();
  await settle();
  assert.equal(missing.calls.length, 0);
  for (const note of ['    ', 'four', 'a'.repeat(2001)]) {
    const view = component(); view.open(); view.enter(note); view.submit(); await settle();
    assert.equal(view.calls.length, 0);
    assert.match(content(view.render()), /5 to 2000 characters/);
  }
});

test('network, HTML, oversized and failed JSON responses produce safe errors without automatic retries', async () => {
  for (const fetcher of [
    () => { throw new Error('Raw network secret'); },
    () => ({ ok: false, text: async () => 'Internal Server Error <secret>' }),
    () => ({ ok: false, text: async () => '<secret>'.repeat(3000) }),
    () => ({ ok: true, text: async () => '[]' }),
    () => ({ ok: true, text: async () => '{}' }),
    () => ({ ok: true, text: async () => JSON.stringify({ ok: false }) }),
    () => ({ ok: true, text: async () => JSON.stringify({ ok: true, sku: 'OTHER-SKU', review: { decision: 'temporary', note: 'Supplier note.', reviewedAt: '2026-10-23T10:00:00Z' } }) }),
    () => ({ ok: true, text: async () => JSON.stringify({ ok: true, sku: 'REN-OLD', review: null }) }),
    () => ({ ok: false, text: async () => JSON.stringify({ error: 'Saved supplier catalogue changed. Check status again.' }) }),
  ]) {
    const view = component({ fetcher }); view.open(); view.enter('Supplier confirmed the item is unavailable.'); view.submit(); await settle();
    const alert = view.nodes().find(node => node.props?.role === 'alert');
    assert(alert);
    assert.doesNotMatch(content(alert), /Raw network|secret|Internal Server|Unexpected token/);
    assert.equal(view.calls.length, 1);
    assert.equal(view.timers.size, 0);
    assert.equal(view.button('Save supplier reply').props.disabled, false, 'a rejected save keeps operator input for review');
  }
});

test('real streamed JSON is accepted and oversized responses stop reading without exposing their content', async () => {
  const accepted = component({ fetcher: async (url, options) => new Response(await success(url, options).text(), { status: 200 }) });
  accepted.open(); accepted.enter('Supplier email confirms temporary unavailability.'); accepted.submit(); await settle();
  assert.match(content(accepted.render()), /Supplier reply recorded/);
  let reads = 0, cancelled = false, released = false;
  const rejected = component({ fetcher: () => ({ ok: false, body: { getReader: () => ({
    async read() { reads += 1; return { done: false, value: new Uint8Array(16_385) }; },
    async cancel() { cancelled = true; }, releaseLock() { released = true; },
  }) } }) });
  rejected.open(); rejected.enter('Supplier email confirms temporary unavailability.'); rejected.submit(); await settle();
  assert.equal(reads, 1);
  assert.equal(cancelled, true);
  assert.equal(released, true);
  assert.match(content(rejected.render()), /The result could not be confirmed/);
});
