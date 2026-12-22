import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { operationDraftFixture } from './operation-draft-fixture.mjs';

/** Real shared task/note UI with a synthetic scoped transport. Native tests
 * independently verify grants, disk transactions and exact receipt admission. */
export async function checkSiteNoteWorkspace({ context, offline, dir, shell }) {
  const origin = 'https://local.test';
  const register = origin + '/dashboard/operations/project_tasks';
  const projectId = '74000000-0000-4000-8000-000000000001';
  const organizationId = '74000000-0000-4000-8000-000000000002';
  const mainId = '75000000-0000-4000-8000-000000000001';
  const reviewId = '75000000-0000-4000-8000-000000000002';
  const scopedRegister = register + '?project=' + projectId;
  const address = (id) =>
    origin + '/dashboard/operations/command/site_note?id=' + id;
  const record = (id) => register + '/' + id;
  const generation = 'fixture-site-note-generation';
  const owner = 'fixture-site-note-owner';
  // This real navigation shape has no project.view/execution.view entry.
  const navigation = [
    {
      label: 'Project Management',
      href: '/dashboard/operations/project_tasks',
      icon: 'projects',
      children: [
        { label: 'Task Register', href: '/dashboard/operations/project_tasks' },
      ],
    },
  ];
  const options = (module, props) => ({
    module,
    props,
    version: 'c'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: {
      ...shell,
      navigation,
      currentHref: module.startsWith('operation-workspaces:')
        ? '/dashboard/operations/command/site_note'
        : '/dashboard/operations/project_tasks',
    },
  });
  const rows = [
    { id: mainId, title: 'Fixture completed task', status: 'done' },
    { id: reviewId, title: 'Fixture cancelled task', status: 'cancelled' },
  ].map((row) => ({
    ...row,
    organization_id: organizationId,
    project_id: projectId,
    version: 7,
    description: 'The independently verified parent plan is open.',
  }));
  const entries = {
    [register]: options('project_tasks', {
      entity: 'project_tasks',
      result: { rows, total: rows.length, page: 1 },
    }),
    [scopedRegister]: options('project_tasks', {
      entity: 'project_tasks',
      project: projectId,
      result: { rows, total: rows.length, page: 1 },
    }),
  };
  for (const row of rows) {
    entries[address(row.id)] = options(
      'operation-workspaces:site_note:' + row.id,
      {
        schemaVersion: 1,
        action: 'site_note',
        sourceEntity: 'project_tasks',
        sourceId: row.id,
        sourceVersion: row.version,
        sourceStatus: row.status,
        organizationId,
        projectId,
        permissions: { view: true, submit: true },
        initial: { id: row.id, version: row.version, note: '' },
        choices: {},
      },
    );
    entries[address(row.id) + '&project=' + projectId] =
      entries[address(row.id)];
    entries[record(row.id)] = options('project_tasks', {
      entity: 'project_tasks',
      row,
      actions: { siteNote: true },
    });
  }
  const store = { rows: [], version: 0 };
  const drafts = operationDraftFixture({
    operation: 'site_note',
    entries,
    address,
    generation,
    store,
  });
  const commands = [];
  const errors = [];
  const mutations = [];
  let documents = 0;
  let delayNextRead = false;
  let releaseRead = null;
  async function open(url) {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('siteNoteStore', async (request, pageUrl) => {
      assert.equal(request.owner, owner);
      if (delayNextRead && !request.operationDraft) {
        delayNextRead = false;
        await new Promise((resolve) => {
          releaseRead = resolve;
        });
      }
      const result = request.operationDraft
        ? drafts.handle(request, pageUrl)
        : { ok: true };
      if (!request.operationDraft)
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
            'No automatic command delivery or unrelated write',
          );
      return {
        id: request.id,
        rows: structuredClone(store.rows),
        version: store.version,
        generation,
        ...result,
      };
    });
    await page.exposeFunction('siteNoteModules', (request) => {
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
    await page.exposeFunction('siteNoteLegacyCommand', (change) => {
      commands.push(structuredClone(change));
      return { queued: true };
    });
    await page.addInitScript(() => {
      window.businessPhoneEdit = (change) =>
        window.siteNoteLegacyCommand(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .siteNoteStore(JSON.parse(raw), location.href)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window
            .siteNoteModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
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
    page.locator('[data-operation-command="site_note"]:visible');
  const form = () => active().locator('form');
  const note = () => form().getByRole('textbox', { name: /^Site note/ });
  const submit = () =>
    form().getByRole('button', { name: 'Add site note', exact: true });
  const wait = async (
    predicate,
    message = 'Expected site-note acknowledgement',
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
      .getByRole('heading', { name: 'Add site note', exact: true })
      .waitFor();
    await wait(async () => !(await note().isDisabled()));
  };
  await page
    .getByRole('link', { name: 'Fixture completed task', exact: true })
    .click();
  await page.waitForURL(record(mainId));
  await page
    .getByRole('navigation', { name: 'Record actions' })
    .getByRole('link', { name: 'Add site note', exact: true })
    .click();
  await page.waitForURL(address(mainId) + '&project=' + projectId);
  await ready();
  assert.equal(documents, 1);
  assert.equal(drafts.writes.length, 0);
  assert.equal(await note().getAttribute('maxlength'), '10000');
  const parent = active()
    .locator('.bos-header-actions')
    .getByRole('link', { name: 'Project tasks', exact: true });
  assert.equal(
    await parent.getAttribute('href'),
    new URL(scopedRegister).pathname + new URL(scopedRegister).search,
  );
  assert.equal(
    await active()
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Project tasks', exact: true })
      .getAttribute('href'),
    new URL(scopedRegister).pathname + new URL(scopedRegister).search,
  );
  await note().fill('  Unfinished task note  ');
  await wait(
    () =>
      drafts.drafts.get(mainId)?.values?.form.note ===
      '  Unfinished task note  ',
  );
  const savedNote = '  Final task note before immediate navigation  ';
  delayNextRead = true;
  await note().fill(savedNote);
  await parent.click();
  await page.waitForURL(scopedRegister);
  await wait(() => releaseRead !== null);
  releaseRead();
  releaseRead = null;
  await wait(() => drafts.drafts.get(mainId)?.values?.form.note === savedNote);
  assert.ok(
    drafts.traffic.some(
      (request) =>
        request.action === 'save' &&
        request.id === mainId &&
        request.url === scopedRegister,
    ),
  );
  assert.equal(store.rows.length, 0);
  await page.close();

  page = await open(address(mainId));
  await ready();
  assert.equal(await note().inputValue(), savedNote);
  await submit().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await note().inputValue(), savedNote);
  assert.equal(await note().isDisabled(), true);
  assert.equal(store.rows.length, 1);
  const first = structuredClone(store.rows[0]);
  assert.equal(first.kind, 'operation');
  assert.equal(first.state, 'pending');
  assert.deepEqual(first.input, {
    action: 'site_note',
    input: { id: mainId, version: 7, note: savedNote },
  });
  assert.equal(entries[address(mainId)].props.sourceVersion, 7);
  assert.equal(entries[address(mainId)].props.sourceStatus, 'done');
  await navigate(record(mainId));
  await page
    .getByRole('heading', { name: 'Fixture completed task', exact: true })
    .waitFor();
  await page
    .locator('.bos-header:visible')
    .getByText('Done', { exact: true })
    .waitFor();
  await page
    .getByRole('navigation', { name: 'Record actions' })
    .getByRole('link', { name: 'Add site note', exact: true })
    .click();
  await page.waitForURL(address(mainId) + '&project=' + projectId);
  await wait(async () => (await note().inputValue()) === savedNote);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(store.rows[0], first);

  await navigate(address(reviewId));
  await ready();
  const heldNote = 'Cancelled task still accepts this retained note';
  await note().fill(heldNote);
  await submit().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(store.rows.length, 2);
  const second = structuredClone(store.rows[1]);
  assert.deepEqual(second.input, {
    action: 'site_note',
    input: { id: reviewId, version: 7, note: heldNote },
  });
  assert.equal(entries[address(reviewId)].props.sourceStatus, 'cancelled');
  assert.equal(documents, 2);
  assert.deepEqual(commands, []);
  await page.close();

  drafts.unconfirmed(second.key, {
    id: reviewId,
    entity: 'project_tasks',
    version: 9,
  });
  const held = structuredClone(store.rows[1]);
  drafts.confirm(first.key, {
    id: mainId,
    entity: 'project_tasks',
    version: 8,
  });
  const fresh = entries[address(mainId)];
  fresh.version = 'd'.repeat(64);
  fresh.props.sourceVersion = 8;
  fresh.props.initial = { id: mainId, version: 8, note: '' };
  rows[0].version = 8;
  page = await open(address(reviewId));
  await form()
    .getByRole('status')
    .getByText(
      'The site note receipt was not confirmed. Review the saved copy before trying again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await note().inputValue(), heldNote);
  assert.equal(await submit().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', { name: 'Start a new site note', exact: true })
      .count(),
    0,
  );
  assert.deepEqual(store.rows[1], held);
  assert.equal(drafts.submissions.length, 2);

  await navigate(address(mainId));
  await active()
    .getByRole('button', { name: 'Start a new site note', exact: true })
    .waitFor();
  assert.equal(await note().inputValue(), savedNote);
  assert.equal(await submit().isDisabled(), true);
  await active()
    .getByRole('button', { name: 'Start a new site note', exact: true })
    .click();
  await ready();
  assert.equal(await note().inputValue(), '');
  assert.equal(drafts.restarts.length, 1);
  assert.deepEqual(drafts.restarts[0].values, { form: { note: '' } });
  await active().getByText('Earlier saved copies', { exact: true }).click();
  await active()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const copy = active().getByRole('article', {
    name: 'Saved site note version 7',
    exact: true,
  });
  await copy.waitFor();
  assert.equal(await copy.locator('dd').textContent(), savedNote);
  assert.equal(await copy.locator('input, select, textarea').count(), 0);
  await note().fill('Explicit second note for the completed task');
  await submit().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(store.rows.length, 3);
  assert.equal(store.rows[2].input.input.version, 8);
  assert.equal(
    store.rows[2].input.input.note,
    'Explicit second note for the completed task',
  );
  assert.notEqual(store.rows[2].key, first.key);
  assert.deepEqual(store.rows[0].input, first.input);
  assert.deepEqual(store.rows[1], held);
  assert.equal(
    await note().inputValue(),
    'Explicit second note for the completed task',
  );
  assert.equal(await note().isDisabled(), true);
  assert.equal(entries[address(mainId)].props.sourceVersion, 8);
  assert.equal(entries[address(mainId)].props.sourceStatus, 'done');
  assert.equal(documents, 3);
  assert.deepEqual(commands, []);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'shared task register → site note with task-only navigation, late raw save/restart, exact whitespace and immutable queue, unknown receipt hold and explicit archived repeat note in three documents',
  );
}
