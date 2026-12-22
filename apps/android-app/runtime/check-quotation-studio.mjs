import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  savedConstructionId,
  savedInteriorId,
  savedIssuedId,
  savedPackageId,
  savedStudios,
  savedStudioDirectory,
} from './quotation-studio-fixture.mjs';

/** Real shared controls + synthetic bridge, with a node-owned store surviving
 * document replacement. JVM tests own grant, membership, and disk durability. */
export async function checkQuotationStudio({ context, offline, dir, shell }) {
  const directory = 'https://local.test/dashboard/quotations';
  const url = (id) => `${directory}/${id}/studio`;
  const generation = 'fixture-saved-studio-generation';
  const owner = 'fixture-saved-studio-owner';
  const options = (data) => ({
    module: 'quotation-workspaces:' + data.revisionId,
    props: data,
    version: 'e'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: { ...shell, currentHref: '/dashboard/quotations' },
  });
  const entries = Object.fromEntries(
    savedStudios.map((data) => [
      url(data.revisionId),
      options(structuredClone(data)),
    ]),
  );
  entries[directory] = {
    module: 'quotations',
    props: savedStudioDirectory,
    version: 'f'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell,
  };
  const store = { rows: [], version: 0, writes: [], reads: 0 };
  const commands = [];
  const errors = [];
  const mutations = [];
  let documents = 0;
  // Same restriction as native packaged workspace documents. about:srcdoc is
  // allowed without enabling HTTP(S), blob, or data iframe documents.
  const csp =
    "connect-src 'self'; media-src 'self' blob: data:; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src about:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
  async function open(address) {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('savedStudioStore', (request) => {
      assert.equal(request.owner, owner);
      if ('rows' in request) {
        assert.equal(request.generation, generation);
        assert.equal(request.version, store.version);
        store.rows = structuredClone(request.rows);
        store.version++;
        store.writes.push(structuredClone(request.rows));
      } else {
        assert.equal(
          'part' in request ||
            'contactDraft' in request ||
            'recovery' in request,
          false,
        );
        store.reads++;
      }
      return {
        id: request.id,
        ok: true,
        rows: structuredClone(store.rows),
        version: store.version,
        generation,
      };
    });
    await page.exposeFunction('savedStudioCommand', (change) => {
      commands.push(structuredClone(change));
      return { queued: true };
    });
    await page.addInitScript((entries) => {
      window.savedStudioEntries = entries;
      window.savedStudioReplies = 0;
      window.businessPhoneEdit = (change) => window.savedStudioCommand(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .savedStudioStore(JSON.parse(raw))
            .then((result) =>
              this.onmessage?.({ data: JSON.stringify(result) }),
            );
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          const target = new URL(request.url);
          const entry = entries[target.origin + target.pathname];
          queueMicrotask(() => {
            this.onmessage?.({
              data: JSON.stringify({
                url: request.url,
                options:
                  request.version === entry?.version
                    ? {
                        unchanged: true,
                        version: entry.version,
                        verified: entry.verified,
                      }
                    : (entry ?? null),
              }),
            });
            window.savedStudioReplies++;
          });
        },
      };
    }, entries);
    await page.route('**/*', async (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method()))
        mutations.push({ method: request.method(), url: target.href });
      if (target.href === address) {
        documents++;
        return route.fulfill({
          contentType: 'text/html',
          headers: { 'Content-Security-Policy': csp },
          body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[target.origin + target.pathname])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^\/workspace\.(js|css)$/.test(target.pathname))
        return route.fulfill({
          body: await readFile(new URL(target.pathname.slice(1), dir)),
          contentType: target.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      errors.push(target.href);
      return route.abort();
    });
    await page.goto(address);
    return page;
  }
  const navigate = async (page, target) => {
    await page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
      link.remove();
    }, target);
    await page.waitForURL(target);
  };
  let page = await open(directory);
  await page
    .locator('.qs-quotes-mobile-list')
    .getByRole('link', { name: 'QT-SAVED-1', exact: true })
    .click();
  await page.waitForURL(url(savedConstructionId));
  let active = page.locator('main.qs-main:visible');
  await active
    .getByRole('combobox', {
      name: 'Select construction quotation package',
      exact: true,
    })
    .waitFor();
  assert.equal(
    await active
      .getByRole('combobox', {
        name: 'Select construction quotation package',
        exact: true,
      })
      .inputValue(),
    savedPackageId,
  );
  assert.equal(
    await active
      .getByRole('spinbutton', { name: 'Ground Floor lengthFeet', exact: true })
      .inputValue(),
    '20',
  );
  assert.equal(store.writes.length, 0);
  await active
    .getByRole('spinbutton', { name: 'Ground Floor lengthFeet', exact: true })
    .fill('24');
  await active
    .getByRole('spinbutton', { name: 'Ground Floor widthFeet', exact: true })
    .fill('');
  // Wait for the existing 200ms draft debounce, while checking actual bridge state.
  for (
    let attempt = 0;
    attempt < 40 && store.rows[0]?.input?.input?.rows?.[0]?.widthFeet !== '';
    attempt++
  )
    await page.waitForTimeout(50);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].kind, 'sft');
  assert.equal(store.rows[0].state, 'draft');
  assert.equal(store.rows[0].input.id, savedConstructionId);
  assert.equal(store.rows[0].input.version, 7);
  assert.equal(store.rows[0].input.input.rows[0].lengthFeet, '24');
  assert.equal(store.rows[0].input.input.rows[0].widthFeet, '');
  assert.equal(
    store.writes.some((rows) => rows.some((row) => row.state !== 'draft')),
    false,
  );
  assert.equal(commands.length, 0);
  assert.equal(documents, 1);
  // A fresh document receives only the durable bridge store, not retained React state.
  await page.close();
  page = await open(url(savedConstructionId));
  active = page.locator('main.qs-main:visible');
  await active
    .getByText(
      'Restored unfinished measurements. Review and save to queue this quotation.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await active
      .getByRole('spinbutton', { name: 'Ground Floor lengthFeet', exact: true })
      .inputValue(),
    '24',
  );
  assert.equal(
    await active
      .getByRole('spinbutton', { name: 'Ground Floor widthFeet', exact: true })
      .inputValue(),
    '',
  );
  await active
    .getByRole('spinbutton', { name: 'Ground Floor widthFeet', exact: true })
    .fill('31');
  await active.locator('[data-studio-save="quote"]').click();
  await active
    .getByText(
      'Saved on this phone. The official PDF is available after sync.',
      { exact: true },
    )
    .waitFor();
  assert.equal(store.rows[0].state, 'pending');
  assert.equal(store.rows[0].input.version, 7);
  assert.equal(store.rows[0].input.input.rows[0].widthFeet, '31');
  const pendingCopy = structuredClone(store.rows);
  await page.evaluate((address) => {
    const entry = window.savedStudioEntries[address];
    entry.version = 'a'.repeat(64);
    entry.props.revisionVersion = 8;
    entry.props.conditions.version = 8;
    entry.props.existingSft.rows[0].lengthFeet = '22';
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: entry.version },
      }),
    );
  }, url(savedConstructionId));
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Ground Floor lengthFeet"]')
        ?.value === '22',
  );
  await active
    .getByRole('spinbutton', { name: 'Ground Floor lengthFeet', exact: true })
    .fill('26');
  await page.waitForTimeout(350);
  assert.deepEqual(store.rows, pendingCopy);
  // Terms and payments retain the exact revision version in the existing command payload.
  await active
    .getByRole('button', { name: 'Terms & Inclusions', exact: true })
    .click();
  const terms = active.getByRole('region', {
    name: 'Quotation terms and inclusions',
    exact: true,
  });
  await terms.getByLabel(/Quotation validity/).fill('2027-02-01');
  await terms
    .getByRole('textbox', { name: /^Inclusions/ })
    .fill('Unsubmitted construction inclusions');
  await navigate(page, url(savedInteriorId) + '?step=files');
  const interiorTerms = active.getByRole('region', {
    name: 'Quotation terms and inclusions',
    exact: true,
  });
  await interiorTerms.getByLabel(/Quotation validity/).fill('2027-02-02');
  await page.goBack();
  await page.waitForURL(url(savedConstructionId));
  assert.equal(
    await terms.getByLabel(/Quotation validity/).inputValue(),
    '2027-02-01',
  );
  assert.equal(
    await terms.getByRole('textbox', { name: /^Inclusions/ }).inputValue(),
    'Unsubmitted construction inclusions',
  );
  await navigate(page, url(savedInteriorId) + '?step=files');
  await interiorTerms.locator('[data-studio-save="files"]').click();
  await interiorTerms
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(commands[0].kind, 'cmd_quote');
  assert.equal(commands[0].record, savedInteriorId);
  assert.equal(JSON.parse(commands[0].patch.payload).version, 7);
  assert.equal(
    JSON.parse(commands[0].patch.payload).conditions.validUntil,
    '2027-02-02',
  );
  await active
    .getByRole('button', { name: 'Payments & Work', exact: true })
    .click();
  await active
    .getByRole('heading', {
      name: 'Interior workflow · Payments & Work',
      exact: true,
    })
    .waitFor();
  await active
    .getByRole('spinbutton', {
      name: 'Payment amount for Fixture agreement building Fixture advance',
      exact: true,
    })
    .fill('60000');
  await active
    .getByRole('button', { name: 'Save payment schedule', exact: true })
    .click();
  await active
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(commands[1].record, savedInteriorId);
  assert.equal(JSON.parse(commands[1].patch.payload).version, 7);
  assert.equal(
    JSON.parse(commands[1].patch.payload).conditions.kind,
    'payments',
  );
  await active.getByRole('button', { name: 'Scope', exact: true }).click();
  await active
    .getByRole('heading', { name: 'Saved quotation items', exact: true })
    .waitFor();
  const preview = active.locator(
    'iframe[title="Live customer quotation PDF preview"]',
  );
  await preview.waitFor({ state: 'visible' });
  assert.equal(await preview.getAttribute('sandbox'), '');
  assert.equal(await preview.getAttribute('src'), null);
  await preview
    .contentFrame()
    .getByRole('heading', {
      name: 'Fixture saved customer proposal',
      exact: true,
    })
    .waitFor();
  await navigate(page, url(savedIssuedId));
  await active
    .getByText(
      'This shared version is protected. Create a new revision before modifying quotation prices.',
      { exact: true },
    )
    .waitFor();
  await active
    .getByRole('heading', {
      name: 'Next: prepare signed agreement',
      exact: true,
    })
    .waitFor();
  await active
    .getByRole('button', { name: 'Edit Quote (New Revision)', exact: true })
    .click();
  await active
    .getByRole('alert')
    .getByText('Open the connected workspace for this action.', { exact: true })
    .waitFor();
  assert.equal(commands.length, 2);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  console.log(
    offline ? 'offline' : 'online',
    'saved quotation shared studio, exact-version unfinished SFT restart, terms/payments, protected revision, and sandboxed local preview with two deliberate documents',
  );
  await page.close();
}
