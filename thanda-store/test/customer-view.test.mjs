import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

const source = readFileSync(new URL('../src/components/admin/customer-view.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const buyer = {
  id: '17', role: 'buyer', is_active: true, xero_contact_id: 'fixture',
  organisation_name: 'Test Solar', email: 'buyer@example.test',
};
const other = { ...buyer, id: '18', email: 'colleague@example.test' };
const settle = () => new Promise(resolve => setImmediate(resolve));

function customerView({ manage = true, confirm = true, respond } = {}) {
  const prompts = [], requests = [], destinations = [], state = [];
  let cursor;
  const modules = {
    'react/jsx-runtime': jsx,
    'lucide-react': { Eye: () => null },
    react: { useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => { state[index] = value; }];
    } },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require: name => { assert(Object.hasOwn(modules, name), `Unexpected dependency ${name}`); return modules[name]; },
    window: {
      confirm: prompt => { prompts.push(prompt); return confirm; },
      location: { replace: destination => destinations.push(destination) },
    },
    fetch: async (url, options) => {
      requests.push({ url, method: options.method, body: JSON.parse(options.body) });
      return respond();
    },
  });

  function render(user = buyer) {
    cursor = 0;
    const view = exports.useCustomerView(manage);
    return exports.ViewAsCustomer({ user, view });
  }
  return { prompts, requests, destinations,
    html: user => renderToStaticMarkup(render(user)),
    click: user => render(user).props.children.find(element => element.type === 'button').props.onClick(),
  };
}

test('only user managers see the labelled action, only for active buyers with a linked company', () => {
  const view = customerView();
  assert.match(view.html(), /aria-label="View as customer buyer@example.test"/);
  assert.match(view.html(), />View as customer<\/button>/);
  assert.equal(customerView({ manage: false }).html(), '');
  for (const change of [{ role: 'admin' }, { is_active: false }, { xero_contact_id: null }]) {
    assert.equal(view.html({ ...buyer, ...change }), '');
  }
});

test('cancelling the named customer confirmation leaves the store session untouched', () => {
  const view = customerView({ confirm: false });
  view.click();
  assert.equal(view.prompts.length, 1);
  assert.ok(view.prompts[0].includes(buyer.email) && view.prompts[0].includes(buyer.organisation_name));
  assert.deepEqual(view.requests, []);
  assert.deepEqual(view.destinations, []);
});

test('opening one buyer blocks a second selection and refreshes the store only after success', async () => {
  let complete;
  const view = customerView({ respond: () => new Promise(resolve => { complete = resolve; }) });
  view.click();
  assert.match(view.html(), /Opening/);
  assert.match(view.html(other), / disabled=/);
  view.click(other);
  assert.deepEqual(view.requests, [{ url: '/api/admin/impersonation', method: 'POST', body: { userId: buyer.id } }]);
  assert.deepEqual(view.destinations, []);
  complete(Response.json({ ok: true, target: buyer }));
  await settle();
  assert.deepEqual(view.destinations, ['/']);
});

test('a refused or failed switch stays in admin, shows the error on the right row and permits retry', async () => {
  for (const respond of [
    () => Response.json({ error: 'Permission denied' }, { status: 403 }),
    () => Response.json({ ok: false }),
    () => { throw new Error('Network unavailable'); },
  ]) {
    const view = customerView({ respond });
    view.click();
    await settle();
    assert.deepEqual(view.destinations, []);
    assert.match(view.html(), /role="alert"/);
    assert.doesNotMatch(view.html(other), /role="alert"| disabled=/);
    assert.doesNotMatch(view.html(), / disabled=/);
  }
});
