import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The page uses the packaged shared settings form and real validation. This
// store models the versioned native bridge; it is not Android storage evidence.
export async function checkCutlistSettings({
  context,
  offline,
  dir,
  shell,
  defaults,
}) {
  const address = 'https://local.test/dashboard/execution/cutlist/settings';
  const owner =
    '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
  const generation = 'fixture-cutlist-settings';
  const data = {
    module: 'cutlist',
    verified: Date.now(),
    version: 'a'.repeat(64),
    props: {
      projects: [],
      choices: [],
      defaults,
      canCreate: true,
      canEdit: true,
      org: owner.split(':')[1],
    },
    shell: { ...shell, currentHref: new URL(address).pathname },
  };
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const networkWrites = [];
  const writes = [];
  let rows = [];
  let version = 0;
  let readError = false;
  let full = false;
  let releaseRead;
  let readHold = new Promise((resolve) => {
    releaseRead = resolve;
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      networkWrites.push({ url: url.href, method: request.method() });
    if (url.href === address)
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(data)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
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
  await page.exposeFunction('cutlistSettingsExchange', async (request) => {
    await readHold;
    const result = { id: request.id, ok: true, generation };
    try {
      assert.equal(request.owner, owner);
      if (readError) throw Error('Fixture storage cannot be read');
      if ('rows' in request) {
        assert.equal(request.version, version);
        assert.equal(request.generation, generation);
        if (full) throw Error('Fixture storage is full');
        rows = structuredClone(request.rows);
        version++;
        writes.push(structuredClone(rows));
      }
      Object.assign(result, { rows: structuredClone(rows), version });
    } catch (error) {
      result.ok = false;
      result.error = error.message;
    }
    return result;
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      async postMessage(raw) {
        const result = await window.cutlistSettingsExchange(JSON.parse(raw));
        this.onmessage?.({ data: JSON.stringify(result) });
      },
    };
  });
  await page.goto(address);
  await page.getByText('Checking saved workshop settings…').waitFor();
  assert.equal(await page.getByLabel('Plywood thickness (mm)').count(), 0);
  releaseRead();
  readHold = Promise.resolve();
  const ply = page.getByLabel('Plywood thickness (mm)', { exact: true });
  await ply.waitFor();
  assert.equal(writes.length, 0);
  await ply.fill('19');
  await page.waitForFunction(async () => {
    const state = await window.cutlistSettingsExchange({
      id: 'probe',
      owner: document.querySelector('[data-editor-owner]').dataset.editorOwner,
    });
    return state.rows?.[0]?.input.plyThickness === 19;
  });
  assert.equal(rows[0].state, 'draft');
  assert.equal(rows[0].kind, 'defaults');
  await page.reload();
  await ply.waitFor();
  assert.equal(await ply.inputValue(), '19');

  full = true;
  await ply.fill('20');
  await page
    .getByText(/^Draft not saved\./)
    .first()
    .waitFor();
  assert.equal(await ply.inputValue(), '20');
  assert.equal(rows[0].input.plyThickness, 19);
  full = false;
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .first()
    .click();
  await page
    .getByText(/^Saved on this phone\./)
    .first()
    .waitFor();
  assert.equal(rows[0].input.plyThickness, 20);
  assert.equal(rows[0].state, 'draft');

  // Another mounted editor wins first. This form must keep its entered text
  // without replacing that durable copy, then reopen the actual saved value.
  rows[0].input.plyThickness = 22;
  version++;
  const previousWrites = writes.length;
  await ply.fill('21');
  await page
    .getByText(/^Draft not saved\./)
    .first()
    .waitFor();
  assert.equal(await ply.inputValue(), '21');
  assert.equal(rows[0].input.plyThickness, 22);
  assert.equal(writes.length, previousWrites);
  await page.reload();
  await ply.waitFor();
  assert.equal(await ply.inputValue(), '22');

  readError = true;
  await page.reload();
  await page
    .getByText(/^Could not verify the saved workshop settings\./)
    .waitFor();
  assert.equal(await ply.count(), 0);
  assert.equal(rows[0].input.plyThickness, 22);
  assert.equal(writes.length, previousWrites);
  assert.deepEqual(networkWrites, []);
  assert.deepEqual(errors, []);
  console.log(
    offline ? 'offline' : 'online',
    'cutlist settings restore, full-store retry and stale-editor protection',
  );
  await page.close();
}
