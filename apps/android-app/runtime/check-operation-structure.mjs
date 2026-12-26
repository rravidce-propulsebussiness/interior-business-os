import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Mount the production bundle with synthetic native transport. Persistence,
 * canonical transactions and dispatch races have separate native/SQL suites. */
export async function checkOperationStructure({
  context,
  offline,
  dir,
  shell,
}) {
  const bundle = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/operations/operation-structure-ui.test-fixtures.ts';export * from '../../business-app/src/app/dashboard/operations/operation-structure-model.ts';export * from '../../business-app/src/app/dashboard/operations/operation-structure-form.ts';export * from '../../business-app/src/app/dashboard/operations/operation-structure-command.ts';export * from '../../business-app/src/app/dashboard/operations/operation-structure-native.ts';export * from '../../business-app/src/app/dashboard/operations/operation-structure-review.ts';",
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
    structureId,
    structureOrg,
    structureProject,
    structurePlan,
    structureScope,
    structureTask,
    structurePredecessor,
    structureWorkspace,
    structureIdentity,
    structureView,
    structureReceipt,
    newOperationStructureForm,
    operationStructureEntity,
    operationStructureIndex,
    operationStructureOriginalSource,
    operationStructureOriginalSchema,
    operationStructureCommand,
    operationStructureLink,
    sameOperationStructureTarget,
    sameOperationStructureOriginalSource,
    decodeOperationStructureView,
  } = api;
  const owner = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:' + structureOrg;
  const entities = ['work_packages', 'project_milestones', 'project_tasks'];
  const workspaces = Object.fromEntries(
    entities.map((entity) => [entity, structureWorkspace('save_' + entity)]),
  );
  const taskWorkspace = workspaces.project_tasks;
  const newPredecessor = structureId(19);
  taskWorkspace.choices.tasks.push({
    id: newPredecessor,
    label: 'Prepare floor protection',
    version: 1,
    planId: structurePlan,
    status: 'done',
  });
  for (const workspace of Object.values(workspaces))
    assert.ok(operationStructureIndex(workspace));
  const work = structureIdentity('save_work_packages'),
    milestone = structureIdentity('save_project_milestones'),
    task = structureIdentity('save_project_tasks'),
    add = structureIdentity('dependency_add'),
    remove = structureIdentity('dependency_remove');
  const slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map();
  const traffic = [],
    requests = [],
    errors = [],
    network = [],
    moduleReads = [];
  const store = { version: 0, rows: [] };
  const digest = (value) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const key = (i) =>
    [i.operation, i.projectId, i.planId, i.mode, i.recordId].join(':');
  const identity = (input) => ({
    operation: input.operation,
    projectId: input.projectId,
    planId: input.planId,
    mode: input.mode,
    recordId: input.recordId,
  });
  const workspaceFor = (i) => workspaces[operationStructureEntity(i.operation)];
  const source = (i) => {
    const workspace = workspaceFor(i);
    return (
      (i.mode === 'creation'
        ? workspace.creations.find((s) => s.target.planId === i.planId)
        : workspace.sources.find(
            (s) =>
              s.target.recordId === i.recordId && s.target.planId === i.planId,
          )) ?? null
    );
  };
  const choices = (i) =>
    source(i)
      ? workspaceFor(i).choices
      : Object.fromEntries(
          Object.keys(workspaceFor(i).choices).map((name) => [name, null]),
        );
  let version = 1,
    generation = 'structure-fixture',
    documents = 0,
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    holdNote = null,
    releaseSave;
  const token = (i) =>
    digest([i, source(i), choices(i), slots.get(key(i)) ?? null]);
  function view(i) {
    const current = source(i),
      slot = slots.get(key(i)),
      original =
        slot?.source ?? (current && operationStructureOriginalSource(current));
    assert.ok(
      original,
      'A missing current source requires its retained original.',
    );
    const target = slot?.target ?? current.target,
      status = slot?.status ?? 'draft';
    const same =
      !!current &&
      sameOperationStructureTarget(target, current.target) &&
      sameOperationStructureOriginalSource(
        original,
        operationStructureOriginalSource(current),
      );
    const access = workspaceFor(i).access;
    const grant = !!(
      access.complete &&
      access.view &&
      access.executionView &&
      access.submit &&
      current?.actions.includes(i.operation)
    );
    const canSave = grant && same && status === 'draft';
    const result = {
      supported: true,
      ...i,
      token: token(i),
      target: structuredClone(target),
      currentTarget: structuredClone(current?.target ?? null),
      source: structuredClone(original),
      currentSource: structuredClone(current),
      currentChoices: structuredClone(choices(i)),
      values: structuredClone(slot?.values ?? null),
      currentValues: current
        ? newOperationStructureForm(i.operation, i.projectId, i.planId, current)
        : null,
      status,
      conflict: !same || !grant,
      message: '',
      canSave,
      canSubmit: !!(
        canSave &&
        slot &&
        operationStructureCommand(
          i.operation,
          i.projectId,
          target,
          slot.values,
          current,
          choices(i),
        )
      ),
      canStartFresh: !!(grant && status === 'draft' && slot && !same),
      canStartCurrent: !!(
        i.mode === 'record' &&
        grant &&
        status === 'done' &&
        !same
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
    decodeOperationStructureView(result, i);
    return result;
  }
  const protectedSeed = structureView(structureIdentity('dependency_remove'));
  const protectedReceipt = structureReceipt(protectedSeed, structureId(101));
  const protectedOriginal = {
    supported: true,
    ref: {
      family: 'operation_structure',
      sourceMenu: 'a'.repeat(64),
      ...structureIdentity('dependency_remove'),
    },
    token: 'b'.repeat(64),
    status: 'review',
    target: protectedSeed.target,
    values: protectedSeed.values,
    source: protectedSeed.source,
    submissionId: structureId(101),
    receipt: null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: true,
    hasHistory: true,
    message: 'Exact original record only',
  };
  const protectedHistory = Array.from({ length: 5 }, (_, index) => ({
    id: digest(['protected structure history', index]),
    status: 'draft',
    target: structuredClone(protectedSeed.target),
    values: structuredClone(protectedSeed.values),
    source: structuredClone(protectedSeed.source),
    submissionId: null,
    receipt: null,
    attachments: null,
  }));
  const legacy = (family, status, id) => ({
    supported: true,
    ref: {
      family,
      sourceMenu: 'a'.repeat(64),
      entity: 'project_tasks',
      projectId: structureProject,
      key: structureId(id),
    },
    token: digest([family, status]),
    status,
    target: null,
    values: null,
    receipt: null,
    attachments: null,
    submissionId: structureId(id),
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: false,
    canRestore: false,
    canRequeue: false,
    hasHistory: false,
    legacyInput: {
      section:
        family === 'legacy_structure_creation'
          ? 'operation_create'
          : 'operations',
      values: {
        action: 'save_project_tasks',
        input: {
          project_id: structureProject,
          plan_id: structurePlan,
          title: '  Original legacy task  ',
          weight: '0001.0000007',
          planned_start: '2026-02-',
        },
      },
    },
    legacyAcknowledgment:
      status === 'done'
        ? {
            kind: 'stored_legacy_evidence',
            remoteId: structureId(100),
            acknowledgedVersion: 3,
            receipt: { stored: 'legacy only' },
          }
        : null,
    message: 'Stored evidence only',
  });
  const protectedOriginals = [
    protectedOriginal,
    legacy('legacy_structure_record', 'done', 103),
    legacy('legacy_structure_creation', 'draft', 104),
  ];
  const protectedTitles = [
    'Earlier typed structure original',
    'Legacy structure evidence',
    'Legacy structure draft',
  ];
  const chooserUrl =
    'https://local.test/dashboard/operations/command/save_project_tasks';
  const plansUrl = chooserUrl + '?project=' + structureProject;
  const creationUrl = plansUrl + '&plan=' + structurePlan;
  const commandUrl = (i) => 'https://local.test' + operationStructureLink(i);
  const detailUrl = (i) =>
    'https://local.test/dashboard/operations/' +
    operationStructureEntity(i.operation) +
    '/' +
    i.recordId;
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
        module: 'operation-structure-project-chooser',
        props: {
          action: 'save_project_tasks',
          entity: 'project_tasks',
          projects: [
            { id: structureProject, label: 'Authorized structure project' },
          ],
          local: true,
        },
      };
    const detail = entities.find((entity) =>
      parsed.pathname.startsWith('/dashboard/operations/' + entity + '/'),
    );
    if (detail) {
      const recordId = parsed.pathname.split('/').at(-1),
        selected = workspaces[detail].sources.find(
          (item) => item.target.recordId === recordId,
        );
      return {
        ...base,
        module: detail,
        props: {
          entity: detail,
          row: structuredClone(
            selected?.record ?? {
              id: recordId,
              project_id: structureProject,
              plan_id: structurePlan,
            },
          ),
          structureWorkspace: structuredClone(workspaces[detail]),
        },
      };
    }
    const operation = parsed.pathname.split('/').at(-1);
    if (
      ![
        'save_work_packages',
        'save_project_milestones',
        'save_project_tasks',
        'dependency_add',
        'dependency_remove',
      ].includes(operation) ||
      parsed.searchParams.get('project') !== structureProject
    )
      return null;
    const workspace = workspaces[operationStructureEntity(operation)],
      planId = parsed.searchParams.get('plan');
    const recordId =
      parsed.searchParams.get('draft') ?? parsed.searchParams.get('id');
    const selected = recordId
      ? {
          operation,
          projectId: structureProject,
          planId,
          mode: parsed.searchParams.has('draft') ? 'creation' : 'record',
          recordId,
        }
      : null;
    return {
      ...base,
      module:
        'operation-structure-workspaces:' +
        workspace.entity +
        ':' +
        structureProject,
      props: {
        ...structuredClone(workspace),
        action: operation,
        planId,
        identity: selected,
      },
    };
  }
  function archive(i, status) {
    const slot = slots.get(key(i));
    const item = {
      id: digest([i, status, slot]),
      status,
      target: structuredClone(slot.target),
      source: structuredClone(slot.source),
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
      target: structuredClone(slot.target),
      source: structuredClone(slot.source),
      values: structuredClone(slot.values),
      status: slot.status,
      token: digest([i, slot, submission]),
      canCancel: slot.status === 'pending' && !slot.attempted,
      reason: slot.attempted
        ? 'May already have been dispatched.'
        : 'Native proof confirms this original was never dispatched.',
      archive: null,
      cancellation: null,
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
      operationStructureDrafts: 1,
      operationStructureCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(field in request, false, 'No generic structure write');
      const input =
        request.operationStructureDraft ??
        request.operationStructureCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current structure read access was revoked');
        traffic.push(structuredClone(input));
        if (request.protectedOriginal) {
          if (input.action === 'list')
            reply.protectedOriginal = {
              supported: true,
              saved: {
                items: protectedOriginals.map((item, index) => ({
                  ref: item.ref,
                  title: protectedTitles[index],
                  status: item.status,
                  hasHistory: item.hasHistory,
                })),
                nextCursor: null,
              },
            };
          else {
            const original = protectedOriginals.find((item) =>
              isDeepStrictEqual(item.ref, input.ref),
            );
            assert.ok(original);
            if (input.action === 'history')
              reply.protectedOriginal = {
                supported: true,
                ref: original.ref,
                history: paginate(protectedHistory, input.cursor),
              };
            else {
              if (input.action === 'checkReceipt') {
                assert.equal(original.ref.family, 'operation_structure');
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
          }
        } else if (request.operationStructureCancellation) {
          if (input.action === 'list')
            reply.operationStructureCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const i = identity(input),
              before = cancellation(i, input.key);
            if (input.action === 'inspect')
              reply.operationStructureCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationStructureCancellation = before;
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
                reply.operationStructureCancellation =
                  structuredClone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationStructureDraft = {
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
          assert.equal(i.projectId, structureProject);
          assert.equal(i.planId, structurePlan);
          assert.match(i.recordId, /^[a-f0-9-]{36}$/);
          identities.set(key(i), i);
          if (input.action === 'history')
            reply.operationStructureDraft = {
              supported: true,
              ...i,
              history: paginate(histories.get(key(i)) ?? [], input.cursor),
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full; the last confirmed structure remains saved.',
                );
              assert.equal(view(i).canSave, true);
              assert.equal(input.token, token(i));
              assert.deepEqual(input.target, source(i).target);
              operationStructureOriginalSchema.parse({
                operation: i.operation,
                projectId: i.projectId,
                target: input.target,
                values: input.values,
              });
              slots.set(key(i), {
                target: structuredClone(source(i).target),
                source: operationStructureOriginalSource(source(i)),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'submit') {
              assert.equal(view(i).canSubmit, true);
              assert.equal(input.token, token(i));
              const slot = slots.get(key(i));
              assert.deepEqual(input.target, slot.target);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              submissions++;
              store.rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                label: 'Original ' + i.operation + ' ' + i.recordId.slice(0, 8),
                operationStructure: {
                  format: 1,
                  sourceId: [i.operation, i.planId, i.mode, i.recordId].join(
                    ':',
                  ),
                  recordId: i.recordId,
                  planId: i.planId,
                  mode: i.mode,
                  epoch: randomUUID(),
                  receiptVersion: 1,
                },
                input: {
                  operation: i.operation,
                  projectId: i.projectId,
                  target: structuredClone(slot.target),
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
                newOperationStructureForm(
                  i.operation,
                  i.projectId,
                  i.planId,
                  source(i),
                ),
              );
              assert.deepEqual(input.target, source(i).target);
              archive(i, before.status === 'done' ? 'done' : 'draft');
              slots.set(key(i), {
                target: structuredClone(source(i).target),
                source: operationStructureOriginalSource(source(i)),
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
            reply.operationStructureDraft = {
              ...view(i),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error('Original structure ' + input.action + ' response lost.');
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
      operationStructureSavedAvailable: slots.size > 0 || histories.size > 0,
      operationStructureCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('structureStore', async (request) => {
    const reply = handle(request);
    if (
      request.operationStructureDraft?.action === 'save' &&
      request.operationStructureDraft.values.notes === holdNote
    ) {
      holdNote = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('structureModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .structureStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .structureModules(request)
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
  const wait = async (predicate, label = 'Structure acknowledgment') => {
    for (let n = 0; n < 300; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first();
  const panel = (i) =>
    main()
      .locator('[data-structure-record="' + i.recordId + '"]')
      .first();
  const button = (i, name) =>
    panel(i).getByRole('button', { name, exact: true });
  const ready = (i) =>
    wait(
      async () =>
        !(await button(i, 'Review current structure source').isDisabled()),
    );
  const input = (i, name) =>
    panel(i).getByRole('textbox', { name, exact: true });
  const fill = async (i, name, value) => {
    await ready(i);
    await input(i, name).fill(value);
    await ready(i);
  };
  const choose = async (i, name, value) => {
    await ready(i);
    await panel(i)
      .getByRole('combobox', { name, exact: true })
      .selectOption(value);
    await ready(i);
  };
  const open = async (i, navigate = true) => {
    if (navigate)
      await page.goto(commandUrl(i), { waitUntil: 'domcontentloaded' });
    await button(
      i,
      i.mode === 'creation'
        ? 'Open independent structure preparation'
        : 'Open saved structure command',
    ).click();
    await wait(() => slots.has(key(i)));
    await ready(i);
  };
  const review = async (i) => {
    await button(i, 'Review current structure source').click();
    await ready(i);
    await button(i, 'Review current structure source').click();
    await ready(i);
  };
  const queue = async (i) => {
    await button(i, 'Queue saved structure command').click();
    await ready(i);
    assert.equal(slots.get(key(i)).status, 'pending');
  };
  const prove = (i) => {
    const slot = slots.get(key(i));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = structureReceipt(view(i), slot.submissionId);
    store.rows.find((row) => row.key === slot.submissionId).state = 'review';
    store.version++;
    return slot;
  };
  const receipt = async (i, lost = false) => {
    await button(i, 'Read original structure status').click();
    await ready(i);
    if (lost) lose = 'checkReceipt';
    await button(i, 'Check original structure receipt').click();
    if (lost) {
      await panel(i)
        .getByText('Original structure checkReceipt response lost.', {
          exact: true,
        })
        .waitFor();
      await button(i, 'Reopen retained structure').click();
    }
    await ready(i);
    await panel(i)
      .getByText('Original structure change acknowledged', { exact: true })
      .waitFor();
  };
  const saves = () =>
    page.getByRole('complementary', { name: 'Phone saves', exact: true });
  const summary = (locator, label) =>
    locator
      .locator('summary')
      .filter({ hasText: new RegExp('^' + label + '$') })
      .first();
  try {
    await page.goto(chooserUrl, { waitUntil: 'domcontentloaded' });
    await main()
      .getByRole('heading', {
        name: 'Choose a project for the structure',
        exact: true,
      })
      .waitFor();
    assert.equal(
      traffic.length,
      0,
      'The project directory grants no edit or receipt authority.',
    );
    await main()
      .getByRole('link', { name: 'Authorized structure project', exact: true })
      .click();
    await main()
      .getByRole('heading', { name: 'Choose a plan', exact: true })
      .waitFor();
    assert.equal(page.url(), plansUrl);
    await main()
      .getByRole('link', { name: 'Prepare record for this plan', exact: true })
      .click();
    await wait(() => page.url() === creationUrl);
    await main()
      .getByRole('button', {
        name: 'Start independent record preparation',
        exact: true,
      })
      .click();
    await wait(() => new URL(page.url()).searchParams.has('draft'));
    const first = structureIdentity(
      'save_project_tasks',
      'creation',
      new URL(page.url()).searchParams.get('draft'),
    );
    await open(first, false);
    assert.equal(
      documents,
      1,
      'Chooser, plan and creation navigation retain the bundled document.',
    );
    await fill(first, 'Title', '  First independent task 🧱  ');
    await fill(first, 'Weight', '0001.0000007');
    await fill(first, 'Planned start', '2026-02-');
    await fill(first, 'Notes', '  Unfinished original\nSecond line  ');
    const firstRaw = structuredClone(slots.get(key(first)).values);
    assert.equal(
      await button(first, 'Queue saved structure command').isDisabled(),
      true,
    );
    assert.equal(
      await input(first, 'Planned start').getAttribute('type'),
      'text',
    );
    await page.reload();
    await open(first, false);
    assert.deepEqual(slots.get(key(first)).values, firstRaw);
    assert.equal(await input(first, 'Planned start').inputValue(), '2026-02-');
    assert.equal(await input(first, 'Weight').inputValue(), '0001.0000007');
    await main()
      .getByRole('link', {
        name: 'Prepare another independent record',
        exact: true,
      })
      .click();
    await main()
      .getByRole('button', {
        name: 'Start independent record preparation',
        exact: true,
      })
      .click();
    await wait(() => new URL(page.url()).searchParams.has('draft'));
    const second = structureIdentity(
      'save_project_tasks',
      'creation',
      new URL(page.url()).searchParams.get('draft'),
    );
    assert.notEqual(first.recordId, second.recordId);
    await open(second, false);
    assert.equal(await input(second, 'Title').inputValue(), '');
    await fill(second, 'Title', '  Second independent task  ');
    lose = 'submit';
    await button(second, 'Queue saved structure command').click();
    await panel(second)
      .getByText('Original structure submit response lost.', { exact: true })
      .waitFor();
    await button(second, 'Reopen retained structure').click();
    await ready(second);
    assert.equal(submissions, 1);
    assert.equal(slots.get(key(second)).status, 'pending');
    assert.deepEqual(slots.get(key(first)).values, firstRaw);
    const secondRaw = structuredClone(slots.get(key(second)).values);
    const cancelPanel = saves().getByRole('region', {
      name: 'Cancel never dispatched structure',
      exact: true,
    });
    await cancelPanel
      .getByRole('button', {
        name: 'Inspect unsent structure cancellation',
        exact: true,
      })
      .click();
    await cancelPanel.getByRole('checkbox').check();
    lose = 'cancel';
    await cancelPanel
      .getByRole('button', {
        name: 'Cancel this unsent structure command',
        exact: true,
      })
      .click();
    await cancelPanel
      .getByText('Original structure cancel response lost.', { exact: true })
      .waitFor();
    await cancelPanel
      .getByRole('button', {
        name: 'Confirm the same structure cancellation',
        exact: true,
      })
      .click();
    await wait(() => cancellations.size === 1);
    assert.deepEqual(
      traffic.filter((r) => r.action === 'cancel')[0],
      traffic.filter((r) => r.action === 'cancel')[1],
    );
    assert.deepEqual(histories.get(key(second))[0].values, secondRaw);
    const secondArchive = structuredClone(histories.get(key(second))[0]);
    await open(first);
    await fill(first, 'Planned start', '2026-12-24');
    await fill(first, 'Planned end', '2026-12-31');
    assert.equal(
      await button(first, 'Queue saved structure command').isDisabled(),
      true,
      'Precise raw weight is retained until the user supplies a valid canonical value.',
    );
    await fill(first, 'Weight', '1.000007');
    await queue(first);
    const created = prove(first),
      creationSource = structuredClone(taskWorkspace.creations);
    taskWorkspace.creations = [];
    version++;
    await receipt(first, true);
    assert.equal(lookups, 1);
    assert.equal(submissions, 2);
    assert.equal(
      created.receipt.result.planVersion,
      created.target.planVersion,
    );
    assert.equal(
      created.receipt.result.revisionVersion,
      created.target.revisionVersion,
    );
    assert.equal(
      await button(first, 'Start from current structure source').count(),
      0,
    );
    assert.deepEqual(histories.get(key(second))[0], secondArchive);
    taskWorkspace.creations = creationSource;
    version++;

    await open(work);
    await fill(work, 'Source reference', ' unfinished source ');
    await choose(work, 'Estimate scope', structureScope);
    assert.equal(slots.get(key(work)).values.source_id, ' unfinished source ');
    assert.equal(slots.get(key(work)).values.source_type, 'manual');
    assert.equal(
      await input(work, 'Weight').inputValue(),
      '9007199254740993.000001',
    );
    await fill(work, 'Source reference', '');
    await fill(work, 'Weight', '0001.0000007');
    lose = 'save';
    await input(work, 'Notes').fill('  Lost save original notes  ');
    await panel(work)
      .getByText('Original structure save response lost.', { exact: true })
      .waitFor();
    assert.equal(
      slots.get(key(work)).values.notes,
      '  Lost save original notes  ',
    );
    await button(work, 'Reopen retained structure').click();
    await ready(work);
    assert.equal(
      await input(work, 'Notes').inputValue(),
      '  Lost save original notes  ',
    );
    full = true;
    await input(work, 'Notes').fill('  Visible unsaved storage-full tail  ');
    await panel(work)
      .getByText(
        'Storage is full; the last confirmed structure remains saved.',
        { exact: true },
      )
      .waitFor();
    assert.ok(
      (await panel(work).textContent()).includes(
        '  Visible unsaved storage-full tail  ',
      ),
      'Failed save retains visible raw values.',
    );
    assert.equal(
      slots.get(key(work)).values.notes,
      '  Lost save original notes  ',
    );
    full = false;
    await button(work, 'Reopen retained structure').click();
    await ready(work);
    await fill(work, 'Weight', '1.000007');
    await queue(work);
    const workReceipt = prove(work);
    await receipt(work);
    assert.equal(workReceipt.receipt.result.record.source_type, 'quotation');
    assert.equal(workReceipt.values.source_type, 'manual');
    assert.equal(
      workReceipt.receipt.result.planVersion,
      workReceipt.target.planVersion,
    );
    assert.equal(
      workReceipt.receipt.result.revisionVersion,
      workReceipt.target.revisionVersion,
    );

    await open(milestone);
    await fill(milestone, 'Sequence', ' 1e3 ');
    await fill(milestone, 'Planned end', '2026-02-');
    assert.equal(
      await button(milestone, 'Queue saved structure command').isDisabled(),
      true,
    );
    const originalMilestone = structuredClone(slots.get(key(milestone)));
    const changedMilestone = source(milestone);
    changedMilestone.record.name = 'Reviewed fit-out milestone';
    changedMilestone.record.version++;
    changedMilestone.target.recordVersion++;
    changedMilestone.target.context = structureOrg + ':' + 'c'.repeat(32);
    version++;
    const beforeReviewDocuments = documents;
    await review(milestone);
    assert.equal(documents, beforeReviewDocuments);
    assert.deepEqual(
      slots.get(key(milestone)).values,
      originalMilestone.values,
    );
    await button(
      milestone,
      'Archive unsent structure and start from current source',
    ).click();
    await ready(milestone);
    assert.deepEqual(
      histories.get(key(milestone))[0].values,
      originalMilestone.values,
    );
    assert.deepEqual(
      histories.get(key(milestone))[0].source,
      originalMilestone.source,
    );
    await summary(panel(milestone), 'Earlier structure preparations').click();
    await button(milestone, 'Review earlier structure preparations').click();
    await wait(async () =>
      (await panel(milestone).textContent()).includes(' 1e3 '),
    );
    await fill(milestone, 'Sequence', '00042');
    await fill(milestone, 'Notes', '  Reviewed milestone preparation  ');
    await queue(milestone);
    const milestoneReceipt = prove(milestone);
    await receipt(milestone);
    assert.equal(milestoneReceipt.receipt.result.record.sequence, 42);
    assert.equal(milestoneReceipt.values.sequence, '00042');
    changedMilestone.record = structuredClone(
      milestoneReceipt.receipt.result.record,
    );
    changedMilestone.target.recordVersion = changedMilestone.record.version;
    changedMilestone.target.context = structureOrg + ':' + 'd'.repeat(32);
    version++;
    await review(milestone);
    await button(milestone, 'Start from current structure source').click();
    await ready(milestone);
    assert.equal(histories.get(key(milestone)).at(-1).status, 'done');
    assert.deepEqual(
      histories.get(key(milestone)).at(-1).receipt,
      milestoneReceipt.receipt,
    );
    const milestoneNeighbor = structuredClone(slots.get(key(milestone)));

    await open(task);
    await fill(task, 'Weight', '0001.0000007');
    await choose(task, 'Assigned to', '');
    await fill(task, 'Planned start', '2026-02-');
    await fill(task, 'Planned end', '');
    assert.equal(slots.get(key(task)).values.assigned_to, '');
    assert.equal(slots.get(key(task)).values.planned_end, '');
    await fill(task, 'Notes', '  Original A  ');
    holdNote = 'Original B';
    await input(task, 'Notes').fill('Original B');
    await wait(() => typeof releaseSave === 'function');
    await input(task, 'Notes').fill('  Original A  ');
    assert.equal(
      await button(task, 'Queue saved structure command').isDisabled(),
      true,
    );
    releaseSave();
    await ready(task);
    assert.equal(slots.get(key(task)).values.notes, '  Original A  ');
    await page.reload();
    await open(task, false);
    assert.equal(await input(task, 'Notes').inputValue(), '  Original A  ');
    await fill(task, 'Planned start', '2026-12-25');
    await fill(task, 'Weight', '1.000007');
    await queue(task);
    const taskReceipt = prove(task);
    await receipt(task);
    assert.equal(taskReceipt.receipt.result.record.status, 'blocked');
    assert.equal(
      taskReceipt.receipt.result.record.completion_percentage,
      '25.000000',
    );
    assert.equal(
      taskReceipt.receipt.result.record.block_reason,
      taskReceipt.source.record.block_reason,
    );
    assert.deepEqual(slots.get(key(milestone)), milestoneNeighbor);

    taskWorkspace.choices.dependencies.push({
      id: structureId(20),
      planId: structurePlan,
      taskId: newPredecessor,
      predecessorId: structureTask,
      version: 1,
    });
    version++;
    await page.goto(detailUrl(task), { waitUntil: 'domcontentloaded' });
    const actions = page.getByRole('region', {
      name: 'Structure actions',
      exact: true,
    });
    await actions.waitFor();
    const actionDocuments = documents;
    await actions
      .getByRole('link', { name: 'Add predecessor', exact: true })
      .click();
    await open(add, false);
    assert.equal(documents, actionDocuments);
    const predecessor = panel(add).getByRole('combobox', {
      name: 'Predecessor',
      exact: true,
    });
    assert.equal(
      await predecessor
        .locator('option[value="' + structureTask + '"]')
        .count(),
      0,
    );
    assert.equal(
      await predecessor
        .locator('option[value="' + structureId(17) + '"]')
        .count(),
      0,
    );
    await choose(add, 'Predecessor', newPredecessor);
    assert.equal(
      await button(add, 'Queue saved structure command').isDisabled(),
      true,
      'A predecessor that depends on this task cannot create a cycle.',
    );
    taskWorkspace.choices.dependencies =
      taskWorkspace.choices.dependencies.filter(
        (edge) => edge.id !== structureId(20),
      );
    source(add).target.context = structureOrg + ':' + 'f'.repeat(32);
    version++;
    await review(add);
    await button(
      add,
      'Archive unsent structure and start from current source',
    ).click();
    await ready(add);
    await choose(add, 'Predecessor', newPredecessor);
    await queue(add);
    const added = prove(add);
    await receipt(add);
    assert.equal(added.receipt.result.dependency.present, true);
    assert.deepEqual(added.receipt.result.record, {
      ...added.source.record,
      version: added.target.recordVersion + 1,
      updated_at: '2026-12-24T00:00:00Z',
    });
    await open(remove);
    await choose(remove, 'Predecessor', structurePredecessor);
    await queue(remove);
    const removed = prove(remove);
    await button(remove, 'Read original structure status').click();
    await ready(remove);
    const queuedSummary = saves()
      .locator('summary')
      .filter({ hasText: /^Saved on this phone \(/ });
    if (!(await queuedSummary.evaluate((node) => node.parentElement.open)))
      await queuedSummary.click();
    const removeRow = saves()
      .locator('details > div')
      .filter({ hasText: 'Original dependency_remove' });
    const noCancel = removeRow.getByRole('region', {
      name: 'Cancel never dispatched structure',
      exact: true,
    });
    await noCancel
      .getByRole('button', {
        name: 'Inspect unsent structure cancellation',
        exact: true,
      })
      .click();
    await noCancel
      .getByText('May already have been dispatched.', { exact: true })
      .waitFor();
    assert.equal(
      await noCancel
        .getByRole('button', {
          name: 'Cancel this unsent structure command',
          exact: true,
        })
        .count(),
      0,
    );
    await receipt(remove, true);
    assert.equal(removed.receipt.result.dependency.present, false);
    assert.equal(removed.receipt.result.dependency.record, null);
    assert.deepEqual(slots.get(key(milestone)), milestoneNeighbor);
    assert.equal(submissions, 7);

    const saved = saves().getByRole('region', {
      name: 'Saved structure preparations',
      exact: true,
    });
    await saved
      .getByRole('button', {
        name: 'Find saved structure preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 4);
    await saved
      .getByRole('button', {
        name: 'More saved structure preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 7);
    await summary(
      saves(),
      'Protected originals from earlier workspaces',
    ).click();
    await saves()
      .getByRole('button', { name: 'Find protected originals', exact: true })
      .click();
    const originalArticle = (title) =>
      saves()
        .getByRole('article')
        .filter({
          has: page.getByRole('heading', { name: title, exact: true }),
        });
    for (const title of protectedTitles.slice(1)) {
      const original = originalArticle(title);
      await original
        .getByRole('button', {
          name: 'Inspect protected original',
          exact: true,
        })
        .click();
      await original
        .getByRole('heading', {
          name: 'Original legacy structure input',
          exact: true,
        })
        .waitFor();
      assert.ok((await original.textContent()).includes('0001.0000007'));
      assert.ok((await original.textContent()).includes('2026-02-'));
      assert.equal(await original.locator('input,textarea,select').count(), 0);
      assert.equal(
        await original
          .getByRole('button', {
            name: /receipt|restore|requeue|cancel|submit/i,
          })
          .count(),
        0,
      );
      assert.equal(
        (await original.textContent()).includes('"projectId"'),
        false,
        'Legacy originals cannot invent a missing canonical field.',
      );
    }
    const earlier = originalArticle(protectedTitles[0]);
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier
      .getByRole('region', { name: 'Original structure source', exact: true })
      .waitFor();
    assert.equal(await earlier.locator('input,textarea,select').count(), 0);
    assert.equal(protectedLookups, 0);
    await earlier
      .getByRole('button', { name: 'Inspect original history', exact: true })
      .click();
    await wait(
      async () =>
        (await earlier
          .locator('summary')
          .filter({ hasText: /^Earlier original ·/ })
          .count()) === 4,
    );
    await earlier
      .getByRole('button', {
        name: 'Inspect more original history',
        exact: true,
      })
      .click();
    await wait(
      async () =>
        (await earlier
          .locator('summary')
          .filter({ hasText: /^Earlier original ·/ })
          .count()) === 5,
    );
    const protectedBefore = structuredClone(protectedOriginal);
    lose = 'checkReceipt';
    await earlier
      .getByRole('button', { name: 'Check original receipt', exact: true })
      .click();
    await earlier
      .getByText(/^The receipt check response was not confirmed\./)
      .waitFor();
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier.getByText('Original status: done', { exact: true }).waitFor();
    assert.equal(protectedLookups, 1);
    assert.equal(submissions, 7);
    assert.deepEqual(protectedOriginal.source, protectedBefore.source);
    assert.deepEqual(protectedOriginal.values, protectedBefore.values);
    assert.deepEqual(protectedOriginal.target, protectedBefore.target);
    allowed = false;
    await earlier
      .getByRole('button', { name: 'Read original status', exact: true })
      .click();
    await earlier
      .getByText('Current structure read access was revoked', { exact: true })
      .waitFor();
    assert.equal(
      await earlier
        .getByRole('region', {
          name: 'Protected original details',
          exact: true,
        })
        .count(),
      0,
    );
    allowed = true;

    await open(milestone);
    const retainedBeforeRevocation = structuredClone(slots.get(key(milestone)));
    source(milestone).actions = [];
    source(milestone).target.context = structureOrg + ':' + 'e'.repeat(32);
    assert.ok(
      operationStructureIndex(workspaces.project_milestones),
      'Revoking the selected record keeps independently authorized creation sources valid.',
    );
    version++;
    await review(milestone);
    assert.equal(
      await button(milestone, 'Queue saved structure command').isDisabled(),
      true,
    );
    assert.deepEqual(slots.get(key(milestone)), retainedBeforeRevocation);
    generation = 'structure-next-generation';
    await button(milestone, 'Read original structure status').click();
    await panel(milestone)
      .getByRole('status')
      .filter({ hasText: /changed|available|current|original/i })
      .first()
      .waitFor();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await wait(
      async () => (await panel(milestone).getByRole('textbox').count()) === 0,
    );
    assert.deepEqual(slots.get(key(milestone)), retainedBeforeRevocation);
    assert.deepEqual(histories.get(key(second))[0], secondArchive);
    assert.equal(submissions, 7);
    assert.equal(lookups, 6);
    assert.equal(protectedLookups, 1);
    assert.equal(
      network.length,
      0,
      'Structure workflows use the packaged UI and native channels only.',
    );
    assert.deepEqual(errors, []);
    assert.ok(moduleReads.includes(commandUrl(add)));
    assert.equal(
      requests.some(
        (r) => r.rows || r.part || r.recovery || r.operationCommand,
      ),
      false,
    );
    console.log(
      'Retained structure packaged scenario passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );
  } finally {
    releaseSave?.();
    await page.close();
  }
}
