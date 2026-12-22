import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { milestoneDraftFixture } from './milestone-draft-fixture.mjs';

/** Exercise the actual shared form. The node-owned synthetic store survives
 * fresh documents; Kotlin tests independently verify the native boundary. */
export async function checkMilestoneWorkspace({
  context,
  offline,
  dir,
  shell,
}) {
  const origin = 'https://local.test';
  const register = origin + '/dashboard/operations/project_milestones';
  const projectId = '72000000-0000-4000-8000-000000000001';
  const organizationId = '72000000-0000-4000-8000-000000000002';
  const ids = [1, 2, 3, 4, 5, 6].map(
    (n) => '73000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  );
  const [mainId, staleId, permissionId, legacyId, uncertainId, unsupportedId] =
    ids;
  const address = (id) =>
    origin + '/dashboard/operations/command/milestone_progress?id=' + id;
  const record = (id) => register + '/' + id;
  const generation = 'fixture-milestone-generation';
  const owner = 'fixture-milestone-owner';
  const options = (module, props) => ({
    module,
    props,
    version: '8'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: { ...shell, currentHref: '/dashboard/operations' },
  });
  const rows = ids.map((id, index) => ({
    id,
    organization_id: organizationId,
    project_id: projectId,
    version: 7,
    name:
      index === 0
        ? 'Fixture structural milestone'
        : 'Fixture milestone ' + (index + 1),
    status: 'in_progress',
    completion_percentage: '20.000000',
    reason: '',
  }));
  const entries = {
    [register]: options('project_milestones', {
      entity: 'project_milestones',
      result: { rows, total: rows.length, page: 1 },
    }),
  };
  for (const row of rows) {
    const data = {
      schemaVersion: 1,
      action: 'milestone_progress',
      sourceEntity: 'project_milestones',
      sourceId: row.id,
      sourceVersion: row.version,
      sourceStatus: row.status,
      organizationId,
      projectId,
      permissions: { view: true, submit: true },
      initial: {
        id: row.id,
        version: row.version,
        status: row.status,
        completion_percentage: row.completion_percentage,
        reason: row.reason,
      },
      choices: {},
    };
    entries[address(row.id)] = options(
      'operation-workspaces:milestone_progress:' + row.id,
      data,
    );
    entries[address(row.id) + '&project=' + projectId] =
      entries[address(row.id)];
    entries[record(row.id)] = options('project_milestones', {
      entity: 'project_milestones',
      row,
      milestoneProgress: true,
    });
  }
  const store = { rows: [], version: 0 };
  const drafts = milestoneDraftFixture({ entries, address, generation, store });
  drafts.legacy.add(legacyId);
  // A done source may coexist with an older global cmd_op save. Native's
  // explicit admission flag must keep even that confirmed source held.
  drafts.drafts.set(legacyId, {
    values: {
      form: {
        status: 'in_progress',
        completion_percentage: '20.000000',
        reason: 'Earlier confirmed milestone copy',
      },
    },
    version: 6,
    acknowledgedVersion: 7,
    epoch: 1,
    conflict: false,
    status: 'done',
    message: '',
    archives: [],
  });
  drafts.unsupported.add(unsupportedId);
  drafts.uncertain.add(uncertainId);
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
    await page.exposeFunction('milestoneStore', async (request, pageUrl) => {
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
            'No unrelated write or automatic command delivery',
          );
      return {
        id: request.id,
        rows: structuredClone(store.rows),
        version: store.version,
        generation,
        ...result,
      };
    });
    await page.exposeFunction('milestoneModules', (request) => {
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
    await page.exposeFunction('milestoneLegacyCommand', (change) => {
      commands.push(structuredClone(change));
      return { queued: true };
    });
    await page.addInitScript(() => {
      window.businessPhoneEdit = (change) =>
        window.milestoneLegacyCommand(change);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .milestoneStore(JSON.parse(raw), location.href)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window
            .milestoneModules(request)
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
    page.locator('[data-operation-command="milestone_progress"]:visible');
  const form = () => active().locator('form');
  const status = () => form().getByRole('combobox', { name: /^Status/ });
  const progress = () => form().getByRole('textbox', { name: /^Progress %/ });
  const reason = () =>
    form().getByRole('textbox', { name: 'Block reason', exact: true });
  const submit = () =>
    form().getByRole('button', { name: 'Update milestone', exact: true });
  const wait = async (
    predicate,
    message = 'Expected milestone acknowledgement',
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
      .getByRole('heading', { name: 'Update milestone', exact: true })
      .waitFor();
    await wait(async () => !(await progress().isDisabled()));
  };
  await page
    .getByRole('link', { name: 'Fixture structural milestone', exact: true })
    .click();
  await page.waitForURL(record(mainId));
  await page
    .getByRole('navigation', { name: 'Record actions' })
    .getByRole('link', { name: 'Update milestone', exact: true })
    .click();
  await page.waitForURL(address(mainId) + '&project=' + projectId);
  await ready();
  assert.equal(documents, 1);
  assert.equal(
    drafts.writes.length,
    0,
    'Opening and navigating an untouched form must not create a draft',
  );
  await status().selectOption('blocked');
  await progress().fill('33.');
  await reason().fill('Awaiting the engineer; Unfinished milestone note');
  await wait(
    () =>
      drafts.drafts.get(mainId)?.values?.form.completion_percentage === '33.' &&
      drafts.drafts
        .get(mainId)
        ?.values?.form.reason.includes('Unfinished milestone note'),
  );
  // Delay one generation read to exercise a cleanup write that reaches native
  // after history changes. Navigation itself must remain responsive.
  delayNextRead = true;
  await reason().fill('Last milestone text before immediate navigation');
  await navigate(register);
  await wait(() => releaseRead !== null);
  releaseRead();
  releaseRead = null;
  await wait(
    () =>
      drafts.drafts.get(mainId)?.values?.form.reason ===
      'Last milestone text before immediate navigation',
  );
  assert.ok(
    drafts.traffic.some(
      (request) =>
        request.action === 'save' &&
        request.id === mainId &&
        request.url === register,
    ),
  );
  assert.equal(store.rows.length, 0);
  assert.deepEqual(commands, []);
  await page.close();

  page = await open(address(mainId));
  await ready();
  assert.equal(await status().inputValue(), 'blocked');
  assert.equal(await progress().inputValue(), '33.');
  assert.equal(
    await reason().inputValue(),
    'Last milestone text before immediate navigation',
  );
  await progress().fill('33.250000');
  await submit().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await progress().inputValue(), '33.250000');
  assert.equal(await progress().isDisabled(), true);
  assert.equal(await reason().isDisabled(), true);
  assert.equal(store.rows.length, 1);
  const first = structuredClone(store.rows[0]);
  assert.equal(first.kind, 'operation');
  assert.equal(first.state, 'pending');
  assert.deepEqual(first.input, {
    action: 'milestone_progress',
    input: {
      id: mainId,
      version: 7,
      status: 'blocked',
      completion_percentage: '33.250000',
      reason: 'Last milestone text before immediate navigation',
    },
  });
  assert.equal(entries[address(mainId)].props.sourceVersion, 7);
  await navigate(record(mainId));
  await page
    .getByRole('heading', { name: 'Fixture structural milestone', exact: true })
    .waitFor();
  await page
    .locator('.bos-facts:visible')
    .getByText('20.000000', { exact: true })
    .waitFor();
  await page
    .getByRole('navigation', { name: 'Record actions' })
    .getByRole('link', { name: 'Update milestone', exact: true })
    .click();
  await page.waitForURL(address(mainId) + '&project=' + projectId);
  await wait(async () => (await progress().inputValue()) === '33.250000');
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(store.rows[0], first);

  await navigate(address(staleId));
  await ready();
  await reason().fill('Saved draft before another reader');
  await form()
    .getByRole('status')
    .getByText('Unfinished changes saved on this phone.', { exact: true })
    .waitFor();
  const stale = drafts.drafts.get(staleId);
  stale.values = {
    form: {
      status: 'in_progress',
      completion_percentage: '45.',
      reason: 'Recovered copy from another reader',
    },
  };
  stale.epoch++;
  await reason().fill('Unacknowledged text in the mounted form');
  await form()
    .getByRole('status')
    .getByText('Saved milestone changed. Reopen to review both copies.', {
      exact: true,
    })
    .waitFor();
  const staleReads = drafts.reads.filter((read) => read.id === staleId).length;
  await navigate(register);
  await page.goBack();
  await page.waitForURL(address(staleId));
  assert.equal(
    await reason().inputValue(),
    'Unacknowledged text in the mounted form',
  );
  assert.equal(await reason().isDisabled(), true);
  assert.equal(
    drafts.reads.filter((read) => read.id === staleId).length,
    staleReads,
  );
  assert.equal(stale.values.form.reason, 'Recovered copy from another reader');

  await navigate(address(permissionId));
  await ready();
  await reason().fill('Preserve these values after access changes');
  await wait(
    () =>
      drafts.drafts.get(permissionId)?.values?.form.reason ===
      'Preserve these values after access changes',
  );
  const permission = entries[address(permissionId)];
  permission.props.permissions.submit = false;
  permission.version = '9'.repeat(64);
  await page.evaluate(
    (version) =>
      window.dispatchEvent(
        new CustomEvent('business-workspace-resume', { detail: { version } }),
      ),
    permission.version,
  );
  await wait(() => submit().isDisabled());
  assert.equal(
    await reason().inputValue(),
    'Preserve these values after access changes',
  );
  assert.equal(store.rows.length, 1);

  await navigate(address(legacyId));
  await active()
    .getByRole('heading', { name: 'Update milestone', exact: true })
    .waitFor();
  await form()
    .getByRole('status')
    .getByText(
      'An earlier milestone command needs confirmation. These inputs remain saved; review the earlier phone save before submitting.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await submit().isDisabled(), true);
  assert.equal(await reason().inputValue(), 'Earlier confirmed milestone copy');
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Start from current milestone',
        exact: true,
      })
      .count(),
    0,
  );
  assert.equal(store.rows.length, 1);
  await navigate(address(unsupportedId));
  await active()
    .getByRole('heading', { name: 'Update milestone', exact: true })
    .waitFor();
  await form()
    .getByRole('status')
    .filter({ hasText: /Update the Android app/ })
    .waitFor();
  assert.equal(await submit().isDisabled(), true);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(commands, []);

  await navigate(address(uncertainId));
  await ready();
  await progress().fill('29.5');
  await reason().fill('Keep the unconfirmed submission');
  await submit().click();
  await form()
    .getByRole('status')
    .getByText(
      'Milestone save was not confirmed. Review its saved copy before trying again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await submit().isDisabled(), true);
  assert.equal(await reason().inputValue(), 'Keep the unconfirmed submission');
  assert.equal(store.rows.length, 2);
  const uncertain = structuredClone(store.rows[1]);
  assert.equal(uncertain.state, 'review');
  const controlIds = await page
    .locator(
      '[data-operation-command] input[id], [data-operation-command] select[id], [data-operation-command] textarea[id]',
    )
    .evaluateAll((nodes) => nodes.map((node) => node.id));
  assert.ok(
    controlIds.length > 3,
    'The check includes multiple retained forms',
  );
  assert.equal(
    new Set(controlIds).size,
    controlIds.length,
    'Cached forms must not share form-control IDs',
  );
  assert.equal(documents, 2);
  assert.deepEqual(commands, []);
  await page.close();

  drafts.confirm(first.key, {
    id: mainId,
    entity: 'project_milestones',
    version: 8,
  });
  const fresh = entries[address(mainId)];
  fresh.version = 'a'.repeat(64);
  fresh.props.sourceVersion = 8;
  fresh.props.sourceStatus = 'blocked';
  // The canonical RPC trims the percentage and records the reason as an
  // event. The fresh form starts with that saved value and an empty reason.
  fresh.props.initial = {
    id: mainId,
    version: 8,
    status: 'blocked',
    completion_percentage: '33.25',
    reason: '',
  };
  const changed = entries[address(staleId)];
  changed.version = 'b'.repeat(64);
  changed.props.sourceVersion = 8;
  changed.props.initial.version = 8;
  page = await open(address(mainId));
  await active()
    .getByRole('button', { name: 'Start from current milestone', exact: true })
    .waitFor();
  assert.equal(
    await reason().inputValue(),
    'Last milestone text before immediate navigation',
  );
  assert.equal(await submit().isDisabled(), true);
  await navigate(address(uncertainId));
  await wait(
    async () =>
      (await reason().inputValue()) === 'Keep the unconfirmed submission',
  );
  assert.equal(await submit().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Start from current milestone',
        exact: true,
      })
      .count(),
    0,
  );
  assert.deepEqual(store.rows[1], uncertain);
  await navigate(address(staleId));
  await wait(
    async () =>
      (await reason().inputValue()) === 'Recovered copy from another reader',
  );
  assert.equal(await progress().inputValue(), '45.');
  assert.equal(await submit().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Start from current milestone',
        exact: true,
      })
      .count(),
    0,
  );
  await page.goBack();
  await page.goBack();
  await page.waitForURL(address(mainId));
  await active()
    .getByRole('button', { name: 'Start from current milestone', exact: true })
    .click();
  await ready();
  assert.equal(await status().inputValue(), 'blocked');
  assert.equal(await progress().inputValue(), '33.25');
  assert.equal(await reason().inputValue(), '');
  assert.equal(drafts.restarts.length, 1);
  await active().getByText('Earlier saved copies', { exact: true }).click();
  await active()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const copy = active().getByRole('article', {
    name: 'Saved milestone version 7',
    exact: true,
  });
  await copy.getByText('33.250000', { exact: true }).waitFor();
  await copy
    .getByText('Last milestone text before immediate navigation', {
      exact: true,
    })
    .waitFor();
  assert.equal(await copy.locator('input, select, textarea').count(), 0);
  await progress().fill('55.000000');
  await reason().fill('Explicit next milestone update');
  await submit().click();
  await form()
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(store.rows.length, 3);
  assert.equal(store.rows[2].input.input.version, 8);
  assert.equal(store.rows[2].input.input.completion_percentage, '55.000000');
  assert.notEqual(store.rows[2].key, first.key);
  assert.deepEqual(store.rows[0].input, first.input);
  assert.deepEqual(store.rows[1], uncertain);
  assert.equal(await reason().inputValue(), 'Explicit next milestone update');
  assert.equal(await reason().isDisabled(), true);
  assert.equal(documents, 3);
  assert.deepEqual(commands, []);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    offline ? 'offline' : 'online',
    'shared milestone register → command, immediate navigation/raw restart, immutable pending/uncertain updates, stale/permission/legacy holds and exact receipt/current restart in three documents',
  );
}
