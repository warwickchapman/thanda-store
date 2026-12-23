// Run against a local production build. No real account, database or provider.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import next from 'next';
import { webkit } from 'playwright';

const admin = { id: 1, role: 'admin', canManageUsers: true, email: 'admin@example.test', organisationName: 'Staff' };
const company = { id: 3, name: 'LongCompanyNameForTheNarrowScreenTest'.repeat(3), xero_contact_id: 'fixture', discounts: {} };
const buyer = { id: 2, email: 'purchasing-department-at-a-long-address@example.test', role: 'buyer', is_active: true,
  organisation_id: company.id, organisation_name: company.name, xero_contact_id: company.xero_contact_id };
const product = { id: 10, name: 'Example battery', sku: 'TEST-10', supplier: 'victron', category: 'Battery',
  stock_on_hand: 5, your_price_ex_vat: 100, recommended_retail_ex_vat: 150, details: { localStockOnHand: 5, xeroStockStatus: 'tracked' } };

async function checkLayout(page) {
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
    smallFields: [...document.querySelectorAll('input:not([type=checkbox],[type=radio]), select, textarea')]
      .filter(el => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 16)
      .map(el => el.outerHTML.slice(0, 100)),
  }));
  assert.equal(layout.width, page.viewportSize().width, page.url());
  assert.equal(layout.viewport, layout.width, page.url());
  assert.deepEqual(layout.smallFields, []);
}

test('mobile WebKit keeps customer selection, quoting and return to admin in reach', async t => {
  const app = next({ dev: false, hostname: '127.0.0.1' });
  await app.prepare();
  const server = createServer(app.getRequestHandler()).listen(0, '127.0.0.1');
  t.after(async () => { server.close(); await app.close(); });
  await once(server, 'listening');
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const browser = await webkit.launch();
  t.after(() => browser.close());

  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ baseURL, viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    await page.context().addCookies([{ name: 'thanda_session', value: 'fixture', url: baseURL }]);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let viewing = false;
    const fixtures = {
      '/api/admin/supplier-auth-alerts': { alerts: [] },
      '/api/admin/victron-catalogue': { attention: false },
      '/api/admin/xero/status': { connected: true },
      '/api/admin/users': { users: [buyer], canManageUsers: true },
      '/api/admin/companies': { companies: [company], defaultDiscount: 30, canManageUsers: true },
      '/api/products': [product],
      '/api/favourites': { mine: [], thanda: [] },
      '/api/cart': { lines: [{ product, quantity: 1 }], subtotalExVat: 100, itemCount: 1 },
    };
    // A prefetched admin link must not open a page that reads the database.
    const pages = new Set(['/', '/admin/users', '/admin/companies']);
    await page.route('**/*', route => {
      const request = route.request();
      const { origin, pathname } = new URL(request.url());
      if (origin !== baseURL) return route.abort();
      if (pathname === '/api/session') {
        const user = viewing ? { ...buyer, organisationName: company.name, impersonatedBy: admin } : admin;
        return route.fulfill({ json: { user } });
      }
      if (pathname === '/api/admin/impersonation') {
        viewing = request.method() === 'POST' && request.postDataJSON().userId === buyer.id;
        return route.fulfill({ json: { ok: true, target: viewing ? buyer : null } });
      }
      if (request.method() !== 'GET') return route.abort();
      if (pathname in fixtures) return route.fulfill({ json: fixtures[pathname] });
      if (pages.has(pathname) || pathname.startsWith('/_next/static/') ||
          pathname.startsWith('/logos/') || pathname.startsWith('/banners/')) return route.continue();
      return route.abort();
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const view = button(`View as customer ${buyer.email}`);
    await page.goto('/');
    await page.getByRole('link', { name: 'View as customer' }).tap();
    await view.waitFor();
    await button('Add user').tap();
    await page.locator('select[name=organisationId]').selectOption(String(company.id));
    await checkLayout(page);
    await button('Close form').tap();
    await page.getByLabel('Search users').fill('purchasing');
    await checkLayout(page);

    await button('Admin menu').tap();
    await page.getByRole('link', { name: 'Companies', exact: true }).tap();
    await page.locator('#company-3 summary').tap();
    await view.waitFor();
    await checkLayout(page);

    page.once('dialog', dialog => dialog.accept());
    await view.tap();
    const exit = button('Return to admin');
    await exit.waitFor();
    await checkLayout(page);
    await page.getByRole('button', { name: /^Cart \(1\)/ }).tap();
    const cart = page.getByRole('dialog', { name: 'Shopping cart' });
    await cart.getByText(company.name).waitFor();
    await page.getByLabel('Your quote reference').fill('Mobile test');
    await checkLayout(page);
    await page.setViewportSize({ width: viewport.height, height: viewport.width });
    await checkLayout(page);
    await button('Close cart').tap();
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    // Check the actual tap target before Playwright can scroll it into view.
    assert.ok(await exit.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }));
    await exit.tap();
    await view.waitFor();
    assert.equal(viewing, false);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
