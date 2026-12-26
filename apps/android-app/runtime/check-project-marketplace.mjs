import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';

/** Synthetic bridge for the actual bundled supplier controls. Canonical order
 * creation, native grants and atomic persistence have independent SQL/JVM tests. */
export async function checkProjectMarketplace({
  context,
  offline,
  dir,
  shell,
}) {
  const organizationId = 'b1000000-0000-4000-8000-000000000001';
  const userId = 'b2000000-0000-4000-8000-000000000002';
  const materialId = 'a1000000-0000-4000-8000-000000000001';
  const productId = 'a2000000-0000-4000-8000-000000000002';
  const otherProductId = 'a3000000-0000-4000-8000-000000000003';
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-project-marketplace';
  const rootUrl =
    'https://local.test/dashboard/projects/' + projectId + '/procurement';
  const detail = structuredClone(projectDetail);
  detail.data.org = organizationId;
  detail.data.flow.userId = userId;
  detail.data.site.materials = [
    {
      id: materialId,
      item: 'Cement for the saved work item',
      quantity: 10,
      unit: 'bags',
      status: 'approved',
      source: '',
      vendor_reference: '',
      marketplace_status: '',
      created_at: '2026-12-20T09:00:00Z',
    },
  ];
  detail.marketplaceRequestAccess = {
    schemaVersion: 1,
    complete: true,
    submit: true,
  };
  detail.marketplaceRequestSources = [
    {
      materialId,
      item: 'Cement for the saved work item',
      quantity: '10.000',
      unit: 'bags',
      context: materialId + ':' + 'a'.repeat(32),
      version: 2,
    },
  ];
  detail.marketplaceRequestOffers = [productId, otherProductId].map(
    (id, index) => ({
      productId: id,
      name: index ? 'Second cement listing' : 'Selected cement listing',
      sku: 'CEMENT-' + index,
      unit: 'bag',
      price: index ? '430.00' : '420.00',
      minQuantity: '1.000',
      currency: 'INR',
      sellerId: 'a4000000-0000-4000-8000-000000000004',
      sellerOrganizationId: 'a5000000-0000-4000-8000-000000000005',
      sellerName: 'Fixture supplier',
      context: id + ':' + 'b'.repeat(32),
      version: 1,
    }),
  );
  detail.marketplaceRequestReason = null;
  const entries = {};
  let version = 0,
    ticket = 0;
  function update() {
    detail.data.marketplaceOffers = detail.marketplaceRequestOffers.map(
      (offer) => ({
        id: offer.productId,
        name: offer.name,
        sku: offer.sku,
        unit: offer.unit,
        price: Number(offer.price),
        minQuantity: Number(offer.minQuantity),
        currency: offer.currency,
        seller: offer.sellerName,
      }),
    );
    entries[rootUrl] = {
      module: 'project-workspaces:' + projectId,
      version: String(++version).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      props: structuredClone(detail),
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
    ticket++;
  }
  update();
  let slot = null,
    full = false,
    loseSave = false,
    loseSubmit = false;
  let holdRestart = false,
    releaseRestart;
  let writes = 0,
    submissions = 0,
    lookups = 0,
    documents = 0;
  const store = { rows: [], version: 0 };
  const history = [],
    traffic = [],
    mutations = [],
    errors = [];
  const source = () => detail.marketplaceRequestSources[0] ?? null;
  const token = () => String(ticket).padStart(64, '0');
  const currentOffers = () =>
    source() ? structuredClone(detail.marketplaceRequestOffers) : [];
  function view() {
    const current = source();
    const savedTarget = slot?.target ?? current;
    assert.ok(savedTarget, 'An absent source requires its retained original');
    const grant =
      detail.marketplaceRequestAccess.complete &&
      detail.marketplaceRequestAccess.submit;
    const sameTarget = isDeepStrictEqual(savedTarget, current);
    const sameOffer =
      !slot?.values.offer ||
      currentOffers().some((offer) =>
        isDeepStrictEqual(offer, slot.values.offer),
      );
    const conflict = !grant || !current || !sameTarget || !sameOffer;
    const status = slot?.status ?? 'draft';
    const canSave =
      grant && Boolean(current) && status === 'draft' && !conflict;
    return {
      supported: true,
      projectId,
      materialId,
      target: structuredClone(savedTarget),
      currentTarget: structuredClone(current),
      token: token(),
      values: structuredClone(slot?.values ?? null),
      currentValues: { offer: null },
      offers: currentOffers(),
      status,
      conflict,
      message: conflict
        ? 'The original supplier terms remain saved for comparison.'
        : '',
      canSave,
      canSubmit: canSave && Boolean(slot?.values.offer),
      canStartCurrent: Boolean(
        grant && current && status === 'done' && !sameTarget,
      ),
      canStartFresh: Boolean(
        grant && current && slot && status === 'draft' && conflict,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectMarketplaceRequestDrafts: 1,
    };
    try {
      const input = request.projectMarketplaceRequestDraft;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push(structuredClone(input));
        if (input.action === 'list') {
          reply.projectMarketplaceRequestDraft = {
            supported: true,
            saved: {
              items: slot
                ? [{ projectId, materialId, item: slot.target.item }]
                : [],
              next: null,
            },
          };
        } else {
          assert.equal(input.projectId, projectId);
          assert.equal(input.materialId, materialId);
          if (input.action === 'history') {
            reply.projectMarketplaceRequestDraft = {
              supported: true,
              projectId,
              materialId,
              history: { items: structuredClone(history), next: null },
            };
          } else {
            if (
              [
                'save',
                'submit',
                'start',
                'startFresh',
                'checkReceipt',
              ].includes(input.action)
            )
              assert.equal(input.token, token());
            if (input.action === 'save') {
              assert.equal(view().canSave, true);
              assert.deepEqual(input.target, source());
              assert.deepEqual(Object.keys(input.values), ['offer']);
              assert.ok(
                input.values.offer === null ||
                  currentOffers().some((offer) =>
                    isDeepStrictEqual(offer, input.values.offer),
                  ),
              );
              if (full)
                throw Error(
                  'Fixture storage is full. The previous supplier choice remains saved.',
                );
              slot = {
                target: structuredClone(source()),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              };
              ticket++;
              writes++;
              if (loseSave) {
                loseSave = false;
                throw Error('Supplier draft acknowledgement was lost.');
              }
            } else if (input.action === 'submit') {
              assert.equal(view().canSubmit, true);
              assert.deepEqual(input.target, source());
              assert.match(input.submission, /^[a-f0-9-]{36}$/);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              store.rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                label: 'Supplier request · Cement',
                projectMarketplaceRequest: {
                  format: 1,
                  sourceId: materialId,
                  epoch: randomUUID(),
                },
                input: {
                  operation: 'marketplace_request',
                  projectId,
                  target: structuredClone(slot.target),
                  values: structuredClone(slot.values),
                },
              });
              store.version++;
              ticket++;
              submissions++;
              if (loseSubmit) {
                loseSubmit = false;
                throw Error('Supplier queue acknowledgement was lost.');
              }
            } else if (
              input.action === 'start' ||
              input.action === 'startFresh'
            ) {
              assert.equal(
                input.action === 'start'
                  ? view().canStartCurrent
                  : view().canStartFresh,
                true,
              );
              assert.deepEqual(input.target, source());
              assert.deepEqual(input.values, { offer: null });
              history.push({
                id: String(history.length + 1).padStart(64, '0'),
                status: slot.status,
                target: structuredClone(slot.target),
                values: structuredClone(slot.values),
              });
              slot = {
                target: structuredClone(source()),
                values: { offer: null },
                status: 'draft',
                submissionId: null,
                receipt: null,
              };
              ticket++;
            } else if (input.action === 'checkReceipt') {
              assert.ok(['sending', 'review'].includes(slot.status));
              lookups++;
            } else assert.equal(input.action, 'read');
            reply.projectMarketplaceRequestDraft = {
              ...view(),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
      } else {
        for (const key of [
          'rows',
          'part',
          'recovery',
          'projectMarketplaceRequestCommand',
          'operationCommand',
          'projectStageLifecycleDraft',
        ])
          assert.equal(
            key in request,
            false,
            'Supplier controls cannot use generic mutation or direct delivery',
          );
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      rows: structuredClone(store.rows),
      version: store.version,
      projectMarketplaceRequestSavedAvailable: Boolean(slot),
    };
  }
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('supplierStore', async (request) => {
      const reply = handle(request);
      if (
        holdRestart &&
        request.projectMarketplaceRequestDraft?.action === 'start'
      ) {
        holdRestart = false;
        await new Promise((resolve) => {
          releaseRestart = resolve;
        });
      }
      return reply;
    });
    await page.exposeFunction('supplierModules', (request) => ({
      url: request.url,
      options: entries[request.url] ?? null,
    }));
    await page.addInitScript(() => {
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .supplierStore(JSON.parse(raw))
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window
            .supplierModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
    });
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method()))
        mutations.push({ method: request.method(), url: url.href });
      if (url.href === rootUrl) {
        documents++;
        return route.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[rootUrl])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^\/workspace\.(js|css)$/.test(url.pathname))
        return route.fulfill({
          body: await readFile(new URL(url.pathname.slice(1), dir)),
          contentType: url.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      if (
        url.pathname ===
        '/dashboard/projects/' +
          projectId +
          '/site/media/99999999-9999-4999-8999-999999999999'
      )
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            'base64',
          ),
        });
      errors.push(url.href);
      return route.abort();
    });
    await page.goto(rootUrl, { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: 'Procurement & Materials', exact: true })
      .waitFor();
    return page;
  }
  const page = await open();
  const active = () => page.locator('main.pv2-page:visible');
  const button = (name) => active().getByRole('button', { name, exact: true });
  const select = () =>
    active().getByRole('combobox', { name: 'Supplier product', exact: true });
  const offerKey = (offer) =>
    offer.productId + ':' + offer.context + ':' + offer.version;
  const currentOfferKey = (id) =>
    offerKey(
      detail.marketplaceRequestOffers.find((offer) => offer.productId === id),
    );
  const openSupplier = () =>
    active()
      .locator('summary')
      .filter({ hasText: 'Find supplier in marketplace' })
      .click();
  const wait = async (
    predicate,
    message = 'Expected supplier draft acknowledgment',
  ) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () => wait(async () => !(await select().isDisabled()));
  const choose = async (id) => {
    await ready();
    await select().selectOption(currentOfferKey(id));
    await wait(() => slot?.values.offer?.productId === id);
    await ready();
  };
  const review = async () => button('Review current supplier request').click();
  assert.equal(
    traffic.length,
    0,
    'Closed supplier controls do not read or write a draft',
  );
  await openSupplier();
  await button('Review saved supplier request').click();
  await ready();
  assert.equal(writes, 0, 'Opening supplier choices never seeds a quote');
  assert.equal(await select().inputValue(), '');
  assert.equal(await button('Queue saved supplier request').isDisabled(), true);
  await choose(productId);
  assert.equal(submissions, 0);
  assert.equal(detail.data.site.materials[0].marketplace_status, '');
  full = true;
  await select().selectOption(currentOfferKey(otherProductId));
  await active()
    .getByText(
      'Fixture storage is full. The previous supplier choice remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(slot.values.offer.productId, productId);
  assert.equal(await select().inputValue(), currentOfferKey(otherProductId));
  assert.equal(await button('Queue saved supplier request').isDisabled(), true);
  full = false;
  await review();
  await ready();
  assert.equal(await select().inputValue(), currentOfferKey(productId));
  loseSave = true;
  await select().selectOption(currentOfferKey(otherProductId));
  await active()
    .getByText('Supplier draft acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(slot.values.offer.productId, otherProductId);
  assert.equal(await button('Queue saved supplier request').isDisabled(), true);
  await review();
  await ready();
  assert.equal(await select().inputValue(), currentOfferKey(otherProductId));
  await choose(productId);
  await page.reload();
  await openSupplier();
  await button('Review saved supplier request').click();
  await ready();
  assert.equal(await select().inputValue(), currentOfferKey(productId));
  const raw = structuredClone(slot.values);
  loseSubmit = true;
  await button('Queue saved supplier request').click();
  await active()
    .getByText('Supplier queue acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 1);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(store.rows[0].input.values, raw);
  assert.equal(await select().isDisabled(), true);
  await review();
  await wait(
    async () => (await button('Queue saved supplier request').count()) === 0,
  );
  assert.equal(await button('Start another supplier request').count(), 0);
  slot.status = 'review';
  store.rows[0].state = 'review';
  ticket++;
  await review();
  await button('Check original supplier request receipt').click();
  await wait(() => lookups === 1);
  assert.equal(submissions, 1);
  assert.deepEqual(slot.values, raw);
  slot.status = 'done';
  store.rows[0].state = 'done';
  slot.receipt = {
    ok: true,
    operation: 'marketplace_request',
    projectId,
    materialId,
    orderId: 'a6000000-0000-4000-8000-000000000006',
    submissionId: slot.submissionId,
    target: structuredClone(slot.target),
    offer: structuredClone(slot.values.offer),
    total: '4200.00',
    status: 'requested',
  };
  store.rows[0].receipt = structuredClone(slot.receipt);
  detail.marketplaceRequestSources = [];
  update();
  await review();
  await wait(
    async () => !(await button('Review current supplier request').isDisabled()),
  );
  await review();
  await wait(
    async () => !(await button('Review current supplier request').isDisabled()),
  );
  assert.equal(await button('Start another supplier request').count(), 0);
  assert.equal(submissions, 1);
  // A later seller rejection restores current demand, but the earlier receipt
  // remains the original requested order and never becomes a new submission.
  detail.data.site.materials[0].marketplace_status = 'rejected';
  detail.marketplaceRequestSources = [
    { ...structuredClone(slot.target), version: 4 },
  ];
  detail.marketplaceRequestOffers[0].price = '450.00';
  detail.marketplaceRequestOffers[0].version = 2;
  update();
  await review();
  await wait(
    async () => !(await button('Review current supplier request').isDisabled()),
  );
  await review();
  await button('Start another supplier request').waitFor();
  assert.deepEqual(
    slot.values,
    raw,
    'Rejection and current price changes preserve the original frozen quote',
  );
  holdRestart = true;
  await button('Start another supplier request').click();
  await wait(() => typeof releaseRestart === 'function');
  assert.equal(await select().inputValue(), 'retained:' + offerKey(raw.offer));
  assert.equal(await select().isDisabled(), true);
  releaseRestart();
  releaseRestart = undefined;
  await wait(
    async () =>
      !(await select().isDisabled()) && (await select().inputValue()) === '',
  );
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].values, raw);
  assert.equal(submissions, 1);
  assert.equal(await button('Queue saved supplier request').isDisabled(), true);
  await choose(productId);
  assert.equal(slot.values.offer.price, '450.00');
  detail.marketplaceRequestOffers[0].price = '460.00';
  detail.marketplaceRequestOffers[0].version = 3;
  update();
  await review();
  await wait(
    async () => !(await button('Review current supplier request').isDisabled()),
  );
  await review();
  await button('Archive unsent copy and choose supplier again').click();
  await wait(
    async () =>
      !(await select().isDisabled()) && (await select().inputValue()) === '',
  );
  assert.equal(history.length, 2);
  assert.equal(history[1].values.offer.price, '450.00');
  assert.equal(submissions, 1);
  assert.deepEqual(store.rows[0].input.values, raw);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' retained supplier requests: raw quote restore, storage/queue reply loss, original receipt, removed source, later rejection and explicit fresh-price choice',
  );
}
