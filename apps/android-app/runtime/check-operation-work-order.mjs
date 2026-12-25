import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** Actual packaged controls with an isolated, synthetic native transport.
 * PostgreSQL effects, encrypted SQLite transactions and native delivery have
 * separate tests; this scenario never contacts a live company or customer. */
export async function checkOperationWorkOrder({
  context,
  offline,
  dir,
  shell,
}) {
  const compiled = await build({
    stdin: {
      contents: [
        'operation-work-order.test-fixtures',
        'operation-work-order-schema',
        'operation-work-order-model',
        'operation-work-order-native',
        'operation-work-order-review',
        'operation-work-order-types',
      ]
        .map(
          (name) =>
            "export * from '../../business-app/src/app/dashboard/operations/" +
            name +
            ".ts';",
        )
        .join('\n'),
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const api = await import(
    'data:text/javascript;base64,' +
      Buffer.from(compiled.outputFiles[0].contents).toString('base64')
  );
  const {
    woActor,
    woOrg,
    woProject,
    woSource,
    woChoices,
    woView,
    woValues,
    woReceipt,
    OPERATION_WORK_ORDER_ACTIONS,
    operationWorkOrderCommand,
    operationWorkOrderFields,
    operationWorkOrderIndex,
    operationWorkOrderLink,
    operationWorkOrderKey,
    parseOperationWorkOrderRaw,
    decodeOperationWorkOrderView,
  } = api;
  const clone = (value) => structuredClone(value);
  const hash = (value) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const owner = woActor + ':' + woOrg;
  const slots = new Map();
  const traffic = [];
  const errors = [];
  const network = [];
  const assets = new Map(
    await Promise.all(
      ['workspace.js', 'workspace.css'].map(async (name) => [
        '/' + name,
        await readFile(new URL(name, dir)),
      ]),
    ),
  );
  let operation = 'work_order_create';
  let generation = 'work-order-fixture';
  let sequence = 0;
  let lose = null;
  let full = false;
  let permitted = true;
  let lookups = 0;
  let queued = 0;

  function workspace() {
    const source = woSource(operation);
    const data = {
      organizationId: woOrg,
      actorId: woActor,
      projectId: woProject,
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      creation: woSource('work_order_create'),
      sources: operation === 'work_order_create' ? [] : [source],
      choices: woChoices(),
      reason: null,
    };
    assert.ok(operationWorkOrderIndex(data));
    return data;
  }
  function identity(value) {
    return {
      operation: value.operation,
      projectId: value.projectId,
      recordId: value.recordId,
    };
  }
  function view(id) {
    const slot = slots.get(operationWorkOrderKey(id));
    const result = {
      ...woView(id.operation),
      ...id,
      ...(slot
        ? {
            values: clone(slot.values),
            source: clone(slot.source),
            choices: clone(slot.choices),
            target: clone(slot.source.target),
            status: slot.status,
            submissionId: slot.submissionId,
            receipt: clone(slot.receipt),
          }
        : {}),
    };
    result.canSave = permitted && result.status === 'draft';
    result.canSubmit = Boolean(
      result.canSave &&
      result.values &&
      operationWorkOrderCommand(
        result.operation,
        result.projectId,
        result.target,
        result.values,
        result.source,
        result.choices,
      ),
    );
    result.token = hash([id, slot ?? null, permitted]);
    return decodeOperationWorkOrderView(result, id);
  }
  function options(address) {
    const url = new URL(address);
    const action = url.pathname.split('/').at(-1);
    if (
      !OPERATION_WORK_ORDER_ACTIONS.includes(action) ||
      url.searchParams.get('project') !== woProject
    )
      return null;
    assert.equal(action, operation);
    return {
      module: 'operation-work-order-workspaces:' + woProject,
      props: {
        ...workspace(),
        action,
        targetId:
          action === 'work_order_create'
            ? null
            : woSource(action).target.targetId,
      },
      version: hash([operation, generation]),
      verified: Date.now(),
      persistViews: true,
      shell: { ...shell, currentHref: '/dashboard/operations' },
    };
  }
  async function handle(request) {
    const reply = {
      id: request.id,
      ok: true,
      generation,
      operationWorkOrderDrafts: 1,
      operationWorkOrderCancellations: 1,
      operationWorkOrderSavedAvailable: slots.size > 0,
      operationWorkOrderCancellationAvailable: false,
      version: sequence,
      rows: [],
    };
    try {
      assert.equal(request.owner, owner);
      for (const forbidden of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(forbidden in request, false);
      const input = request.operationWorkOrderDraft;
      if (!input) return reply;
      traffic.push(clone(input));
      assert.equal(request.generation, generation);
      assert.ok(permitted);
      if (input.action === 'list') {
        reply.operationWorkOrderDraft = {
          supported: true,
          saved: {
            items: [...slots.values()].map((slot) => ({
              ...slot.identity,
              title: 'Retained ' + slot.identity.operation,
            })),
            nextCursor: null,
          },
        };
        return reply;
      }
      const id = identity(input);
      assert.equal(id.projectId, woProject);
      const key = operationWorkOrderKey(id);
      if (input.action === 'history') {
        reply.operationWorkOrderDraft = {
          supported: true,
          ...id,
          history: { items: [], nextCursor: null },
        };
        return reply;
      }
      const before = view(id);
      if (input.action === 'save') {
        assert.equal(input.token, before.token);
        assert.deepEqual(input.target, before.currentTarget);
        assert.equal(before.canSave, true);
        const raw = parseOperationWorkOrderRaw(id.operation, input.values);
        assert.ok(raw);
        if (full)
          throw Error('Storage full. Previous confirmed preparation retained.');
        slots.set(key, {
          identity: id,
          values: clone(raw),
          source: clone(before.currentSource),
          choices: clone(before.currentChoices),
          status: 'draft',
          submissionId: null,
          receipt: null,
        });
        sequence++;
      } else if (input.action === 'submit') {
        assert.equal(input.token, before.token);
        assert.equal(before.canSubmit, true);
        assert.deepEqual(input.target, before.target);
        const slot = slots.get(key);
        slot.status = 'pending';
        slot.submissionId = input.submission;
        queued++;
        sequence++;
      } else if (input.action === 'checkReceipt') {
        assert.equal(input.token, before.token);
        assert.equal(before.status, 'review');
        const slot = slots.get(key);
        assert.ok(slot.serverReceipt);
        slot.status = 'done';
        slot.receipt = clone(slot.serverReceipt);
        lookups++;
        sequence++;
      } else assert.equal(input.action, 'read');
      reply.operationWorkOrderDraft = {
        ...view(id),
        ...(input.action === 'checkReceipt' ? { receiptRequested: true } : {}),
      };
      if (lose === input.action) {
        lose = null;
        throw Error('Original work order ' + input.action + ' response lost.');
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      version: sequence,
      operationWorkOrderSavedAvailable: slots.size > 0,
    };
  }

  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('workOrderStore', handle);
  await page.exposeFunction('workOrderModules', (request) => ({
    url: request.url,
    options: options(request.url),
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .workOrderStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .workOrderModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const selected = options(url.href);
    if (selected)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          '<div id="workspace" data-editor-owner="' +
          owner +
          '"></div><script id="options" type="application/json">' +
          JSON.stringify(selected) +
          '</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>',
      });
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('js')
          ? 'text/javascript'
          : 'text/css',
        body: assets.get(url.pathname),
      });
    network.push(route.request().method() + ' ' + url.href);
    return route.abort();
  });
  const wait = async (predicate, label) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first();
  const panel = (id) =>
    main()
      .locator('[data-request-record="' + id.recordId + '"]')
      .first();
  const button = (id, name) =>
    panel(id).getByRole('button', { name, exact: true });
  const ready = (id) =>
    wait(
      async () =>
        !(await button(id, 'Review current work order source').isDisabled()),
      'Work order save completed',
    );
  const reopen = async (id) => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (id.operation === 'work_order_create') {
      await main()
        .getByRole('button', {
          name: 'Find saved work order preparations',
          exact: true,
        })
        .click();
      await main()
        .getByRole('button', {
          name: 'Open this saved work order preparation',
          exact: true,
        })
        .first()
        .click();
    }
    await button(
      id,
      id.operation === 'work_order_create'
        ? 'Open independent work order preparation'
        : 'Open saved work order command',
    ).click();
    await ready(id);
  };
  const fill = async (id, name, value) => {
    const field = operationWorkOrderFields(id.operation).find(
      (row) => row.key === name,
    );
    assert.ok(field);
    const control = panel(id).getByLabel(
      field.label + (field.required ? ' *' : ''),
      { exact: true },
    );
    await ready(id);
    if (field.reference) await control.selectOption(value);
    else await control.fill(value);
    await ready(id);
    await wait(
      () => slots.get(operationWorkOrderKey(id))?.values[name] === value,
      'Exact raw ' + name + ' saved',
    );
  };
  try {
    for (operation of OPERATION_WORK_ORDER_ACTIONS) {
      const source = woSource(operation);
      await page.goto(
        'https://local.test' +
          operationWorkOrderLink(operation, woProject, source.target.targetId),
        { waitUntil: 'domcontentloaded' },
      );
      if (operation === 'work_order_create')
        await page
          .getByRole('button', {
            name: 'Prepare another work order',
            exact: true,
          })
          .click();
      const recordId =
        operation === 'work_order_create'
          ? await page
              .locator('[data-request-record]')
              .first()
              .getAttribute('data-request-record')
          : source.target.targetId;
      const id = { operation, projectId: woProject, recordId };
      await button(
        id,
        operation === 'work_order_create'
          ? 'Open independent work order preparation'
          : 'Open saved work order command',
      ).click();
      await ready(id);
      for (const [field, value] of Object.entries(woValues(operation)))
        if (value !== '') await fill(id, field, value);
      const key = operationWorkOrderKey(id);
      await wait(() => slots.has(key), 'Preparation retained before Submit');
      assert.equal(
        traffic.filter(
          (row) =>
            row.action === 'submit' && operationWorkOrderKey(row) === key,
        ).length,
        0,
      );

      if (operation === 'work_order_create') {
        await fill(id, 'quantity', '2.');
        assert.equal(
          await button(id, 'Queue saved work order command').isDisabled(),
          true,
        );
        await reopen(id);
        assert.equal(slots.get(key).values.quantity, '2.');
        await fill(id, 'quantity', woValues(operation).quantity);
        lose = 'save';
        await fill(id, 'title', '  Saved after lost reply  ');
        await button(id, 'Reopen retained work order').click();
        await ready(id);
        assert.equal(slots.get(key).values.title, '  Saved after lost reply  ');
        const confirmed = clone(slots.get(key).values);
        full = true;
        const title = operationWorkOrderFields(operation).find(
          (row) => row.key === 'title',
        );
        await panel(id)
          .getByLabel(title.label + ' *', { exact: true })
          .fill('Unconfirmed full-storage edit');
        await button(id, 'Reopen retained work order').waitFor();
        assert.deepEqual(slots.get(key).values, confirmed);
        full = false;
        await button(id, 'Reopen retained work order').click();
        await ready(id);
      }
      if (operation === 'work_order_measure') {
        await fill(id, 'measurement_date', '2026-02-');
        assert.equal(
          await button(id, 'Queue saved work order command').isDisabled(),
          true,
        );
        await fill(
          id,
          'measurement_date',
          woValues(operation).measurement_date,
        );
      }
      const original = clone(slots.get(key).values);
      await reopen(id);
      assert.deepEqual(slots.get(key).values, original);
      await wait(
        async () =>
          !(await button(id, 'Queue saved work order command').isDisabled()),
        'Valid original may be queued',
      );
      if (operation === 'work_order_create') lose = 'submit';
      await button(id, 'Queue saved work order command').click();
      await wait(
        () => slots.get(key).status === 'pending',
        'Original command queued',
      );
      await reopen(id);
      assert.equal(
        await button(id, 'Queue saved work order command').count(),
        0,
      );
      assert.deepEqual(slots.get(key).values, original);
      assert.equal(
        traffic.filter(
          (row) =>
            row.action === 'submit' && operationWorkOrderKey(row) === key,
        ).length,
        1,
      );
      const slot = slots.get(key);
      const command = operationWorkOrderCommand(
        operation,
        woProject,
        slot.source.target,
        slot.values,
        slot.source,
        slot.choices,
      );
      assert.ok(command);
      slot.status = 'review';
      slot.serverReceipt = woReceipt(command, slot.source);
      slot.serverReceipt.submissionId = slot.submissionId;
      await button(id, 'Read original work order status').click();
      await ready(id);
      await button(id, 'Check original work order receipt').click();
      await ready(id);
      assert.equal(slots.get(key).status, 'done');
      assert.deepEqual(slots.get(key).receipt.values, original);
      assert.equal(
        traffic.filter(
          (row) =>
            row.action === 'submit' && operationWorkOrderKey(row) === key,
        ).length,
        1,
      );
      await panel(id)
        .getByText(/acknowledged as/)
        .waitFor();
      console.log(
        offline ? 'offline' : 'online',
        operation,
        'original receipt confirmed',
      );
    }
    assert.equal(queued, OPERATION_WORK_ORDER_ACTIONS.length);
    assert.equal(lookups, OPERATION_WORK_ORDER_ACTIONS.length);
    permitted = false;
    generation = 'work-order-revoked';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await page
      .getByRole('button', { name: 'Refresh access', exact: true })
      .waitFor();
    assert.equal(await page.locator('[data-request-record] input').count(), 0);
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    console.log(
      offline ? 'offline' : 'online',
      'eight shared work-order controls, retained drafts, lost replies, full storage and original receipt recovery',
    );
  } catch (error) {
    throw new Error(
      'Work-order packaged scenario failed: ' +
        JSON.stringify({ offline, operation, errors, network }),
      { cause: error },
    );
  } finally {
    await page.close();
  }
}
