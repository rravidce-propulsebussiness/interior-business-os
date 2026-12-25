import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Actual bundled shared controls. Native persistence and canonical writes have
 * independent functional/race suites; this fixture sends no server requests. */
export async function checkOperationHandover({ context, offline, dir, shell }) {
  const bundle = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/operations/operation-handover-ui.test-fixtures.ts';export * from '../../business-app/src/app/dashboard/operations/operation-handover-schema.ts';export * from '../../business-app/src/app/dashboard/operations/operation-handover-model.ts';",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const api = await import(
    'data:text/javascript;base64,' +
      Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  );
  const {
    handoverWorkspace,
    handoverReceipt,
    handoverProtectedView,
    handoverLegacyProtectedView,
    newOperationHandoverForm,
    operationHandoverCommand,
    operationHandoverOriginalSchema,
    sameOperationHandoverSource,
    sameOperationHandoverTemplates,
  } = api;
  const workspace = handoverWorkspace(),
    projectId = workspace.projectId,
    handoverId = workspace.sources[0].target.handoverId;
  const owner =
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:' + workspace.organizationId;
  const chooserUrl =
    'https://local.test/dashboard/operations/command/handover_create';
  const plansUrl = chooserUrl + '?project=' + projectId;
  const detailUrl =
    'https://local.test/dashboard/operations/handover_records/' + handoverId;
  const commandUrl = (operation, recordId) =>
    'https://local.test/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (operation === 'handover_create' ? '&plan=' : '&id=') +
    recordId;
  workspace.creations.forEach((source) => (source.planStatus = 'planning'));
  const first = {
    operation: 'handover_create',
    projectId,
    recordId: workspace.creations[0].target.planId,
  };
  const second = {
    operation: 'handover_create',
    projectId,
    recordId: workspace.creations[1].target.planId,
  };
  const save = { operation: 'handover_save', projectId, recordId: handoverId };
  const approve = {
    operation: 'handover_approve',
    projectId,
    recordId: handoverId,
  };
  const slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map();
  const requests = [],
    traffic = [],
    network = [],
    errors = [],
    moduleReads = [];
  const protectedView = handoverProtectedView('handover_approve', 'review');
  const protectedReceipt = structuredClone(
    handoverProtectedView('handover_approve', 'done').receipt,
  );
  const priorHandover = '13131313-1313-4313-8313-131313131313';
  const priorPlan = '15151515-1515-4515-8515-151515151515';
  protectedView.ref.recordId = priorHandover;
  protectedView.target.handoverId = priorHandover;
  protectedView.source.target.handoverId = priorHandover;
  protectedView.hasHistory = false;
  protectedView.target.planId = priorPlan;
  protectedView.source.target.planId = priorPlan;
  protectedView.source.planNumber = 'Earlier plan';
  protectedReceipt.target.handoverId = priorHandover;
  protectedReceipt.result.id = priorHandover;
  protectedReceipt.target.planId = priorPlan;
  protectedReceipt.result.planId = priorPlan;
  const legacy = handoverLegacyProtectedView('legacy_handover_record', 'done'),
    legacyCreate = handoverLegacyProtectedView(
      'legacy_handover_creation',
      'draft',
    );
  legacyCreate.ref.key = '14141414-1414-4414-8414-141414141414';
  legacyCreate.submissionId = legacyCreate.ref.key;
  const protectedOriginals = [protectedView, legacy, legacyCreate];
  const store = {
    version: 0,
    rows: [
      {
        key: legacy.ref.key,
        kind: 'record',
        state: 'done',
        label: 'Earlier stored handover evidence',
        input: structuredClone(legacy.legacyInput),
      },
    ],
  };
  let version = 1,
    generation = 'handover-fixture',
    documents = 0,
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    holdNote = null,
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
    (i.operation === 'handover_create'
      ? workspace.creations.find((s) => s.target.planId === i.recordId)
      : workspace.sources.find((s) => s.target.handoverId === i.recordId)) ??
    null;
  const currentTemplates = (i) =>
    source(i) && i.operation === 'handover_create' ? workspace.templates : [];
  const token = (i) =>
    digest([i, source(i), currentTemplates(i), slots.get(key(i)) ?? null]);
  function view(i) {
    const slot = slots.get(key(i)),
      current = source(i),
      original = slot?.source ?? current;
    assert.ok(
      original,
      'Missing current source requires its retained original',
    );
    const templates = slot?.templates ?? currentTemplates(i),
      status = slot?.status ?? 'draft';
    const same =
      sameOperationHandoverSource(original, current) &&
      sameOperationHandoverTemplates(templates, currentTemplates(i));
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
      templates: structuredClone(templates),
      currentTemplates: structuredClone(currentTemplates(i)),
      values: structuredClone(slot?.values ?? null),
      currentValues: newOperationHandoverForm(
        i.operation,
        current ?? undefined,
      ),
      status,
      conflict: !same || !grant,
      message: '',
      canSave,
      canSubmit: Boolean(
        canSave &&
        slot &&
        operationHandoverCommand(
          i.operation,
          i.projectId,
          original.target,
          slot.values,
          original,
          templates,
        ),
      ),
      canStartFresh: Boolean(grant && status === 'draft' && slot && !same),
      canStartCurrent: Boolean(
        i.operation !== 'handover_create' &&
        grant &&
        status === 'done' &&
        !same,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function options(url) {
    const parsed = new URL(url),
      base = {
        version: String(version).padStart(64, '0'),
        verified: Date.now(),
        persistViews: true,
        shell: { ...shell, currentHref: '/dashboard/operations' },
      };
    if (parsed.href === chooserUrl)
      return {
        ...base,
        module: 'operation-handover-project-chooser',
        props: {
          projects: [{ id: projectId, label: 'Authorized handover project' }],
          local: true,
        },
      };
    if (parsed.href === detailUrl)
      return {
        ...base,
        module: 'handover_records',
        props: {
          entity: 'handover_records',
          row: {
            id: handoverId,
            project_id: projectId,
            number: 'HO-001',
            status:
              workspace.sources.find((s) => s.target.handoverId === handoverId)
                ?.status ?? 'draft',
          },
          handoverWorkspace: structuredClone(workspace),
        },
      };
    const operation = parsed.pathname.split('/').at(-1);
    if (
      ['handover_create', 'handover_save', 'handover_approve'].includes(
        operation,
      ) &&
      parsed.searchParams.get('project') === projectId
    )
      return {
        ...base,
        module: 'operation-handover-workspaces:' + projectId,
        props: {
          ...structuredClone(workspace),
          action: operation,
          recordId: parsed.searchParams.get(
            operation === 'handover_create' ? 'plan' : 'id',
          ),
        },
      };
    return null;
  }
  function archive(i, status) {
    const slot = slots.get(key(i)),
      item = {
        id: digest([i, status, slot]),
        status,
        target: structuredClone(slot.source.target),
        source: structuredClone(slot.source),
        templates: structuredClone(slot.templates),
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
      operationHandoverDrafts: 1,
      operationHandoverCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(field in request, false, 'No generic handover write');
      const input =
        request.operationHandoverDraft ??
        request.operationHandoverCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current handover read access was revoked');
        traffic.push(structuredClone(input));
        if (request.protectedOriginal) {
          if (input.action === 'list')
            reply.protectedOriginal = {
              supported: true,
              saved: {
                items: protectedOriginals.map((original, index) => ({
                  ref: original.ref,
                  title: [
                    'Earlier typed handover original',
                    'Legacy handover evidence',
                    'Legacy handover draft',
                  ][index],
                  status: original.status,
                  hasHistory: false,
                })),
                nextCursor: null,
              },
            };
          else {
            const original = protectedOriginals.find((item) =>
              isDeepStrictEqual(item.ref, input.ref),
            );
            assert.ok(original);
            if (input.action === 'checkReceipt') {
              assert.equal(original.ref.family, 'operation_handover');
              assert.equal(input.token, original.token);
              assert.equal(original.canCheckReceipt, true);
              protectedLookups++;
              original.status = 'done';
              original.receipt = structuredClone(protectedReceipt);
              original.canCheckReceipt = false;
            } else assert.equal(input.action, 'read');
            reply.protectedOriginal = {
              ...structuredClone(original),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        } else if (request.operationHandoverCancellation) {
          if (input.action === 'list')
            reply.operationHandoverCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const i = identity(input),
              before = cancellation(i, input.key);
            if (input.action === 'inspect')
              reply.operationHandoverCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationHandoverCancellation = before;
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
                store.rows = store.rows.filter((row) => row.key !== input.key);
                store.version++;
                reply.operationHandoverCancellation = structuredClone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationHandoverDraft = {
            supported: true,
            saved: paginate(
              [...new Set([...slots.keys(), ...histories.keys()])].map(
                (id) => ({
                  ...identities.get(id),
                  title:
                    'Original ' +
                    identities.get(id).operation +
                    ' ' +
                    identities.get(id).recordId.slice(0, 8),
                }),
              ),
              input.cursor,
            ),
          };
        else {
          const i = identity(input);
          assert.equal(i.projectId, projectId);
          assert.match(i.recordId, /^[a-f0-9-]{36}$/);
          identities.set(key(i), i);
          if (input.action === 'history')
            reply.operationHandoverDraft = {
              supported: true,
              ...i,
              history: paginate(histories.get(key(i)) ?? [], input.cursor),
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full; the last confirmed handover remains saved.',
                );
              assert.equal(view(i).canSave, true);
              assert.equal(input.token, token(i));
              assert.deepEqual(input.target, source(i).target);
              operationHandoverOriginalSchema.parse({
                operation: i.operation,
                projectId,
                target: input.target,
                values: input.values,
              });
              slots.set(key(i), {
                source: structuredClone(source(i)),
                templates: structuredClone(currentTemplates(i)),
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
                operationHandover: {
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
                newOperationHandoverForm(i.operation, source(i)),
              );
              assert.deepEqual(input.target, source(i).target);
              archive(i, before.status === 'done' ? 'done' : 'draft');
              slots.set(key(i), {
                source: structuredClone(source(i)),
                templates: structuredClone(currentTemplates(i)),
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
                const row = store.rows.find(
                  (row) => row.key === slot.submissionId,
                );
                if (row) row.state = 'done';
                store.version++;
              }
            } else assert.equal(input.action, 'read');
            reply.operationHandoverDraft = {
              ...view(i),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error('Original handover ' + input.action + ' response lost.');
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
      operationHandoverSavedAvailable: slots.size > 0 || histories.size > 0,
      operationHandoverCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('handoverStore', async (request) => {
    const reply = handle(request);
    if (
      request.operationHandoverDraft?.action === 'save' &&
      request.operationHandoverDraft.values.customer_notes === holdNote
    ) {
      holdNote = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('handoverModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .handoverStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .handoverModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      selected = options(url.href);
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
  const wait = async (predicate, label = 'Handover acknowledgment') => {
    for (let i = 0; i < 220; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first();
  const panel = (i) =>
    main().locator('[data-handover-record="' + i.recordId + '"]');
  const button = (i, label) =>
    panel(i).getByRole('button', { name: label, exact: true });
  const ready = (i) =>
    wait(
      async () =>
        !(await button(i, 'Review current handover source').isDisabled()),
    );
  const input = (i, label) =>
    panel(i).getByRole('textbox', { name: label, exact: true });
  const fill = async (i, label, value) => {
    await ready(i);
    await input(i, label).fill(value);
    await ready(i);
  };
  const choose = async (i, label, value) => {
    await ready(i);
    await panel(i)
      .getByRole('combobox', { name: label, exact: true })
      .selectOption(value);
    await ready(i);
  };
  const open = async (i, navigate = true) => {
    if (navigate)
      await page.goto(commandUrl(i.operation, i.recordId), {
        waitUntil: 'domcontentloaded',
      });
    await button(
      i,
      i.operation === 'handover_create'
        ? 'Open plan handover preparation'
        : 'Open saved handover command',
    ).click();
    await wait(() => slots.has(key(i)));
    await ready(i);
  };
  const review = async (i) => {
    await button(i, 'Review current handover source').click();
    await ready(i);
    await button(i, 'Review current handover source').click();
    await ready(i);
  };
  const saves = () =>
    page.getByRole('complementary', { name: 'Phone saves', exact: true });
  const summary = (locator, label) =>
    locator
      .locator('summary')
      .filter({ hasText: new RegExp('^' + label + '$') })
      .first();
  const seed = () =>
    workspace.sources.find((s) => s.target.handoverId === handoverId);
  const canonicallySave = (i) => {
    const slot = slots.get(key(i));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = handoverReceipt(view(i), slot.submissionId);
    const original = source(i),
      values = structuredClone(slot.values);
    for (const field of ['handover_date', 'warranty_start', 'warranty_end'])
      values[field] ||= original.values[field];
    original.values = values;
    original.checklist = original.checklist.map((check) => ({
      ...check,
      ...values.results.find((answer) => answer.key === check.key),
    }));
    original.target.version++;
    original.target.context = projectId + ':' + 'c'.repeat(32);
    version++;
    const row = store.rows.find((row) => row.key === slot.submissionId);
    row.state = 'review';
    store.version++;
  };
  await page.goto(chooserUrl, { waitUntil: 'domcontentloaded' });
  await main()
    .getByRole('heading', {
      name: 'Choose a project for the handover',
      exact: true,
    })
    .waitFor();
  assert.equal(
    traffic.length,
    0,
    'Project chooser does not inspect originals or fetch receipts',
  );
  await main()
    .getByRole('link', { name: 'Authorized handover project', exact: true })
    .click();
  await main()
    .getByRole('heading', { name: 'Choose an execution plan', exact: true })
    .waitFor();
  assert.equal(page.url(), plansUrl);
  assert.equal(documents, 1);
  await main()
    .getByRole('link', { name: 'Open handover for PLAN-A', exact: true })
    .click();
  await open(first, false);
  await choose(first, 'Checklist template', workspace.templates[0].id);
  await choose(first, 'Execution plan', '');
  assert.equal(
    await button(first, 'Queue saved handover command').isDisabled(),
    true,
  );
  const rawFirst = structuredClone(slots.get(key(first)).values);
  await page.reload();
  await open(first, false);
  assert.deepEqual(slots.get(key(first)).values, rawFirst);
  assert.equal(
    await panel(first)
      .getByRole('combobox', { name: 'Execution plan', exact: true })
      .inputValue(),
    '',
  );
  await open(second);
  await choose(second, 'Checklist template', workspace.templates[0].id);
  const rawSecond = structuredClone(slots.get(key(second)).values);
  await button(second, 'Queue saved handover command').click();
  await ready(second);
  assert.equal(submissions, 1);
  assert.equal(slots.get(key(first)).status, 'draft');
  assert.equal(slots.get(key(second)).status, 'pending');
  const cancelControl = page.getByRole('region', {
    name: 'Cancel never dispatched handover',
    exact: true,
  });
  await cancelControl
    .getByRole('button', {
      name: 'Inspect unsent handover cancellation',
      exact: true,
    })
    .click();
  await cancelControl.getByRole('checkbox').check();
  lose = 'cancel';
  await cancelControl
    .getByRole('button', {
      name: 'Cancel this unsent handover command',
      exact: true,
    })
    .click();
  await cancelControl
    .getByText('Original handover cancel response lost.', { exact: true })
    .waitFor();
  await cancelControl
    .getByRole('button', {
      name: 'Confirm the same handover cancellation',
      exact: true,
    })
    .click();
  await wait(() => cancellations.size === 1);
  assert.deepEqual(
    traffic.filter((r) => r.action === 'cancel')[0],
    traffic.filter((r) => r.action === 'cancel')[1],
  );
  assert.deepEqual(histories.get(key(second))[0].values, rawSecond);
  assert.equal(submissions, 1, 'Cancellation never dispatches the original');
  await open(first);
  await choose(first, 'Execution plan', first.recordId);
  const originalFirst = structuredClone(slots.get(key(first))),
    originalSecond = structuredClone(histories.get(key(second))[0]);
  workspace.templates[0].version++;
  workspace.templates[0].checklist[0].label = 'New reviewed template label';
  workspace.creations.forEach(
    (source) => (source.target.context = projectId + ':' + 'b'.repeat(32)),
  );
  version++;
  const beforeReviewDocuments = documents;
  await review(first);
  assert.equal(
    documents,
    beforeReviewDocuments,
    'Source reviews stay in the native module',
  );
  assert.deepEqual(slots.get(key(first)).values, originalFirst.values);
  assert.deepEqual(histories.get(key(second))[0], originalSecond);
  await button(
    first,
    'Archive unsent handover and start from current source',
  ).click();
  await ready(first);
  assert.deepEqual(histories.get(key(first))[0].values, originalFirst.values);
  assert.equal(histories.get(key(first))[0].templates[0].version, 9);
  assert.equal(slots.get(key(first)).templates[0].version, 10);
  await summary(panel(first), 'Earlier handover preparations').click();
  await button(first, 'Review earlier handover preparations').click();
  await wait(async () =>
    (await panel(first).textContent()).includes('Changed template keys label'),
  );
  await choose(first, 'Checklist template', workspace.templates[0].id);
  lose = 'submit';
  await button(first, 'Queue saved handover command').click();
  await panel(first)
    .getByText('Original handover submit response lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 2);
  await button(first, 'Reopen retained handover').click();
  await ready(first);
  await panel(first).getByText('Queued for Sync', { exact: true }).waitFor();
  const createSlot = slots.get(key(first));
  createSlot.attempted = true;
  createSlot.status = 'review';
  createSlot.serverReceipt = handoverReceipt(
    view(first),
    createSlot.submissionId,
  );
  const createdTemplate = createSlot.templates.find(
    (template) => template.id === createSlot.values.template_id,
  );
  const createdValues = newOperationHandoverForm('handover_save');
  createdValues.handover_date = '2026-12-23';
  createdValues.results = createdTemplate.checklist.map((item) => ({
    key: item.key,
    result: 'not_checked',
    note: '',
  }));
  workspace.creations = workspace.creations.filter(
    (item) => item.target.planId !== first.recordId,
  );
  workspace.sources.push({
    target: {
      ...createSlot.source.target,
      handoverId: createSlot.serverReceipt.result.id,
      version: 1,
      context: projectId + ':' + 'c'.repeat(32),
    },
    number: 'HO-NEW',
    planNumber: 'PLAN-A',
    planStatus: 'planning',
    templateId: createdTemplate.id,
    status: 'draft',
    checklist: createdTemplate.checklist.map((item) => ({
      ...item,
      result: 'not_checked',
      note: '',
    })),
    values: createdValues,
    readiness: structuredClone(workspace.readiness),
    datePolicy: { blankDateBehavior: 'keep_existing', canClearDates: false },
    actions: ['handover_save'],
    blockers: [],
  });
  store.rows.find((row) => row.key === createSlot.submissionId).state =
    'review';
  store.version++;
  version++;
  await review(first);
  lose = 'checkReceipt';
  await button(first, 'Check original handover receipt').click();
  await panel(first)
    .getByText('Original handover checkReceipt response lost.', { exact: true })
    .waitFor();
  await button(first, 'Reopen retained handover').click();
  await ready(first);
  await panel(first)
    .getByText('Original handover command acknowledged', { exact: true })
    .waitFor();
  assert.equal(lookups, 1);
  assert.equal(submissions, 2);
  assert.equal(
    await button(first, 'Start from current handover source').count(),
    0,
  );
  assert.equal(await button(first, 'Queue saved handover command').count(), 0);
  assert.deepEqual(slots.get(key(first)).values, createSlot.values);
  assert.deepEqual(histories.get(key(second))[0], originalSecond);

  await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
  const detail = () =>
    page.getByRole('region', { name: 'Handover actions', exact: true });
  await detail().waitFor();
  assert.ok((await detail().textContent()).includes('Original keys delivered'));
  assert.ok(
    !(await detail().textContent()).includes('New reviewed template label'),
  );
  const detailDocuments = documents;
  await detail()
    .getByRole('link', { name: 'Save handover', exact: true })
    .click();
  await open(save, false);
  assert.equal(documents, detailDocuments);
  const notes = [
    ['Customer notes', '  Customer raw note\n'],
    ['Internal notes', '  Internal raw note  '],
    ['Acknowledgement evidence', '  Walkthrough notes, confirmation pending  '],
    ['Commercial review', '  Commercial reconciliation  '],
    ['Material reconciliation', '  Material reconciliation note  '],
  ];
  for (const [label, value] of notes) await fill(save, label, value);
  await fill(save, 'Checklist note 1', '  Original checklist raw note  ');
  await choose(save, 'Checklist result 1', '');
  await fill(save, 'Handover date', '2026-02-');
  const invalidRaw = structuredClone(slots.get(key(save)).values);
  assert.equal(
    await button(save, 'Queue saved handover command').isDisabled(),
    true,
  );
  await page.reload();
  await open(save, false);
  assert.deepEqual(slots.get(key(save)).values, invalidRaw);
  assert.equal(await input(save, 'Handover date').inputValue(), '2026-02-');
  assert.equal(await input(save, 'Customer notes').inputValue(), notes[0][1]);
  holdNote = 'B';
  await input(save, 'Customer notes').fill('B');
  await wait(() => typeof releaseSave === 'function');
  await input(save, 'Customer notes').fill(notes[0][1]);
  assert.equal(
    await button(save, 'Queue saved handover command').isDisabled(),
    true,
  );
  releaseSave();
  await ready(save);
  assert.equal(slots.get(key(save)).values.customer_notes, notes[0][1]);
  full = true;
  await input(save, 'Customer notes').fill('  Visible unsaved storage tail  ');
  await panel(save)
    .getByText('Storage is full; the last confirmed handover remains saved.', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await input(save, 'Customer notes').inputValue(),
    '  Visible unsaved storage tail  ',
  );
  assert.equal(slots.get(key(save)).values.customer_notes, notes[0][1]);
  full = false;
  await button(save, 'Reopen retained handover').click();
  await ready(save);
  assert.equal(await input(save, 'Customer notes').inputValue(), notes[0][1]);
  await choose(save, 'Checklist result 1', 'not_checked');
  await fill(save, 'Handover date', '');
  await fill(save, 'Warranty start', '');
  await fill(save, 'Warranty end', '2026-01-01');
  assert.equal(
    await button(save, 'Queue saved handover command').isDisabled(),
    true,
  );
  await fill(save, 'Warranty end', '');
  await wait(
    async () =>
      !(await button(save, 'Queue saved handover command').isDisabled()),
  );
  workspace.templates[0].version++;
  workspace.templates[0].checklist[0].label = 'Unrelated later template label';
  version++;
  const beforeTemplateReview = structuredClone(slots.get(key(save)).values);
  await review(save);
  assert.deepEqual(slots.get(key(save)).values, beforeTemplateReview);
  assert.equal(slots.get(key(save)).templates.length, 0);
  assert.ok(
    (await panel(save).textContent()).includes('Original keys delivered'),
  );
  assert.ok(
    !(await panel(save).textContent()).includes(
      'Unrelated later template label',
    ),
  );
  await button(save, 'Queue saved handover command').click();
  await ready(save);
  assert.equal(submissions, 3);
  const exactSave = structuredClone(slots.get(key(save)).values);
  canonicallySave(save);
  await review(save);
  await button(save, 'Check original handover receipt').click();
  await ready(save);
  await panel(save)
    .getByText('Original handover command acknowledged', { exact: true })
    .waitFor();
  assert.equal(lookups, 2);
  assert.deepEqual(slots.get(key(save)).receipt.values, exactSave);
  assert.equal(seed().values.handover_date, '2026-12-23');
  assert.equal(seed().values.warranty_start, '2026-12-23');
  assert.equal(seed().values.warranty_end, '2027-12-22');
  assert.equal(slots.get(key(save)).receipt.result.planVersion, 7);

  await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
  await detail().waitFor();
  const approveDocuments = documents;
  await detail()
    .getByRole('link', { name: 'Approve handover', exact: true })
    .click();
  await open(approve, false);
  assert.equal(documents, approveDocuments);
  await choose(approve, 'Checklist result 1', 'pass');
  await choose(approve, 'Checklist result 2', 'na');
  await fill(
    approve,
    'Customer notes',
    '  Approval original before readiness change  ',
  );
  const originalApproval = structuredClone(slots.get(key(approve)).values);
  workspace.readiness.tasks_complete = false;
  workspace.readiness.ready = false;
  [...workspace.creations, ...workspace.sources].forEach((item) => {
    item.readiness = structuredClone(workspace.readiness);
    item.target.context = projectId + ':' + 'd'.repeat(32);
    item.actions = item.actions.filter(
      (action) => action !== 'handover_approve',
    );
  });
  version++;
  await review(approve);
  assert.deepEqual(slots.get(key(approve)).values, originalApproval);
  assert.equal(
    await button(approve, 'Queue saved handover command').isDisabled(),
    true,
  );
  await summary(
    panel(approve),
    'Current handover source for comparison',
  ).click();
  await panel(approve)
    .getByText('Handover readiness is incomplete', { exact: true })
    .waitFor();
  workspace.readiness.tasks_complete = true;
  workspace.readiness.ready = true;
  [...workspace.creations, ...workspace.sources].forEach((item) => {
    item.readiness = structuredClone(workspace.readiness);
    item.target.context = projectId + ':' + 'e'.repeat(32);
  });
  seed().actions = ['handover_save', 'handover_approve'];
  version++;
  await review(approve);
  await button(
    approve,
    'Archive unsent handover and start from current source',
  ).click();
  await ready(approve);
  assert.deepEqual(histories.get(key(approve))[0].values, originalApproval);
  assert.deepEqual(histories.get(key(second))[0], originalSecond);
  await choose(approve, 'Checklist result 1', 'na');
  await choose(approve, 'Checklist result 2', 'na');
  assert.equal(
    await button(approve, 'Queue saved handover command').isDisabled(),
    true,
    'Original required checklist item cannot become optional with the current template',
  );
  await choose(approve, 'Checklist result 1', 'pass');
  await fill(approve, 'Handover date', '2026-02-30');
  assert.equal(
    await button(approve, 'Queue saved handover command').isDisabled(),
    true,
  );
  await fill(approve, 'Handover date', '');
  await fill(approve, 'Commercial review', '  ok  ');
  assert.equal(
    await button(approve, 'Queue saved handover command').isDisabled(),
    true,
  );
  await fill(approve, 'Commercial review', '  Final commercial review  ');
  await fill(
    approve,
    'Acknowledgement evidence',
    '  Walkthrough evidence pending customer confirmation  ',
  );
  await wait(
    async () =>
      !(await button(approve, 'Queue saved handover command').isDisabled()),
  );
  await button(approve, 'Queue saved handover command').click();
  await ready(approve);
  assert.equal(submissions, 4);
  assert.equal(
    seed().status,
    'draft',
    'A queued approval is not a local final approval',
  );
  const approvalSlot = slots.get(key(approve)),
    exactApproval = structuredClone(approvalSlot.values);
  approvalSlot.attempted = true;
  approvalSlot.status = 'review';
  approvalSlot.serverReceipt = handoverReceipt(
    view(approve),
    approvalSlot.submissionId,
  );
  const canonicalApproval = structuredClone(exactApproval);
  for (const field of ['handover_date', 'warranty_start', 'warranty_end'])
    canonicalApproval[field] ||= seed().values[field];
  seed().values = canonicalApproval;
  seed().checklist = seed().checklist.map((check) => ({
    ...check,
    ...canonicalApproval.results.find((answer) => answer.key === check.key),
  }));
  seed().status = 'approved';
  seed().actions = [];
  seed().target.version++;
  seed().target.planVersion++;
  seed().planStatus = 'handed_over';
  seed().target.context = projectId + ':' + 'f'.repeat(32);
  version++;
  store.rows.find((row) => row.key === approvalSlot.submissionId).state =
    'review';
  store.version++;
  await review(approve);
  lose = 'checkReceipt';
  await button(approve, 'Check original handover receipt').click();
  await panel(approve)
    .getByText('Original handover checkReceipt response lost.', { exact: true })
    .waitFor();
  await button(approve, 'Reopen retained handover').click();
  await ready(approve);
  await panel(approve)
    .getByText('Original handover command acknowledged', { exact: true })
    .waitFor();
  assert.equal(lookups, 3);
  assert.equal(submissions, 4);
  assert.deepEqual(slots.get(key(approve)).receipt.values, exactApproval);
  assert.equal(slots.get(key(approve)).receipt.result.planVersion, 8);
  assert.equal(
    slots.get(key(approve)).receipt.result.planStatus,
    'handed_over',
  );
  assert.equal(
    'customerAccepted' in slots.get(key(approve)).receipt.result,
    false,
  );
  assert.equal(
    await button(approve, 'Queue saved handover command').count(),
    0,
  );
  assert.equal(
    await button(approve, 'Start from current handover source').count(),
    0,
  );

  await summary(saves(), 'Protected originals from earlier workspaces').click();
  await saves()
    .getByRole('button', { name: 'Find protected originals', exact: true })
    .click();
  const legacyOriginal = saves()
    .getByRole('article')
    .filter({
      has: page.getByRole('heading', {
        name: 'Legacy handover evidence',
        exact: true,
      }),
    });
  await legacyOriginal
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await legacyOriginal
    .getByRole('heading', {
      name: 'Original legacy handover input',
      exact: true,
    })
    .waitFor();
  assert.ok(
    (await legacyOriginal.textContent()).includes('Original legacy note'),
  );
  assert.equal(
    await legacyOriginal.locator('input,textarea,select').count(),
    0,
  );
  assert.equal(
    await legacyOriginal
      .getByRole('button', { name: /receipt|restore|requeue|cancel|submit/i })
      .count(),
    0,
  );
  assert.ok(
    (await legacyOriginal.textContent()).includes(
      'does not establish a canonical handover receipt',
    ),
  );
  const legacyDraft = saves()
    .getByRole('article')
    .filter({
      has: page.getByRole('heading', {
        name: 'Legacy handover draft',
        exact: true,
      }),
    });
  await legacyDraft
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await legacyDraft
    .getByText('Original status: draft', { exact: true })
    .waitFor();
  assert.ok((await legacyDraft.textContent()).includes('unfinished plan'));
  assert.ok(
    (await legacyDraft.textContent()).includes('Original saved identity:'),
  );
  assert.equal(
    await legacyDraft
      .getByRole('button', { name: /receipt|restore|requeue|cancel|submit/i })
      .count(),
    0,
  );
  const earlier = saves()
    .getByRole('article')
    .filter({
      has: page.getByRole('heading', {
        name: 'Earlier typed handover original',
        exact: true,
      }),
    });
  await earlier
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await earlier
    .getByRole('region', {
      name: 'Original frozen handover checklist',
      exact: true,
    })
    .waitFor();
  assert.ok((await earlier.textContent()).includes('Original keys delivered'));
  assert.ok((await earlier.textContent()).includes('keep_existing'));
  assert.equal(await earlier.locator('input,textarea,select').count(), 0);
  assert.equal(protectedLookups, 0);
  lose = 'checkReceipt';
  await earlier
    .getByRole('button', { name: 'Check original receipt', exact: true })
    .click();
  await earlier
    .getByText(/^The receipt check response was not confirmed\./)
    .waitFor();
  assert.equal(protectedLookups, 1);
  await earlier
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await earlier.getByText('Original status: done', { exact: true }).waitFor();
  assert.equal(protectedLookups, 1);
  assert.equal(submissions, 4);
  allowed = false;
  await earlier
    .getByRole('button', { name: 'Read original status', exact: true })
    .click();
  await earlier
    .getByText('Current handover read access was revoked', { exact: true })
    .waitFor();
  assert.equal(
    await earlier
      .getByRole('region', { name: 'Protected original details', exact: true })
      .count(),
    0,
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-access-revoked')),
  );
  await wait(
    async () =>
      !(await page.locator('main.bos-page:visible').allTextContents()).some(
        (text) =>
          text.includes('Walkthrough evidence pending customer confirmation'),
      ),
  );
  assert.equal(
    await saves()
      .getByRole('region', { name: 'Protected original details', exact: true })
      .count(),
    0,
  );
  assert.equal(
    network.length,
    0,
    'Bundled handover must use only native source/receipt adapters',
  );
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.ok(moduleReads.includes(commandUrl('handover_save', handoverId)));
  assert.ok(moduleReads.includes(commandUrl('handover_approve', handoverId)));
  assert.equal(
    requests.some(
      (request) =>
        request.rows ||
        request.part ||
        request.recovery ||
        request.operationCommand,
    ),
    false,
  );
  await page.close();
  console.log(
    'Retained handover packaged scenario passed (' +
      (offline ? 'offline' : 'online') +
      ').',
  );
}
