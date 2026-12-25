import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  projectDetail,
  projectId,
  photoId,
} from './project-workspace-fixture.mjs';

/** Actual shared fields and recovery controls. The mock only models retained
 * transport; the PostgreSQL/native suites establish authority and atomicity. */
export async function checkProjectDailyReport({
  context,
  offline,
  dir,
  shell,
}) {
  const organizationId = 'd1000000-0000-4000-8000-000000000001';
  const owner = 'd2000000-0000-4000-8000-000000000002:' + organizationId;
  const generation = 'fixture-daily-report-storage';
  const rootUrl =
    'https://local.test/dashboard/projects/' + projectId + '/execution';
  const detail = structuredClone(projectDetail);
  detail.data.org = organizationId;
  detail.data.site.stage = 'execution';
  detail.data.site.role = 'site_engineer';
  detail.data.site.canManage = false;
  detail.dailyReportAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.dailyReportTarget = {
    context: 'd3000000-0000-4000-8000-000000000003',
  };
  detail.dailyReportPolicy = {
    today: '2026-12-23',
    minDate: '2026-12-16',
    maxDate: '2026-12-24',
  };
  detail.dailyReportReason = null;
  detail.dailyReportProjectTitle = detail.data.project.name;
  const authoritativeReports = structuredClone(detail.data.site.reports);
  const entries = {},
    rows = [],
    history = [],
    traffic = [],
    mutations = [],
    errors = [];
  const children = new Map(),
    accepted = new Set();
  let slot = null,
    ticket = 0,
    moduleVersion = 0,
    documents = 0,
    writes = 0,
    submissions = 0,
    lookups = 0;
  let full = false,
    loseSave = false,
    loseSubmit = false,
    holdStart = false,
    releaseStart;
  let holdCompleted = null,
    releaseSave;
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const token = () => String(ticket).padStart(64, '0');
  const blank = () => ({
    report_date: detail.dailyReportPolicy.today,
    worker_count: '0',
    completed_work: '',
    tomorrow_plan: '',
    tomorrow_workers: '',
    blockers: '',
    checks_done: '',
    checks_required: '',
  });
  function update() {
    entries[rootUrl] = {
      module: 'project-workspaces:' + projectId,
      version: String(++moduleVersion).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      props: structuredClone(detail),
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
    ticket++;
  }
  update();
  function view() {
    const current = detail.dailyReportTarget;
    const original = slot?.target ?? current;
    assert.ok(original, 'An absent report source needs its retained original');
    const grant =
      detail.dailyReportAccess.complete && detail.dailyReportAccess.submit;
    const same = isDeepStrictEqual(original, current);
    const status = slot?.status ?? 'draft';
    const conflict = !grant || !current || !same;
    const canSave =
      grant && Boolean(current) && status === 'draft' && !conflict;
    const values = slot?.values;
    const valid =
      values &&
      /^\d{4}-\d{2}-\d{2}$/.test(values.report_date) &&
      values.report_date >= detail.dailyReportPolicy.minDate &&
      values.report_date <= detail.dailyReportPolicy.maxDate &&
      /^\s*[+-]?\d+\s*$/.test(values.worker_count) &&
      Number(values.worker_count) >= 0 &&
      Number(values.worker_count) <= 10000 &&
      (values.tomorrow_workers === '' ||
        (/^\s*[+-]?\d+\s*$/.test(values.tomorrow_workers) &&
          Number(values.tomorrow_workers) >= 0 &&
          Number(values.tomorrow_workers) <= 10000)) &&
      values.completed_work.trim().length >= 5 &&
      values.tomorrow_plan.trim().length >= 5;
    return {
      supported: true,
      projectId,
      target: structuredClone(original),
      currentTarget: structuredClone(current),
      policy: structuredClone(detail.dailyReportPolicy),
      token: token(),
      values: structuredClone(values ?? null),
      currentValues: blank(),
      status,
      conflict,
      message: conflict
        ? 'Original report text remains retained for review.'
        : '',
      canSave,
      canSubmit: Boolean(canSave && valid),
      canStartCurrent: Boolean(grant && current && status !== 'draft'),
      canStartFresh: Boolean(
        grant && current && slot && status === 'draft' && !same,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function save(values) {
    assert.equal(view().canSave, true);
    if (full)
      throw Error(
        'Fixture storage is full. The earlier daily report remains saved.',
      );
    slot = {
      target: structuredClone(detail.dailyReportTarget),
      values: structuredClone(values),
      status: 'draft',
      submissionId: null,
      receipt: null,
      entryVersion: 0,
    };
    ticket++;
    writes++;
  }
  function entryReply(original) {
    return {
      supported: true,
      projectId,
      entry: {
        key: original.submissionId,
        target: structuredClone(original.target),
        values: structuredClone(original.values),
        status: original.status,
        receipt: structuredClone(original.receipt),
        token: hash(original.submissionId + ':' + original.entryVersion),
      },
    };
  }
  function receipt(original) {
    return {
      ok: true,
      operation: 'site_report',
      projectId,
      submissionId: original.submissionId,
      reportId:
        original.submissionId === rows[0].key
          ? 'd4000000-0000-4000-8000-000000000004'
          : 'd5000000-0000-4000-8000-000000000005',
      target: structuredClone(original.target),
      values: structuredClone(original.values),
    };
  }
  function lookup(original) {
    assert.ok(['sending', 'review'].includes(original.status));
    lookups++;
    if (accepted.has(original.submissionId)) {
      original.status = 'done';
      original.receipt = receipt(original);
      original.entryVersion++;
      rows.find((row) => row.key === original.submissionId).state = 'done';
      if (original === slot) ticket++;
    }
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectDailyReportDrafts: 1,
      projectDailyReportCancellations: 1,
    };
    try {
      const input = request.projectDailyReportDraft;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push(structuredClone(input));
        if (input.action === 'list') {
          reply.projectDailyReportDraft = {
            supported: true,
            saved: {
              items:
                slot || history.length
                  ? [
                      {
                        projectId,
                        projectTitle: detail.dailyReportProjectTitle,
                      },
                    ]
                  : [],
              next: null,
            },
          };
        } else {
          assert.equal(input.projectId, projectId);
          if (input.action === 'history') {
            reply.projectDailyReportDraft = {
              supported: true,
              projectId,
              history: {
                items: history.slice(0, 4).map((copy) => ({
                  id: copy.id,
                  status: copy.original.status,
                  target: structuredClone(copy.original.target),
                  values: structuredClone(copy.original.values),
                  submissionId: copy.original.submissionId,
                  receipt: structuredClone(copy.original.receipt),
                })),
                next: null,
              },
            };
          } else if (
            input.action === 'inspectEntry' ||
            (input.action === 'checkReceipt' && input.key)
          ) {
            const original = children.get(input.key);
            assert.ok(
              original,
              'Only the exact retained child can be inspected',
            );
            if (input.action === 'checkReceipt') {
              assert.equal(input.token, entryReply(original).entry.token);
              lookup(original);
            }
            reply.projectDailyReportDraft = {
              ...entryReply(original),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          } else {
            if (
              [
                'save',
                'submit',
                'start',
                'startFresh',
                'checkReceipt',
              ].includes(input.action)
            )
              assert.equal(input.token, token());
            if (input.action === 'save') {
              assert.deepEqual(input.target, detail.dailyReportTarget);
              save(input.values);
              if (loseSave) {
                loseSave = false;
                throw Error('Daily report draft acknowledgement was lost.');
              }
            } else if (input.action === 'submit') {
              assert.equal(view().canSubmit, true);
              assert.deepEqual(input.target, detail.dailyReportTarget);
              assert.match(input.submission, /^[a-f0-9-]{36}$/);
              assert.ok(!rows.some((row) => row.key === input.submission));
              slot.status = 'pending';
              slot.submissionId = input.submission;
              rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                created: Date.now(),
                input: {
                  operation: 'site_report',
                  projectId,
                  target: structuredClone(slot.target),
                  values: structuredClone(slot.values),
                },
                projectDailyReport: {
                  format: 1,
                  sourceId: projectId,
                  epoch: 'fixture-report-epoch-' + submissions,
                },
              });
              submissions++;
              ticket++;
              if (loseSubmit) {
                loseSubmit = false;
                throw Error('Daily report queue acknowledgement was lost.');
              }
            } else if (input.action === 'checkReceipt') {
              lookup(slot);
              reply.projectDailyReportDraft = {
                ...view(),
                receiptRequested: true,
              };
            } else if (
              input.action === 'start' ||
              input.action === 'startFresh'
            ) {
              assert.equal(
                input.action === 'start'
                  ? view().canStartCurrent
                  : view().canStartFresh,
                true,
              );
              assert.deepEqual(input.target, detail.dailyReportTarget);
              assert.deepEqual(input.values, blank());
              assert.match(input.restart, /^[a-f0-9-]{36}$/);
              const original = structuredClone(slot);
              history.push({ id: hash(input.restart), original });
              if (original.submissionId)
                children.set(original.submissionId, original);
              slot = {
                target: structuredClone(detail.dailyReportTarget),
                values: blank(),
                status: 'draft',
                submissionId: null,
                receipt: null,
                entryVersion: 0,
              };
              ticket++;
            } else assert.equal(input.action, 'read');
            reply.projectDailyReportDraft ??= view();
          }
        }
      } else
        for (const key of [
          'enqueue',
          'save',
          'remove',
          'file',
          'fileRead',
          'recover',
          'operationCommand',
          'projectDailyReportCommand',
        ])
          assert.equal(
            key in request,
            false,
            'Daily report controls cannot use a generic mutation channel',
          );
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      rows: structuredClone(rows),
      version: ticket,
      projectDailyReportSavedAvailable: Boolean(slot || history.length),
      projectDailyReportCancellationAvailable: false,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('dailyStore', async (request) => {
    const reply = handle(request);
    if (
      request.projectDailyReportDraft?.action === 'save' &&
      request.projectDailyReportDraft.values.completed_work === holdCompleted
    ) {
      holdCompleted = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    if (holdStart && request.projectDailyReportDraft?.action === 'start') {
      holdStart = false;
      await new Promise((resolve) => {
        releaseStart = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('dailyModules', (request) => ({
    url: request.url,
    options: entries[request.url] ?? null,
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .dailyStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        void window
          .dailyModules(request)
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ method: request.method(), url: url.href });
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
      '/dashboard/projects/' + projectId + '/site/media/' + photoId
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
  const active = () => page.locator('main.pv2-page:visible');
  const editor = () => active().locator('[aria-label="Saved daily report"]');
  const button = (name) => editor().getByRole('button', { name, exact: true });
  const field = (name) => editor().getByRole('textbox', { name, exact: true });
  const wait = async (
    predicate,
    message = 'Expected retained daily-report acknowledgement',
  ) => {
    for (let i = 0; i < 175; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () =>
    wait(
      async () =>
        (await field("Today's completed work").count()) === 1 &&
        !(await field("Today's completed work").isDisabled()),
    );
  const review = async () => {
    await button('Review current report source').click();
    await wait(
      async () => !(await button('Review current report source').isDisabled()),
    );
  };
  const labels = {
    report_date: 'Work date',
    worker_count: 'Workers on site',
    completed_work: "Today's completed work",
    tomorrow_plan: 'Next work plan',
    tomorrow_workers: 'Workers needed tomorrow',
    blockers: 'Blockers / delays',
    checks_done: 'Checks completed',
    checks_required: 'Checks required',
  };
  const change = async (key, value) => {
    await ready();
    await field(labels[key]).fill(value);
    await wait(() => slot?.values[key] === value);
    await ready();
  };
  const open = async () => {
    await active().getByText('＋ Add Work Update', { exact: true }).click();
    await active()
      .getByRole('button', { name: 'Review saved daily report', exact: true })
      .click();
    await ready();
  };
  await page.goto(rootUrl, { waitUntil: 'domcontentloaded' });
  await active().getByText('Execution Updates', { exact: true }).waitFor();
  assert.equal(
    traffic.length,
    0,
    'A closed daily-report form cannot seed a work update',
  );
  await open();
  assert.equal(writes, 0);
  assert.equal(await field('Work date').inputValue(), '2026-12-23');
  assert.equal(await field('Workers on site').inputValue(), '0');
  assert.equal(await field('Workers needed tomorrow').inputValue(), '');
  assert.equal(await button('Queue saved daily report').isDisabled(), true);
  await change('report_date', '2026-12-');
  await change('worker_count', '1e');
  await change(
    'completed_work',
    '  Original measured work\n\u00a0Keep spaces  ',
  );
  assert.equal(await button('Queue saved daily report').isDisabled(), true);
  const earlier = structuredClone(slot.values);
  full = true;
  await field('Blockers / delays').fill('Unsaved storage-full tail');
  await wait(() =>
    editor()
      .getByText(/Fixture storage is full/)
      .isVisible(),
  );
  assert.deepEqual(slot.values, earlier);
  full = false;
  await review();
  await ready();
  loseSave = true;
  await field('Next work plan').fill('  Inspect shuttering tomorrow  ');
  await wait(() =>
    editor()
      .getByText(/draft acknowledgement was lost/)
      .isVisible(),
  );
  const original = structuredClone(slot.values);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await open();
  for (const [key, value] of Object.entries(original))
    assert.equal(await field(labels[key]).inputValue(), value);
  await change('report_date', '2026-12-23');
  await change('worker_count', '+0012');
  await change('checks_done', 'Alignment checked\n');
  await change('checks_required', '\u00a0Retain next check\u00a0');
  const firstValues = structuredClone(slot.values);
  const intermediate = 'Different text while an acknowledgement is delayed';
  holdCompleted = intermediate;
  await field("Today's completed work").fill(intermediate);
  await wait(() => typeof releaseSave === 'function');
  await field("Today's completed work").fill(firstValues.completed_work);
  assert.equal(await button('Queue saved daily report').isDisabled(), true);
  releaseSave();
  await wait(
    async () =>
      slot.values.completed_work === firstValues.completed_work &&
      !(await button('Queue saved daily report').isDisabled()),
  );
  loseSubmit = true;
  await button('Queue saved daily report').click();
  await wait(() =>
    editor()
      .getByText(/queue acknowledgement was lost/)
      .isVisible(),
  );
  assert.equal(submissions, 1);
  assert.deepEqual(rows[0].input.values, firstValues);
  const firstKey = rows[0].key;
  await review();
  await wait(() => button('Start another daily report').isEnabled());
  holdStart = true;
  await button('Start another daily report').click();
  await wait(() => typeof releaseStart === 'function');
  assert.equal(await button('Start another daily report').count(), 0);
  assert.equal(await field("Today's completed work").isDisabled(), true);
  assert.equal(
    await field("Today's completed work").inputValue(),
    firstValues.completed_work,
  );
  assert.equal(children.get(firstKey).status, 'pending');
  releaseStart();
  await ready();
  assert.equal(await field("Today's completed work").inputValue(), '');
  assert.equal(await field('Workers on site').inputValue(), '0');
  await change('report_date', '2026-12-22');
  await change('completed_work', 'Second independent work update');
  await change('tomorrow_plan', 'Second independent next plan');
  const secondValues = structuredClone(slot.values);
  await button('Queue saved daily report').click();
  await wait(() => submissions === 2);
  await wait(() => button('Start another daily report').isEnabled());
  const secondKey = rows[1].key;
  assert.notEqual(firstKey, secondKey);
  assert.equal(rows[0].state, 'pending');
  assert.deepEqual(rows[0].input.values, firstValues);
  assert.deepEqual(rows[1].input.values, secondValues);
  await button('Start another daily report').click();
  await ready();
  await change('completed_work', 'Third report still being written');
  await change('tomorrow_plan', 'Third report plan remains open');
  const third = structuredClone(slot.values),
    thirdToken = token();
  const first = children.get(firstKey);
  first.status = 'review';
  first.entryVersion++;
  rows[0].state = 'review';
  await editor()
    .locator('summary')
    .filter({ hasText: 'Earlier saved daily reports' })
    .click();
  await button('Review earlier saved daily reports').click();
  const originals = editor().locator(
    '[aria-label="Original saved daily report"]',
  );
  await wait(async () => (await originals.count()) === 2);
  await originals
    .first()
    .getByRole('button', {
      name: 'Review this original daily report',
      exact: true,
    })
    .click();
  await originals
    .first()
    .getByRole('button', {
      name: 'Check this original daily report receipt',
      exact: true,
    })
    .click();
  await wait(() => lookups === 1);
  assert.equal(submissions, 2);
  assert.equal(first.status, 'review');
  assert.equal(token(), thirdToken);
  assert.deepEqual(slot.values, third);
  accepted.add(firstKey);
  await originals
    .first()
    .getByRole('button', {
      name: 'Check this original daily report receipt',
      exact: true,
    })
    .click();
  await wait(() => first.status === 'done');
  await originals
    .first()
    .getByText('Original daily report acknowledged', { exact: true })
    .waitFor();
  assert.equal(token(), thirdToken);
  assert.deepEqual(slot.values, third);
  detail.dailyReportPolicy = {
    today: '2027-01-04',
    minDate: '2026-12-28',
    maxDate: '2027-01-05',
  };
  update();
  await review();
  await review();
  await ready();
  assert.equal(await field('Work date').inputValue(), third.report_date);
  assert.equal(await button('Queue saved daily report').isDisabled(), true);
  const second = children.get(secondKey);
  second.status = 'review';
  second.entryVersion++;
  rows[1].state = 'review';
  accepted.add(secondKey);
  await button('Review earlier saved daily reports').click();
  await wait(async () => (await originals.count()) === 2);
  await originals
    .nth(1)
    .getByRole('button', {
      name: 'Review this original daily report',
      exact: true,
    })
    .click();
  await originals
    .nth(1)
    .getByRole('button', {
      name: 'Check this original daily report receipt',
      exact: true,
    })
    .click();
  await originals
    .nth(1)
    .getByText('Original daily report acknowledged', { exact: true })
    .waitFor();
  assert.equal(second.receipt.values.report_date, '2026-12-22');
  assert.deepEqual(slot.values, third);
  detail.dailyReportTarget = {
    context: 'd6000000-0000-4000-8000-000000000006',
  };
  update();
  await review();
  await review();
  await button('Archive unsent copy and start again').click();
  await ready();
  assert.deepEqual(slot.values, blank());
  assert.deepEqual(history[2].original.values, third);
  assert.equal(await field('Work date').inputValue(), '2027-01-04');
  assert.equal(await field('Workers needed tomorrow').inputValue(), '');
  assert.equal(submissions, 2);
  assert.equal(rows.length, 2);
  assert.deepEqual(detail.data.site.reports, authoritativeReports);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  for (const action of traffic.filter((item) => item.action === 'checkReceipt'))
    assert.equal('values' in action, false);
  console.log(
    offline ? 'offline' : 'online',
    'retained daily reports: eight raw fields, storage and reply loss, rapid edit reversal, independent offline reports, older exact receipts and date/phase review',
  );
  await page.close();
}
