import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';

/** Synthetic bridge for the actual bundled material controls. Canonical order
 * creation, native grants and atomic persistence have independent SQL/JVM tests. */
export async function checkProjectMaterial({ context, offline, dir, shell }) {
  const organizationId = 'b1000000-0000-4000-8000-000000000001';
  const userId = 'b2000000-0000-4000-8000-000000000002';
  const materialId = 'a1000000-0000-4000-8000-000000000001';
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-project-material';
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
  const blank = () => ({
    action: '',
    decision_note: '',
    reference: '',
    delivery_date: '',
    delivery_window: 'evening',
    order_amount: '',
    received_quantity: '',
  });
  detail.materialTransitionAccess = {
    schemaVersion: 1,
    complete: true,
    submit: true,
  };
  detail.materialTransitionSources = [
    {
      materialId,
      item: 'Cement for the saved work item',
      quantity: '10.000',
      unit: 'bags',
      context: materialId + ':' + 'a'.repeat(32),
      version: 2,
      status: 'approved',
      source: 'undecided',
      reference: '',
      deliveryDate: null,
      deliveryWindow: null,
      orderAmount: null,
      receivedQuantity: null,
      decisionNote: null,
      marketplaceOrderId: null,
      marketplaceStatus: null,
      actions: ['place_outside_order'],
      blockers: [],
      currentValues: blank(),
    },
  ];
  detail.materialTransitionPolicy = {
    today: '2026-12-23',
    minDate: '2026-12-23',
    maxDate: '2027-12-23',
  };
  detail.materialTransitionReason = null;
  // Only bridge validation is simulated here; SQL and native suites independently
  // prove authority, exact decimal outcomes, atomicity and original receipts.
  const schema = await build({
    entryPoints: [
      fileURLToPath(
        new URL(
          '../../business-app/src/app/dashboard/projects/project-material-transition-schema.ts',
          import.meta.url,
        ),
      ),
    ],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { validateProjectMaterialTransitionSubmission } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(schema.outputFiles[0].contents).toString('base64')
  );
  const entries = {};
  let version = 0,
    ticket = 0;
  function update() {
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
  let holdReference = null,
    releaseSave;
  let writes = 0,
    submissions = 0,
    lookups = 0,
    documents = 0;
  const store = { rows: [], version: 0 };
  const history = [],
    traffic = [],
    mutations = [],
    errors = [];
  const source = () => detail.materialTransitionSources[0] ?? null;
  const token = () => String(ticket).padStart(64, '0');
  const target = () => {
    const value = source();
    if (!value) return null;
    const exact = { ...value };
    delete exact.actions;
    delete exact.blockers;
    delete exact.currentValues;
    return exact;
  };
  function view() {
    const current = target(),
      original = slot?.target ?? current;
    assert.ok(original, 'An absent source requires the retained original');
    const grant =
      detail.materialTransitionAccess.complete &&
      detail.materialTransitionAccess.submit;
    const same = isDeepStrictEqual(original, current),
      status = slot?.status ?? 'draft';
    const conflict = !grant || !current || !same;
    const canSave = Boolean(
      grant && current && status === 'draft' && !conflict,
    );
    let canSubmit = false;
    if (
      canSave &&
      slot?.values &&
      source().actions.includes(slot.values.action)
    )
      try {
        validateProjectMaterialTransitionSubmission(
          projectId,
          current,
          slot.values,
          detail.materialTransitionPolicy,
        );
        canSubmit = true;
      } catch {}
    return {
      supported: true,
      projectId,
      materialId,
      target: structuredClone(original),
      currentTarget: structuredClone(current),
      policy: structuredClone(current ? detail.materialTransitionPolicy : null),
      token: token(),
      values: structuredClone(slot?.values ?? null),
      currentValues: structuredClone(
        source()?.currentValues ?? { ...blank(), delivery_window: '' },
      ),
      actions: structuredClone(source()?.actions ?? []),
      status,
      conflict,
      message: conflict
        ? 'The original material command remains saved for comparison.'
        : '',
      canSave,
      canSubmit,
      canStartCurrent: Boolean(grant && current && status === 'done' && !same),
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
      projectMaterialTransitionDrafts: 1,
    };
    try {
      const input = request.projectMaterialTransitionDraft;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push(structuredClone(input));
        if (input.action === 'list') {
          reply.projectMaterialTransitionDraft = {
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
            reply.projectMaterialTransitionDraft = {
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
              assert.deepEqual(input.target, target());
              assert.deepEqual(
                Object.keys(input.values).sort(),
                Object.keys(blank()).sort(),
              );
              if (full)
                throw Error(
                  'Fixture storage is full. The previous material details remain saved.',
                );
              slot = {
                target: structuredClone(target()),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              };
              ticket++;
              writes++;
              if (loseSave) {
                loseSave = false;
                throw Error('Material draft acknowledgement was lost.');
              }
            } else if (input.action === 'submit') {
              assert.equal(view().canSubmit, true);
              assert.deepEqual(input.target, target());
              assert.match(input.submission, /^[a-f0-9-]{36}$/);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              store.rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                label: 'Material request · Cement',
                projectMaterialTransition: {
                  format: 1,
                  sourceId: materialId,
                  epoch: randomUUID(),
                },
                input: {
                  operation: 'material_transition',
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
                throw Error('Material queue acknowledgement was lost.');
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
              assert.deepEqual(input.target, target());
              assert.deepEqual(input.values, source().currentValues);
              history.push({
                id: String(history.length + 1).padStart(64, '0'),
                status: slot.status,
                target: structuredClone(slot.target),
                values: structuredClone(slot.values),
              });
              slot = {
                target: structuredClone(target()),
                values: structuredClone(source().currentValues),
                status: 'draft',
                submissionId: null,
                receipt: null,
              };
              ticket++;
            } else if (input.action === 'checkReceipt') {
              assert.ok(['sending', 'review'].includes(slot.status));
              lookups++;
            } else assert.equal(input.action, 'read');
            reply.projectMaterialTransitionDraft = {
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
          'projectMaterialTransitionCommand',
          'operationCommand',
          'projectStageLifecycleDraft',
        ])
          assert.equal(
            key in request,
            false,
            'Material controls cannot use generic mutation or direct delivery',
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
      projectMaterialTransitionSavedAvailable: Boolean(slot),
    };
  }
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('materialStore', async (request) => {
      const reply = handle(request);
      if (
        request.projectMaterialTransitionDraft?.action === 'save' &&
        request.projectMaterialTransitionDraft.values.reference ===
          holdReference
      ) {
        holdReference = null;
        await new Promise((resolve) => {
          releaseSave = resolve;
        });
      }
      if (
        holdRestart &&
        request.projectMaterialTransitionDraft?.action === 'start'
      ) {
        holdRestart = false;
        await new Promise((resolve) => {
          releaseRestart = resolve;
        });
      }
      return reply;
    });
    await page.exposeFunction('materialModules', (request) => ({
      url: request.url,
      options: entries[request.url] ?? null,
    }));
    await page.addInitScript(() => {
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .materialStore(JSON.parse(raw))
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window
            .materialModules(request)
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
  const field = (name) => active().getByRole('textbox', { name, exact: true });
  const action = () =>
    active().getByRole('combobox', { name: 'Material action', exact: true });
  const queue = () => button('Queue saved material command');
  const wait = async (
    predicate,
    message = 'Expected material storage acknowledgement',
  ) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () =>
    wait(
      async () =>
        !(await action().isDisabled()) &&
        !(await button('Review current material source').isDisabled()),
    );
  const openMaterial = () =>
    active()
      .locator('summary')
      .filter({ hasText: 'Material decision & delivery' })
      .click();
  const review = async () => {
    await button('Review current material source').click();
    await wait(
      async () =>
        !(await button('Review current material source').isDisabled()),
    );
  };
  const reviewChanged = async () => {
    await review();
    await review();
  };
  const fill = async (label, key, value) => {
    await ready();
    await field(label).fill(value);
    await wait(() => slot?.values[key] === value);
    await ready();
  };
  assert.equal(
    traffic.length,
    0,
    'Closed material controls do not read or create a draft',
  );
  await openMaterial();
  await button('Review saved material command').click();
  await ready();
  assert.equal(writes, 0, 'Opening material controls never creates an order');
  assert.equal(await action().inputValue(), '');
  assert.equal(await queue().isDisabled(), true);
  await action().selectOption('place_outside_order');
  await wait(() => slot?.values.action === 'place_outside_order');
  const reference = '\u00a0 Supplier / order 001 \u00a0';
  await fill('Outside supplier / order reference', 'reference', reference);
  await fill('Order amount (₹)', 'order_amount', '1e');
  await fill('Expected delivery date', 'delivery_date', '2026-12-');
  assert.equal(await queue().isDisabled(), true);
  assert.equal(submissions, 0);
  await page.reload();
  await openMaterial();
  await button('Review saved material command').click();
  await ready();
  assert.equal(await field('Order amount (₹)').inputValue(), '1e');
  assert.equal(await field('Expected delivery date').inputValue(), '2026-12-');
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    reference,
  );
  assert.equal(await queue().isDisabled(), true);
  await fill('Order amount (₹)', 'order_amount', ' 00123.40 ');
  await fill('Expected delivery date', 'delivery_date', '2026-12-24');
  await active()
    .getByRole('combobox', { name: 'Delivery time window', exact: true })
    .selectOption('morning');
  await wait(() => slot.values.delivery_window === 'morning');
  await ready();
  assert.equal(await queue().isDisabled(), false);
  // A→B→A while B's durable acknowledgement is delayed must save the final A.
  holdReference = '  Supplier B / order 002  ';
  await field('Outside supplier / order reference').fill(holdReference);
  await wait(() => typeof releaseSave === 'function');
  await field('Outside supplier / order reference').fill(reference);
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    reference,
  );
  assert.equal(await queue().isDisabled(), true);
  releaseSave();
  releaseSave = undefined;
  await wait(() => slot.values.reference === reference);
  await ready();
  full = true;
  await field('Outside supplier / order reference').fill(
    'Visible unsaved storage tail',
  );
  await active()
    .getByText(
      'Fixture storage is full. The previous material details remain saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(slot.values.reference, reference);
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    'Visible unsaved storage tail',
  );
  assert.equal(await queue().isDisabled(), true);
  full = false;
  await review();
  await ready();
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    reference,
  );
  loseSave = true;
  await field('Outside supplier / order reference').fill(
    '  Save survived a lost reply  ',
  );
  await active()
    .getByText('Material draft acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(slot.values.reference, '  Save survived a lost reply  ');
  assert.equal(await queue().isDisabled(), true);
  await review();
  await ready();
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    '  Save survived a lost reply  ',
  );
  await fill('Outside supplier / order reference', 'reference', reference);
  // A new server day changes eligibility, never the user's retained date text.
  detail.materialTransitionPolicy = {
    today: '2026-12-25',
    minDate: '2026-12-25',
    maxDate: '2027-12-25',
  };
  update();
  await reviewChanged();
  await ready();
  assert.equal(slot.values.delivery_date, '2026-12-24');
  assert.equal(
    await field('Expected delivery date').inputValue(),
    '2026-12-24',
  );
  assert.equal(await queue().isDisabled(), true);
  await fill('Expected delivery date', 'delivery_date', '2026-12-26');
  const raw = structuredClone(slot.values);
  const originalTarget = structuredClone(slot.target);
  loseSubmit = true;
  await queue().click();
  await active()
    .getByText('Material queue acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 1);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(store.rows[0].input.values, raw);
  assert.deepEqual(store.rows[0].input.target, originalTarget);
  assert.equal(
    detail.data.site.materials[0].status,
    'approved',
    'Queueing does not fabricate a canonical order',
  );
  assert.equal(await action().isDisabled(), true);
  const submissionId = slot.submissionId;
  await review();
  assert.equal(await queue().count(), 0);
  assert.equal(await button('Start another material command').count(), 0);
  slot.status = 'review';
  store.rows[0].state = 'review';
  ticket++;
  detail.materialTransitionPolicy = {
    today: '2027-01-01',
    minDate: '2027-01-01',
    maxDate: '2028-01-01',
  };
  update();
  await reviewChanged();
  await button('Check original material receipt').click();
  await wait(() => lookups === 1);
  assert.equal(
    submissions,
    1,
    'A missing old receipt cannot replay the material command',
  );
  assert.equal(slot.submissionId, submissionId);
  assert.deepEqual(
    slot.values,
    raw,
    'Receipt lookup retains the original date outside the current policy',
  );
  slot.status = 'done';
  store.rows[0].state = 'done';
  slot.receipt = {
    ok: true,
    operation: 'material_transition',
    projectId,
    materialId,
    submissionId,
    target: structuredClone(originalTarget),
    values: structuredClone(raw),
    result: {
      status: 'ordered',
      source: 'outside',
      reference: reference.trim(),
      deliveryDate: '2026-12-26',
      deliveryWindow: 'morning',
      orderAmount: '123.40',
      receivedQuantity: null,
      decisionNote: null,
      marketplaceOrderId: null,
      marketplaceStatus: null,
    },
  };
  store.rows[0].receipt = structuredClone(slot.receipt);
  detail.materialTransitionSources = [];
  detail.data.site.materials = [];
  update();
  await reviewChanged();
  await active()
    .getByText(
      'No current editable material source is available. Original commands remain available for review.',
      { exact: true },
    )
    .waitFor();
  await active()
    .getByText('Original material action acknowledged:', { exact: false })
    .waitFor();
  assert.equal(await button('Start another material command').count(), 0);
  assert.equal(slot.submissionId, submissionId);
  assert.deepEqual(slot.values, raw);
  // Returning current authority seeds a new draft only after an explicit restart
  // acknowledgement; the immutable first command remains in its own history.
  const nextTarget = { ...originalTarget, ...slot.receipt.result, version: 3 };
  const seed = {
    action: '',
    decision_note: '',
    reference: nextTarget.reference,
    delivery_date: nextTarget.deliveryDate,
    delivery_window: nextTarget.deliveryWindow,
    order_amount: nextTarget.orderAmount,
    received_quantity: '',
  };
  detail.materialTransitionSources = [
    {
      ...nextTarget,
      actions: ['update_eta', 'confirm_received', 'order_amount'],
      blockers: [],
      currentValues: seed,
    },
  ];
  detail.data.site.materials = [
    {
      id: materialId,
      item: nextTarget.item,
      quantity: 10,
      unit: 'bags',
      status: 'ordered',
      source: 'outside',
      vendor_reference: nextTarget.reference,
      marketplace_status: '',
    },
  ];
  update();
  await reviewChanged();
  await button('Start another material command').waitFor();
  assert.deepEqual(slot.values, raw);
  holdRestart = true;
  await button('Start another material command').click();
  await wait(() => typeof releaseRestart === 'function');
  assert.equal(await field('Order amount (₹)').inputValue(), raw.order_amount);
  assert.equal(
    await field('Outside supplier / order reference').inputValue(),
    raw.reference,
  );
  assert.equal(await action().isDisabled(), true);
  releaseRestart();
  releaseRestart = undefined;
  await ready();
  assert.equal(await action().inputValue(), '');
  assert.deepEqual(slot.values, seed);
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].values, raw);
  assert.deepEqual(history[0].target, originalTarget);
  assert.equal(await queue().isDisabled(), true);
  await action().selectOption('order_amount');
  await wait(() => slot.values.action === 'order_amount');
  await fill('Order amount (₹)', 'order_amount', ' 00098.70 ');
  assert.equal(
    await queue().isDisabled(),
    false,
    'An unrelated amount action does not reinterpret the retained stale delivery date',
  );
  assert.equal(slot.values.delivery_date, '2026-12-26');
  const secondRaw = structuredClone(slot.values);
  // Another canonical change requires an explicit archive before it can receive
  // this draft, even if the user previously selected a valid amount action.
  detail.materialTransitionSources[0] = {
    ...detail.materialTransitionSources[0],
    version: 4,
    reference: 'Current order reference',
    currentValues: { ...seed, reference: 'Current order reference' },
  };
  update();
  await reviewChanged();
  await button('Archive unsent material copy and start again').click();
  await ready();
  assert.equal(await action().inputValue(), '');
  assert.equal(history.length, 2);
  assert.deepEqual(history[1].values, secondRaw);
  assert.equal(slot.values.reference, 'Current order reference');
  assert.equal(submissions, 1);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(store.rows[0].input.values, raw);
  assert.equal(store.rows[0].key, submissionId);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' retained material commands: raw decimal/date restore, delayed A→B→A, storage/reply loss, date-policy review, immutable receipt after removal, explicit current-source restart and archive',
  );
}
