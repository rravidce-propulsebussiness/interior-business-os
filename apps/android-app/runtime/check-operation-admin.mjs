import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
/** The real packaged component uses a synthetic native transport here. SQLite,
 * native lifecycle and canonical database receipts run in their own suites. */
export async function checkOperationAdmin({ context, offline, dir, shell }) {
  const fixtures = JSON.parse(
    await readFile(
      new URL(
        '../hybrid/src/test/resources/operation-admin-shared-fixtures.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const slots = new Map(),
    errors = [],
    network = [],
    requests = [];
  let selected = fixtures[0],
    submissionCount = 0,
    lookups = 0,
    version = 0,
    generation = 'administration-fixture';
  const owner =
      selected.context.actorId + ':' + selected.context.organizationId,
    clone = structuredClone;
  const scope = (e) => ({
    operation: e.command.operation,
    recordId: e.command.target.recordId,
    projectId: e.command.projectId,
  });
  const token = (v) =>
    createHash('sha256')
      .update(JSON.stringify([v, selected.context]))
      .digest('hex');
  function view(id) {
    const original = slots.get(id) ?? null,
      status = original?.status ?? 'empty',
      same = original && isDeepStrictEqual(original.source, selected.context);
    return {
      draftId: id,
      token: token(original),
      original: clone(original),
      current: clone(selected.context),
      canSave: ['empty', 'draft'].includes(status),
      canSubmit: status === 'draft' && !!same && selected.context.access.submit,
      canReview: status === 'draft' && !same,
      canCancel:
        ['draft', 'pending', 'review'].includes(status) && !original?.attempted,
      canCheckReceipt:
        ['sending', 'review'].includes(status) && original?.attempted === true,
    };
  }
  function url(id, e = selected) {
    const q = new URLSearchParams();
    if (e.command.target.recordId) q.set('id', e.command.target.recordId);
    if (e.command.projectId) q.set('project', e.command.projectId);
    if (id) q.set('draft', id);
    return (
      'https://local.test/dashboard/operations/command/' +
      e.command.operation +
      '?' +
      q
    );
  }
  function options(href) {
    const u = new URL(href);
    if (!u.pathname.startsWith('/dashboard/operations/command/')) return null;
    return {
      module: `operation-admin:${selected.command.operation}:${selected.command.target.recordId ?? 'new'}:${selected.command.projectId ?? 'company'}`,
      props: {
        context: clone(selected.context),
        draftId: u.searchParams.get('draft'),
      },
      version: 'a'.repeat(64),
      verified: Date.now(),
      persistViews: true,
      shell: { ...shell, currentHref: '/dashboard/operations' },
    };
  }
  function reply(request) {
    assert.equal(request.owner, owner);
    const response = {
      id: request.id,
      ok: true,
      generation,
      operationAdminDrafts: 1,
      version,
      rows: [],
    };
    if (!request.operationAdminDraft) return response;
    assert.equal(request.generation, generation);
    assert.deepEqual(Object.keys(request).sort(), [
      'generation',
      'id',
      'operationAdminDraft',
      'owner',
    ]);
    const q = request.operationAdminDraft;
    requests.push(clone(q));
    assert.deepEqual(q.scope, scope(selected));
    if (q.action === 'list') {
      const rows = [...slots.values()]
        .filter(
          (s) =>
            isDeepStrictEqual(s.scope, q.scope) &&
            (!q.cursor || s.draftId > q.cursor),
        )
        .sort((a, b) => a.draftId.localeCompare(b.draftId));
      return {
        ...response,
        operationAdminDraft: {
          items: rows.slice(0, 25).map((s) => ({
            draftId: s.draftId,
            status: s.status,
            created: s.created,
            ...(s.submissionId ? { submissionId: s.submissionId } : {}),
          })),
          next: rows.length > 25 ? rows[24].draftId : null,
        },
      };
    }
    const prior = slots.get(q.draftId);
    if (q.action !== 'read') {
      assert.equal(q.token, view(q.draftId).token);
      if (q.action === 'save') {
        assert.ok(!prior || prior.status === 'draft');
        slots.set(q.draftId, {
          ...(prior ?? {
            draftId: q.draftId,
            scope: clone(q.scope),
            source: clone(selected.context),
            status: 'draft',
            created: Date.now(),
          }),
          values: clone(q.values),
        });
      } else if (q.action === 'submit') {
        assert.ok(view(q.draftId).canSubmit);
        submissionCount++;
        Object.assign(prior, {
          status: 'review',
          attempted: true,
          submissionId: q.submissionId,
          command: {
            operation: q.scope.operation,
            projectId: q.scope.projectId,
            target: clone(prior.source.target),
            values: clone(prior.values),
          },
          message: 'Delivery unconfirmed. Check the original receipt.',
        });
      } else if (q.action === 'checkReceipt') {
        lookups++;
        assert.equal(prior.status, 'review');
        const receipt = clone(selected.receipt);
        receipt.submissionId = prior.submissionId;
        assert.deepEqual(receipt.values, prior.values);
        Object.assign(prior, { status: 'done', receipt });
        delete prior.message;
      } else if (q.action === 'cancel') {
        assert.ok(view(q.draftId).canCancel);
        prior.status = 'cancelled';
      } else if (q.action === 'review') {
        assert.ok(view(q.draftId).canReview);
        (prior.reviews ??= []).push({
          source: clone(prior.source),
          values: clone(prior.values),
          at: Date.now(),
        });
        prior.source = clone(selected.context);
      } else assert.fail('Unexpected admin native mutation: ' + q.action);
      version++;
    }
    return { ...response, version, operationAdminDraft: view(q.draftId) };
  }
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('adminStore', reply);
  await page.exposeFunction('adminModules', (q) => ({
    url: q.url,
    options: options(q.url),
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .adminStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const q = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!q.remember)
          void window
            .adminModules(q)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (/^\/workspace\.(js|css)$/.test(u.pathname))
      return route.fulfill({
        contentType: u.pathname.endsWith('js') ? 'text/javascript' : 'text/css',
        body: await readFile(new URL(u.pathname.slice(1), dir)),
      });
    const data = options(u.href);
    if (data)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(data)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    network.push(route.request().url());
    return route.abort();
  });
  const wait = async (fn) => {
    for (let n = 0; n < 300; n++) {
      if (await fn()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await fn(), 'Administration native UI state settled');
  };
  const open = async (id) => {
    await page.goto(url(id), { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('button', { name: 'Reopen saved status', exact: true })
      .waitFor();
    await wait(() => !!slots.get(id));
  };
  try {
    for (const fixture of fixtures.filter(
      (e) => e.command.target.recordId === null,
    )) {
      selected = clone(fixture);
      const id = randomUUID();
      await open(id);
      const fields = fixture.command.values;
      for (const [key, label] of [
        ['project_id', 'Project'],
        ['user_id', 'Member'],
        ['site_project_id', 'Site project'],
        ['vendor_id', 'Vendor'],
        ['kind', 'Type'],
      ])
        if (typeof fields[key] === 'string' && fields[key]) {
          const choice = page.getByRole('combobox', {
            name: new RegExp('^' + label),
          });
          if (await choice.count()) await choice.selectOption(fields[key]);
          else
            await page
              .getByRole('textbox', { name: new RegExp('^' + label) })
              .fill(fields[key]);
        }
      for (const [key, label] of [
        ['name', 'Name'],
        ['notes', 'Notes'],
        ['specialization', 'Specialization'],
        ['service_areas', 'Service areas'],
      ])
        if (typeof fields[key] === 'string')
          await page
            .getByRole('textbox', { name: new RegExp('^' + label) })
            .fill(fields[key]);
      if (fields.checklist) {
        await page
          .getByRole('textbox', { name: 'Key *', exact: true })
          .fill(fields.checklist[0].key);
        await page
          .getByRole('textbox', { name: 'Check *', exact: true })
          .fill(fields.checklist[0].label);
        await page
          .getByRole('checkbox', { name: 'Required', exact: true })
          .setChecked(fields.checklist[0].required);
      }
      await wait(() => isDeepStrictEqual(slots.get(id)?.values, fields));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page
        .getByRole('button', { name: 'Reopen saved status', exact: true })
        .waitFor();
      assert.deepEqual(slots.get(id).values, fields);
      const count = submissionCount;
      await page
        .getByRole('button', {
          name: 'Save administration change',
          exact: true,
        })
        .click();
      await wait(() => slots.get(id)?.status === 'review');
      assert.equal(submissionCount, count + 1);
      await page
        .getByRole('button', { name: 'Check original receipt', exact: true })
        .click();
      await wait(() => slots.get(id)?.status === 'done');
      await page
        .getByRole('button', { name: 'Reopen saved status', exact: true })
        .click();
      await page
        .getByText('The original submission is confirmed.', { exact: false })
        .waitFor();
      assert.equal(submissionCount, count + 1);
      assert.equal(
        await page
          .getByRole('button', {
            name: 'Save administration change',
            exact: true,
          })
          .count(),
        0,
      );
    }
    selected = clone(
      fixtures.find(
        (e) =>
          e.command.operation === 'save_handover_templates' &&
          e.command.target.recordId === null,
      ),
    );
    const cancelled = randomUUID();
    await open(cancelled);
    await page
      .getByRole('textbox', { name: 'Name *', exact: true })
      .fill('  unfinished saved text\n');
    await wait(
      () => slots.get(cancelled)?.values.name === '  unfinished saved text',
    );
    const before = clone(slots.get(cancelled).values);
    await page
      .getByRole('button', { name: 'Cancel unsent preparation', exact: true })
      .click();
    await wait(() => slots.get(cancelled)?.status === 'cancelled');
    assert.deepEqual(slots.get(cancelled).values, before);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page
      .getByText('Cancelled before delivery · original retained', {
        exact: true,
      })
      .first()
      .waitFor();
    assert.equal(lookups, 5);
    assert.equal(submissionCount, 5);
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    assert.ok(
      requests.some((q) => q.action === 'save') &&
        requests.some((q) => q.action === 'submit') &&
        requests.some((q) => q.action === 'checkReceipt') &&
        requests.some((q) => q.action === 'cancel'),
    );
    console.log(
      `Administration bundled actual forms (${offline ? 'offline' : 'online'}): five actions, raw reload, held outcomes, exact receipt lookup, cancellation and history`,
    );
  } finally {
    await page.close();
  }
}
