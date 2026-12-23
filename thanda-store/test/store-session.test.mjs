import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as quoteLogin from '../src/lib/auth/quote-login.mjs';

const user = { id: 7, email: 'buyer@example.test', organisationName: 'Example company', role: 'buyer', apiEnabled: true };
const quoteId = '00000000-1234-4000-8000-123456789abc';
function load(file, dependencies, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, ...globals, require: name => {
    if (name === 'react/jsx-runtime') return jsx;
    assert(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return exports;
}

test('only successful OTP verification can open the requested quote and arbitrary redirects stay disabled', async () => {
  const quote = `/accounts?quote=${quoteId}`;
  const destination = [];
  const params = new URLSearchParams({ next: quote });
  let status = 401;
  const { default: Login } = load('../src/app/login/page.tsx', {
    '@/lib/auth/quote-login.mjs': quoteLogin,
    'next/navigation': { useSearchParams: () => params },
    react: { Suspense: 'fixture', useEffect() {}, useRef: () => ({}),
      useState: initial => [initial === 'password' ? 'otp' : initial, () => {}] },
  }, {
    fetch: async path => {
      assert.equal(path, '/api/auth/login/verify');
      return Response.json({ ok: status === 200 }, { status });
    },
    window: { location: { replace: path => destination.push(path) } },
  });
  async function verify() {
    const login = Login().props.children.type();
    const form = login.props.children.props.children.find(child => child.type === 'form');
    form.props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
  }
  await verify();
  assert.deepEqual(destination, []);
  status = 200;
  await verify();
  params.set('next', '//example.test');
  await verify();
  assert.deepEqual(destination, [quote, '/']);
});

test('only an expired session on a quote link triggers login, never a missing quote or permission error', async () => {
  const params = new URLSearchParams({ quote: quoteId });
  const destination = [];
  let status;
  const { default: Accounts } = load('../src/app/accounts/page.tsx', {
    '@/lib/auth/quote-login.mjs': quoteLogin, '@/lib/utils': {}, 'lucide-react': {}, 'next/link': {},
    'next/navigation': { useSearchParams: () => params, useRouter: () => ({}) },
    react: { Suspense: 'fixture', useCallback: fn => fn, useEffect: fn => fn(),
      useRef: current => ({ current }), useState: initial => [initial, () => {}] },
  }, {
    URLSearchParams,
    fetch: async () => Response.json({ documents: [] }, { status }),
    window: { setTimeout: (fn, delay) => { if (!delay) fn(); }, location: { replace: path => destination.push(path) } },
  });
  for (status of [200, 403, 500, 401]) {
    Accounts().props.children.type();
    await new Promise(setImmediate);
    assert.deepEqual(destination, status === 401 ? [quoteLogin.quoteLoginPath(quoteId)] : []);
  }
});

function provider(responses, initialPath = '/') {
  let pathname = initialPath;
  let cursor = 0;
  let lastDependencies;
  let effect;
  let cleanup;
  let timer;
  const state = [];
  const calls = [];
  const component = load('../src/components/store-session.tsx', {
    'next/navigation': { usePathname: () => pathname },
    react: {
      createContext: () => ({ Provider: 'fixture-provider' }), useContext: () => null,
      useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useEffect(callback, dependencies) {
        if (!lastDependencies || dependencies.some((value, index) => value !== lastDependencies[index])) {
          lastDependencies = dependencies;
          effect = callback;
        }
      },
    },
  }, {
    AbortController,
    setTimeout: callback => { timer = callback; return 1; }, clearTimeout() {},
    fetch: async (path, options) => {
      calls.push({ path, options });
      const response = responses.shift();
      if (typeof response === 'function') return response(options.signal);
      if (response instanceof Error) throw response;
      return response;
    },
  });
  function render() {
    cursor = 0;
    let element = component.StoreSessionProvider({ children: 'fixture' });
    if (typeof element.type === 'function') element = element.type(element.props);
    return element.props.value;
  }
  return {
    calls, render,
    path(value) { pathname = value; },
    timeout() { timer(); },
    unmount() { cleanup?.(); },
    async settle() {
      render();
      if (effect) { cleanup?.(); cleanup = effect(); effect = null; }
      await new Promise(setImmediate);
      return render();
    },
  };
}

test('signed-in components share one no-store local session read across portal navigation', async () => {
  const session = provider([Response.json({ user })]);
  assert.equal(session.render().status, 'loading');
  const value = await session.settle();
  assert.equal(value.status, 'signed-in');
  assert.equal(value.user.email, user.email);
  session.path('/accounts');
  await session.settle();
  session.path('/admin/users');
  await session.settle();
  assert.equal(session.calls.length, 1);
  assert.equal(session.calls[0].path, '/api/session');
  assert.equal(session.calls[0].options.cache, 'no-store');
});

for (const path of ['/login', '/forgot-password', '/set-password', '/request-quote']) {
  test(`${path} neither loads nor exposes a signed-in identity`, async () => {
    const session = provider([], path);
    assert.equal((await session.settle()).user, null);
    assert.equal(session.calls.length, 0);
  });
}

test('401 is signed out, while failed or malformed reads are unknown and can be retried', async () => {
  for (const response of [new Response(null, { status: 503 }), Response.json({ user: {} }), new Error('Network failed')]) {
    const session = provider([response, Response.json({ user }), new Response(null, { status: 401 })]);
    let value = await session.settle();
    assert.equal(value.status, 'error');
    assert.equal(value.user, null);
    value.reload();
    assert.equal(session.render().status, 'loading');
    value = await session.settle();
    assert.equal(value.user.email, user.email);
    value.reload();
    assert.equal(session.render().user, null, 'Old identity clears before rechecking');
    value = await session.settle();
    assert.equal(value.status, 'signed-out');
    assert.equal(value.user, null);
    assert.equal(session.calls.length, 3, 'Only explicit retries make additional local requests');
  }
});

test('session timeout becomes an error and unmounted late responses cannot publish an identity', async () => {
  const timed = provider([signal => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted'))))]);
  await timed.settle();
  timed.timeout();
  assert.equal((await timed.settle()).status, 'error');
  let resolve;
  const late = provider([() => new Promise(done => { resolve = done; })]);
  await late.settle();
  late.unmount();
  resolve(Response.json({ user }));
  assert.equal((await late.settle()).user, null);
});

function header(session, path = '/') {
  const { StoreHeader } = load('../src/components/store-search.tsx', {
    'next/link': props => jsx.jsx('a', props),
    'next/navigation': { usePathname: () => path, useRouter: () => ({ push() {} }) },
    'lucide-react': { Search: () => null, UserRound: () => null, RefreshCw: () => null },
    '@/components/store-session': { useStoreSession: () => session },
    react: { createContext: () => ({}), useContext: () => ({ query: '', setQuery() {} }), useEffect() {}, useState: initial => [initial, () => {}] },
  });
  return renderToStaticMarkup(jsx.jsx(StoreHeader, {}));
}

test('shared header shows exact login email and company for admins and buyers', () => {
  for (const role of ['admin', 'buyer']) {
    for (const path of ['/', '/accounts', '/admin/users']) {
      const html = header({ status: 'signed-in', user: { ...user, role } }, path);
      assert(html.includes(user.email));
      assert(html.includes(user.organisationName));
      assert(html.includes('aria-label="Signed-in account"'));
      assert(html.includes('break-all'), 'Addresses must wrap on narrow screens');
    }
  }
});

test('customer view keeps both identities and the return action in a single banner', () => {
  const customer = { ...user, impersonatedBy: { email: 'admin@example.test' } };
  const session = { status: 'signed-in', user: customer };
  assert(!header(session).includes(user.email), 'The search header should not duplicate the banner');
  assert(!header(session).includes(customer.impersonatedBy.email));
  const { ImpersonationBanner } = load('../src/components/impersonation-banner.tsx', {
    '@/components/store-session': { useStoreSession: () => session },
    react: { useState: initial => [initial, () => {}] },
  });
  const html = renderToStaticMarkup(jsx.jsx(ImpersonationBanner, {}));
  assert(html.includes('aria-label="Customer being viewed"'));
  assert(html.includes('Return to admin'));
  assert(html.includes(user.organisationName));
  assert(html.includes(`Viewing as ${user.email}`));
  assert(html.includes(`Acting admin: ${customer.impersonatedBy.email}`));
});

test('return to admin stays available until the server confirms customer view ended', async () => {
  const destinations = [];
  const requests = [];
  const responses = [
    Response.json({ error: 'Please retry.' }, { status: 503 }),
    new Response('<html>Sign in</html>'),
    Response.json({ ok: true, target: { id: user.id } }),
    Response.json({ ok: true, target: null }),
  ];
  let cursor;
  const state = [];
  const session = { user: { ...user, impersonatedBy: { email: 'admin@example.test' } } };
  const { ImpersonationBanner } = load('../src/components/impersonation-banner.tsx', {
    '@/components/store-session': { useStoreSession: () => session },
    react: { useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => { state[index] = value; }];
    } },
  }, {
    window: { location: { replace: path => destinations.push(path) } },
    fetch: async (url, options) => {
      requests.push([url, options.method]);
      return responses.shift();
    },
  });
  function render() {
    cursor = 0;
    return ImpersonationBanner();
  }
  const button = () => render().props.children[0].props.children.find(child => child.type === 'button');
  for (let remaining = responses.length; remaining; remaining--) {
    assert.equal(button().props.disabled, false);
    button().props.onClick();
    assert.equal(button().props.disabled, true);
    await new Promise(setImmediate);
    if (responses.length) {
      assert.deepEqual(destinations, []);
      assert.match(renderToStaticMarkup(render()), /role="alert"/);
    }
  }
  assert.deepEqual(requests, Array(4).fill(['/api/admin/impersonation', 'DELETE']));
  assert.deepEqual(destinations, ['/admin/users']);
  session.user = user;
  assert.equal(render(), null);
});

test('header distinguishes pending, unavailable and expired session details without inventing a user', () => {
  assert(header({ status: 'loading', user: null }).includes('Checking sign-in...'));
  const failed = header({ status: 'error', user: null, reload() {} });
  assert(failed.includes('Sign-in details unavailable'));
  assert(failed.includes('Retry sign-in details'));
  assert(!failed.includes(user.email));
  assert(header({ status: 'signed-out', user: null }).includes('Sign in'));
  assert.equal(header({ status: 'signed-in', user }, '/login'), '');
  const enquiry = header({ status: 'signed-in', user }, '/request-quote');
  assert(enquiry.includes('Trade sign in'));
  assert(!enquiry.includes(user.email));
});

test('quote confirmation shows the saved delivery mode, scoped link and actual mail state', async () => {
  const row = { quote_id: quoteId, quote_payload: { QuoteNumber: 'QU-test', Status: 'SENT', Reference: 'Site 4' },
    quote_pdf: 'true', state: 'preparing' };
  const { default: Confirmation } = load('../src/app/quotes/confirmation/page.tsx', {
    'next/link': { __esModule: true, default: 'a' },
    'next/navigation': { redirect: assert.fail, notFound: assert.fail },
    '@/lib/auth/server': { currentUser: async () => ({ ...user, xeroContactId: 'contact-1' }) },
    '@/lib/db': { query: async (sql, params) => {
      assert.match(sql, /r.contact_id=\$2/);
      assert.deepEqual([...params], ['fixture', 'contact-1']);
      return { rows: [row] };
    } },
    '@/lib/commerce/quote-requests.mjs': { validRequestId: () => true },
  });
  const render = async () => renderToStaticMarkup(await Confirmation({ searchParams: Promise.resolve({ requestId: 'fixture' }) }));
  const preparing = await render();
  assert.ok(preparing.includes('/accounts?quote=' + quoteId));
  assert.match(preparing, /priced PDF is queued/);
  assert.doesNotMatch(preparing, /final quotation shortly/);
  row.state = 'failed';
  assert.match(await render(), /could not confirm email delivery/);
  row.state = 'delivered';
  assert.match(await render(), /mail server accepted the quote email/);
  row.quote_pdf = null;
  assert.doesNotMatch(await render(), /priced PDF/);
  row.quote_payload.Status = 'DRAFT';
  assert.match(await render(), /final quotation shortly/);
});
