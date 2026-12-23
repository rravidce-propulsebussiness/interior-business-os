import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';

/** Real bundled React and native bridge; synthetic original storage is isolated
 * from the independent native ownership/receipt-only delivery tests. */
export async function checkProtectedOriginals({
  context,
  offline,
  dir,
  shell,
}) {
  const bundle = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/protected-original.test-fixtures.ts';",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { originalView, originalReview, originalDone, archive } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  );
  const company = originalView('company'),
    branding = originalView('branding'),
    material = originalReview('material'),
    cash = originalView('cash');
  company.values.tradeName = '  Protected company before menu change  ';
  branding.values.validityDays = '1e';
  cash.values.amount = '  00unfinished.  ';
  cash.values.paid_date = '2026-12-';
  const permission = {
    ...originalView('permission'),
    status: 'history',
    target: null,
    values: null,
  };
  const secondCash = structuredClone(cash);
  secondCash.ref.sourceMenu = 'f'.repeat(64);
  secondCash.values.note = '  A different saved workspace\n';
  const originals = [company, branding, material, permission, cash, secondCash];
  const titles = [
    'Earlier company text',
    'Earlier branding image',
    'Earlier material decision',
    'Earlier ordering history',
    'Earlier cash preparation',
    'Other workspace cash preparation',
  ];
  const history = Array.from({ length: 5 }, (_, index) => ({
    ...archive(
      index === 0 ? originalDone('branding') : originalView('branding'),
    ),
    id: String(index + 1).repeat(64),
  }));
  history[4] = {
    ...archive(originalDone('branding')),
    id: '5'.repeat(64),
    status: 'cancelled',
    receipt: null,
  };
  const owner =
    '22222222-2222-4222-8222-222222222222:' + company.ref.organizationId;
  const url = 'https://local.test/dashboard/projects/' + projectId + '/team';
  const detail = structuredClone(projectDetail);
  detail.data.org = company.ref.organizationId;
  detail.data.site.canManage = false;
  detail.data.site.materials = [];
  detail.data.site.media = [];
  detail.clientAccess = null;
  let version = 1,
    documents = 0,
    generation = 'protected-originals-fixture',
    allowed = true,
    lookups = 0;
  let loseReceipt = false,
    wrongSource = false,
    generationMismatch = false,
    holdRead = false,
    heldReply = null;
  const traffic = [],
    requests = [],
    errors = [],
    network = [];
  const rows = [
    {
      key: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      kind: 'site',
      state: 'draft',
      label: 'Earlier project role preparation',
      input: {
        operation: 'role',
        projectId,
        values: { user_id: '  unfinished employee  ', role: 'site_engineer' },
        target: {},
      },
    },
  ];
  const identity = (ref) => JSON.stringify(ref);
  const find = (ref) => {
    const value = originals.find(
      (item) => identity(item.ref) === identity(ref),
    );
    assert.ok(value, 'Only an exact prior workspace reference can be read');
    return value;
  };
  const options = () => ({
    module: 'project-workspaces:' + projectId,
    version: String(version).padStart(64, '0'),
    verified: Date.now(),
    persistViews: true,
    props: structuredClone(detail),
    shell: { ...shell, currentHref: '/dashboard/projects' },
  });
  function handle(request) {
    requests.push(structuredClone(request));
    const reply = {
      id: request.id,
      ok: true,
      generation,
      protectedOriginals: 1,
      protectedOriginalsAvailable: allowed,
      rows: structuredClone(rows),
      version: 0,
    };
    try {
      assert.equal(request.owner, owner);
      for (const key of [
        'rows',
        'part',
        'recovery',
        'companySettingsDraft',
        'companySettingsAttachment',
        'projectMaterialTransitionDraft',
        'projectProcurementDraft',
      ])
        assert.equal(
          key in request,
          false,
          'Protected originals have no writer or attachment channel',
        );
      const input = request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current read access was revoked');
        traffic.push(structuredClone(input));
        if (input.action === 'list') {
          assert.deepEqual(
            Object.keys(input).sort(),
            input.cursor ? ['action', 'cursor'] : ['action'],
          );
          assert.ok(
            input.cursor === undefined ||
              input.cursor === 'inventory:originals:4',
          );
          const offset = input.cursor ? 4 : 0;
          reply.protectedOriginal = {
            supported: true,
            saved: {
              items: originals.slice(offset, offset + 4).map((view, index) => ({
                ref: view.ref,
                title: titles[offset + index],
                status: view.status,
                hasHistory: view.hasHistory,
              })),
              nextCursor: offset === 0 ? 'inventory:originals:4' : null,
            },
          };
        } else {
          const view = find(input.ref);
          if (input.action === 'history') {
            assert.equal(identity(view.ref), identity(branding.ref));
            assert.ok(
              input.cursor === undefined ||
                input.cursor === 'inventory:branding-history:4',
            );
            const offset = input.cursor ? 4 : 0;
            reply.protectedOriginal = {
              supported: true,
              ref: view.ref,
              history: {
                items: history.slice(offset, offset + 4),
                nextCursor:
                  offset === 0 ? 'inventory:branding-history:4' : null,
              },
            };
          } else {
            if (input.action === 'checkReceipt') {
              assert.deepEqual(Object.keys(input).sort(), [
                'action',
                'ref',
                'token',
              ]);
              assert.equal(view.canCheckReceipt, true);
              assert.equal(input.token, view.token);
              lookups++;
              const oldRef = structuredClone(view.ref);
              Object.assign(view, originalDone('material'), {
                ref: oldRef,
                token: 'd'.repeat(64),
              });
              if (loseReceipt) {
                loseReceipt = false;
                throw Error('Receipt-only lookup response lost');
              }
            } else assert.equal(input.action, 'read');
            reply.protectedOriginal = {
              ...structuredClone(view),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
            if (wrongSource) {
              wrongSource = false;
              reply.protectedOriginal.ref.sourceMenu = '9'.repeat(64);
            }
          }
        }
        if (generationMismatch) {
          generationMismatch = false;
          reply.generation = generation + ':changed';
        }
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return reply;
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('protectedStore', async (request) => {
    const reply = handle(request);
    if (holdRead && request.protectedOriginal?.action === 'read') {
      holdRead = false;
      await new Promise((resolve) => {
        heldReply = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('protectedModules', (request) => ({
    url: request.url,
    options: request.url === url ? options() : null,
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .protectedStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .protectedModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      target = new URL(request.url());
    if (target.href === url) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(options())}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(target.pathname))
      return route.fulfill({
        contentType: target.pathname.endsWith('.js')
          ? 'text/javascript'
          : 'text/css',
        body: await readFile(new URL(target.pathname.slice(1), dir)),
      });
    network.push(request.method() + ' ' + target.href);
    return route.abort();
  });
  const wait = async (predicate, label) => {
    for (let index = 0; index < 180; index++) {
      if (await predicate()) return;
      await page.waitForTimeout(30);
    }
    assert.ok(await predicate(), label);
  };
  const saves = () => page.getByRole('complementary', { name: 'Phone saves' });
  const protectedList = () =>
    saves()
      .locator('details')
      .filter({
        has: page.locator('summary', {
          hasText: /^Protected originals from earlier workspaces$/,
        }),
      })
      .first();
  const original = (title) =>
    protectedList()
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const inspect = async (title) => {
    const item = original(title);
    await item
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    return item;
  };
  await page.goto(url);
  await page
    .getByRole('heading', { name: 'Team & Access', exact: true })
    .waitFor();
  await saves().waitFor();
  assert.equal(
    traffic.length,
    0,
    'Mount never lists originals or checks their receipts',
  );
  assert.equal(
    await page
      .locator('summary')
      .filter({ hasText: /^Share with client$/ })
      .count(),
    0,
    'A customer ID alone cannot expose an empty sharing drawer',
  );
  await saves()
    .locator('summary')
    .filter({ hasText: /^Review / })
    .first()
    .click();
  assert.ok((await saves().textContent()).includes('  unfinished employee  '));
  assert.equal(
    await saves()
      .getByRole('button', { name: 'Submit online', exact: true })
      .count(),
    0,
  );
  await protectedList().locator('summary').first().click();
  await protectedList()
    .getByRole('button', { name: 'Find protected originals', exact: true })
    .click();
  await original(titles[0]).waitFor();
  assert.equal(traffic.filter((input) => input.action === 'read').length, 0);
  await protectedList()
    .getByRole('button', { name: 'Find more protected originals', exact: true })
    .click();
  await original(titles[5]).waitFor();
  assert.equal(
    await protectedList().locator('article').count(),
    6,
    'Two prior menus for the same source remain distinct',
  );
  const brand = await inspect(titles[1]);
  await brand.getByRole('heading', { name: 'Original image files' }).waitFor();
  assert.ok((await brand.innerText()).includes('"bytes": 64'));
  assert.ok((await brand.innerText()).includes('1e'));
  assert.equal(
    await brand.locator('input,textarea,select,form,img').count(),
    0,
  );
  await brand
    .getByRole('button', { name: 'Inspect original history', exact: true })
    .click();
  await brand
    .getByRole('button', { name: 'Inspect more original history', exact: true })
    .click();
  await wait(
    async () =>
      (await brand
        .locator('summary')
        .filter({ hasText: /^Earlier original/ })
        .count()) === 5,
    'The second history page is rendered before counting its entries',
  );
  assert.equal(
    await brand
      .locator('summary')
      .filter({ hasText: /^Earlier original/ })
      .count(),
    5,
  );
  assert.equal(
    lookups,
    0,
    'Reading originals and archives never requests a receipt',
  );
  const payment = await inspect(titles[4]);
  await wait(
    async () => (await payment.innerText()).includes('00unfinished.'),
    'Original partial cash amount is visible',
  );
  assert.ok((await payment.innerText()).includes('2026-12-'));
  const otherCash = await inspect(titles[5]);
  await wait(
    async () =>
      (await otherCash.innerText()).includes('A different saved workspace'),
    'Other menu keeps its own original',
  );
  const decision = await inspect(titles[2]);
  await decision
    .getByRole('button', { name: 'Check original receipt', exact: true })
    .waitFor();
  loseReceipt = true;
  await decision
    .getByRole('button', { name: 'Check original receipt', exact: true })
    .click();
  await decision
    .getByRole('status')
    .filter({ hasText: 'not confirmed' })
    .waitFor();
  assert.equal(lookups, 1);
  assert.equal(
    await decision
      .getByRole('region', { name: 'Protected original details' })
      .count(),
    0,
  );
  await inspect(titles[2]);
  await decision
    .locator('summary')
    .filter({ hasText: /^Original acknowledgement$/ })
    .waitFor();
  assert.equal(
    await decision
      .getByRole('button', { name: 'Check original receipt', exact: true })
      .count(),
    0,
  );
  assert.equal(
    lookups,
    1,
    'Reopening after a lost response is a read, not another lookup',
  );
  assert.ok((await decision.innerText()).includes('Supplier quote / PO 01'));
  const first = original(titles[0]);
  wrongSource = true;
  await inspect(titles[0]);
  await first
    .getByRole('status')
    .filter({ hasText: 'could not be verified' })
    .waitFor();
  assert.equal(
    await first
      .getByRole('region', { name: 'Protected original details' })
      .count(),
    0,
  );
  await inspect(titles[0]);
  await wait(
    async () =>
      (await first.innerText()).includes(
        'Protected company before menu change',
      ),
    'Original recovers only under its exact menu identity',
  );
  generationMismatch = true;
  await first
    .getByRole('button', { name: 'Read original status', exact: true })
    .click();
  await first
    .getByRole('status')
    .filter({ hasText: 'workspace changed' })
    .waitFor();
  assert.equal(
    await first
      .getByRole('region', { name: 'Protected original details' })
      .count(),
    0,
  );
  await inspect(titles[0]);
  await wait(
    async () =>
      (await first.innerText()).includes(
        'Protected company before menu change',
      ),
    'A fresh reader can reauthorize',
  );
  allowed = false;
  await first
    .getByRole('button', { name: 'Read original status', exact: true })
    .click();
  await first.getByRole('status').filter({ hasText: 'revoked' }).waitFor();
  assert.equal(
    await first
      .getByRole('region', { name: 'Protected original details' })
      .count(),
    0,
  );
  allowed = true;
  detail.clientAccess = {
    customerId: detail.data.project.customerId,
    customerEmail: 'client@example.test',
    projects: [{ id: projectId, name: detail.data.project.name }],
    existing: [],
    lockedProject: true,
  };
  version++;
  const beforeReload = traffic.length;
  await page.reload();
  await saves().waitFor();
  assert.equal(
    traffic.length,
    beforeReload,
    'Reload does not inspect an original automatically',
  );
  await page
    .locator('summary')
    .filter({ hasText: /^Share with client$/ })
    .click();
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Client email', exact: true })
      .inputValue(),
    'client@example.test',
  );
  await protectedList().locator('summary').first().click();
  await protectedList()
    .getByRole('button', { name: 'Find protected originals', exact: true })
    .click();
  await original(titles[0]).waitFor();
  holdRead = true;
  await inspect(titles[0]);
  await wait(
    () => heldReply !== null,
    'Original read is held for access-change check',
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-access-revoked')),
  );
  heldReply();
  heldReply = null;
  await wait(
    async () =>
      !(await page.locator('body').innerText()).includes(
        'Protected company before menu change',
      ),
    'Late reply cannot restore revoked original text',
  );
  assert.deepEqual(
    network,
    [],
    'Protected inspection never calls HTTP or reads image bytes',
  );
  assert.deepEqual(errors, []);
  assert.equal(
    documents,
    2,
    'Only the explicit reload opens a second document',
  );
  assert.ok(
    traffic.every((input) =>
      ['list', 'read', 'history', 'checkReceipt'].includes(input.action),
    ),
  );
  assert.equal(
    traffic.filter((input) => input.action === 'checkReceipt').length,
    1,
  );
  assert.deepEqual(rows[0].input.values, {
    user_id: '  unfinished employee  ',
    role: 'site_engineer',
  });
  assert.ok(
    requests.length > traffic.length,
    'Each native channel includes its current owner/generation handshake',
  );
  await page.close();
  console.log(
    `Protected originals ${offline ? 'offline' : 'online'}: exact prior-menu text, image metadata, history pagination, lost receipt response, current-read revocation, and sharing discovery passed`,
  );
}
