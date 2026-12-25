import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';
import { projectScheduleDraftFixture } from './project-schedule-draft-fixture.mjs';

/** The packaged React controls talk only to this synthetic native transport.
 * Native and database tests separately establish persistence, grants and the
 * original server receipt. This fixture never pretends a queued choice ran. */
export async function checkStageLifecycle({ context, offline, dir, shell }) {
  const organizationId = 'b1000000-0000-4000-8000-000000000001';
  const userId = 'b2000000-0000-4000-8000-000000000002';
  const stageId = '66666666-6666-4666-8666-666666666666';
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-stage-lifecycle';
  const rootUrl =
    'https://local.test/dashboard/projects/' + projectId + '/timeline';
  const detail = structuredClone(projectDetail);
  detail.data.org = organizationId;
  detail.data.flow.userId = userId;
  detail.lifecycleAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.lifecycleSources = [
    {
      stageId,
      title: 'Foundation work',
      context: '77777777-7777-4777-8777-777777777777:' + 'a'.repeat(32),
      version: 2,
      status: 'in_progress',
      actions: ['pause', 'submit_for_qc'],
      blockers: [],
    },
  ];
  detail.scheduleAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.gateAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.scheduleSources = [
    {
      id: stageId + ':work:0',
      stageId,
      kind: 'work',
      index: 0,
      title: 'Excavate foundation trenches',
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    },
  ];
  const entries = {};
  let moduleVersion = 0;
  function update() {
    entries[rootUrl] = {
      module: 'project-workspaces:' + projectId,
      version: String(++moduleVersion).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      props: structuredClone(detail),
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
  }
  update();
  const store = { rows: [], version: 0 };
  const dates = projectScheduleDraftFixture({
    entries,
    rootUrl,
    generation,
    store,
  });
  const source = () => detail.lifecycleSources[0];
  const target = () => {
    const { actions, blockers, ...current } = source();
    assert.ok(actions && blockers);
    return structuredClone(current);
  };
  let slot = null;
  const history = [],
    traffic = [],
    requests = [],
    errors = [],
    modules = [];
  let ticket = 0,
    writes = 0,
    submissions = 0,
    receiptChecks = 0;
  let capability = 0,
    full = false,
    loseSave = false,
    loseSubmit = false;
  let documents = 0;
  let holdRestartReply = false;
  let releaseRestartReply;
  const writable = () =>
    detail.lifecycleAccess.submit && source().actions.length > 0;
  const token = () =>
    [ticket, source().context, source().version, writable()].join(':');
  function view() {
    const changed = slot && !isDeepStrictEqual(slot.target, target());
    const current = {
      supported: true,
      projectId,
      token: token(),
      target: structuredClone(slot?.target ?? target()),
      currentTarget: target(),
      values: structuredClone(slot?.values ?? null),
      currentValues: { action: '' },
      status: slot?.status ?? 'draft',
      conflict: Boolean(changed || !writable()),
      actions: structuredClone(source().actions),
      canStartCurrent: Boolean(
        slot?.status === 'done' && changed && writable(),
      ),
      canStartFresh: Boolean(slot?.status === 'draft' && changed && writable()),
      message: changed
        ? 'The original choice remains saved for comparison.'
        : '',
    };
    return current;
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectStageLifecycleDrafts: capability,
    };
    try {
      if (request.projectScheduleDraft)
        Object.assign(reply, dates.handle(request, rootUrl));
      else if (request.projectStageLifecycleDraft) {
        assert.equal(request.generation, generation);
        const input = request.projectStageLifecycleDraft;
        traffic.push(structuredClone(input));
        assert.equal(input.projectId, projectId);
        assert.equal(input.target.stageId, stageId);
        if (
          ['save', 'submit', 'start', 'startFresh', 'checkReceipt'].includes(
            input.action,
          )
        )
          assert.equal(
            input.token,
            token(),
            'Every mutation uses the current retained token',
          );
        if (input.action === 'save') {
          assert.equal(slot?.status ?? 'draft', 'draft');
          assert.deepEqual(input.target, target());
          assert.ok(writable());
          assert.deepEqual(Object.keys(input.values), ['action']);
          assert.ok(
            input.values.action === '' ||
              source().actions.includes(input.values.action),
          );
          if (full)
            throw Error(
              'Fixture storage is full. The saved choice remains retained.',
            );
          slot = {
            target: target(),
            values: structuredClone(input.values),
            status: 'draft',
          };
          ticket++;
          writes++;
          if (loseSave) {
            loseSave = false;
            throw Error('Stage save acknowledgement was lost.');
          }
        } else if (input.action === 'submit') {
          assert.equal(slot.status, 'draft');
          assert.deepEqual(slot.target, target());
          assert.ok(
            writable() && source().actions.includes(slot.values.action),
          );
          assert.match(input.submission, /^[a-f0-9-]{36}$/);
          slot.submission = input.submission;
          slot.status = 'pending';
          store.rows.push({
            key: input.submission,
            kind: 'site',
            state: 'pending',
            label: 'Stage action · Foundation work',
            projectStageLifecycle: {
              format: 1,
              sourceId: stageId,
              epoch: randomUUID(),
            },
            input: {
              operation: 'stage_execution',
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
            throw Error('Stage queue acknowledgement was lost.');
          }
        } else if (input.action === 'start' || input.action === 'startFresh') {
          assert.equal(
            slot.status,
            input.action === 'start' ? 'done' : 'draft',
          );
          assert.ok(
            input.action === 'start'
              ? view().canStartCurrent
              : view().canStartFresh,
          );
          assert.deepEqual(input.values, { action: '' });
          history.push({
            id: randomUUID(),
            target: structuredClone(slot.target),
            values: structuredClone(slot.values),
            status: slot.status,
          });
          slot = { target: target(), values: { action: '' }, status: 'draft' };
          ticket++;
        } else if (input.action === 'checkReceipt') {
          assert.ok(['sending', 'review'].includes(slot.status));
          receiptChecks++;
        } else assert.ok(['read', 'history'].includes(input.action));
        reply.projectStageLifecycleDraft = {
          ...view(),
          ...(input.action === 'history'
            ? { history: { items: structuredClone(history), next: null } }
            : {}),
          ...(input.action === 'checkReceipt'
            ? { receiptRequested: true }
            : {}),
        };
      } else {
        for (const key of [
          'rows',
          'part',
          'contactDraft',
          'recovery',
          'operationCommand',
          'projectScheduleCommand',
          'projectStageLifecycleCommand',
        ])
          assert.equal(
            key in request,
            false,
            'A stage UI cannot use generic mutation or dispatch',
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
    };
  }
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('stageStore', async (request) => {
      const reply = handle(request);
      if (
        holdRestartReply &&
        request.projectStageLifecycleDraft?.action === 'start'
      ) {
        holdRestartReply = false;
        await new Promise((resolve) => {
          releaseRestartReply = resolve;
        });
      }
      return reply;
    });
    await page.exposeFunction('stageModules', (request) => {
      modules.push(structuredClone(request));
      return { url: request.url, options: entries[request.url] ?? null };
    });
    await page.exposeFunction('stageSnapshot', () => ({
      slot,
      writes,
      submissions,
      receiptChecks,
      history,
    }));
    await page.addInitScript(() => {
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .stageStore(JSON.parse(raw))
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window
            .stageModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
    });
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method()))
        requests.push({ method: request.method(), url: url.href });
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
      .getByRole('heading', { name: 'Project milestones', exact: true })
      .waitFor();
    return page;
  }
  const page = await open();
  const active = () => page.locator('main.pv2-page:visible');
  const panel = () => active().locator('#project-stage-command-' + stageId);
  const select = () => panel().getByLabel('Stage action', { exact: true });
  const button = (name) => panel().getByRole('button', { name, exact: true });
  const review = async () => button('Review current saved command').click();
  const close = async () => button('Close saved command').click();
  const wait = async (test, message = 'Expected stage acknowledgement') => {
    for (let n = 0; n < 100; n++) {
      if (await test()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await test(), message);
  };
  const choose = async (action) => {
    await wait(async () => !(await select().isDisabled()));
    await select().selectOption(action);
    await wait(() => slot.values.action === action);
    await wait(async () => !(await select().isDisabled()));
  };
  const openPause = () =>
    active().getByRole('button', { name: 'Pause stage', exact: true }).click();

  assert.equal(
    traffic.length,
    0,
    'Closed stage controls never read or save drafts',
  );
  await openPause();
  await panel()
    .getByText(/Update the Android app/)
    .waitFor();
  assert.equal(slot, null);
  assert.equal(await select().isDisabled(), true);
  capability = 1;
  await close();

  full = true;
  await openPause();
  await panel()
    .getByText(/Fixture storage is full/)
    .waitFor();
  assert.equal(slot, null);
  assert.equal(await button('Queue saved stage command').isDisabled(), true);
  full = false;
  await close();
  await openPause();
  await wait(() => slot?.values.action === 'pause');
  await wait(async () => !(await select().isDisabled()));
  const initialWrites = writes;
  await openPause();
  assert.equal(
    writes,
    initialWrites,
    'Repeated action taps reuse the same saved session',
  );
  assert.equal(submissions, 0, 'Choosing an action never queues it');
  assert.equal(source().status, 'in_progress');
  await page.reload();
  await button('Review saved stage command').click();
  await wait(async () => !(await select().isDisabled()));
  assert.equal(await select().inputValue(), 'pause');

  loseSave = true;
  await select().selectOption('submit_for_qc');
  await panel().getByText('Stage save acknowledgement was lost.').waitFor();
  assert.equal(slot.values.action, 'submit_for_qc');
  assert.equal(await button('Queue saved stage command').isDisabled(), true);
  await review();
  await wait(async () => !(await select().isDisabled()));
  assert.equal(await select().inputValue(), 'submit_for_qc');
  await choose('pause');

  loseSubmit = true;
  await button('Queue saved stage command').click();
  await panel().getByText('Stage queue acknowledgement was lost.').waitFor();
  assert.equal(submissions, 1);
  assert.equal(store.rows.length, 1);
  assert.equal(
    source().status,
    'in_progress',
    'Queue acceptance is never stage completion',
  );
  assert.equal(await select().isDisabled(), true);
  await review();
  await panel().getByText('Queued for Sync', { exact: true }).waitFor();
  assert.equal(await button('Queue saved stage command').count(), 0);
  assert.equal(await button('Start another stage command').count(), 0);
  await page.reload();
  await button('Review saved stage command').click();
  await panel().getByText('Queued for Sync', { exact: true }).waitFor();
  assert.equal(submissions, 1);

  // Open a neighboring planning editor before uncertainty holds dependent
  // project writes, then retain its failed-write tail across stage-only review.
  const planning = active().locator('#project-schedule-' + stageId + '-work-0');
  await planning.locator('.pv2-item-schedule-toggle').click();
  const note = planning.getByLabel('Planning note (optional)', { exact: true });
  await wait(async () => !(await note.isDisabled()));
  dates.failed.add(stageId + ':work:0');
  await note.fill('  Keep my unfinished planning tail  ');
  await wait(async () => await note.isDisabled());

  // Native transport owns delivery. Losing its response keeps the same original
  // command; the UI can request only a read of that command's server receipt.
  slot.status = 'review';
  store.rows[0].state = 'review';
  ticket++;
  await review();
  await panel().getByText('Held for review', { exact: true }).waitFor();
  await button('Check original server receipt').click();
  await wait(() => receiptChecks === 1);
  await wait(
    async () => !(await button('Review current saved command').isDisabled()),
  );
  assert.equal(slot.status, 'review');
  assert.equal(submissions, 1);

  slot.status = 'done';
  store.rows[0].state = 'done';
  ticket++;
  Object.assign(source(), {
    version: 3,
    status: 'on_hold',
    actions: ['resume'],
  });
  detail.data.stageExecution[0].status = 'on_hold';
  update();
  await review();
  await panel()
    .getByText(
      'Project changed. Review the saved command against current stage.',
    )
    .waitFor();
  assert.equal(await note.inputValue(), '  Keep my unfinished planning tail  ');
  assert.equal(await select().inputValue(), 'pause');
  assert.equal(await button('Start another stage command').count(), 0);
  await review();
  await panel().getByText('Server acknowledged', { exact: true }).waitFor();
  holdRestartReply = true;
  await button('Start another stage command').click();
  await wait(
    () =>
      slot.status === 'draft' &&
      slot.values.action === '' &&
      typeof releaseRestartReply === 'function',
  );
  assert.equal(
    await select().inputValue(),
    'pause',
    'The UI retains its original action until the restart is acknowledged',
  );
  assert.equal(await select().isDisabled(), true);
  releaseRestartReply();
  releaseRestartReply = undefined;
  await wait(
    async () =>
      !(await select().isDisabled()) && (await select().inputValue()) === '',
    'The acknowledged restart renders an enabled blank action',
  );
  assert.equal(await select().inputValue(), '');
  assert.equal(await button('Queue saved stage command').isDisabled(), true);
  assert.equal(submissions, 1);
  assert.equal(history.length, 1);
  await choose('resume');

  // A newer source can never silently rebase an unsent original action.
  source().version = 4;
  update();
  await review();
  await panel()
    .getByText(
      'Project changed. Review the saved command against current stage.',
    )
    .waitFor();
  await review();
  await button('Archive unsent copy and start fresh').click();
  await wait(() => slot.target.version === 4 && slot.values.action === '');
  await wait(
    async () =>
      !(await select().isDisabled()) && (await select().inputValue()) === '',
  );
  assert.equal(history.length, 2);
  assert.equal(history[1].values.action, 'resume');
  assert.equal(submissions, 1);
  await panel()
    .locator('summary')
    .filter({ hasText: 'Earlier saved commands' })
    .click();
  await button('Review earlier commands').click();
  await panel().getByText('Unsent saved copy', { exact: false }).waitFor();
  assert.equal(await panel().locator('article').count(), 2);
  assert.equal(await note.inputValue(), '  Keep my unfinished planning tail  ');

  detail.lifecycleAccess.submit = false;
  source().actions = [];
  update();
  await review();
  await panel()
    .getByText(
      'Project changed. Review the saved command against current stage.',
    )
    .waitFor();
  assert.equal(await select().isDisabled(), true);
  assert.equal(submissions, 1);
  assert.deepEqual(
    requests,
    [],
    'The bundled renderer never dispatches stage requests',
  );
  assert.deepEqual(errors, []);
  assert.equal(documents, 3, 'Only explicit reloads load another document');
  assert.ok(modules.length >= 6);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'stage lifecycle raw drafts, lost replies, exact native receipts, blank restarts and neighboring form retention',
  );
}
