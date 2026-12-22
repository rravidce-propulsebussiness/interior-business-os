import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { quotationDirectoryFixture } from './quotation-directory-fixture.mjs';

/** Synthetic bridge coverage of the shared presentation. Native authorization,
 * complete inventory, and encrypted index selection have separate tests. */
export async function checkQuotationDirectory({
  context,
  offline,
  dir,
  shell,
}) {
  const rootUrl = 'https://local.test/dashboard/quotations';
  const data = structuredClone(quotationDirectoryFixture);
  const initial = {
    module: 'quotations',
    props: {
      ...data,
      records: data.records.slice(0, 25),
      selection: { query: '', page: 1, viewStatus: '', total: 32 },
    },
    version: 'c'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: { ...shell, currentHref: '/dashboard/quotations' },
  };
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const mutations = [];
  let documents = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ method: request.method(), url: url.href });
    if (url.href === rootUrl) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(initial)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        body: await readFile(new URL(url.pathname.slice(1), dir)),
        contentType: url.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    errors.push(url.href);
    return route.abort();
  });
  await page.addInitScript(
    ({ data, initial }) => {
      window.quotationFixture = data;
      window.quotationVersion = initial.version;
      window.quotationModuleReads = [];
      window.quotationNativeWrites = [];
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          const request = JSON.parse(raw);
          const write =
            'rows' in request ||
            'contactDraft' in request ||
            'part' in request ||
            'recovery' in request;
          if (write) window.quotationNativeWrites.push(request);
          queueMicrotask(() =>
            this.onmessage?.({
              data: JSON.stringify({
                id: request.id,
                ok: !write,
                generation: 'fixture-generation',
                rows: [],
                version: 0,
              }),
            }),
          );
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          const url = new URL(request.url);
          const query = (url.searchParams.get('q') ?? '').trim();
          const page = Number(url.searchParams.get('page') || 1);
          const viewStatus = url.searchParams.get('status') || '';
          const source = window.quotationFixture;
          const selected = source.records.filter(
            (record) =>
              record.quotationNumber
                .toLowerCase()
                .startsWith(query.toLowerCase()) &&
              (viewStatus !== 'shared' ||
                (record.hasIssued &&
                  (!source.sharingAvailable || record.issuedShared))),
          );
          const options = {
            ...initial,
            version: window.quotationVersion,
            verified: Date.now(),
            props: {
              ...source,
              records: selected.slice((page - 1) * 25, page * 25),
              selection: { query, page, viewStatus, total: selected.length },
            },
          };
          window.quotationModuleReads.push({
            url: url.href,
            version: request.version,
          });
          queueMicrotask(() =>
            this.onmessage?.({
              data: JSON.stringify({
                url: request.url,
                options:
                  request.version === options.version
                    ? {
                        version: options.version,
                        verified: options.verified,
                        unchanged: true,
                      }
                    : options,
              }),
            }),
          );
        },
      };
    },
    { data, initial },
  );
  await page.goto(rootUrl);
  const active = page.locator('.qs-quotes-page:visible');
  const mobile = active.locator('.qs-quotes-mobile-list');
  const grouped = mobile.locator('.qs-quotes-customer-card').filter({
    has: page.locator('.qs-quotes-customer-header small', {
      hasText: '2 quotations',
    }),
  });
  const form = active.locator('form.qs-quotes-filters');
  const search = form.getByRole('searchbox', {
    name: 'Search quotations',
    exact: true,
  });
  await active
    .getByRole('heading', { name: 'Quotations', exact: true })
    .waitFor();
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 24);
  // Matching display names never merge different canonical customers.
  assert.equal(
    await mobile
      .getByRole('region', {
        name: 'Fixture homeowner quotations',
        exact: true,
      })
      .count(),
    2,
  );
  await grouped
    .locator('.qs-quotes-mobile-top')
    .getByText('★ Final', { exact: true })
    .waitFor();
  assert.equal(
    await grouped
      .locator(':scope > article .qs-quotes-mobile-top > a')
      .innerText(),
    'QT-0031',
  );
  await grouped
    .getByRole('button', { name: 'View all quotations (2)', exact: true })
    .click();
  const older = grouped.locator('.qs-quotes-past-list article');
  await older.getByRole('link', { name: 'QT-0032', exact: true }).waitFor();
  await older
    .getByRole('button', { name: '☆ Mark as Final', exact: true })
    .click();
  await older
    .getByRole('alert')
    .getByText('Open the connected workspace for this action.', { exact: true })
    .waitFor();
  // An unsupported authoritative Final action does not change the saved choice.
  await grouped
    .locator(':scope > article .qs-final-label')
    .getByText('★ Final', { exact: true })
    .waitFor();
  await search.fill('Unsubmitted quotation search');
  await active
    .locator('.qs-quotes-footer')
    .getByRole('link', { name: 'Next page', exact: true })
    .click();
  await page.waitForURL(rootUrl + '?page=2');
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 7);
  await mobile.getByRole('link', { name: 'QT-0001', exact: true }).waitFor();
  await page.goBack();
  await page.waitForURL(rootUrl);
  assert.equal(await search.inputValue(), 'Unsubmitted quotation search');
  assert.equal(
    await grouped
      .getByRole('button', { name: 'View all quotations (2)', exact: true })
      .getAttribute('aria-expanded'),
    'true',
  );
  await search.fill('QT-%_');
  await form.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.waitForURL(rootUrl + '?q=QT-%25_');
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 1);
  await mobile.getByRole('link', { name: 'QT-%_0029', exact: true }).waitFor();
  await form.getByRole('link', { name: 'Clear', exact: true }).click();
  await page.waitForURL(rootUrl);
  await active
    .getByRole('navigation', { name: 'Quotation status', exact: true })
    .getByRole('link', { name: 'Shared', exact: true })
    .click();
  await page.waitForURL(rootUrl + '?status=shared');
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 1);
  await grouped
    .getByRole('button', { name: 'View all quotations (2)', exact: true })
    .click();
  const issued = grouped.locator('.qs-quotes-past-list article');
  assert.match(
    await issued.locator('.qs-quotes-mobile-subline').innerText(),
    /R3/,
  );
  await issued.getByText('Shared', { exact: true }).waitFor();
  assert.equal(
    await issued.getByRole('link', { name: 'Edit', exact: true }).count(),
    0,
  );
  // Metadata unavailable remains explicit and never hides all issued quotations.
  await page.evaluate(() => {
    window.quotationFixture.sharingAvailable = false;
    window.quotationFixture.finalStatusAvailable = false;
    window.quotationVersion = 'd'.repeat(64);
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: window.quotationVersion },
      }),
    );
  });
  await active
    .getByRole('status')
    .getByText(/Some sharing or Final-selection details are unavailable/)
    .waitFor();
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 24);
  assert.equal(await mobile.locator('.qs-final-label').count(), 0);
  const nextShared = active
    .locator('.qs-quotes-footer')
    .getByRole('link', { name: 'Next page', exact: true });
  assert.equal(
    await nextShared.getAttribute('href'),
    '/dashboard/quotations?status=shared&page=2',
  );
  await nextShared.click();
  await page.waitForURL(rootUrl + '?status=shared&page=2');
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 7);
  await active
    .locator('.qs-quotes-footer')
    .getByRole('link', { name: 'Previous page', exact: true })
    .click();
  await page.waitForURL(rootUrl + '?status=shared');
  assert.equal(await mobile.locator('.qs-quotes-customer-card').count(), 24);
  assert.equal(documents, 1);
  assert.deepEqual(mutations, []);
  assert.deepEqual(await page.evaluate(() => window.quotationNativeWrites), []);
  assert.deepEqual(errors, []);
  console.log(
    offline ? 'offline' : 'online',
    'quotation directory literal search, root pagination, Shared revision, canonical Final, and Back with one document',
  );
  await page.close();
}
