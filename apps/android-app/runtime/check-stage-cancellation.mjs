import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** Exercise actual Phone saves controls with a synthetic native transport.
 * Android tests prove the absence of dispatch and the atomic archive; this
 * fixture proves explicit UI review, lost replies and history after restart. */
export async function checkStageCancellation({
  context,
  offline,
  dir,
  entries,
}) {
  const address = 'https://local.test/dashboard/settings';
  const owner =
    '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
  const generation = 'fixture-stage-cancellation';
  const projectId = '33333333-3333-4333-8333-333333333333';
  const stageId = '44444444-4444-4444-8444-444444444444';
  const unsentKey = '55555555-5555-4555-8555-555555555555';
  const attemptedKey = '66666666-6666-4666-8666-666666666666';
  const target = {
    stageId,
    title: 'Earlier removed stage',
    context: stageId + ':' + 'a'.repeat(32),
    version: 5,
    status: 'in_progress',
  };
  const original = {
    key: unsentKey,
    kind: 'site',
    state: 'review',
    label: 'Unsent removed-stage command',
    error: 'The original source changed before dispatch.',
    projectStageLifecycle: { format: 1, sourceId: stageId, epoch: projectId },
    input: {
      operation: 'stage_execution',
      projectId,
      target,
      values: { action: 'pause' },
    },
  };
  const attempted = structuredClone(original);
  attempted.key = attemptedKey;
  attempted.label = 'Attempted stage command';
  attempted.error = 'Waiting for original server receipt.';
  attempted.projectStageLifecycle.receiptVersion = 1;
  const store = { rows: [structuredClone(original), attempted], version: 0 };
  const traffic = [],
    mutations = [],
    errors = [];
  let archive = null;
  let loseReply = true;
  let canRead = true;
  let documents = 0;
  const review = (key) => ({
    supported: true,
    projectId,
    stageId,
    key,
    target: structuredClone(target),
    values: { action: 'pause' },
    status: 'review',
    token: (key === unsentKey ? 'b' : 'c').repeat(64),
    canCancel: key === unsentKey,
    reason:
      key === unsentKey
        ? 'The exact retained source and queue prove this command was never dispatched.'
        : 'This command may have reached the server. Check its original receipt.',
  });
  const terminal = () => ({
    ...review(unsentKey),
    status: 'cancelled',
    canCancel: false,
    reason: 'Cancelled before dispatch; full original copy retained.',
    archive: 'd'.repeat(64),
    cancellation: archive.request.cancellation,
  });
  function exchange(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectStageLifecycleCancellations: 1,
    };
    try {
      for (const field of [
        'rows',
        'part',
        'recovery',
        'projectStageLifecycleDraft',
        'projectStageLifecycleCommand',
      ])
        assert.equal(
          field in request,
          false,
          'Cancellation must not use another mutation channel',
        );
      const input = request.projectStageLifecycleCancellation;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push(structuredClone(input));
        if (input.action === 'list') {
          reply.projectStageLifecycleCancellation = {
            supported: true,
            history: {
              items: archive && canRead ? [terminal()] : [],
              next: null,
            },
          };
        } else {
          assert.ok(canRead, 'Current project read access is required');
          assert.equal(input.projectId, projectId);
          assert.equal(input.stageId, stageId);
          assert.ok([unsentKey, attemptedKey].includes(input.key));
          if (input.action === 'inspect') {
            reply.projectStageLifecycleCancellation =
              archive && input.key === unsentKey
                ? terminal()
                : review(input.key);
          } else {
            assert.equal(input.action, 'cancel');
            assert.equal(
              input.key,
              unsentKey,
              'An attempted command cannot be cancelled',
            );
            assert.equal(input.confirm, 'cancel_without_dispatch');
            assert.equal(input.token, 'b'.repeat(64));
            assert.match(input.cancellation, /^[a-f0-9-]{36}$/);
            if (archive) assert.deepEqual(input, archive.request);
            else {
              archive = {
                request: structuredClone(input),
                row: structuredClone(store.rows[0]),
              };
              store.rows = store.rows.filter((row) => row.key !== unsentKey);
              store.version++;
            }
            if (loseReply) {
              loseReply = false;
              throw Error('Cancellation acknowledgement was lost.');
            }
            reply.projectStageLifecycleCancellation = terminal();
          }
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
      projectStageLifecycleCancellationAvailable: Boolean(archive),
    };
  }
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('cancellationStore', exchange);
    await page.addInitScript(() => {
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .cancellationStore(JSON.parse(raw))
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
        },
      };
      window.BusinessModules = { postMessage() {} };
    });
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method())) mutations.push(url.href);
      if (url.href === address) {
        documents++;
        return route.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[address])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^\/workspace\.(js|css)$/.test(url.pathname))
        return route.fulfill({
          body: await readFile(new URL(url.pathname.slice(1), dir)),
          contentType: url.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      errors.push(url.href);
      return route.abort();
    });
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    await page.getByRole('complementary', { name: 'Phone saves' }).waitFor();
    return page;
  }
  let page = await open();
  const saved = () => page.getByRole('complementary', { name: 'Phone saves' });
  const row = (label) =>
    saved().getByText(label, { exact: true }).locator('..');
  assert.equal(
    traffic.length,
    0,
    'Opening Phone saves does not inspect or cancel automatically',
  );
  await row('Attempted stage command')
    .getByRole('button', {
      name: 'Review cancellation eligibility',
      exact: true,
    })
    .click();
  await row('Attempted stage command')
    .getByText(
      'This command may have reached the server. Check its original receipt.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await row('Attempted stage command')
      .getByRole('button', {
        name: 'Cancel unsent command and keep copy',
        exact: true,
      })
      .count(),
    0,
  );
  await row('Unsent removed-stage command')
    .getByRole('button', {
      name: 'Review cancellation eligibility',
      exact: true,
    })
    .click();
  await row('Unsent removed-stage command')
    .getByRole('button', {
      name: 'Cancel unsent command and keep copy',
      exact: true,
    })
    .click();
  await row('Unsent removed-stage command')
    .getByText('Cancellation acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.deepEqual(archive.row, original);
  assert.equal(store.rows.length, 1);
  await row('Unsent removed-stage command')
    .getByRole('button', { name: 'Retry same cancellation', exact: true })
    .click();
  await saved()
    .getByText('Unsent removed-stage command', { exact: true })
    .waitFor({ state: 'detached' });
  const cancellations = traffic.filter((item) => item.action === 'cancel');
  assert.equal(cancellations.length, 2);
  assert.deepEqual(cancellations[0], cancellations[1]);
  assert.deepEqual(store.rows, [attempted]);
  await page.close();
  page = await open();
  await saved().getByText('Cancelled stage commands', { exact: true }).click();
  await saved()
    .getByRole('button', {
      name: 'Review cancelled stage commands',
      exact: true,
    })
    .click();
  await saved()
    .getByRole('heading', { name: target.title, exact: true })
    .waitFor();
  await saved()
    .getByText('Cancelled before dispatch · Original stage version 5', {
      exact: true,
    })
    .waitFor();
  canRead = false;
  await saved()
    .getByRole('button', {
      name: 'Review cancelled stage commands',
      exact: true,
    })
    .click();
  await saved()
    .getByText(
      'No cancelled stage commands are available with current project access.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await saved()
      .getByRole('heading', { name: target.title, exact: true })
      .count(),
    0,
  );
  assert.equal(documents, 2);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' stage cancellation: explicit unsent proof, attempted hold, lost-reply retry, immutable archive and deleted-stage history after restart',
  );
}
