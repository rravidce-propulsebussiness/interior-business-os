import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';

/** Actual packaged controls with synthetic native transport. Atomic native
 * persistence and canonical server transactions have independent JVM/SQL gates. */
export async function checkProjectProcurement({
  context,
  offline,
  dir,
  shell,
}) {
  const bundled = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/projects/project-procurement-model.ts'; export { projectMaterialCashExpected } from '../../business-app/src/app/dashboard/projects/project-material-cash-schema.ts';",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const {
    projectProcurementCommand,
    newProjectProcurementForm,
    projectMaterialCashExpected,
  } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(bundled.outputFiles[0].contents).toString('base64')
  );
  const organizationId = 'b1000000-0000-4000-8000-000000000001',
    userId = 'b2000000-0000-4000-8000-000000000002',
    materialId = 'a1000000-0000-4000-8000-000000000001',
    employee = 'c1000000-0000-4000-8000-000000000001';
  const owner = userId + ':' + organizationId,
    generation = 'fixture-procurement',
    cash = 'material_homeowner_cash',
    permission = 'material_order_permission';
  const root = 'https://local.test/dashboard/projects/' + projectId,
    cashUrl = root + '/procurement',
    teamUrl = root + '/team';
  const detail = structuredClone(projectDetail),
    grant = { schemaVersion: 1, complete: true, submit: true };
  detail.data.org = organizationId;
  detail.data.flow.userId = userId;
  detail.data.site.materials = [
    {
      id: materialId,
      item: 'Original supplier cement',
      quantity: 10,
      unit: 'bags',
      status: 'ordered',
      source: 'outside',
      vendor_reference: 'Supplier order 001',
      marketplace_status: '',
      created_at: '2026-12-20T09:00:00Z',
    },
  ];
  detail.materialOrderPermissionAccess = { ...grant };
  detail.materialOrderPermissionSource = {
    context: projectId + ':' + 'b'.repeat(32),
    version: 2,
    submit: true,
    blockers: [],
    currentValues: newProjectProcurementForm(permission),
  };
  detail.materialOrderPermissionMembers = [
    {
      userId: employee,
      label: 'Current procurement employee',
      role: 'procurement',
      canOrder: true,
    },
  ];
  detail.materialOrderPermissionReason = null;
  detail.materialCashAccess = { ...grant };
  detail.materialCashSources = [
    {
      materialId,
      item: 'Original supplier cement',
      quantity: '10.000',
      unit: 'bags',
      context: materialId + ':' + 'a'.repeat(32),
      version: 2,
      status: 'ordered',
      source: 'outside',
      reference: 'Supplier order 001',
      deliveryDate: '2026-12-23',
      deliveryWindow: 'morning',
      orderAmount: '123.40',
      receivedQuantity: null,
      decisionNote: null,
      marketplaceOrderId: null,
      marketplaceStatus: null,
      submit: true,
      blockers: [],
      currentValues: newProjectProcurementForm(cash),
    },
  ];
  detail.materialCashPolicy = { today: '2026-12-23', maxDate: '2026-12-23' };
  detail.materialCashReason = null;
  let version = 1,
    documents = 0,
    submissions = 0,
    lookups = 0,
    full = false,
    lose = null,
    holdNote = null,
    releaseSave;
  const slots = new Map(),
    histories = new Map(),
    cancellations = new Map(),
    traffic = [],
    errors = [],
    networkWrites = [];
  const store = {
    version: 0,
    rows: [
      {
        key: randomUUID(),
        kind: 'site',
        label: 'Earlier supplier cash preparation',
        state: 'draft',
        input: {
          operation: 'cash',
          projectId,
          values: {
            supplier: '  legacy original  ',
            amount: 'legacy 1e',
            paid_date: 'unfinished',
            reference: '',
            note: '  keep legacy copy  ',
          },
          target: {},
        },
      },
    ],
  };
  const digest = (value) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const id = (operation) => ({
    operation,
    projectId,
    recordId: operation === permission ? projectId : materialId,
  });
  const source = (operation) =>
    operation === permission
      ? detail.materialOrderPermissionSource
      : (detail.materialCashSources.find(
          (item) => item.materialId === materialId,
        ) ?? null);
  const target = (operation) => {
    const row = source(operation);
    if (!row) return null;
    const { submit, blockers, currentValues, ...selected } = row;
    void submit;
    void blockers;
    void currentValues;
    return selected;
  };
  function options() {
    return {
      module: 'project-workspaces:' + projectId,
      version: String(version).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      props: structuredClone(detail),
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
  }
  const token = (operation) =>
    digest([
      id(operation),
      source(operation),
      slots.get(operation) ?? null,
      operation === permission
        ? detail.materialOrderPermissionMembers
        : detail.materialCashPolicy,
    ]);
  function view(operation) {
    const current = target(operation),
      slot = slots.get(operation),
      original = slot?.target ?? current,
      status = slot?.status ?? 'draft';
    assert.ok(original, 'A removed source requires its retained original');
    const same = isDeepStrictEqual(current, original),
      access =
        operation === permission
          ? detail.materialOrderPermissionAccess
          : detail.materialCashAccess;
    const canSave = Boolean(
      access.complete &&
      access.submit &&
      source(operation)?.submit &&
      same &&
      status === 'draft',
    );
    const authority = {
      members:
        operation === permission
          ? structuredClone(detail.materialOrderPermissionMembers)
          : [],
      policy:
        operation === cash ? structuredClone(detail.materialCashPolicy) : null,
    };
    return {
      supported: true,
      ...id(operation),
      token: token(operation),
      target: structuredClone(original),
      currentTarget: structuredClone(current),
      values: structuredClone(slot?.values ?? null),
      currentValues: newProjectProcurementForm(operation),
      ...authority,
      status,
      conflict: !same || !source(operation)?.submit,
      message: '',
      canSave,
      canSubmit:
        canSave &&
        !!slot &&
        !!projectProcurementCommand(
          id(operation),
          original,
          slot.values,
          authority,
        ),
      canStartCurrent:
        !!current && !!source(operation)?.submit && status === 'done' && !same,
      canStartFresh:
        !!current &&
        !!source(operation)?.submit &&
        !!slot &&
        status === 'draft' &&
        !same,
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function archive(operation, status) {
    const slot = slots.get(operation),
      item = {
        id: digest([operation, slot, status]),
        status,
        target: structuredClone(slot.target),
        values: structuredClone(slot.values),
        submissionId: slot.submissionId ?? null,
        receipt: status === 'done' ? structuredClone(slot.receipt) : null,
      };
    histories.set(operation, [...(histories.get(operation) ?? []), item]);
    return item.id;
  }
  function cancellation(key) {
    const terminal = cancellations.get(key);
    if (terminal) return structuredClone(terminal);
    const row = store.rows.find((item) => item.key === key);
    assert.ok(row);
    const operation = row.input.operation,
      slot = slots.get(operation);
    return {
      supported: true,
      ...id(operation),
      key,
      target: structuredClone(slot.target),
      values: structuredClone(slot.values),
      status: slot.status,
      token: digest([key, slot]),
      canCancel: slot.status === 'pending' && !slot.attempted,
      reason: slot.attempted
        ? 'The original may have been sent.'
        : 'Native proof confirms it was never dispatched.',
    };
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectProcurementDrafts: 1,
      projectProcurementCancellations: 1,
    };
    try {
      for (const field of ['rows', 'recovery', 'operationCommand', 'part'])
        assert.equal(
          field in request,
          false,
          'Procurement must use its dedicated native channel',
        );
      const input =
        request.projectProcurementDraft ??
        request.projectProcurementCancellation;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push(structuredClone(input));
        if (request.projectProcurementCancellation) {
          if (input.action === 'list')
            reply.projectProcurementCancellation = {
              supported: true,
              history: {
                items: structuredClone([...cancellations.values()]),
                nextCursor: null,
              },
            };
          else if (input.action === 'inspect')
            reply.projectProcurementCancellation = cancellation(input.key);
          else {
            assert.equal(input.action, 'cancel');
            const before = cancellation(input.key);
            if (before.status === 'cancelled') {
              assert.equal(input.request, before.cancellation);
              assert.equal(input.token, before.token);
              reply.projectProcurementCancellation = before;
            } else {
              assert.equal(before.canCancel, true);
              assert.equal(input.token, before.token);
              assert.equal(input.confirm, 'cancel_without_dispatch');
              const archived = archive(input.operation, 'cancelled');
              const terminal = {
                ...before,
                status: 'cancelled',
                canCancel: false,
                archive: archived,
                cancellation: input.request,
              };
              cancellations.set(input.key, terminal);
              slots.delete(input.operation);
              store.rows = store.rows.filter((row) => row.key !== input.key);
              store.version++;
              reply.projectProcurementCancellation = structuredClone(terminal);
            }
          }
        } else if (input.action === 'list')
          reply.projectProcurementDraft = {
            supported: true,
            saved: {
              items: [...new Set([...slots.keys(), ...histories.keys()])].map(
                (operation) => ({
                  ...id(operation),
                  title:
                    operation === cash
                      ? 'Original supplier cement'
                      : 'Ordering permission',
                }),
              ),
              nextCursor: null,
            },
          };
        else {
          assert.deepEqual(
            {
              operation: input.operation,
              projectId: input.projectId,
              recordId: input.recordId,
            },
            id(input.operation),
          );
          const operation = input.operation;
          if (input.action === 'history')
            reply.projectProcurementDraft = {
              supported: true,
              ...id(operation),
              history: {
                items: structuredClone(histories.get(operation) ?? []),
                nextCursor: null,
              },
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full. The previous procurement copy remains saved.',
                );
              assert.equal(view(operation).canSave, true);
              assert.equal(input.token, token(operation));
              assert.deepEqual(input.target, target(operation));
              slots.set(operation, {
                target: structuredClone(input.target),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'submit') {
              assert.equal(view(operation).canSubmit, true);
              assert.equal(input.token, token(operation));
              const slot = slots.get(operation);
              assert.deepEqual(input.target, slot.target);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              submissions++;
              store.rows.push({
                key: input.submission,
                kind: 'site',
                label:
                  operation === cash
                    ? 'Original cash command'
                    : 'Original ordering permission',
                state: 'pending',
                projectProcurement: {
                  format: 1,
                  sourceId: operation + ':' + id(operation).recordId,
                  epoch: randomUUID(),
                },
                input: {
                  operation,
                  projectId,
                  target: structuredClone(slot.target),
                  values: structuredClone(slot.values),
                },
              });
              store.version++;
            } else if (
              input.action === 'start' ||
              input.action === 'startFresh'
            ) {
              const before = view(operation);
              assert.equal(input.token, before.token);
              assert.equal(
                input.action === 'start'
                  ? before.canStartCurrent
                  : before.canStartFresh,
                true,
              );
              assert.deepEqual(
                input.values,
                newProjectProcurementForm(operation),
              );
              assert.ok(input.request);
              archive(operation, before.status === 'done' ? 'done' : 'draft');
              slots.set(operation, {
                target: structuredClone(target(operation)),
                values: structuredClone(input.values),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'checkReceipt') {
              const slot = slots.get(operation);
              assert.ok(['sending', 'review'].includes(slot.status));
              assert.equal(input.token, token(operation));
              lookups++;
              if (slot.serverReceipt) {
                slot.status = 'done';
                slot.receipt = structuredClone(slot.serverReceipt);
                const row = store.rows.find(
                  (item) => item.key === slot.submissionId,
                );
                row.state = 'done';
                store.version++;
              }
            } else assert.equal(input.action, 'read');
            reply.projectProcurementDraft = {
              ...view(operation),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error(
            'Original ' + input.action + ' acknowledgement was lost.',
          );
        }
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      rows: structuredClone(store.rows),
      version: store.version,
      projectProcurementSavedAvailable: slots.size > 0 || histories.size > 0,
      projectProcurementCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('procurementStore', async (request) => {
    const reply = handle(request);
    if (
      request.projectProcurementDraft?.action === 'save' &&
      request.projectProcurementDraft.values.note === holdNote
    ) {
      holdNote = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('procurementModules', (request) => ({
    url: request.url,
    options: [cashUrl, teamUrl].includes(request.url.split('#')[0])
      ? options()
      : null,
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .procurementStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .procurementModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      networkWrites.push(url.href);
    if ([cashUrl, teamUrl].includes(url.href)) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(options())}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        body: await readFile(new URL(url.pathname.slice(1), dir)),
        contentType: url.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    if (url.pathname.includes('/site/media/'))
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
  const active = () => page.locator('main.pv2-page:visible');
  const editor = (operation) =>
    active().locator(
      '#project-procurement-' + operation + '-' + id(operation).recordId,
    );
  const button = (operation, name) =>
    editor(operation).getByRole('button', { name, exact: true });
  const field = (name) =>
    editor(cash).getByRole('textbox', { name, exact: true });
  const wait = async (predicate, label = 'Procurement acknowledgement') => {
    for (let i = 0; i < 180; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(30);
    }
    assert.ok(await predicate(), label);
  };
  const ready = (operation) =>
    wait(
      async () =>
        !(await button(
          operation,
          'Review current procurement source',
        ).isDisabled()),
    );
  const open = async (operation) => {
    await active()
      .locator('summary')
      .filter({
        hasText:
          operation === cash
            ? 'Homeowner cash paid to supplier'
            : 'Material ordering permission',
      })
      .click();
    await button(operation, 'Review saved procurement command').click();
    await ready(operation);
  };
  const fill = async (label, key, value) => {
    await ready(cash);
    await field(label).fill(value);
    await wait(() => slots.get(cash)?.values[key] === value);
    await ready(cash);
  };
  const review = async (operation) => {
    await button(operation, 'Review current procurement source').click();
    await ready(operation);
  };
  await page.goto(cashUrl, { waitUntil: 'domcontentloaded' });
  await active()
    .getByRole('heading', { name: 'Procurement & Materials', exact: true })
    .waitFor();
  assert.equal(slots.size, 0);
  await open(cash);
  assert.equal(slots.size, 0, 'Opening never creates a cash record');
  await fill('Amount paid (₹)', 'amount', '1e');
  await fill('Date paid', 'paid_date', '2026-12-');
  await fill('Supplier name', 'supplier', '  Original supplier  ');
  await fill('Owner note', 'note', '  original note\n');
  assert.equal(
    await button(cash, 'Queue saved procurement command').isDisabled(),
    true,
  );
  await page.reload();
  await open(cash);
  assert.equal(await field('Amount paid (₹)').inputValue(), '1e');
  assert.equal(await field('Date paid').inputValue(), '2026-12-');
  assert.equal(await field('Owner note').inputValue(), '  original note\n');
  await fill('Amount paid (₹)', 'amount', ' 00123.40 ');
  await fill('Date paid', 'paid_date', '2026-12-24');
  assert.equal(
    await button(cash, 'Queue saved procurement command').isDisabled(),
    true,
  );
  await fill('Date paid', 'paid_date', '2026-12-23');
  holdNote = 'B';
  await field('Owner note').fill('B');
  await wait(() => typeof releaseSave === 'function');
  await field('Owner note').fill('  original note\n');
  assert.equal(
    await button(cash, 'Queue saved procurement command').isDisabled(),
    true,
  );
  releaseSave();
  releaseSave = undefined;
  await wait(() => slots.get(cash).values.note === '  original note\n');
  await ready(cash);
  full = true;
  await field('Supplier name').fill('Visible unsaved tail');
  await editor(cash)
    .getByText(
      'Storage is full. The previous procurement copy remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(slots.get(cash).values.supplier, '  Original supplier  ');
  full = false;
  await button(cash, 'Review saved procurement command').click();
  await ready(cash);
  lose = 'save';
  await field('Supplier receipt / cash reference').fill('  receipt 001  ');
  await editor(cash)
    .getByText('Original save acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(
    await button(cash, 'Queue saved procurement command').isDisabled(),
    true,
  );
  await button(cash, 'Review saved procurement command').click();
  await ready(cash);
  assert.equal(
    await field('Supplier receipt / cash reference').inputValue(),
    '  receipt 001  ',
  );
  // Navigation retains the other operation's raw draft with one HTML document.
  await active()
    .locator('a[href="/dashboard/projects/' + projectId + '/team"]')
    .first()
    .click();
  await active()
    .getByRole('heading', { name: 'Team & Access', exact: true })
    .waitFor();
  await open(permission);
  await editor(permission)
    .getByRole('combobox', { name: 'Project team member', exact: true })
    .selectOption(employee);
  await wait(() => slots.get(permission)?.values.user_id === employee);
  await ready(permission);
  await editor(permission)
    .getByRole('combobox', { name: 'Ordering access', exact: true })
    .selectOption('false');
  await wait(() => slots.get(permission)?.values.allowed === 'false');
  await ready(permission);
  detail.materialOrderPermissionSource.version++;
  version++;
  await review(permission);
  await review(permission);
  await button(
    permission,
    'Archive unsent procurement copy and start again',
  ).click();
  await ready(permission);
  assert.deepEqual(
    slots.get(permission).values,
    newProjectProcurementForm(permission),
  );
  assert.equal(histories.get(permission)[0].values.allowed, 'false');
  await editor(permission)
    .getByRole('combobox', { name: 'Project team member', exact: true })
    .selectOption(employee);
  await wait(() => slots.get(permission).values.user_id === employee);
  await ready(permission);
  lose = 'submit';
  await button(permission, 'Queue saved procurement command').click();
  await editor(permission)
    .getByText('Original submit acknowledgement was lost.', { exact: true })
    .waitFor();
  await button(permission, 'Review saved procurement command').click();
  await ready(permission);
  assert.equal(submissions, 1);
  const saves = page.getByRole('complementary', { name: 'Phone saves' });
  await saves
    .getByRole('button', {
      name: 'Review procurement command cancellation',
      exact: true,
    })
    .click();
  lose = 'cancel';
  await saves
    .getByRole('button', {
      name: 'Cancel unsent procurement command and keep copy',
      exact: true,
    })
    .click();
  await saves
    .getByText('Original cancel acknowledgement was lost.', { exact: true })
    .waitFor();
  await saves
    .getByRole('button', { name: 'Retry same cancellation', exact: true })
    .click();
  await wait(() => cancellations.size === 1);
  const cancellationsSent = traffic.filter(
    (input) => input.action === 'cancel',
  );
  assert.equal(cancellationsSent.length, 2);
  assert.deepEqual(cancellationsSent[0], cancellationsSent[1]);
  await active()
    .locator('a[href="/dashboard/projects/' + projectId + '/procurement"]')
    .first()
    .click();
  await active()
    .getByRole('heading', { name: 'Procurement & Materials', exact: true })
    .waitFor();
  if (!(await button(cash, 'Review saved procurement command').isVisible()))
    await open(cash);
  else {
    await button(cash, 'Review saved procurement command').click();
    await ready(cash);
  }
  assert.equal(await field('Amount paid (₹)').inputValue(), ' 00123.40 ');
  lose = 'submit';
  await button(cash, 'Queue saved procurement command').click();
  await editor(cash)
    .getByText('Original submit acknowledgement was lost.', { exact: true })
    .waitFor();
  await button(cash, 'Review saved procurement command').click();
  await ready(cash);
  assert.equal(submissions, 2);
  const slot = slots.get(cash);
  slot.status = 'review';
  slot.attempted = true;
  slot.serverReceipt = {
    ok: true,
    operation: cash,
    projectId,
    materialId,
    submissionId: slot.submissionId,
    target: structuredClone(slot.target),
    values: structuredClone(slot.values),
    result: projectMaterialCashExpected(slot.values),
  };
  store.rows.find((row) => row.key === slot.submissionId).state = 'review';
  detail.materialCashSources = [];
  detail.materialCashPolicy = { today: '2020-01-01', maxDate: '2020-01-01' };
  version++;
  await review(cash);
  await review(cash);
  await button(cash, 'Check original procurement receipt').click();
  await editor(cash)
    .getByText(/Original direct cash record acknowledged: ₹123.40/)
    .waitFor();
  assert.equal(lookups, 1);
  assert.equal(submissions, 2);
  assert.equal(slots.get(cash).receipt.values.amount, ' 00123.40 ');
  await page
    .getByText('Earlier procurement preparation', { exact: true })
    .click();
  await page.getByText('legacy 1e', { exact: true }).first().waitFor();
  assert.equal(
    documents,
    2,
    'Only the explicit reload creates a second document',
  );
  assert.deepEqual(networkWrites, []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'retained procurement: unfinished raw restore, day-policy queue guard, delayed edits, full storage and lost replies, team review/archive, exact old-date cash receipt, dedicated never-dispatched cancellation and legacy read-only recovery',
  );
}
