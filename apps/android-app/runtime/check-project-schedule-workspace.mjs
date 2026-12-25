import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';
import { projectScheduleDraftFixture } from './project-schedule-draft-fixture.mjs';

/** Actual timeline date editors; native tests own the authorization and atomic
 * persistence claims behind this synthetic transport. */
export async function checkProjectScheduleWorkspace({
  context,
  offline,
  dir,
  shell,
}) {
  const origin = 'https://local.test';
  const base = origin + '/dashboard/projects/' + projectId;
  const rootUrl = base + '/timeline';
  const stageId = '66666666-6666-4666-8666-666666666666';
  const generation = 'fixture-project-schedule-generation';
  const owner = 'fixture-project-schedule-owner';
  const titles = [
    'Excavate foundation trenches',
    'Review pristine baseline',
    'Retain an unsent plan',
    'Other planned work',
    'Unsupported planning bridge',
    'First-read refresh race',
    'Incomplete schedule source',
    'Keep neighboring inputs',
  ];
  const detail = structuredClone(projectDetail);
  detail.data.org = '11111111-1111-4111-8111-111111111111';
  detail.data.stages[0].activities = titles;
  detail.data.stages[0].task_count = titles.length;
  detail.scheduleAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.scheduleSources = [
    ...titles.map((title, index) => ({
      id: `${stageId}:work:${index}`,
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
  let moduleVersion = 1;
  const entries = {};
  function update() {
    detail.data.itemPlans = detail.scheduleSources
      .filter((row) => row.version > 0)
      .map(({ id, ...row }) => {
        assert.ok(id);
        return row;
      });
    for (const path of ['', '/timeline', '/milestones', '/procurement'])
      entries[base + path] = {
        module: 'project-workspaces:' + projectId,
        props: structuredClone(detail),
        version: String(moduleVersion).padStart(64, '0'),
        verified: Date.now(),
        persistViews: true,
        shell: { ...shell, currentHref: '/dashboard/projects' },
      };
    moduleVersion++;
  }
  update();
  const store = { rows: [], version: 0 };
  const drafts = projectScheduleDraftFixture({
    entries,
    rootUrl,
    generation,
    store,
  });
  const sourceId = (kind, index) => `${stageId}:${kind}:${index}`;
  drafts.unsupported.add(sourceId('work', 4));
  const errors = [],
    mutations = [],
    generic = [],
    moduleReads = [];
  let documents = 0;
  let holdRestart = false;
  let releaseRestart;
  let holdDraftRead = false;
  let releaseDraftRead;
  let holdDraftSave = false;
  let releaseDraftSave;
  async function open(url = rootUrl) {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('scheduleStore', async (request, pageUrl) => {
      assert.equal(request.owner, owner);
      let result = { ok: true };
      if (request.projectScheduleDraft) {
        result = drafts.handle(request, pageUrl);
        if (
          holdRestart &&
          ['start', 'startFresh'].includes(request.projectScheduleDraft.action)
        )
          await new Promise((resolve) => {
            releaseRestart = resolve;
          });
        if (holdDraftRead && request.projectScheduleDraft.action === 'read')
          await new Promise((resolve) => {
            releaseDraftRead = resolve;
          });
        if (holdDraftSave && request.projectScheduleDraft.action === 'save') {
          holdDraftSave = false;
          await new Promise((resolve) => {
            releaseDraftSave = resolve;
          });
        }
      } else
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
          'projectScheduleCommand',
        ])
          assert.equal(
            field in request,
            false,
            'No generic mutation or automatic command delivery',
          );
      return {
        id: request.id,
        rows: structuredClone(store.rows),
        version: store.version,
        generation,
        ...result,
      };
    });
    await page.exposeFunction('scheduleModules', (request) => {
      moduleReads.push(structuredClone(request));
      const value = entries[request.url];
      return {
        url: request.url,
        options:
          request.version && value?.version === request.version
            ? {
                unchanged: true,
                version: value.version,
                verified: value.verified,
              }
            : (value ?? null),
      };
    });
    await page.exposeFunction('scheduleGenericCommand', (value) => {
      generic.push(value);
      return { queued: true };
    });
    await page.addInitScript(() => {
      window.businessPhoneEdit = (change) =>
        window.scheduleGenericCommand(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .scheduleStore(JSON.parse(raw), location.href)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window.scheduleModules(request).then((reply) => {
            this.onmessage?.({ data: JSON.stringify(reply) });
            window.scheduleLastModuleVersion = reply.options?.version;
          });
        },
      };
    });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method()))
        mutations.push({ method: request.method(), url: target.href });
      if (target.href === url) {
        documents++;
        return route.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[url])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^\/workspace\.(js|css)$/.test(target.pathname))
        return route.fulfill({
          body: await readFile(new URL(target.pathname.slice(1), dir)),
          contentType: target.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      if (target.pathname.includes('/site/media/'))
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZyG8AAAAASUVORK5CYII=',
            'base64',
          ),
        });
      errors.push(target.href);
      return route.abort();
    });
    await page.goto(url);
    return page;
  }
  let page = await open();
  const active = () => page.locator('main.pv2-page:visible');
  const editor = (kind = 'work', index = 0) =>
    active().locator(`#project-schedule-${stageId}-${kind}-${index}`);
  const field = (kind, index, name) =>
    editor(kind, index).getByLabel(name, { exact: true });
  const note = (kind = 'work', index = 0) =>
    field(kind, index, 'Planning note (optional)');
  const wait = async (
    predicate,
    message = 'Expected schedule acknowledgement',
  ) => {
    for (let n = 0; n < 100; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(50);
    }
    assert.ok(await predicate(), message);
  };
  const openEditor = async (kind = 'work', index = 0) => {
    if (kind === 'check') {
      const section = active()
        .locator('details.pv2-item-checklist')
        .filter({ hasText: 'Verify founding depth' });
      if ((await section.getAttribute('open')) === null)
        await section.locator(':scope > summary').click();
    }
    await editor(kind, index).locator('.pv2-item-schedule-toggle').click();
    await note(kind, index).waitFor();
  };
  const ready = async (kind = 'work', index = 0) =>
    wait(async () => !(await note(kind, index).isDisabled()));
  const saved = async (kind, index, value) =>
    wait(
      () =>
        drafts.drafts.get(sourceId(kind, index))?.values?.form.note === value,
    );
  const resume = async () => {
    const version = entries[rootUrl].version;
    await page.evaluate(
      (version) =>
        window.dispatchEvent(
          new CustomEvent('business-workspace-resume', { detail: { version } }),
        ),
      version,
    );
    await page.waitForFunction(
      (version) => window.scheduleLastModuleVersion === version,
      version,
    );
  };
  const changeSource = (kind, index, values) => {
    Object.assign(
      detail.scheduleSources.find((row) => row.id === sourceId(kind, index)),
      values,
    );
    update();
  };

  await active()
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  assert.equal(
    drafts.reads.length,
    0,
    'Closed schedule editors must not read native drafts',
  );
  assert.equal(drafts.writes.length, 0);
  await openEditor();
  await ready();
  assert.equal(drafts.reads.length, 1);
  assert.equal(
    drafts.writes.length,
    0,
    'Opening the baseline does not persist it',
  );
  await field('work', 0, 'Planned start').fill('2026-12-27');
  await field('work', 0, 'Planned finish').fill('');
  await note().fill('  Unfinished dates · keep access clear  ');
  await saved('work', 0, '  Unfinished dates · keep access clear  ');
  holdDraftSave = true;
  await note().fill('Temporary edit with an in-flight acknowledgment');
  for (let attempt = 0; attempt < 100 && !releaseDraftSave; attempt++)
    await page.waitForTimeout(50);
  assert.equal(typeof releaseDraftSave, 'function');
  await note().fill('  Unfinished dates · keep access clear  ');
  await page.waitForTimeout(250);
  releaseDraftSave();
  releaseDraftSave = undefined;
  await saved('work', 0, '  Unfinished dates · keep access clear  ');
  await editor()
    .getByRole('button', { name: 'Close dates', exact: true })
    .click();
  await openEditor();
  assert.equal(
    drafts.reads.length,
    1,
    'Close/open retains its original native session',
  );
  assert.equal(await field('work', 0, 'Planned finish').inputValue(), '');
  const tail = '  Save the immediate navigation tail  ';
  await note().fill(tail);
  await active()
    .getByRole('navigation', { name: 'Project sections' })
    .getByRole('link', { name: 'Materials', exact: true })
    .click();
  await page.waitForURL(base + '/procurement');
  await saved('work', 0, tail);
  await page.close();

  const readsBeforeDocument = drafts.reads.length;
  page = await open();
  await active()
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  assert.equal(drafts.reads.length, readsBeforeDocument);
  await openEditor();
  await ready();
  assert.equal(await note().inputValue(), tail);
  assert.equal(await field('work', 0, 'Planned finish').inputValue(), '');
  await openEditor('check', 0);
  await ready('check', 0);
  await field('check', 0, 'Planned start').fill('2026-12-28');
  await field('check', 0, 'Planned finish').fill('2026-12-29');
  await note('check', 0).fill('  Independent inspection dates  ');
  await saved('check', 0, '  Independent inspection dates  ');
  assert.equal(drafts.drafts.get(sourceId('work', 0)).values.form.note, tail);

  await openEditor('work', 1);
  await ready('work', 1);
  const pristineWrites = drafts.writes.length;
  const pristineReads = drafts.reads.length;
  changeSource('work', 1, {
    version: 1,
    plannedStart: '2026-12-25',
    plannedFinish: '2026-12-26',
    note: 'Current pristine source',
  });
  await resume();
  assert.equal(await note('work', 1).isDisabled(), true);
  await editor('work', 1)
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await ready('work', 1);
  assert.equal(await note('work', 1).inputValue(), 'Current pristine source');
  assert.equal(drafts.reads.length, pristineReads + 1);
  assert.equal(
    drafts.writes.length,
    pristineWrites,
    'Pristine review never saves or archives the baseline',
  );

  holdDraftRead = true;
  const openingWrites = drafts.writes.length;
  await openEditor('work', 5);
  await wait(() => typeof releaseDraftRead === 'function');
  assert.equal(await note('work', 5).isDisabled(), true);
  changeSource('work', 5, {
    version: 1,
    plannedStart: '2027-01-01',
    plannedFinish: '2027-01-03',
    note: 'Source changed during first read',
  });
  await resume();
  releaseDraftRead();
  holdDraftRead = false;
  releaseDraftRead = undefined;
  await editor('work', 5)
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await ready('work', 5);
  assert.equal(
    await note('work', 5).inputValue(),
    'Source changed during first read',
  );
  assert.equal(
    drafts.writes.length,
    openingWrites,
    'An overtaken first read never writes a baseline or adopts its old token',
  );

  await field('work', 0, 'Planned finish').fill('2026-12-30');
  await editor()
    .getByRole('button', { name: 'Save planned dates', exact: true })
    .click();
  await wait(() => store.rows.length === 1);
  const first = store.rows[0];
  assert.deepEqual(first.input, {
    operation: 'schedule',
    projectId,
    target: { stageId, kind: 'work', index: 0, title: titles[0], version: 0 },
    values: {
      planned_start: '2026-12-27',
      planned_finish: '2026-12-30',
      note: tail,
    },
  });
  assert.equal(first.kind, 'site');
  assert.equal(first.projectSchedule.sourceId, sourceId('work', 0));
  assert.equal(await note().isDisabled(), true);
  assert.equal(await note().inputValue(), tail);
  assert.equal(
    await editor().getByText('Current plan', { exact: true }).count(),
    0,
    'Queued dates are not authoritative current dates',
  );
  const immutable = structuredClone(first.input);

  await openEditor('work', 7);
  await ready('work', 7);
  await note('work', 7).fill('Previously acknowledged unfinished tail');
  await saved('work', 7, 'Previously acknowledged unfinished tail');
  drafts.failed.add(sourceId('work', 7));
  await note('work', 7).fill('  This failed-write tail must stay visible  ');
  await editor('work', 7)
    .getByText(
      'Planning storage did not confirm this write. Keep the visible values for review.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await editor('work', 7)
      .getByRole('button', { name: 'Review saved dates', exact: true })
      .count(),
    0,
  );
  await page.evaluate(
    ({ stageId }) => {
      window.scheduleOtherInput = document.querySelector(
        `#project-schedule-${stageId}-work-7 input[name=note]`,
      );
      window.scheduleOtherEditor = document.querySelector(
        `#project-schedule-${stageId}-work-7 .pv2-item-schedule`,
      );
      window.scheduleHistory = history.length;
    },
    { stageId },
  );

  await editor('check', 0)
    .getByRole('button', { name: 'Save planned dates', exact: true })
    .click();
  await wait(() => store.rows.length === 2);
  const confirmed = store.rows[1];
  drafts.confirm(confirmed.key, {
    ok: true,
    operation: 'schedule',
    projectId,
    stageId,
    kind: 'check',
    index: 0,
    version: 1,
  });
  changeSource('check', 0, {
    version: 2,
    plannedStart: '2027-01-02',
    plannedFinish: '2027-01-04',
    note: 'Current authoritative inspection note',
  });
  await resume();
  const priorCheck = await note('check', 0).inputValue();
  await editor('check', 0)
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor('check', 0)
    .getByRole('button', {
      name: 'Start from current saved dates',
      exact: true,
    })
    .waitFor();
  assert.equal(await note('check', 0).inputValue(), priorCheck);
  holdRestart = true;
  await editor('check', 0)
    .getByRole('button', {
      name: 'Start from current saved dates',
      exact: true,
    })
    .click();
  await wait(() => typeof releaseRestart === 'function');
  assert.equal(
    await note('check', 0).inputValue(),
    priorCheck,
    'Old raw stays visible until archive/current-seed acknowledgement',
  );
  releaseRestart();
  holdRestart = false;
  releaseRestart = undefined;
  await ready('check', 0);
  assert.equal(
    await field('check', 0, 'Planned start').inputValue(),
    '2027-01-02',
  );
  assert.equal(
    await note('check', 0).inputValue(),
    'Current authoritative inspection note',
  );
  await editor('check', 0)
    .getByText('Earlier saved copies', { exact: true })
    .click();
  await editor('check', 0)
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const acknowledged = editor('check', 0).getByRole('article', {
    name: 'Saved planning copy version 0',
    exact: true,
  });
  await acknowledged.getByText('Acknowledged copy', { exact: true }).waitFor();
  assert.equal(
    await acknowledged.locator('dd').last().textContent(),
    priorCheck,
  );

  await openEditor('work', 2);
  await ready('work', 2);
  const unsent = '  Archive the old unsent plan exactly  ';
  await field('work', 2, 'Planned finish').fill('');
  await note('work', 2).fill(unsent);
  await saved('work', 2, unsent);
  changeSource('work', 2, {
    version: 1,
    plannedStart: '2027-01-05',
    plannedFinish: '2027-01-06',
    note: 'First current plan',
  });
  await resume();
  await page.evaluate(
    ({ stageId }) => {
      window.scheduleReviewedInput = document.querySelector(
        `#project-schedule-${stageId}-work-2 input[name=note]`,
      );
    },
    { stageId },
  );
  const beforeRace = drafts.reads.length;
  changeSource('work', 2, {
    version: 2,
    plannedStart: '2027-01-07',
    plannedFinish: '2027-01-09',
    note: 'Newest saved plan',
  });
  detail.data.stages[0].activities.pop();
  detail.data.stages[0].task_count--;
  detail.scheduleSources = detail.scheduleSources.filter(
    (row) => row.id !== sourceId('work', 7),
  );
  update();
  await editor('work', 2)
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor('work', 2)
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .first()
    .waitFor();
  assert.equal(
    drafts.reads.length,
    beforeRace,
    'A changed descriptor never silently opens a new item token',
  );
  assert.equal(
    await page.evaluate(
      ({ stageId }) =>
        window.scheduleReviewedInput ===
        document.querySelector(
          `#project-schedule-${stageId}-work-2 input[name=note]`,
        ),
      { stageId },
    ),
    true,
  );
  assert.equal(await note('work', 2).inputValue(), unsent);
  await editor('work', 2)
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor('work', 2)
    .getByRole('button', {
      name: 'Archive unsent copy and start fresh',
      exact: true,
    })
    .waitFor();
  assert.equal(await note('work', 2).inputValue(), unsent);
  await editor('work', 2)
    .getByRole('button', {
      name: 'Archive unsent copy and start fresh',
      exact: true,
    })
    .click();
  await ready('work', 2);
  assert.equal(await note('work', 2).inputValue(), 'Newest saved plan');
  await editor('work', 2)
    .getByText('Earlier saved copies', { exact: true })
    .click();
  await editor('work', 2)
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const archived = editor('work', 2).getByRole('article', {
    name: 'Saved planning copy version 0',
    exact: true,
  });
  await archived.getByText('Unsent saved copy', { exact: true }).waitFor();
  assert.equal(await archived.locator('dd').nth(1).textContent(), 'Empty');
  assert.equal(await archived.locator('dd').last().textContent(), unsent);
  assert.deepEqual(
    await page.evaluate(
      ({ stageId }) => ({
        sameInput:
          window.scheduleOtherInput ===
          document.querySelector(
            `#project-schedule-${stageId}-work-7 input[name=note]`,
          ),
        sameEditor:
          window.scheduleOtherEditor ===
          document.querySelector(
            `#project-schedule-${stageId}-work-7 .pv2-item-schedule`,
          ),
        connected: window.scheduleOtherInput.isConnected,
        value: window.scheduleOtherInput.value,
        history: history.length === window.scheduleHistory,
      }),
      { stageId },
    ),
    {
      sameInput: true,
      sameEditor: true,
      connected: true,
      value: '  This failed-write tail must stay visible  ',
      history: true,
    },
  );
  assert.equal(
    await note('work', 7).isDisabled(),
    true,
    'A removed source stays visible but held in the retained editor',
  );
  assert.equal(documents, 2);
  assert.equal(
    store.rows.length,
    2,
    'Inspection, archive and current seed never submit a command',
  );

  // An uncertain site command holds every new planning write in this project.
  // Inspect it only after the independent edits above; never manufacture a
  // review-to-done acknowledgement to let another command through.
  first.state = 'sending';
  drafts.drafts.get(sourceId('work', 0)).status = 'sending';
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor()
    .getByText(
      'These saved dates await confirmation. Their inputs remain retained.',
      { exact: true },
    )
    .waitFor();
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
  drafts.unconfirmed(first.key);
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor()
    .getByText(
      'The planning receipt was not confirmed. Review this saved copy before another submission.',
      { exact: true },
    )
    .waitFor();
  assert.deepEqual(first.input, immutable);
  assert.equal(store.rows.length, 2);

  await openEditor('work', 4);
  await editor('work', 4)
    .getByText(
      'Update the Android app and reopen this item to use saved planning drafts. Earlier dates and notes are retained.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note('work', 4).isDisabled(), true);
  const beforeDenied = drafts.reads.length;
  detail.scheduleAccess.submit = false;
  update();
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await wait(async () => await note('check', 0).isDisabled());
  assert.equal(
    await page.evaluate(() => window.scheduleOtherInput.isConnected),
    true,
  );
  const validSources = structuredClone(detail.scheduleSources);
  detail.scheduleAccess = { schemaVersion: 1, complete: false, submit: false };
  detail.scheduleSources = [];
  update();
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor()
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .first()
    .waitFor();
  await openEditor('work', 6);
  await editor('work', 6)
    .getByText(
      'A complete project sync is required before reviewing or saving planned dates.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note('work', 6).isDisabled(), true);
  assert.equal(drafts.reads.length, beforeDenied);
  assert.equal(
    await page.evaluate(() => window.scheduleOtherInput.isConnected),
    true,
  );
  await page.close();

  detail.scheduleAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.scheduleSources = validSources;
  update();
  page = await open();
  await active()
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  await openEditor();
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .waitFor();
  await openEditor('work', 1);
  await editor('work', 1)
    .getByText(
      'An earlier project save needs confirmation. These dates and note remain saved for review.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note('work', 1).isDisabled(), true);
  changeSource('work', 1, {
    version: 2,
    plannedStart: '2027-02-01',
    plannedFinish: '2027-02-02',
    note: 'Later saved dates',
  });
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await editor()
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .first()
    .waitFor();
  const beforeFullRead = moduleReads.length;
  await resume();
  assert.equal(moduleReads.length, beforeFullRead + 1);
  assert.equal(
    moduleReads.at(-1).version,
    undefined,
    'Ordinary resume fetches the full body after a schedule-only review projection',
  );
  detail.data.permissions.payments = false;
  detail.data.permissions.finance = false;
  update();
  await editor()
    .getByRole('button', { name: 'Review saved dates', exact: true })
    .click();
  await page
    .getByText(
      'Workspace access needs verification. Reconnect and sync this workspace. Saved drafts remain on this device.',
      { exact: false },
    )
    .waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Refresh access', exact: true })
      .count(),
    1,
  );
  assert.equal(documents, 3);
  assert.deepEqual(mutations, []);
  assert.deepEqual(generic, []);
  assert.deepEqual(errors, []);
  assert.ok(moduleReads.length > 0);
  assert.equal(holdDraftRead, false);
  assert.equal(releaseDraftRead, undefined);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'shared inline project dates: lazy drafts, fresh-document restore, immutable queues, item-only review, exact receipt/current seed and unsent archives',
  );
}
