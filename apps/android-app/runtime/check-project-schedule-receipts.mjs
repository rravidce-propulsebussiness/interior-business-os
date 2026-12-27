import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';
import { projectScheduleDraftFixture } from './project-schedule-draft-fixture.mjs';
import { projectScheduleReceiptFixture } from './project-schedule-receipt-fixture.mjs';

/** Exercise real PhoneSync foreground delivery against separate illustrative
 * server/native transports. This does not establish native worker integration
 * or database receipt authority; their own tests cover those boundaries. */
export async function checkProjectScheduleReceipts({
  context,
  offline,
  dir,
  shell,
}) {
  const rootUrl =
    'https://local.test/dashboard/projects/' + projectId + '/timeline';
  const stageId = '66666666-6666-4666-8666-666666666666';
  const actor = 'a1000000-0000-4000-8000-000000000001';
  const organization = 'a2000000-0000-4000-8000-000000000002';
  const owner = actor + ':' + organization;
  const generation = 'fixture-receipt-generation';
  const titles = [
    'Excavate foundation trenches',
    'Neighbor awaiting receipt confirmation',
    'Earlier unverified planned dates',
  ];
  const detail = structuredClone(projectDetail);
  detail.data.org = organization;
  detail.data.flow.userId = actor;
  detail.data.stages[0].activities = titles;
  detail.data.stages[0].task_count = titles.length;
  detail.scheduleAccess = { schemaVersion: 1, complete: true, submit: true };
  const sourceId = (index) => `${stageId}:work:${index}`;
  detail.scheduleSources = [
    ...titles.map((title, index) => ({
      id: sourceId(index),
      stageId,
      kind: 'work',
      index,
      title,
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    })),
    {
      id: `${stageId}:check:0`,
      stageId,
      kind: 'check',
      index: 0,
      title: 'Verify founding depth',
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    },
  ];
  const entries = {};
  let revision = 0;
  function update() {
    detail.data.itemPlans = detail.scheduleSources
      .filter((row) => row.version > 0)
      .map(({ id, ...row }) => {
        assert.ok(id);
        return row;
      });
    entries[rootUrl] = {
      module: 'project-workspaces:' + projectId,
      props: structuredClone(detail),
      version: String(++revision).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
  }
  update();
  const store = { rows: [], version: 0 };
  const drafts = projectScheduleDraftFixture({
    entries,
    rootUrl,
    generation,
    store,
  });
  const server = projectScheduleReceiptFixture();
  const requests = [],
    unrelated = [],
    errors = [],
    generic = [];
  let documents = 0;
  let nativeReads = 0;
  let loseFirstResponse = true;
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('receiptStore', (request, pageUrl) => {
      assert.equal(request.owner, owner);
      let result = { ok: true };
      if (request.projectScheduleDraft)
        result = drafts.handle(request, pageUrl);
      else if (request.projectScheduleCommand)
        result = drafts.command(request, pageUrl);
      else {
        nativeReads++;
        for (const field of [
          'rows',
          'part',
          'contactDraft',
          'recovery',
          'quotationDraft',
          'operationDraft',
          'operationCommand',
          'quotationCommand',
          'conditionsCommand',
        ])
          assert.equal(
            field in request,
            false,
            'Typed receipt recovery cannot mutate generic editor rows',
          );
      }
      return {
        id: request.id,
        generation,
        rows: structuredClone(store.rows),
        version: store.version,
        ...result,
      };
    });
    await page.exposeFunction('receiptModules', (request) => ({
      url: request.url,
      options: entries[request.url] ?? null,
    }));
    await page.exposeFunction('receiptGeneric', (value) => {
      generic.push(value);
      return { queued: true };
    });
    await page.addInitScript(() => {
      window.businessPhoneEdit = (change) => window.receiptGeneric(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .receiptStore(JSON.parse(raw), location.href)
            .then((result) =>
              this.onmessage?.({ data: JSON.stringify(result) }),
            );
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window.receiptModules(request).then((result) => {
            this.onmessage?.({ data: JSON.stringify(result) });
            window.receiptModuleReplies =
              (window.receiptModuleReplies ?? 0) + 1;
          });
        },
      };
    });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/mobile/editor') {
        assert.equal(request.method(), 'POST');
        assert.equal(request.headers()['x-business-editor'], '1');
        const body = request.postDataJSON();
        assert.equal(body.owner, owner);
        requests.push(structuredClone(body));
        const receipt = server.post(body);
        if (body.kind === 'project-schedule' && loseFirstResponse) {
          loseFirstResponse = false;
          // The illustrative server committed before the transport lost its
          // answer. Receipt visibility is independently controlled below.
          const source = detail.scheduleSources.find(
            (row) => row.id === sourceId(0),
          );
          Object.assign(source, {
            version: receipt.version,
            plannedStart: body.input.values.planned_start,
            plannedFinish: body.input.values.planned_finish,
            note: body.input.values.note,
          });
          update();
          return route.abort('failed');
        }
        return route.fulfill({
          status: receipt.ok ? 200 : 409,
          contentType: 'application/json',
          body: JSON.stringify(receipt),
        });
      }
      if (!['GET', 'HEAD'].includes(request.method()))
        unrelated.push({ method: request.method(), url: url.href });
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
      if (url.pathname.includes('/site/media/'))
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZyG8AAAAASUVORK5CYII=',
            'base64',
          ),
        });
      errors.push(url.href);
      return route.abort();
    });
    await page.goto(rootUrl);
    return page;
  }
  let page = await open();
  const active = () => page.locator('main.pv2-page:visible');
  const editor = (index = 0) =>
    active().locator(`#project-schedule-${stageId}-work-${index}`);
  const field = (name, index = 0) =>
    editor(index).getByLabel(name, { exact: true });
  const note = (index = 0) => field('Planning note (optional)', index);
  const wait = async (
    predicate,
    message = 'Expected receipt recovery result',
  ) => {
    for (let n = 0; n < 100; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(50);
    }
    assert.ok(await predicate(), message);
  };
  const ready = (index = 0) =>
    wait(async () => !(await note(index).isDisabled()));
  const openEditor = async (index = 0) => {
    await editor(index).locator('.pv2-item-schedule-toggle').click();
    await note(index).waitFor();
  };
  const refreshLocal = async () => {
    // Packaged forms stay local. The full authorized descriptor refresh models
    // return from the connected foreground sync interval without a remount.
    const count = await page.evaluate(() => {
      window.businessPhoneOffline = () => true;
      return window.receiptModuleReplies ?? 0;
    });
    await page.evaluate(
      (version) =>
        window.dispatchEvent(
          new CustomEvent('business-workspace-resume', { detail: { version } }),
        ),
      entries[rootUrl].version,
    );
    await page.waitForFunction(
      (count) => window.receiptModuleReplies > count,
      count,
    );
  };
  const syncOn = async (predicate) => {
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.businessPhoneOffline = () => false;
      window.dispatchEvent(new Event('business-network-changed'));
    });
    await wait(predicate);
    await page.waitForFunction(() => window.businessEditorBusy !== true);
    await refreshLocal();
  };

  await active()
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  assert.equal(drafts.reads.length, 0);
  await openEditor();
  await ready();
  const raw = {
    planned_start: '2026-12-27',
    planned_finish: '2026-12-29',
    note: '  Original committed dates · retain exactly  ',
  };
  await field('Planned start').fill(raw.planned_start);
  await field('Planned finish').fill(raw.planned_finish);
  await note().fill(raw.note);
  await editor()
    .getByRole('button', { name: 'Save planned dates', exact: true })
    .click();
  await wait(() => store.rows.length === 1);
  const original = store.rows[0];
  const input = structuredClone(original.input);
  const operation = original.key;
  assert.equal(original.state, 'pending');
  assert.equal(
    requests.length,
    0,
    'Local save never sends before the explicit Sync-on interval',
  );
  await syncOn(
    () => original.state === 'review' && server.mutations.length === 1,
  );
  assert.equal(original.projectSchedule.receiptVersion, 1);
  assert.equal(server.lookups.length, 0);
  assert.deepEqual(requests[0], {
    owner,
    kind: 'project-schedule',
    input,
    submissionId: operation,
  });
  assert.deepEqual(original.input, input);
  assert.deepEqual(drafts.drafts.get(sourceId(0)).values, { form: raw });
  assert.equal(await note().inputValue(), raw.note);
  assert.equal(await note().isDisabled(), true);
  await openEditor(1);
  await editor(1)
    .getByText(
      'An earlier project save needs confirmation. These dates and note remain saved for review.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note(1).isDisabled(), true);
  assert.equal(
    await editor(1)
      .getByRole('button', { name: 'Save planned dates', exact: true })
      .isDisabled(),
    true,
  );

  const readsBeforeMiss = drafts.reads.length;
  await syncOn(
    () =>
      server.lookups.length === 1 &&
      drafts.commandTraffic.some((command) => command.action === 'reconcile'),
  );
  assert.equal(original.state, 'review');
  assert.equal(drafts.reads.length, readsBeforeMiss);
  assert.equal(server.mutations.length, 1);
  assert.deepEqual(server.lookups[0], {
    owner,
    kind: 'project-schedule-receipt',
    input,
    submissionId: operation,
  });
  assert.deepEqual(original.input, input);
  assert.equal(await note().inputValue(), raw.note);
  await page.close();

  // A later source version is independent of the original immutable receipt.
  const source = detail.scheduleSources.find((row) => row.id === sourceId(0));
  Object.assign(source, {
    version: 3,
    plannedStart: '2027-01-08',
    plannedFinish: '2027-01-10',
    note: 'Current server schedule after a later authorized edit',
  });
  update();
  server.reveal();
  const lookup = {
    owner,
    kind: 'project-schedule-receipt',
    input,
    submissionId: operation,
  };
  assert.equal(server.probe(lookup).version, 1);
  assert.equal(
    server.probe({
      ...lookup,
      owner: 'a3000000-0000-4000-8000-000000000003:' + organization,
    }).ok,
    false,
  );
  assert.equal(
    server.probe({
      ...lookup,
      submissionId: 'a4000000-0000-4000-8000-000000000004',
    }).ok,
    false,
  );
  assert.equal(
    server.probe({
      ...lookup,
      input: {
        ...input,
        values: { ...input.values, note: 'Different raw input' },
      },
    }).ok,
    false,
  );
  assert.equal(
    server.probe({
      ...lookup,
      input: { ...input, target: { ...input.target, version: 3 } },
    }).ok,
    false,
  );
  assert.equal(
    original.state,
    'review',
    'An unrelated ledger proof never retires the native row',
  );

  page = await open();
  await active()
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  await openEditor();
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .waitFor();
  assert.equal(await note().inputValue(), raw.note);
  const readsBeforeReceipt = drafts.reads.length;
  await syncOn(() => original.state === 'done');
  assert.equal(
    drafts.reads.length,
    readsBeforeReceipt,
    'Reconciliation does not refresh the mounted draft token',
  );
  assert.equal(server.mutations.length, 1);
  assert.equal(server.lookups.length, 2);
  assert.deepEqual(server.lookups[1], lookup);
  assert.equal(original.key, operation);
  assert.equal(original.acknowledgedVersion, 1);
  assert.deepEqual(original.input, input);
  assert.deepEqual(drafts.drafts.get(sourceId(0)).values, { form: raw });
  assert.equal(source.version, 3);
  assert.equal(await note().inputValue(), raw.note);
  assert.equal(await note().isDisabled(), true);
  assert.equal(
    await editor()
      .getByRole('button', {
        name: 'Start from current saved dates',
        exact: true,
      })
      .count(),
    0,
  );
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor()
    .getByRole('button', {
      name: 'Start from current saved dates',
      exact: true,
    })
    .waitFor();
  assert.equal(await note().inputValue(), raw.note);
  await editor()
    .getByRole('button', {
      name: 'Start from current saved dates',
      exact: true,
    })
    .click();
  await ready();
  assert.equal(await field('Planned start').inputValue(), source.plannedStart);
  assert.equal(await note().inputValue(), source.note);
  await editor().getByText('Earlier saved copies', { exact: true }).click();
  await editor()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const archive = editor().getByRole('article', {
    name: 'Saved planning copy version 0',
    exact: true,
  });
  await archive.getByText('Acknowledged copy', { exact: true }).waitFor();
  assert.equal(await archive.locator('dd').last().textContent(), raw.note);

  await openEditor(1);
  await ready(1);
  await field('Planned start', 1).fill('2027-01-11');
  await field('Planned finish', 1).fill('2027-01-12');
  await note(1).fill('Neighbor proceeds only after the real receipt');
  await editor(1)
    .getByRole('button', { name: 'Save planned dates', exact: true })
    .click();
  await wait(() => store.rows.length === 2);
  assert.notEqual(store.rows[1].key, operation);
  assert.equal(store.rows[1].state, 'pending');
  assert.equal(
    server.mutations.length,
    1,
    'The second user save is still local until Sync is enabled',
  );

  // Pre-wrapper ambiguity has no proof of receipt-capable first delivery.
  const legacyKey = 'a5000000-0000-4000-8000-000000000005';
  const legacyTarget = {
    projectId,
    stageId,
    kind: 'work',
    index: 2,
    title: titles[2],
    version: 0,
  };
  const legacyValues = {
    planned_start: '2026-12-20',
    planned_finish: '2026-12-21',
    note: 'Earlier ambiguous inputs',
  };
  drafts.drafts.set(sourceId(2), {
    target: legacyTarget,
    values: { form: legacyValues },
    status: 'review',
    epoch: 0,
    conflict: false,
    archives: [],
    submission: legacyKey,
    message: 'Earlier delivery has no receipt-capable first-send proof.',
  });
  store.rows.push({
    key: legacyKey,
    kind: 'site',
    label: 'Pre-wrapper saved dates',
    state: 'review',
    created: Date.now(),
    projectSchedule: {
      format: 1,
      sourceId: sourceId(2),
      epoch: 'a6000000-0000-4000-8000-000000000006',
    },
    input: {
      operation: 'schedule',
      projectId,
      target: { stageId, kind: 'work', index: 2, title: titles[2], version: 0 },
      values: legacyValues,
    },
  });
  store.version++;
  const beforeLegacy = requests.length;
  const beforeLegacyRead = nativeReads;
  await page.evaluate(() =>
    window.dispatchEvent(new Event('phone-editor-updated')),
  );
  await page
    .getByRole('complementary', { name: 'Phone saves' })
    .getByText('Pre-wrapper saved dates', { exact: true })
    .waitFor();
  await syncOn(() => nativeReads > beforeLegacyRead);
  assert.equal(requests.length, beforeLegacy);
  assert.equal(store.rows.find((row) => row.key === legacyKey).state, 'review');
  assert.equal(
    store.rows[1].state,
    'pending',
    'An unverified older site save still holds later project commands',
  );
  assert.deepEqual(
    store.rows.find((row) => row.key === legacyKey).input.values,
    legacyValues,
  );
  assert.equal(server.mutations.length, 1);
  assert.deepEqual(unrelated, []);
  assert.deepEqual(generic, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  await page.close();
  console.log(
    offline ? 'offline then reconnect' : 'online with explicit Sync',
    'saved-date receipt lookup: one original mutation, lost reply and miss held, exact old receipt reconciled, explicit current-version restart, pre-wrapper ambiguity retained',
  );
}
