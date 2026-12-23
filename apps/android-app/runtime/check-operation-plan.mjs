import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Actual bundled shared controls. Native persistence and canonical writes have
 * independent functional/race suites; this fixture sends no server requests. */
export async function checkOperationPlan({ context, offline, dir, shell }) {
  const bundle = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/operations/operation-plan-ui.test-fixtures.ts';export * from '../../business-app/src/app/dashboard/operations/operation-plan-schema.ts';export * from '../../business-app/src/app/dashboard/operations/operation-plan-model.ts';",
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
    planWorkspace,
    planReceipt,
    planProtectedView,
    planLegacyProtectedView,
    planIdentity,
    planId,
    planApprovedRevision,
    planDraftRevision,
    planRecord,
    newOperationPlanForm,
    operationPlanCommand,
    operationPlanOriginalSchema,
    operationPlanIndex,
    sameOperationPlanSource,
    sameOperationPlanManagers,
  } = api;
  const workspace = planWorkspace(),
    projectId = workspace.projectId;
  const owner =
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:' + workspace.organizationId;
  const chooserUrl =
    'https://local.test/dashboard/operations/command/plan_create';
  const contractsUrl = chooserUrl + '?project=' + projectId;
  const detailUrl =
    'https://local.test/dashboard/operations/execution_plans/' + planRecord;
  const revisionUrl =
    'https://local.test/dashboard/operations/execution_plan_revisions/' +
    planDraftRevision;
  const commandUrl = (operation, recordId) =>
    'https://local.test/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (operation === 'plan_create' ? '&contract=' : '&id=') +
    recordId;
  const first = planIdentity('plan_create'),
    second = { ...first, recordId: workspace.creations[1].target.contractId },
    revise = planIdentity('plan_revise'),
    refresh = planIdentity('plan_refresh'),
    approve = planIdentity('plan_approve'),
    status = planIdentity('plan_status');
  const slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map();
  const requests = [],
    traffic = [],
    network = [],
    errors = [],
    moduleReads = [];
  const protectedView = planProtectedView('plan_approve', 'review');
  const protectedReceipt = structuredClone(
    planProtectedView('plan_approve', 'done').receipt,
  );
  protectedView.hasHistory = false;
  const legacy = planLegacyProtectedView('legacy_plan_record', 'done'),
    legacyCreate = planLegacyProtectedView('legacy_plan_creation', 'draft');
  legacyCreate.ref.key = planId(801);
  legacyCreate.submissionId = legacyCreate.ref.key;
  const protectedOriginals = [protectedView, legacy, legacyCreate];
  const store = {
    version: 0,
    rows: [
      {
        key: legacy.ref.key,
        kind: 'record',
        state: 'done',
        label: 'Earlier stored execution plan evidence',
        input: structuredClone(legacy.legacyInput),
      },
    ],
  };
  let version = 1,
    generation = 'plan-fixture',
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
    (i.operation === 'plan_create'
      ? workspace.creations.find((s) => s.target.contractId === i.recordId)
      : workspace.sources.find((s) =>
          i.operation === 'plan_revise' || i.operation === 'plan_status'
            ? s.kind === 'plan' && s.target.planId === i.recordId
            : s.kind === 'revision' && s.target.revisionId === i.recordId,
        )) ?? null;
  const currentManagers = (i) =>
    source(i) && i.operation === 'plan_create' ? workspace.managers : [];
  const token = (i) =>
    digest([i, source(i), currentManagers(i), slots.get(key(i)) ?? null]);
  function view(i) {
    const slot = slots.get(key(i)),
      current = source(i),
      original = slot?.source ?? current;
    assert.ok(
      original,
      'Missing current source requires its retained original',
    );
    const managers = slot?.managers ?? currentManagers(i),
      status = slot?.status ?? 'draft';
    const same =
      sameOperationPlanSource(original, current) &&
      sameOperationPlanManagers(managers, currentManagers(i));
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
      managers: structuredClone(managers),
      currentManagers: structuredClone(currentManagers(i)),
      values: structuredClone(slot?.values ?? null),
      currentValues: newOperationPlanForm(i.operation, current ?? undefined),
      status,
      conflict: !same || !grant,
      message: '',
      canSave,
      canSubmit: Boolean(
        canSave &&
        slot &&
        operationPlanCommand(
          i.operation,
          i.projectId,
          original.target,
          slot.values,
          original,
          managers,
        ),
      ),
      canStartFresh: Boolean(grant && status === 'draft' && slot && !same),
      canStartCurrent: Boolean(
        i.operation !== 'plan_create' && grant && status === 'done' && !same,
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
        module: 'operation-plan-project-chooser',
        props: {
          projects: [{ id: projectId, label: 'Authorized planning project' }],
          local: true,
        },
      };
    if (
      parsed.href === detailUrl ||
      parsed.pathname.startsWith(
        '/dashboard/operations/execution_plan_revisions/',
      )
    ) {
      const entity =
          parsed.href === detailUrl
            ? 'execution_plans'
            : 'execution_plan_revisions',
        id =
          parsed.href === detailUrl
            ? planRecord
            : parsed.pathname.split('/').at(-1);
      return {
        ...base,
        module: entity,
        props: {
          entity,
          row: {
            id,
            project_id: projectId,
            plan_id: planRecord,
            plan_number: 'PLAN-ONE',
            status: 'planning',
          },
          planWorkspace: structuredClone(workspace),
        },
      };
    }
    const operation = parsed.pathname.split('/').at(-1);
    if (
      [
        'plan_create',
        'plan_revise',
        'plan_refresh',
        'plan_approve',
        'plan_status',
      ].includes(operation) &&
      parsed.searchParams.get('project') === projectId
    )
      return {
        ...base,
        module: 'operation-plan-workspaces:' + projectId,
        props: {
          ...structuredClone(workspace),
          action: operation,
          recordId: parsed.searchParams.get(
            operation === 'plan_create' ? 'contract' : 'id',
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
        managers: structuredClone(slot.managers),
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
      operationPlanDrafts: 1,
      operationPlanCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(
          field in request,
          false,
          'No generic execution plan write',
        );
      const input =
        request.operationPlanDraft ??
        request.operationPlanCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current execution plan read access was revoked');
        traffic.push(structuredClone(input));
        if (request.protectedOriginal) {
          if (input.action === 'list')
            reply.protectedOriginal = {
              supported: true,
              saved: {
                items: protectedOriginals.map((original, index) => ({
                  ref: original.ref,
                  title: [
                    'Earlier typed plan original',
                    'Legacy plan evidence',
                    'Legacy plan draft',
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
              assert.equal(original.ref.family, 'operation_plan');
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
        } else if (request.operationPlanCancellation) {
          if (input.action === 'list')
            reply.operationPlanCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const i = identity(input),
              before = cancellation(i, input.key);
            if (input.action === 'inspect')
              reply.operationPlanCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationPlanCancellation = before;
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
                reply.operationPlanCancellation = structuredClone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationPlanDraft = {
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
            reply.operationPlanDraft = {
              supported: true,
              ...i,
              history: paginate(histories.get(key(i)) ?? [], input.cursor),
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full; the last confirmed execution plan remains saved.',
                );
              assert.equal(view(i).canSave, true);
              assert.equal(input.token, token(i));
              assert.deepEqual(input.target, source(i).target);
              operationPlanOriginalSchema.parse({
                operation: i.operation,
                projectId,
                target: input.target,
                values: input.values,
              });
              slots.set(key(i), {
                source: structuredClone(source(i)),
                managers: structuredClone(currentManagers(i)),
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
                operationPlan: {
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
                newOperationPlanForm(i.operation, source(i)),
              );
              assert.deepEqual(input.target, source(i).target);
              archive(i, before.status === 'done' ? 'done' : 'draft');
              slots.set(key(i), {
                source: structuredClone(source(i)),
                managers: structuredClone(currentManagers(i)),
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
            reply.operationPlanDraft = {
              ...view(i),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error(
            'Original execution plan ' + input.action + ' response lost.',
          );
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
      operationPlanSavedAvailable: slots.size > 0 || histories.size > 0,
      operationPlanCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('planStore', async (request) => {
    const reply = handle(request);
    if (
      request.operationPlanDraft?.action === 'save' &&
      request.operationPlanDraft.values.notes === holdNote
    ) {
      holdNote = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('planModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .planStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .planModules(request)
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
  const wait = async (predicate, label = 'Execution plan acknowledgment') => {
    for (let i = 0; i < 220; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first();
  const panel = (i) =>
    main().locator('[data-plan-record="' + i.recordId + '"]');
  const button = (i, label) =>
    panel(i).getByRole('button', { name: label, exact: true });
  const ready = (i) =>
    wait(
      async () =>
        !(await button(i, 'Review current execution plan source').isDisabled()),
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
      i.operation === 'plan_create'
        ? 'Open contract plan preparation'
        : 'Open saved execution plan command',
    ).click();
    await wait(() => slots.has(key(i)));
    await ready(i);
  };
  const review = async (i) => {
    await button(i, 'Review current execution plan source').click();
    await ready(i);
    await button(i, 'Review current execution plan source').click();
    await ready(i);
  };
  const saves = () =>
    page.getByRole('complementary', { name: 'Phone saves', exact: true });
  const summary = (locator, label) =>
    locator
      .locator('summary')
      .filter({ hasText: new RegExp('^' + label + '$') })
      .first();
  const queue = async (i) => {
    await button(i, 'Queue saved execution plan command').click();
    await ready(i);
    assert.equal(slots.get(key(i)).status, 'pending');
  };
  const prove = (i) => {
    const slot = slots.get(key(i));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = planReceipt(view(i), slot.submissionId);
    store.rows.find((row) => row.key === slot.submissionId).state = 'review';
    store.version++;
    return slot;
  };
  const receipt = async (i, lost = false) => {
    await button(i, 'Read original execution plan status').click();
    await ready(i);
    if (lost) lose = 'checkReceipt';
    await button(i, 'Check original execution plan receipt').click();
    if (lost) {
      await panel(i)
        .getByText('Original execution plan checkReceipt response lost.', {
          exact: true,
        })
        .waitFor();
      await button(i, 'Reopen retained execution plan').click();
    }
    await ready(i);
    await panel(i)
      .getByText('Original execution plan command acknowledged', {
        exact: true,
      })
      .waitFor();
  };
  const changePlan = (planId, change) => {
    for (const item of workspace.sources.filter(
      (s) => s.target.planId === planId,
    ))
      change(item);
    assert.ok(
      operationPlanIndex(workspace),
      'Canonical fixture remains a complete source context',
    );
    version++;
  };

  await page.goto(chooserUrl, { waitUntil: 'domcontentloaded' });
  await main()
    .getByRole('heading', {
      name: 'Choose a project for the execution plan',
      exact: true,
    })
    .waitFor();
  assert.equal(
    traffic.length,
    0,
    'Navigation does not open originals or request receipts',
  );
  await main()
    .getByRole('link', { name: 'Authorized planning project', exact: true })
    .click();
  await main()
    .getByRole('heading', { name: 'Choose an accepted contract', exact: true })
    .waitFor();
  assert.equal(page.url(), contractsUrl);
  assert.equal(documents, 1);
  await main()
    .getByRole('link', { name: 'Create plan for CONTRACT-A', exact: true })
    .click();
  await open(first, false);
  await fill(first, 'Planned start', '2026-02-');
  await fill(first, 'Plan notes', '  Original independent creation\n');
  const rawFirst = structuredClone(slots.get(key(first)).values);
  assert.equal(
    await button(first, 'Queue saved execution plan command').isDisabled(),
    true,
  );
  await page.reload();
  await open(first, false);
  assert.deepEqual(slots.get(key(first)).values, rawFirst);
  assert.equal(await input(first, 'Planned start').inputValue(), '2026-02-');

  await open(second);
  await fill(
    second,
    'Plan notes',
    '  Second independent contract preparation  ',
  );
  await queue(second);
  const rawSecond = structuredClone(slots.get(key(second)).values);
  assert.equal(slots.get(key(first)).status, 'draft');
  const cancellationPanel = page.getByRole('region', {
    name: 'Cancel never dispatched execution plan',
    exact: true,
  });
  await cancellationPanel
    .getByRole('button', {
      name: 'Inspect unsent execution plan cancellation',
      exact: true,
    })
    .click();
  await cancellationPanel.getByRole('checkbox').check();
  lose = 'cancel';
  await cancellationPanel
    .getByRole('button', {
      name: 'Cancel this unsent execution plan command',
      exact: true,
    })
    .click();
  await cancellationPanel
    .getByText('Original execution plan cancel response lost.', { exact: true })
    .waitFor();
  await cancellationPanel
    .getByRole('button', {
      name: 'Confirm the same execution plan cancellation',
      exact: true,
    })
    .click();
  await wait(() => cancellations.size === 1);
  assert.deepEqual(
    traffic.filter((r) => r.action === 'cancel')[0],
    traffic.filter((r) => r.action === 'cancel')[1],
  );
  assert.deepEqual(histories.get(key(second))[0].values, rawSecond);
  assert.equal(submissions, 1);
  const originalSecond = structuredClone(histories.get(key(second))[0]);

  await open(first);
  const originalFirst = structuredClone(slots.get(key(first)));
  workspace.managers[0].label = 'New reviewed project manager';
  source(first).target.context = projectId + ':' + 'b'.repeat(32);
  version++;
  const reviewDocuments = documents;
  await review(first);
  assert.equal(documents, reviewDocuments);
  assert.deepEqual(slots.get(key(first)).values, rawFirst);
  assert.deepEqual(histories.get(key(second))[0], originalSecond);
  await button(
    first,
    'Archive unsent execution plan and start from current source',
  ).click();
  await ready(first);
  assert.deepEqual(histories.get(key(first))[0].values, originalFirst.values);
  assert.equal(
    histories.get(key(first))[0].managers[0].label,
    'Original project manager',
  );
  assert.equal(
    slots.get(key(first)).managers[0].label,
    'New reviewed project manager',
  );
  await summary(panel(first), 'Earlier execution plan preparations').click();
  await button(first, 'Review earlier execution plan preparations').click();
  await wait(async () =>
    (await panel(first).textContent()).includes('Original project manager'),
  );
  await fill(first, 'Planned start', '2026-12-23');
  await fill(first, 'Planned end', '2027-01-31');
  await fill(first, 'Plan notes', '  Exact creation notes  ');
  lose = 'submit';
  await button(first, 'Queue saved execution plan command').click();
  await panel(first)
    .getByText('Original execution plan submit response lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 2);
  await button(first, 'Reopen retained execution plan').click();
  await ready(first);
  assert.equal(slots.get(key(first)).status, 'pending');
  const created = prove(first);
  workspace.creations = workspace.creations.filter(
    (s) => s.target.contractId !== first.recordId,
  );
  version++;
  await receipt(first, true);
  assert.equal(lookups, 1);
  assert.equal(submissions, 2);
  assert.equal(created.receipt.result.planVersion, 1);
  assert.equal(created.receipt.result.revisionVersion, 1);
  assert.equal(
    await button(first, 'Start from current execution plan source').count(),
    0,
  );
  assert.equal(
    await button(first, 'Queue saved execution plan command').count(),
    0,
  );
  assert.deepEqual(histories.get(key(second))[0], originalSecond);

  await open(revise);
  await fill(revise, 'Revision notes', '  Original revision A  ');
  holdNote = 'Revision B';
  await input(revise, 'Revision notes').fill('Revision B');
  await wait(() => typeof releaseSave === 'function');
  await input(revise, 'Revision notes').fill('  Original revision A  ');
  assert.equal(
    await button(revise, 'Queue saved execution plan command').isDisabled(),
    true,
  );
  releaseSave();
  await ready(revise);
  assert.equal(slots.get(key(revise)).values.notes, '  Original revision A  ');
  full = true;
  await input(revise, 'Revision notes').fill(
    '  Visible unsaved revision tail  ',
  );
  await panel(revise)
    .getByText(
      'Storage is full; the last confirmed execution plan remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await input(revise, 'Revision notes').inputValue(),
    '  Visible unsaved revision tail  ',
  );
  assert.equal(slots.get(key(revise)).values.notes, '  Original revision A  ');
  full = false;
  await button(revise, 'Reopen retained execution plan').click();
  await ready(revise);
  await queue(revise);
  const revised = prove(revise);
  await receipt(revise);
  assert.equal(revised.receipt.result.planVersion, 8);
  assert.equal(revised.receipt.result.revisionVersion, 1);
  assert.equal(
    revised.source.approvedRevision.id,
    source(revise).approvedRevision.id,
  );

  await open(status);
  await fill(status, 'Status reason', '  Neighbor original status reason  ');
  const neighbor = structuredClone(slots.get(key(status)));
  await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
  const actions = () =>
    page.getByRole('region', { name: 'Execution plan actions', exact: true });
  await actions().waitFor();
  assert.ok(
    (await actions().textContent()).includes('Original installation task'),
  );
  await actions()
    .getByRole('link', { name: /Revision 1 · approved/ })
    .click();
  await wait(
    async () =>
      (await actions().textContent()).includes(
        'Saved approved revision snapshot',
      ),
    'Approved revision detail did not expose its saved snapshot.',
  );
  assert.ok(
    (await actions().textContent()).includes(
      'Frozen approved installation task',
    ),
  );
  await page.goto(revisionUrl, { waitUntil: 'domcontentloaded' });
  await actions().waitFor();
  const refreshDocuments = documents;
  await actions()
    .getByRole('link', { name: 'Refresh draft estimate basis', exact: true })
    .click();
  await open(refresh, false);
  assert.equal(documents, refreshDocuments);
  await queue(refresh);
  const refreshed = prove(refresh);
  changePlan(planRecord, (item) => {
    item.target.context = projectId + ':' + 'c'.repeat(32);
    if (item.draftRevision) item.draftRevision.version++;
    if (item.target.revisionId === planDraftRevision) {
      item.revision.version++;
      item.target.revisionVersion++;
    }
  });
  await receipt(refresh);
  assert.equal(refreshed.receipt.result.planVersion, 7);
  assert.equal(refreshed.receipt.result.revisionVersion, 5);
  assert.deepEqual(slots.get(key(status)), neighbor);

  await page.goto(revisionUrl, { waitUntil: 'domcontentloaded' });
  await actions()
    .getByRole('link', { name: 'Approve plan revision', exact: true })
    .click();
  await open(approve, false);
  const approvalOriginal = structuredClone(slots.get(key(approve))),
    frozenHistory = structuredClone(
      workspace.sources.find(
        (s) => s.target.revisionId === planApprovedRevision,
      ).savedSnapshot,
    );
  const approvalSource = source(approve);
  approvalSource.estimate.scopeFingerprint = 'd'.repeat(32);
  approvalSource.estimate.currentScopeFingerprint = 'd'.repeat(32);
  approvalSource.actions = ['plan_refresh'];
  approvalSource.target.context = projectId + ':' + 'd'.repeat(32);
  version++;
  await review(approve);
  assert.deepEqual(slots.get(key(approve)).values, approvalOriginal.values);
  assert.equal(
    await button(approve, 'Queue saved execution plan command').isDisabled(),
    true,
  );
  assert.deepEqual(slots.get(key(status)), neighbor);
  approvalSource.estimate.scopeFingerprint = 'a'.repeat(32);
  approvalSource.estimate.currentScopeFingerprint = 'a'.repeat(32);
  approvalSource.actions = ['plan_refresh', 'plan_approve'];
  approvalSource.review.tasks[0].description =
    'Updated reviewed installation description';
  approvalSource.target.context = projectId + ':' + 'e'.repeat(32);
  version++;
  await review(approve);
  await button(
    approve,
    'Archive unsent execution plan and start from current source',
  ).click();
  await ready(approve);
  assert.deepEqual(
    histories.get(key(approve))[0].source,
    approvalOriginal.source,
  );
  assert.deepEqual(slots.get(key(status)), neighbor);
  assert.ok(
    (await panel(approve).textContent()).includes(
      'Updated reviewed installation description',
    ),
  );
  await queue(approve);
  assert.equal(
    source(approve).revision.status,
    'draft',
    'Queueing is never local final approval',
  );
  const approved = prove(approve),
    approvedRevision = {
      ...source(approve).revision,
      version: 6,
      status: 'approved',
      approvedAt: '2026-12-23T00:00:00Z',
      approvedBy: workspace.managers[0].id,
    };
  changePlan(planRecord, (item) => {
    item.target.context = projectId + ':' + 'f'.repeat(32);
    item.draftRevision = null;
    item.approvedRevision = structuredClone(approvedRevision);
    if (item.target.revisionId === planDraftRevision) {
      item.revision = structuredClone(approvedRevision);
      item.target.revisionVersion = 6;
      item.savedSnapshot = structuredClone(item.review);
      item.actions = [];
    }
    if (item.target.revisionId === planApprovedRevision)
      item.revision.status = 'superseded';
  });
  await receipt(approve, true);
  assert.equal(approved.receipt.result.planVersion, 7);
  assert.equal(approved.receipt.result.revisionVersion, 6);
  assert.deepEqual(approved.receipt.result.supersededRevision, {
    id: planApprovedRevision,
    version: 2,
    status: 'superseded',
  });
  assert.deepEqual(
    workspace.sources.find((s) => s.target.revisionId === planApprovedRevision)
      .savedSnapshot,
    frozenHistory,
  );

  await page.goto(commandUrl(status.operation, status.recordId), {
    waitUntil: 'domcontentloaded',
  });
  await open(status, false);
  assert.equal(
    await input(status, 'Status reason').inputValue(),
    neighbor.values.reason,
  );
  await review(status);
  await button(
    status,
    'Archive unsent execution plan and start from current source',
  ).click();
  await ready(status);
  await choose(status, 'Execution status', 'in_progress');
  await fill(status, 'Status reason', ' ');
  assert.equal(
    await button(status, 'Queue saved execution plan command').isDisabled(),
    true,
  );
  await fill(status, 'Status reason', '  Exact physical start reason  ');
  await queue(status);
  assert.equal(source(status).plan.status, 'planning');
  const changedStatus = prove(status);
  changePlan(planRecord, (item) => {
    item.target.planVersion++;
    item.target.context = projectId + ':' + '1'.repeat(32);
    item.plan.version++;
    item.plan.status = 'in_progress';
    item.review.plan = structuredClone(item.plan);
    item.actions = [];
    item.allowedStatuses = [];
  });
  await receipt(status);
  assert.equal(changedStatus.receipt.result.planVersion, 8);
  assert.equal(changedStatus.receipt.result.planStatus, 'in_progress');
  assert.equal(changedStatus.receipt.result.revisionId, null);
  assert.equal('customerAccepted' in changedStatus.receipt.result, false);
  assert.equal(submissions, 6);

  const saved = saves().getByRole('region', {
    name: 'Saved execution plan preparations',
    exact: true,
  });
  await saved
    .getByRole('button', {
      name: 'Find saved execution plan preparations',
      exact: true,
    })
    .click();
  await wait(async () => (await saved.getByRole('article').count()) === 4);
  await saved
    .getByRole('button', {
      name: 'More saved execution plan preparations',
      exact: true,
    })
    .click();
  await wait(async () => (await saved.getByRole('article').count()) === 6);
  await summary(saves(), 'Protected originals from earlier workspaces').click();
  await saves()
    .getByRole('button', { name: 'Find protected originals', exact: true })
    .click();
  const originalArticle = (title) =>
    saves()
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  for (const [title, raw] of [
    ['Legacy plan evidence', 'Original legacy status reason'],
    ['Legacy plan draft', 'Original legacy creation notes'],
  ]) {
    const original = originalArticle(title);
    await original
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await original
      .getByRole('heading', {
        name: 'Original legacy execution plan input',
        exact: true,
      })
      .waitFor();
    assert.ok((await original.textContent()).includes(raw));
    assert.equal(await original.locator('input,textarea,select').count(), 0);
    assert.equal(
      await original
        .getByRole('button', { name: /receipt|restore|requeue|cancel|submit/i })
        .count(),
      0,
    );
    assert.equal(
      (await original.textContent()).includes('"projectId"'),
      false,
      'Never fabricate a field missing from the old stored input',
    );
  }
  const earlier = originalArticle('Earlier typed plan original');
  await earlier
    .getByRole('button', { name: 'Inspect protected original', exact: true })
    .click();
  await earlier
    .getByRole('region', {
      name: 'Original execution plan source',
      exact: true,
    })
    .waitFor();
  assert.ok(
    (await earlier.textContent()).includes('Original installation task'),
  );
  assert.ok((await earlier.textContent()).includes('Original dependent task'));
  assert.equal(protectedLookups, 0);
  assert.equal(await earlier.locator('input,textarea,select').count(), 0);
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
  assert.equal(submissions, 6);

  allowed = false;
  await earlier
    .getByRole('button', { name: 'Read original status', exact: true })
    .click();
  await earlier
    .getByText('Current execution plan read access was revoked', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await earlier
      .getByRole('region', { name: 'Protected original details', exact: true })
      .count(),
    0,
  );
  allowed = true;

  // A selected review can combine two independently valid large source sets.
  // Reject that projection while retaining the mounted original and neighbors.
  await open(second);
  await fill(
    second,
    'Plan notes',
    '  Held through over-budget selected review  ',
  );
  const budgetNeighbor = structuredClone(slots.get(key(second)));
  const beforeBudget = structuredClone(workspace),
    largeTarget = source(revise),
    template = structuredClone(largeTarget.review.tasks[0]);
  largeTarget.review.tasks.push(
    ...Array.from({ length: 35 }, (_, index) => ({
      ...structuredClone(template),
      id: planId(2000 + index),
      notes: 'x'.repeat(16000),
    })),
  );
  assert.ok(operationPlanIndex(workspace));
  version++;
  await open(status);
  const budgetOriginal = structuredClone(slots.get(key(status)));
  workspace.sources = structuredClone(beforeBudget.sources);
  const other = source(status),
    otherTask = structuredClone(other.review.tasks[0]);
  other.review.tasks.push(
    ...Array.from({ length: 35 }, (_, index) => ({
      ...structuredClone(otherTask),
      id: planId(3000 + index),
      notes: 'y'.repeat(16000),
    })),
  );
  other.target.context = projectId + ':' + '2'.repeat(32);
  version++;
  assert.ok(operationPlanIndex(workspace));
  const beforeBudgetReads = traffic.filter((r) => r.action === 'read').length;
  await button(status, 'Review current execution plan source').click();
  await ready(status);
  await panel(status)
    .getByText(
      'The reviewed execution plan source changed. Reopen its saved command to compare the original and current values.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    traffic.filter((r) => r.action === 'read').length,
    beforeBudgetReads,
    'Oversized projection cannot adopt a fresh native source',
  );
  assert.deepEqual(slots.get(key(status)), budgetOriginal);
  assert.deepEqual(slots.get(key(second)), budgetNeighbor);
  assert.ok(
    (await panel(status).textContent()).includes(
      '  Exact physical start reason  ',
    ),
  );
  Object.assign(workspace, beforeBudget);
  version++;
  await button(status, 'Reopen retained execution plan').click();
  await ready(status);

  // A changed owner/generation cannot reuse a mounted reader or its raw fields.
  generation = 'plan-next-generation';
  await button(status, 'Read original execution plan status').click();
  await panel(status)
    .getByRole('status')
    .filter({ hasText: /changed|available|current|original/i })
    .first()
    .waitFor();
  assert.equal(submissions, 6);
  assert.deepEqual(slots.get(key(status)), budgetOriginal);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-access-revoked')),
  );
  await wait(
    async () => (await panel(status).getByRole('textbox').count()) === 0,
  );
  allowed = false;
  assert.equal(
    network.length,
    0,
    'Bundled plan controls use native source and exact-receipt channels only',
  );
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.ok(
    moduleReads.includes(commandUrl('plan_refresh', planDraftRevision)),
  );
  assert.ok(
    moduleReads.includes(commandUrl('plan_approve', planDraftRevision)),
  );
  assert.equal(
    requests.some((r) => r.rows || r.part || r.recovery || r.operationCommand),
    false,
  );
  await page.close();
  console.log(
    'Retained execution plan packaged scenario passed (' +
      (offline ? 'offline' : 'online') +
      ').',
  );
}
