import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { operationDraftFixture } from './operation-draft-fixture.mjs';

/** Real extracted task editor. The synthetic transport models returned states;
 * native tests independently prove eligibility, sibling holds and receipts. */
export async function checkTaskProgressWorkspace({
  context,
  offline,
  dir,
  shell,
}) {
  const origin = 'https://local.test';
  const register = origin + '/dashboard/operations/project_tasks';
  const projectId = '77000000-0000-4000-8000-000000000001';
  const organizationId = '77000000-0000-4000-8000-000000000002';
  const ids = [1, 2, 3, 4, 5, 6, 7].map(
    (number) => '76000000-0000-4000-8000-' + String(number).padStart(12, '0'),
  );
  const [
    mainId,
    deniedId,
    changedId,
    finalId,
    unboundId,
    precisionId,
    missingFreshId,
  ] = ids;
  const address = (id) =>
    origin + '/dashboard/operations/command/task_progress?id=' + id;
  const noteAddress = (id) =>
    origin + '/dashboard/operations/command/site_note?id=' + id;
  const record = (id) => register + '/' + id;
  const generation = 'fixture-task-progress-generation';
  const owner = 'fixture-task-progress-owner';
  const options = (module, props) => ({
    module,
    props,
    version: 'c'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: {
      ...shell,
      navigation: [
        {
          label: 'Project Management',
          href: '/dashboard/operations/project_tasks',
          icon: 'projects',
          children: [
            {
              label: 'Task Register',
              href: '/dashboard/operations/project_tasks',
            },
          ],
        },
      ],
      currentHref: module.startsWith('operation-workspaces:')
        ? '/dashboard/operations/command/' + module.split(':')[1]
        : '/dashboard/operations/project_tasks',
    },
  });
  const rows = ids.map((id, index) => ({
    id,
    organization_id: organizationId,
    project_id: projectId,
    version: 7,
    title:
      index === 0 ? 'Fixture task progress' : 'Fixture task ' + (index + 1),
    status: id === finalId ? 'done' : 'in_progress',
    completion_percentage:
      id === finalId ? '100' : id === precisionId ? '25.125000' : '25.00',
  }));
  const entries = {
    [register]: options('project_tasks', {
      entity: 'project_tasks',
      result: { rows, total: rows.length, page: 1 },
    }),
  };
  entries[register + '?project=' + projectId] = options('project_tasks', {
    entity: 'project_tasks',
    project: projectId,
    result: { rows, total: rows.length, page: 1 },
  });
  for (const row of rows) {
    entries[address(row.id)] = options(
      'operation-workspaces:task_progress:' + row.id,
      {
        schemaVersion: 1,
        action: 'task_progress',
        sourceEntity: 'project_tasks',
        sourceId: row.id,
        sourceVersion: row.version,
        sourceStatus: row.status,
        organizationId,
        projectId,
        permissions: {
          view: true,
          submit: row.id !== finalId,
          complete: ![deniedId, finalId].includes(row.id),
        },
        initial: {
          id: row.id,
          version: row.version,
          status: row.status,
          completion_percentage: row.completion_percentage,
          reason: '',
        },
        choices: {},
      },
    );
    entries[address(row.id) + '&project=' + projectId] =
      entries[address(row.id)];
    entries[record(row.id)] = options('project_tasks', {
      entity: 'project_tasks',
      row,
      actions: { siteNote: true, taskProgress: row.id !== finalId },
    });
  }
  // An unbound legacy context must show the typed route and never fall back
  // to cmd_task. Native would reject this malformed descriptor independently.
  entries[address(unboundId)].props.action = 'legacy_task';
  entries[noteAddress(mainId)] = options(
    'operation-workspaces:site_note:' + mainId,
    {
      schemaVersion: 1,
      action: 'site_note',
      sourceEntity: 'project_tasks',
      sourceId: mainId,
      sourceVersion: 7,
      sourceStatus: 'in_progress',
      organizationId,
      projectId,
      permissions: { view: true, submit: true },
      initial: { id: mainId, version: 7, note: '' },
      choices: {},
    },
  );
  entries[noteAddress(mainId) + '&project=' + projectId] =
    entries[noteAddress(mainId)];
  const store = { rows: [], version: 0 };
  const drafts = operationDraftFixture({
    operation: 'task_progress',
    entries,
    address,
    generation,
    store,
  });
  const notes = operationDraftFixture({
    operation: 'site_note',
    entries,
    address: noteAddress,
    generation,
    store,
  });
  const olderWithoutCapability = '  Unsent copy from an older native sender  ';
  drafts.missingFresh.add(missingFreshId);
  drafts.drafts.set(missingFreshId, {
    values: {
      form: {
        status: 'blocked',
        completion_percentage: '42.00',
        reason: olderWithoutCapability,
      },
    },
    version: 7,
    epoch: 1,
    conflict: false,
    status: 'draft',
    message: '',
    archives: [],
  });
  entries[address(missingFreshId)].props.sourceVersion = 8;
  entries[address(missingFreshId)].props.initial.version = 8;
  rows[6].version = 8;
  const commands = [];
  const errors = [];
  const mutations = [];
  const moduleReads = [];
  let holdFresh = false;
  let releaseFresh;
  let documents = 0;
  async function open(url) {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('taskProgressStore', async (request, pageUrl) => {
      assert.equal(request.owner, owner);
      let result = { ok: true };
      if (request.operationDraft) {
        const operation = request.operationDraft.operation;
        assert.ok(['site_note', 'task_progress'].includes(operation));
        result = (operation === 'site_note' ? notes : drafts).handle(
          request,
          pageUrl,
        );
        if (
          holdFresh &&
          operation === 'site_note' &&
          request.operationDraft.action === 'startFresh'
        )
          await new Promise((resolve) => {
            releaseFresh = resolve;
          });
      } else
        for (const field of [
          'rows',
          'part',
          'contactDraft',
          'recovery',
          'quotationDraft',
          'operationCommand',
          'conditionsCommand',
          'quotationCommand',
        ])
          assert.equal(
            field in request,
            false,
            'No unrelated write or automatic delivery',
          );
      return {
        id: request.id,
        rows: structuredClone(store.rows),
        version: store.version,
        generation,
        ...result,
      };
    });
    await page.exposeFunction('taskProgressModules', (request) => {
      moduleReads.push(structuredClone(request));
      const entry = entries[request.url];
      return {
        url: request.url,
        options:
          request.version && entry?.version === request.version
            ? {
                unchanged: true,
                version: entry.version,
                verified: entry.verified,
              }
            : (entry ?? null),
      };
    });
    await page.exposeFunction('taskProgressLegacyCommand', (change) => {
      commands.push(structuredClone(change));
      return { queued: true };
    });
    await page.addInitScript(() => {
      window.businessPhoneEdit = (change) =>
        window.taskProgressLegacyCommand(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .taskProgressStore(JSON.parse(raw), location.href)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window.taskProgressModules(request).then((reply) => {
            this.onmessage?.({ data: JSON.stringify(reply) });
            window.taskProgressLastModuleVersion = reply.options?.version;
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
      errors.push(target.href);
      return route.abort();
    });
    await page.goto(url);
    return page;
  }
  let page = await open(register);
  const active = () =>
    page.locator('[data-operation-command="task_progress"]:visible');
  const form = () => active().locator('[data-task-progress-form]');
  const status = () =>
    form().getByRole('combobox', { name: 'Status', exact: true });
  const progress = () =>
    form().getByRole('spinbutton', { name: 'Progress %', exact: true });
  const reason = () =>
    form().getByRole('textbox', { name: 'Reason', exact: true });
  const save = () => form().getByRole('button', { name: 'Save', exact: true });
  const noteForm = () =>
    page.locator('[data-operation-command="site_note"]:visible form');
  const note = () => noteForm().getByRole('textbox', { name: /^Site note/ });
  const wait = async (
    predicate,
    message = 'Expected task-progress acknowledgement',
  ) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(50);
    }
    assert.ok(await predicate(), message);
  };
  const navigate = async (target) => {
    await page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
      link.remove();
    }, target);
    await page.waitForURL(target);
  };
  const ready = async () => {
    await active()
      .getByRole('heading', { name: 'Update task progress', exact: true })
      .waitFor();
    await wait(async () => !(await progress().isDisabled()));
  };
  const resume = async (version) => {
    await page.evaluate(
      (value) =>
        window.dispatchEvent(
          new CustomEvent('business-workspace-resume', {
            detail: { version: value },
          }),
        ),
      version,
    );
    await page.waitForFunction(
      (value) => window.taskProgressLastModuleVersion === value,
      version,
    );
  };
  await page
    .getByRole('link', { name: 'Fixture task progress', exact: true })
    .click();
  await page.waitForURL(record(mainId));
  await page
    .getByRole('navigation', { name: 'Record actions' })
    .getByRole('link', { name: 'Update task progress', exact: true })
    .click();
  await page.waitForURL(address(mainId) + '&project=' + projectId);
  await ready();
  assert.equal(drafts.writes.length, 0);
  assert.equal(await progress().getAttribute('type'), 'number');
  assert.equal(await progress().getAttribute('min'), '0');
  assert.equal(await progress().getAttribute('max'), '100');
  assert.equal(await progress().getAttribute('step'), '0.000001');
  assert.equal(await reason().getAttribute('maxlength'), '3000');
  await status().selectOption('blocked');
  await progress().fill('');
  const rawReason = '  Retain the original task reason  ';
  await reason().fill(rawReason);
  await wait(
    () =>
      drafts.drafts.get(mainId)?.values?.form.completion_percentage === '' &&
      drafts.drafts.get(mainId)?.values?.form.reason === rawReason,
  );
  await navigate(noteAddress(mainId));
  await wait(async () => !(await note().isDisabled()));
  const noteText = '  Independent note entered before the progress update  ';
  await note().fill(noteText);
  await wait(() => notes.drafts.get(mainId)?.values?.form.note === noteText);
  assert.equal(store.rows.length, 0);
  assert.equal(documents, 1);
  await page.close();

  page = await open(address(mainId));
  await ready();
  assert.equal(await status().inputValue(), 'blocked');
  assert.equal(await progress().inputValue(), '');
  assert.equal(await reason().inputValue(), rawReason);
  await progress().fill('33.20');
  await save().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await progress().inputValue(), '33.20');
  assert.equal(await reason().inputValue(), rawReason);
  assert.equal(await progress().isDisabled(), true);
  assert.equal(store.rows.length, 1);
  const first = structuredClone(store.rows[0]);
  assert.deepEqual(first.input, {
    action: 'task_progress',
    input: {
      id: mainId,
      version: 7,
      status: 'blocked',
      completion_percentage: '33.20',
      reason: rawReason,
    },
  });
  assert.equal(entries[address(mainId)].props.sourceVersion, 7);
  assert.equal(
    entries[address(mainId)].props.initial.completion_percentage,
    '25.00',
  );
  await navigate(noteAddress(mainId));
  await wait(async () => (await note().inputValue()) === noteText);
  await noteForm()
    .getByRole('status')
    .getByText(
      'An earlier task command needs confirmation. These inputs remain saved; review the earlier phone save before submitting.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note().inputValue(), noteText);
  assert.equal(await note().isDisabled(), true);
  assert.equal(
    await noteForm()
      .getByRole('button', { name: 'Add site note', exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(store.rows.length, 1);

  assert.equal(
    await noteForm()
      .getByRole('button', {
        name: 'Archive unsent copy and start fresh',
        exact: true,
      })
      .count(),
    0,
  );

  await navigate(address(deniedId));
  await ready();
  await status().selectOption('done');
  assert.equal(await save().isDisabled(), true);
  await status().selectOption('blocked');
  await progress().fill('100');
  assert.equal(await save().isDisabled(), true);
  await form()
    .getByRole('status')
    .getByText(
      'Complete predecessor tasks before completing this task. Your entered values remain in the form.',
      { exact: true },
    )
    .waitFor();
  await status().selectOption('cancelled');
  await form()
    .getByRole('status')
    .getByText(
      'A cancelled task cannot have 100% progress. Your entered values remain in the form.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await save().isDisabled(), true);
  await status().selectOption('in_progress');
  await progress().fill('99.50');
  assert.equal(await save().isDisabled(), false);
  assert.equal(store.rows.length, 1);
  await wait(
    () =>
      drafts.drafts.get(deniedId)?.values?.form.completion_percentage ===
      '99.50',
  );
  drafts.drafts.get(deniedId).epoch++;
  const unsavedTail =
    '  Keep this failed-write tail in its retained Activity  ';
  await reason().fill(unsavedTail);
  await form()
    .getByRole('status')
    .getByText('Saved task progress changed. Reopen to review both copies.', {
      exact: true,
    })
    .waitFor();
  const denied = entries[address(deniedId)];
  denied.props.sourceVersion = 8;
  denied.props.initial.version = 8;
  denied.version = 'a'.repeat(64);
  rows[1].version = 8;
  await resume(denied.version);
  await wait(() => reason().isDisabled());
  assert.equal(await reason().inputValue(), unsavedTail);
  assert.notEqual(drafts.drafts.get(deniedId).values.form.reason, unsavedTail);
  const deniedReads = drafts.reads.filter(
    (read) => read.id === deniedId,
  ).length;
  assert.equal(
    await active()
      .getByRole('button', { name: 'Review current version', exact: true })
      .count(),
    0,
  );
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Archive unsent copy and start fresh',
        exact: true,
      })
      .count(),
    0,
  );

  await navigate(address(changedId));
  await ready();
  await progress().fill('100');
  await wait(
    () =>
      drafts.drafts.get(changedId)?.values?.form.completion_percentage ===
      '100',
  );
  const changed = entries[address(changedId)];
  changed.props.permissions.complete = false;
  changed.version = 'e'.repeat(64);
  await resume(changed.version);
  await wait(() => progress().isDisabled());
  assert.equal(await progress().inputValue(), '100');
  assert.equal(await save().isDisabled(), true);
  assert.equal(changed.props.sourceVersion, 7);
  assert.equal(store.rows.length, 1);
  const retainedReads = drafts.reads.filter(
    (read) => read.id === changedId,
  ).length;
  changed.props.sourceVersion = 8;
  changed.props.initial.version = 8;
  changed.props.initial.completion_percentage = '30';
  changed.version = 'b'.repeat(64);
  rows[2].version = 8;
  await resume(changed.version);
  await wait(() => progress().isDisabled());
  assert.equal(await progress().inputValue(), '100');
  assert.equal(
    drafts.reads.filter((read) => read.id === changedId).length,
    retainedReads,
  );
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Archive unsent copy and start fresh',
        exact: true,
      })
      .count(),
    0,
  );
  await navigate(address(deniedId));
  assert.equal(await reason().inputValue(), unsavedTail);
  await navigate(address(changedId));
  assert.equal(await progress().inputValue(), '100');
  assert.equal(
    drafts.reads.filter((read) => read.id === changedId).length,
    retainedReads,
  );
  const changedAlias = address(changedId) + '&project=' + projectId;
  await navigate(changedAlias);
  await wait(async () => (await progress().inputValue()) === '100');
  assert.equal(await progress().isDisabled(), true);
  await progress().evaluate((input) => {
    window.taskProgressRetainedAliasInput = input;
  });
  await navigate(address(changedId));
  const reviewDraftReads = drafts.reads.filter(
    (read) => read.id === changedId,
  ).length;
  assert.equal(reviewDraftReads, retainedReads + 1);
  await progress().evaluate((input) => {
    window.taskProgressOriginalReviewInput = input;
  });
  const reviewHistory = await page.evaluate(() => history.length);
  const reviewReads = moduleReads.length;
  // A native descriptor may change while the explicit review read is pending.
  // Refresh only this form's props, retain its binding, and require another
  // deliberate review before remounting. Keep the same-module alias too.
  changed.props.sourceVersion = 9;
  changed.props.initial.version = 9;
  changed.props.initial.completion_percentage = '35';
  changed.version = 'd'.repeat(64);
  rows[2].version = 9;
  await active()
    .getByRole('button', { name: 'Review current version', exact: true })
    .click();
  await active()
    .locator('[data-operation-draft-review]')
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    drafts.reads.filter((read) => read.id === changedId).length,
    reviewDraftReads,
  );
  assert.equal(
    await progress().evaluate(
      (input) => input === window.taskProgressOriginalReviewInput,
    ),
    true,
  );
  assert.equal(
    await page.evaluate(
      () => window.taskProgressRetainedAliasInput.isConnected,
    ),
    true,
  );
  assert.equal(await progress().inputValue(), '100');
  assert.equal(await progress().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Archive unsent copy and start fresh',
        exact: true,
      })
      .count(),
    0,
  );
  assert.equal(moduleReads.length, reviewReads + 1);
  assert.equal(await page.evaluate(() => history.length), reviewHistory);
  assert.equal(documents, 2);
  await active()
    .getByRole('button', { name: 'Review current version', exact: true })
    .click();
  await active()
    .getByRole('button', {
      name: 'Archive unsent copy and start fresh',
      exact: true,
    })
    .waitFor();
  assert.equal(
    drafts.reads.filter((read) => read.id === changedId).length,
    reviewDraftReads + 1,
  );
  assert.equal(moduleReads.length, reviewReads + 2);
  assert.equal(
    await progress().evaluate(
      (input) => input === window.taskProgressOriginalReviewInput,
    ),
    false,
  );
  assert.equal(
    await page.evaluate(
      () => window.taskProgressRetainedAliasInput.isConnected,
    ),
    true,
  );
  assert.equal(await progress().inputValue(), '100');
  assert.equal(await progress().isDisabled(), true);
  assert.equal(drafts.freshStarts.length, 0);
  assert.equal(await page.evaluate(() => history.length), reviewHistory);
  assert.equal(documents, 2);
  await navigate(changedAlias);
  assert.equal(
    await progress().evaluate(
      (input) => input === window.taskProgressRetainedAliasInput,
    ),
    true,
  );
  assert.equal(await progress().inputValue(), '100');
  assert.equal(
    drafts.reads.filter((read) => read.id === changedId).length,
    reviewDraftReads + 1,
  );
  // Only the clean active operation remounted. The failed-write tail in a
  // different cached Activity must remain visible with its original token.
  await navigate(address(deniedId));
  assert.equal(await reason().inputValue(), unsavedTail);
  assert.equal(await reason().isDisabled(), true);
  assert.equal(
    drafts.reads.filter((read) => read.id === deniedId).length,
    deniedReads,
  );
  assert.equal(
    await active()
      .getByRole('button', { name: 'Review current version', exact: true })
      .count(),
    0,
  );
  await navigate(address(missingFreshId));
  await wait(
    async () => (await reason().inputValue()) === olderWithoutCapability,
  );
  assert.equal(await reason().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Archive unsent copy and start fresh',
        exact: true,
      })
      .count(),
    0,
  );
  assert.equal(
    await active()
      .getByRole('button', { name: 'Review current version', exact: true })
      .count(),
    0,
  );
  assert.equal(drafts.freshStarts.length, 0);

  await navigate(record(finalId));
  await page
    .getByRole('heading', { name: 'Fixture task 4', exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole('navigation', { name: 'Record actions' })
      .getByRole('link', { name: 'Update task progress', exact: true })
      .count(),
    0,
  );
  await navigate(address(finalId));
  await active()
    .getByRole('heading', { name: 'Update task progress', exact: true })
    .waitFor();
  assert.equal(await save().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', { name: 'Start from current task', exact: true })
      .count(),
    0,
  );
  await navigate(address(unboundId));
  await form()
    .getByRole('status')
    .getByText(
      'Open the saved task progress form to edit this task on your phone.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await save().isDisabled(), true);
  assert.equal(
    await form()
      .getByRole('link', { name: 'Open task progress', exact: true })
      .getAttribute('href'),
    new URL(address(unboundId)).pathname + new URL(address(unboundId)).search,
  );
  assert.equal(drafts.reads.filter((read) => read.id === unboundId).length, 0);
  await navigate(address(precisionId));
  await ready();
  assert.equal(await progress().inputValue(), '25.125000');
  assert.equal(
    await progress().evaluate((input) => input.validity.stepMismatch),
    false,
  );
  await reason().fill('Keep the unchanged six-decimal progress');
  await save().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(store.rows.length, 2);
  const precise = structuredClone(store.rows[1]);
  assert.deepEqual(precise.input, {
    action: 'task_progress',
    input: {
      id: precisionId,
      version: 7,
      status: 'in_progress',
      completion_percentage: '25.125000',
      reason: 'Keep the unchanged six-decimal progress',
    },
  });
  assert.equal(await progress().inputValue(), '25.125000');
  assert.deepEqual(commands, []);
  assert.equal(documents, 2);
  await page.close();

  drafts.confirm(first.key, {
    id: mainId,
    entity: 'project_tasks',
    version: 8,
  });
  const fresh = entries[address(mainId)];
  fresh.version = 'f'.repeat(64);
  fresh.props.sourceVersion = 8;
  fresh.props.sourceStatus = 'blocked';
  fresh.props.initial = {
    id: mainId,
    version: 8,
    status: 'blocked',
    completion_percentage: '33.2',
    reason: '',
  };
  const freshNote = entries[noteAddress(mainId)];
  freshNote.version = 'f'.repeat(64);
  freshNote.props.sourceVersion = 8;
  freshNote.props.sourceStatus = 'blocked';
  freshNote.props.initial.version = 8;
  page = await open(noteAddress(mainId));
  await noteForm()
    .getByRole('status')
    .getByText(
      'This saved update uses an earlier task version. Review it before continuing.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note().inputValue(), noteText);
  assert.equal(await note().isDisabled(), true);
  assert.equal(
    await noteForm()
      .getByRole('button', { name: 'Start a new site note', exact: true })
      .count(),
    0,
  );
  assert.equal(notes.drafts.get(mainId).version, 7);
  assert.equal(store.rows.length, 2);
  holdFresh = true;
  await noteForm()
    .getByRole('button', {
      name: 'Archive unsent copy and start fresh',
      exact: true,
    })
    .click();
  await wait(() => typeof releaseFresh === 'function');
  // Native has retained the old copy, but the mounted text must not reset
  // before its own archive/current-seed acknowledgement arrives.
  assert.equal(await note().inputValue(), noteText);
  assert.equal(await note().isDisabled(), true);
  assert.equal(notes.freshStarts.length, 1);
  assert.deepEqual(notes.freshStarts[0].values, { form: { note: '' } });
  assert.equal(store.rows.length, 2);
  releaseFresh();
  holdFresh = false;
  await wait(async () => !(await note().isDisabled()));
  assert.equal(await note().inputValue(), '');
  assert.equal(notes.drafts.get(mainId).version, 8);
  assert.equal(Object.hasOwn(notes.drafts.get(mainId), 'submission'), false);
  await noteForm().getByText('Earlier saved copies', { exact: true }).click();
  await noteForm()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const unsentCopy = noteForm().getByRole('article', {
    name: 'Saved site note version 7',
    exact: true,
  });
  await unsentCopy.getByText('Unsent saved copy', { exact: true }).waitFor();
  assert.equal(await unsentCopy.locator('dd').textContent(), noteText);
  assert.equal(await unsentCopy.locator('input, select, textarea').count(), 0);
  assert.equal(
    await unsentCopy.getByText('Acknowledged copy', { exact: true }).count(),
    0,
  );
  assert.equal(store.rows.length, 2);
  await navigate(address(mainId));
  await active()
    .getByRole('button', { name: 'Start from current task', exact: true })
    .waitFor();
  assert.equal(await progress().inputValue(), '33.20');
  assert.equal(await reason().inputValue(), rawReason);
  await active()
    .getByRole('button', { name: 'Start from current task', exact: true })
    .click();
  await ready();
  assert.equal(await status().inputValue(), 'blocked');
  assert.equal(await progress().inputValue(), '33.2');
  assert.equal(await reason().inputValue(), '');
  await active().getByText('Earlier saved copies', { exact: true }).click();
  await active()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const copy = active().getByRole('article', {
    name: 'Saved task progress version 7',
    exact: true,
  });
  await copy.getByText('33.20', { exact: true }).waitFor();
  await copy.getByText('Acknowledged copy', { exact: true }).waitFor();
  assert.equal(await copy.locator('dd').last().textContent(), rawReason);
  assert.equal(await copy.locator('input, select, textarea').count(), 0);
  // Canonical blocked+100 becomes done before the reason check. Keep the
  // original status/percentage/empty reason in the submitted immutable input.
  await progress().fill('100.00');
  assert.equal(await save().isDisabled(), false);
  await save().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(store.rows.length, 3);
  assert.deepEqual(store.rows[2].input, {
    action: 'task_progress',
    input: {
      id: mainId,
      version: 8,
      status: 'blocked',
      completion_percentage: '100.00',
      reason: '',
    },
  });
  assert.notEqual(store.rows[2].key, first.key);
  assert.deepEqual(store.rows[0].input, first.input);
  assert.deepEqual(store.rows[1], precise);
  assert.equal(await status().inputValue(), 'blocked');
  assert.equal(await progress().inputValue(), '100.00');
  assert.equal(await reason().inputValue(), '');
  assert.equal(await progress().isDisabled(), true);
  assert.equal(notes.drafts.get(mainId).values.form.note, '');
  assert.deepEqual(notes.drafts.get(mainId).archives[0], {
    id: notes.drafts.get(mainId).archives[0].id,
    version: 7,
    status: 'draft',
    values: { form: { note: noteText } },
  });
  assert.equal(notes.freshStarts.length, 1);
  assert.equal(drafts.freshStarts.length, 0);
  assert.equal(fresh.props.sourceVersion, 8);
  assert.equal(fresh.props.sourceStatus, 'blocked');
  assert.equal(documents, 3);
  assert.deepEqual(commands, []);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'shared compact task progress, exact receipt/restart, explicit active-form review preserving another Activity tail, unsent note archive/current seed/history, missing-capability and sibling holds in three documents',
  );
}
