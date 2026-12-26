import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Actual bundled shared controls. Native persistence and canonical SQL have
 * independent functional/race suites; this fixture never contacts a server. */
export async function checkOperationRequest({ context, offline, dir, shell }) {
  const bundle = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/operations/operation-request-ui.test-fixtures.ts'; export * from '../../business-app/src/app/dashboard/operations/operation-request-schema.ts'; export * from '../../business-app/src/app/dashboard/operations/operation-request-model.ts';",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const {
    requestWorkspace,
    requestSubmittedView,
    requestExactReceipt,
    requestLegacyProtectedView,
    newOperationRequestForm,
    operationRequestCommand,
    operationRequestOriginalSchema,
    sameOperationRequestSource,
    sameOperationRequestChoices,
  } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  );
  const workspace = requestWorkspace(),
    projectId = workspace.projectId,
    requestId = workspace.sources[0].target.requestId;
  const owner =
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:' + workspace.organizationId;
  const chooserUrl =
    'https://local.test/dashboard/operations/command/request_create';
  const createUrl = chooserUrl + '?project=' + projectId;
  const detailUrl =
    'https://local.test/dashboard/operations/material_issue_requests/' +
    requestId;
  const commandUrl = (operation) =>
    'https://local.test/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    '&id=' +
    requestId;
  const otherItem = 'abababab-abab-4bab-8bab-abababababab',
    otherMaterial = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  workspace.sources[0].status = 'approved';
  workspace.sources[0].items[0].approvedQuantity = '2.000000';
  workspace.sources[0].items.push({
    ...workspace.sources[0].items[0],
    id: otherItem,
    variantId: otherMaterial,
    quantity: '5.000000',
    approvedQuantity: '1.000000',
  });
  workspace.choices.materials.push({
    ...workspace.choices.materials[0],
    id: otherMaterial,
    conversionId: otherItem,
    label: 'Second material',
  });
  const slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map();
  const traffic = [],
    requests = [],
    errors = [],
    network = [],
    moduleReads = [];
  const legacy = requestLegacyProtectedView();
  const oldTyped = requestSubmittedView('request_approve');
  const priorRequestId = '13131313-1313-4313-8313-131313131313';
  oldTyped.recordId = priorRequestId;
  oldTyped.target.requestId = priorRequestId;
  const protectedView = {
    supported: true,
    ref: {
      family: 'operation_request',
      sourceMenu: 'c'.repeat(64),
      operation: oldTyped.operation,
      projectId,
      recordId: priorRequestId,
    },
    token: 'd'.repeat(64),
    status: 'review',
    target: oldTyped.target,
    values: oldTyped.values,
    submissionId: oldTyped.submissionId,
    receipt: null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: true,
    hasHistory: false,
    message: 'Exact old-menu request',
  };
  const protectedOriginals = [protectedView, legacy];
  const store = {
    version: 0,
    rows: [
      {
        key: legacy.ref.key,
        kind: 'record',
        state: 'done',
        label: 'Earlier acknowledged request creation',
        input: structuredClone(legacy.legacyInput),
      },
    ],
  };
  let version = 1,
    generation = 'request-fixture',
    documents = 0,
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    holdReason = null,
    releaseSave;
  const digest = (value) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const key = (i) => [i.operation, i.projectId, i.recordId].join(':');
  const identity = (input) => ({
    operation: input.operation,
    projectId: input.projectId,
    recordId: input.recordId,
  });
  const source = (i) =>
    i.operation === 'request_create'
      ? workspace.creation
      : (workspace.sources.find((s) => s.target.requestId === i.recordId) ??
        null);
  const currentChoices = (i) =>
    source(i) ? workspace.choices : { stores: [], sites: [], materials: [] };
  const token = (i) =>
    digest([i, source(i), currentChoices(i), slots.get(key(i)) ?? null]);
  function view(i) {
    const slot = slots.get(key(i)),
      current = source(i),
      original = slot?.source ?? current;
    assert.ok(
      original,
      'A missing current source requires its retained original',
    );
    const choices = slot?.choices ?? currentChoices(i),
      status = slot?.status ?? 'draft';
    const same =
      sameOperationRequestSource(original, current) &&
      sameOperationRequestChoices(choices, currentChoices(i));
    const grant =
      workspace.access.complete &&
      workspace.access.submit &&
      current?.actions.includes(i.operation);
    const canSave = Boolean(grant && same && status === 'draft');
    return {
      supported: true,
      ...i,
      token: token(i),
      target: structuredClone(original.target),
      currentTarget: structuredClone(current?.target ?? null),
      source: structuredClone(original),
      currentSource: structuredClone(current),
      choices: structuredClone(choices),
      currentChoices: structuredClone(currentChoices(i)),
      values: structuredClone(slot?.values ?? null),
      currentValues: newOperationRequestForm(i.operation, current ?? undefined),
      status,
      conflict: !same || !grant,
      message: '',
      canSave,
      canSubmit: Boolean(
        canSave &&
        slot &&
        operationRequestCommand(
          i.operation,
          i.projectId,
          original.target,
          slot.values,
          original,
          choices,
        ),
      ),
      canStartFresh: Boolean(grant && status === 'draft' && slot && !same),
      canStartCurrent: Boolean(
        i.operation !== 'request_create' && grant && status === 'done' && !same,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function options(url) {
    const parsed = new URL(url);
    const base = {
      version: String(version).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      shell: { ...shell, currentHref: '/dashboard/operations' },
    };
    if (parsed.href === chooserUrl)
      return {
        ...base,
        module: 'operation-request-project-chooser',
        props: {
          projects: [{ id: projectId, label: 'Authorized request project' }],
          local: true,
        },
      };
    if (parsed.href === detailUrl)
      return {
        ...base,
        module: 'material_issue_requests',
        props: {
          entity: 'material_issue_requests',
          row: {
            id: requestId,
            project_id: projectId,
            request_number: 'MIR-1',
            status: workspace.sources[0]?.status ?? 'approved',
          },
          requestWorkspace: structuredClone(workspace),
        },
      };
    const operation = parsed.pathname.split('/').at(-1);
    if (
      [
        'request_create',
        'request_submit',
        'request_approve',
        'request_reject',
        'request_cancel',
      ].includes(operation) &&
      parsed.searchParams.get('project') === projectId
    )
      return {
        ...base,
        module: 'operation-request-workspaces:' + projectId,
        props: {
          ...structuredClone(workspace),
          action: operation,
          requestId:
            operation === 'request_create'
              ? null
              : parsed.searchParams.get('id'),
        },
      };
    return null;
  }
  function archive(i, status) {
    const slot = slots.get(key(i));
    const item = {
      id: digest([i, status, slot]),
      status,
      target: structuredClone(slot.source.target),
      values: structuredClone(slot.values),
      submissionId: slot.submissionId ?? null,
      receipt: status === 'done' ? structuredClone(slot.receipt) : null,
    };
    histories.set(key(i), [...(histories.get(key(i)) ?? []), item]);
    return item.id;
  }
  function cancellation(i, submission) {
    if (cancellations.has(submission))
      return structuredClone(cancellations.get(submission));
    const slot = slots.get(key(i));
    assert.equal(slot?.submissionId, submission);
    return {
      supported: true,
      ...i,
      key: submission,
      target: structuredClone(slot.source.target),
      values: structuredClone(slot.values),
      status: slot.status,
      token: digest([i, slot, submission]),
      canCancel: slot.status === 'pending' && !slot.attempted,
      reason: slot.attempted
        ? 'May already have been dispatched.'
        : 'Native proof confirms this original was never dispatched.',
    };
  }
  const paginate = (items, cursor) => {
    const offset = Number(cursor ?? 0);
    return {
      items: structuredClone(items.slice(offset, offset + 4)),
      nextCursor: offset + 4 < items.length ? String(offset + 4) : null,
    };
  };
  function handle(request) {
    requests.push(structuredClone(request));
    const reply = {
      id: request.id,
      ok: true,
      generation,
      operationRequestDrafts: 1,
      operationRequestCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(
          field in request,
          false,
          'No generic write channel for request originals',
        );
      const input =
        request.operationRequestDraft ??
        request.operationRequestCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current request read access was revoked');
        traffic.push(structuredClone(input));
        if (request.protectedOriginal) {
          if (input.action === 'list')
            reply.protectedOriginal = {
              supported: true,
              saved: {
                items: protectedOriginals.map((v, index) => ({
                  ref: v.ref,
                  title: index
                    ? 'Legacy stored request evidence'
                    : 'Earlier typed request original',
                  status: v.status,
                  hasHistory: false,
                })),
                nextCursor: null,
              },
            };
          else {
            const original = protectedOriginals.find((v) =>
              isDeepStrictEqual(v.ref, input.ref),
            );
            assert.ok(original);
            if (input.action === 'checkReceipt') {
              assert.equal(original.ref.family, 'operation_request');
              assert.equal(input.token, original.token);
              assert.equal(original.canCheckReceipt, true);
              protectedLookups++;
              original.status = 'done';
              original.receipt = requestExactReceipt(oldTyped);
              original.canCheckReceipt = false;
            } else assert.equal(input.action, 'read');
            reply.protectedOriginal = {
              ...structuredClone(original),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        } else if (request.operationRequestCancellation) {
          if (input.action === 'list')
            reply.operationRequestCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const i = identity(input),
              before = cancellation(i, input.key);
            if (input.action === 'inspect')
              reply.operationRequestCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationRequestCancellation = before;
              } else {
                assert.equal(before.canCancel, true);
                const terminal = {
                  ...before,
                  status: 'cancelled',
                  canCancel: false,
                  archive: archive(i, 'cancelled'),
                  cancellation: input.request,
                };
                cancellations.set(input.key, terminal);
                slots.delete(key(i));
                store.rows = store.rows.filter((r) => r.key !== input.key);
                store.version++;
                reply.operationRequestCancellation = structuredClone(terminal);
              }
            }
          }
        } else if (input.action === 'list') {
          reply.operationRequestDraft = {
            supported: true,
            saved: paginate(
              [...new Set([...slots.keys(), ...histories.keys()])].map(
                (id) => ({
                  ...identities.get(id),
                  title:
                    identities.get(id).operation === 'request_create'
                      ? 'Independent request ' +
                        identities.get(id).recordId.slice(0, 8)
                      : 'Original ' + identities.get(id).operation,
                }),
              ),
              input.cursor,
            ),
          };
        } else {
          const i = identity(input);
          assert.equal(i.projectId, projectId);
          assert.match(i.recordId, /^[a-f0-9-]{36}$/);
          if (i.operation !== 'request_create')
            assert.equal(i.recordId, requestId);
          identities.set(key(i), i);
          if (input.action === 'history')
            reply.operationRequestDraft = {
              supported: true,
              ...i,
              history: paginate(histories.get(key(i)) ?? [], input.cursor),
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full; the last confirmed request remains saved.',
                );
              assert.equal(view(i).canSave, true);
              assert.equal(input.token, token(i));
              assert.deepEqual(input.target, source(i).target);
              operationRequestOriginalSchema.parse({
                operation: i.operation,
                projectId,
                target: input.target,
                values: input.values,
              });
              slots.set(key(i), {
                source: structuredClone(source(i)),
                choices: structuredClone(currentChoices(i)),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'submit') {
              assert.equal(view(i).canSubmit, true);
              assert.equal(input.token, token(i));
              const slot = slots.get(key(i));
              assert.deepEqual(input.target, slot.source.target);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              submissions++;
              store.rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                label: 'Original ' + i.operation + ' ' + i.recordId.slice(0, 8),
                operationRequest: {
                  format: 1,
                  sourceId: i.operation + ':' + i.recordId,
                  recordId: i.recordId,
                  epoch: randomUUID(),
                },
                input: {
                  operation: i.operation,
                  projectId,
                  target: structuredClone(slot.source.target),
                  values: structuredClone(slot.values),
                },
              });
              store.version++;
            } else if (
              input.action === 'startFresh' ||
              input.action === 'start'
            ) {
              const before = view(i);
              assert.equal(input.token, before.token);
              assert.equal(
                input.action === 'startFresh'
                  ? before.canStartFresh
                  : before.canStartCurrent,
                true,
              );
              assert.deepEqual(
                input.values,
                newOperationRequestForm(i.operation, source(i)),
              );
              assert.deepEqual(input.target, source(i).target);
              archive(i, before.status === 'done' ? 'done' : 'draft');
              slots.set(key(i), {
                source: structuredClone(source(i)),
                choices: structuredClone(currentChoices(i)),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'checkReceipt') {
              const slot = slots.get(key(i));
              assert.ok(slot?.attempted);
              assert.ok(['sending', 'review'].includes(slot.status));
              assert.equal(input.token, token(i));
              lookups++;
              if (slot.serverReceipt) {
                slot.status = 'done';
                slot.receipt = structuredClone(slot.serverReceipt);
                const row = store.rows.find((r) => r.key === slot.submissionId);
                if (row) row.state = 'done';
                store.version++;
              }
            } else assert.equal(input.action, 'read');
            reply.operationRequestDraft = {
              ...view(i),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error('Original request ' + input.action + ' response lost.');
        }
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      version: store.version,
      rows: structuredClone(store.rows),
      operationRequestSavedAvailable: slots.size > 0 || histories.size > 0,
      operationRequestCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('requestStore', async (request) => {
    const reply = handle(request);
    if (
      request.operationRequestDraft?.action === 'save' &&
      request.operationRequestDraft.values.reason === holdReason
    ) {
      holdReason = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('requestModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .requestStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .requestModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    const selected = options(url.href);
    if (selected) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(selected)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('js')
          ? 'text/javascript'
          : 'text/css',
        body: await readFile(new URL(url.pathname.slice(1), dir)),
      });
    network.push(request.method() + ' ' + url.href);
    return route.abort();
  });
  const wait = async (predicate, label = 'Request acknowledgment') => {
    for (let index = 0; index < 220; index++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first();
  const panel = (i) =>
    main().locator('[data-request-record="' + i.recordId + '"]');
  const button = (i, label) =>
    panel(i).getByRole('button', { name: label, exact: true });
  const ready = (i) =>
    wait(
      async () =>
        !(await button(i, 'Review current request source').isDisabled()),
    );
  const input = (i, label) =>
    panel(i).getByRole('textbox', { name: label, exact: true });
  const fill = async (i, label, value) => {
    await ready(i);
    await input(i, label).fill(value);
    await wait(
      async () =>
        !(await panel(i)
          .getByText('Saving request details on this phone…', { exact: true })
          .isVisible()),
    );
    await ready(i);
  };
  const create = async () => {
    const before = new Set([...identities.keys()]);
    await main()
      .getByRole('button', {
        name: 'Prepare another material request',
        exact: true,
      })
      .click();
    const unopened = main()
      .getByRole('button', {
        name: 'Open independent request preparation',
        exact: true,
      })
      .last();
    await unopened.click();
    await wait(() => [...slots.keys()].some((id) => !before.has(id)));
    const id = [...slots.keys()].find((id) => !before.has(id)),
      i = identities.get(id);
    await ready(i);
    return i;
  };
  const completeCreate = async (i, reason) => {
    await panel(i)
      .getByRole('combobox', { name: 'Source store', exact: true })
      .selectOption(workspace.choices.stores[0].id);
    await ready(i);
    await panel(i)
      .getByRole('combobox', { name: 'Destination project site', exact: true })
      .selectOption(workspace.choices.sites[0].id);
    await ready(i);
    await fill(i, 'Reason for request', reason);
    if (slots.get(key(i)).values.items.length === 0) {
      await panel(i)
        .getByRole('button', { name: 'Add request line', exact: true })
        .click();
      await ready(i);
    }
    await panel(i)
      .getByRole('combobox', { name: 'Material 1', exact: true })
      .selectOption(workspace.choices.materials[0].id);
    await ready(i);
    await fill(i, 'Quantity 1', '7.000000');
    await wait(
      async () =>
        !(await button(i, 'Queue saved request command').isDisabled()),
    );
  };
  const reopenSaved = async (i) => {
    const list = main().getByRole('region', {
      name: 'Saved material request preparations',
      exact: true,
    });
    await list
      .getByRole('button', {
        name: 'Find saved request preparations',
        exact: true,
      })
      .click();
    const article = list
      .locator('article')
      .filter({ hasText: 'Independent request ' + i.recordId.slice(0, 8) });
    await article
      .getByRole('button', {
        name: 'Open this saved request preparation',
        exact: true,
      })
      .click();
    await button(i, 'Open independent request preparation').click();
    await ready(i);
  };
  await page.goto(chooserUrl, { waitUntil: 'domcontentloaded' });
  await main()
    .getByRole('heading', {
      name: 'Choose a project for the material request',
      exact: true,
    })
    .waitFor();
  assert.equal(
    traffic.length,
    0,
    'Project chooser reads no request drafts or receipts',
  );
  await main()
    .getByRole('link', { name: 'Authorized request project', exact: true })
    .click();
  await main()
    .getByRole('button', {
      name: 'Prepare another material request',
      exact: true,
    })
    .waitFor();
  assert.equal(
    documents,
    1,
    'Choosing a project opens its independent native module',
  );
  assert.equal(page.url(), createUrl);
  const first = await create();
  await completeCreate(first, '  Original first request\n');
  await fill(first, 'Quantity 1', '1e');
  assert.equal(
    await button(first, 'Queue saved request command').isDisabled(),
    true,
  );
  const second = await create();
  await fill(second, 'Reason for request', '  Neighbor unfinished request\n');
  assert.equal(slots.size, 2, 'Independent unfinished preparations coexist');
  await page.reload();
  await reopenSaved(first);
  await reopenSaved(second);
  assert.equal(await input(first, 'Quantity 1').inputValue(), '1e');
  assert.equal(
    await input(first, 'Reason for request').inputValue(),
    '  Original first request\n',
  );
  assert.equal(
    await input(second, 'Reason for request').inputValue(),
    '  Neighbor unfinished request\n',
  );
  await fill(first, 'Quantity 1', '7.000000');
  holdReason = 'B';
  await input(first, 'Reason for request').fill('B');
  await wait(() => typeof releaseSave === 'function');
  await input(first, 'Reason for request').fill('  Original first request\n');
  assert.equal(
    await button(first, 'Queue saved request command').isDisabled(),
    true,
  );
  releaseSave();
  releaseSave = undefined;
  await wait(
    () => slots.get(key(first)).values.reason === '  Original first request\n',
  );
  await ready(first);
  full = true;
  await input(first, 'Reason for request').fill('Visible unsaved tail');
  await panel(first)
    .getByText('Storage is full; the last confirmed request remains saved.', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    slots.get(key(first)).values.reason,
    '  Original first request\n',
  );
  full = false;
  await button(first, 'Reopen retained request').click();
  await ready(first);
  assert.equal(
    await input(first, 'Reason for request').inputValue(),
    '  Original first request\n',
  );
  workspace.creation.target.context = projectId + ':' + 'b'.repeat(32);
  workspace.choices.materials[0].version++;
  version++;
  await button(first, 'Review current request source').click();
  await ready(first);
  await panel(first)
    .getByText(
      'The reviewed request source changed. Reopen its saved command to compare the original and current values.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await input(first, 'Reason for request').inputValue(),
    '  Original first request\n',
  );
  assert.equal(
    await input(second, 'Reason for request').inputValue(),
    '  Neighbor unfinished request\n',
    'Review preserves neighboring raw preparations',
  );
  await button(first, 'Review current request source').click();
  await ready(first);
  await button(
    first,
    'Archive unsent request and start from current source',
  ).click();
  await ready(first);
  assert.equal(
    histories.get(key(first))[0].values.reason,
    '  Original first request\n',
  );
  assert.equal(await input(first, 'Reason for request').inputValue(), '');
  assert.equal(
    await input(second, 'Reason for request').inputValue(),
    '  Neighbor unfinished request\n',
  );
  await panel(first)
    .locator('summary')
    .filter({ hasText: /^Earlier request preparations$/ })
    .click();
  await button(first, 'Review earlier request preparations').click();
  await ready(first);
  assert.match(
    await panel(first).locator('pre').innerText(),
    /Original first request/,
  );
  await completeCreate(first, '  Re-reviewed creation  ');
  lose = 'submit';
  await button(first, 'Queue saved request command').click();
  await panel(first)
    .getByText('Original request submit response lost.', { exact: true })
    .waitFor();
  assert.equal(slots.get(key(first)).status, 'pending');
  assert.equal(submissions, 1);
  await button(first, 'Reopen retained request').click();
  await ready(first);
  await panel(first).getByText('Queued for Sync', { exact: true }).waitFor();
  const third = await create();
  await fill(
    third,
    'Reason for request',
    '  Third request while first is pending  ',
  );
  assert.equal(slots.get(key(first)).status, 'pending');
  assert.equal(slots.get(key(third)).status, 'draft');
  const cancelControl = page.getByRole('region', {
    name: 'Cancel never dispatched request',
    exact: true,
  });
  await cancelControl
    .getByRole('button', {
      name: 'Inspect unsent request cancellation',
      exact: true,
    })
    .click();
  await cancelControl.getByRole('checkbox').check();
  lose = 'cancel';
  await cancelControl
    .getByRole('button', {
      name: 'Cancel this unsent request command',
      exact: true,
    })
    .click();
  await cancelControl
    .getByText('Original request cancel response lost.', { exact: true })
    .waitFor();
  await cancelControl
    .getByRole('button', {
      name: 'Confirm the same request cancellation',
      exact: true,
    })
    .click();
  await wait(
    () => !store.rows.some((r) => r.key === [...cancellations.keys()][0]),
  );
  const attempts = traffic.filter((r) => r.action === 'cancel');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  await page
    .getByRole('button', {
      name: 'Review cancelled request originals',
      exact: true,
    })
    .click();
  await page
    .getByRole('region', {
      name: 'Cancelled material request originals',
      exact: true,
    })
    .getByText('Cancelled before dispatch · ' + projectId, { exact: true })
    .waitFor();
  assert.equal(
    [...cancellations.values()][0].values.reason,
    '  Re-reviewed creation  ',
  );
  assert.equal(
    submissions,
    1,
    'Cancellation never dispatches or replays the original',
  );

  await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
  const detail = () =>
    page.getByRole('region', {
      name: 'Material request transitions',
      exact: true,
    });
  await detail().waitFor();
  assert.equal(
    await detail()
      .getByRole('link', { name: 'Submit material request', exact: true })
      .count(),
    0,
  );
  workspace.sources[0].target.version++;
  workspace.sources[0].target.context = projectId + ':' + 'c'.repeat(32);
  version++;
  await detail()
    .getByRole('button', {
      name: 'Review current request actions',
      exact: true,
    })
    .click();
  await detail()
    .getByText(
      'The current request source changed. Review these actions again before continuing.',
      { exact: true },
    )
    .waitFor();
  await detail()
    .getByRole('button', {
      name: 'Review current request actions',
      exact: true,
    })
    .click();
  await detail()
    .getByText('Current request actions reviewed.', { exact: true })
    .waitFor();
  await detail()
    .getByRole('link', { name: 'Approve requested quantities', exact: true })
    .click();
  const approval = {
    operation: 'request_approve',
    projectId,
    recordId: requestId,
  };
  await button(approval, 'Open saved request command').click();
  await ready(approval);
  assert.equal(
    slots.get(key(approval)).values.items.length,
    2,
    'Approval starts from the complete item inventory',
  );
  await fill(approval, 'Total approved quantity 1', '1e');
  assert.equal(
    await button(approval, 'Queue saved request command').isDisabled(),
    true,
  );
  await page.reload();
  await button(approval, 'Open saved request command').click();
  await ready(approval);
  assert.equal(
    await input(approval, 'Total approved quantity 1').inputValue(),
    '1e',
  );
  assert.equal(
    await input(approval, 'Total approved quantity 2').inputValue(),
    '1.000000',
  );
  await fill(approval, 'Total approved quantity 1', '1.000000');
  assert.equal(
    await button(approval, 'Queue saved request command').isDisabled(),
    true,
    'Total approved quantity cannot decrease',
  );
  await fill(approval, 'Total approved quantity 1', '4.000000');
  await wait(
    async () =>
      !(await button(approval, 'Queue saved request command').isDisabled()),
  );
  await button(approval, 'Queue saved request command').click();
  await ready(approval);
  assert.equal(slots.get(key(approval)).status, 'pending');
  assert.equal(submissions, 2);
  const originalApproval = structuredClone(slots.get(key(approval)).values);
  const approvalSlot = slots.get(key(approval));
  approvalSlot.status = 'review';
  approvalSlot.attempted = true;
  approvalSlot.serverReceipt = requestExactReceipt(view(approval));
  store.rows.find((r) => r.key === approvalSlot.submissionId).state = 'review';
  store.version++;
  workspace.sources = [];
  version++;
  await button(approval, 'Review current request source').click();
  await ready(approval);
  await button(approval, 'Review current request source').click();
  await ready(approval);
  await panel(approval)
    .getByText(
      'No complete current request source is available. The original preparation remains available for review.',
      { exact: true },
    )
    .waitFor();
  lose = 'checkReceipt';
  await button(approval, 'Check original request receipt').click();
  await panel(approval)
    .getByText('Original request checkReceipt response lost.', { exact: true })
    .waitFor();
  await button(approval, 'Reopen retained request').click();
  await ready(approval);
  await panel(approval)
    .getByText('Original request command acknowledged', { exact: true })
    .waitFor();
  assert.deepEqual(slots.get(key(approval)).values, originalApproval);
  assert.equal(lookups, 1);
  assert.equal(submissions, 2);
  assert.equal(
    await panel(approval)
      .getByRole('button', { name: 'Queue saved request command', exact: true })
      .count(),
    0,
  );
  assert.ok(moduleReads.includes(detailUrl));
  assert.ok(moduleReads.includes(commandUrl('request_approve')));
  const saves = () =>
    page.getByRole('complementary', { name: 'Phone saves', exact: true });
  const protectedList = () =>
    saves()
      .locator('details')
      .filter({
        has: page.locator('summary', {
          hasText: /^Protected originals from earlier workspaces$/,
        }),
      })
      .first();
  await protectedList().locator('summary').first().click();
  await protectedList()
    .getByRole('button', { name: 'Find protected originals', exact: true })
    .click();
  const legacyArticle = protectedList()
    .locator('article')
    .filter({
      has: page.getByRole('heading', {
        name: 'Legacy stored request evidence',
        exact: true,
      }),
    });
  await legacyArticle
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await legacyArticle
    .getByText('Original legacy request input', { exact: true })
    .waitFor();
  assert.ok(
    (await legacyArticle.textContent()).includes(
      '  Original legacy request input  ',
    ),
  );
  assert.equal(
    await legacyArticle
      .getByRole('button', {
        name: /receipt|restore|requeue|cancel|save|submit/i,
      })
      .count(),
    0,
  );
  assert.equal(await legacyArticle.locator('input,textarea,select').count(), 0);
  await legacyArticle
    .locator('summary')
    .filter({ hasText: /^Stored legacy evidence$/ })
    .click();
  assert.match(await legacyArticle.textContent(), /stored_legacy_evidence/);
  assert.doesNotMatch(
    await legacyArticle.textContent(),
    /Original acknowledgement/,
  );
  const typedArticle = protectedList()
    .locator('article')
    .filter({
      has: page.getByRole('heading', {
        name: 'Earlier typed request original',
        exact: true,
      }),
    });
  await typedArticle
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await typedArticle
    .getByRole('button', { name: 'Check original receipt', exact: true })
    .waitFor();
  lose = 'checkReceipt';
  await typedArticle
    .getByRole('button', { name: 'Check original receipt', exact: true })
    .click();
  await typedArticle
    .getByRole('status')
    .filter({ hasText: 'The receipt check response was not confirmed.' })
    .waitFor();
  await typedArticle
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await typedArticle
    .getByText('Original status: done', { exact: true })
    .waitFor();
  assert.equal(protectedLookups, 1);
  assert.equal(lookups, 1);
  assert.equal(submissions, 2);
  assert.deepEqual(protectedView.values, oldTyped.values);
  allowed = false;
  await typedArticle
    .getByRole('button', { name: 'Read original status', exact: true })
    .click();
  await typedArticle
    .getByText('Current request read access was revoked', { exact: true })
    .waitFor();
  assert.equal(
    await typedArticle
      .getByText('Original status: done', { exact: true })
      .count(),
    0,
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-access-revoked')),
  );
  await wait(
    async () => !(await main().allTextContents()).join('').includes('4.000000'),
  );
  assert.equal(
    await legacyArticle
      .getByText('Original legacy request input', { exact: true })
      .count(),
    0,
  );
  assert.equal(
    requests.filter((r) => r.rows || r.operationCommand || r.recovery || r.part)
      .length,
    0,
  );
  assert.equal(
    network.length,
    0,
    'Bundled request preparation and receipt controls perform no HTTP or image requests',
  );
  assert.deepEqual(errors, []);
  assert.equal(
    documents,
    4,
    'Native navigation/review keeps documents stable except explicit reloads and detail open',
  );
  await page.close();
  console.log(
    'Packaged retained material requests ' +
      (offline ? 'offline' : 'online') +
      ': independent drafts, raw reload, complete totals, source review, exact receipts, cancellation and protected legacy evidence passed',
  );
}
