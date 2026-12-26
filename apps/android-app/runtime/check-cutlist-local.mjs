import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// This exercises the packaged React editor against a versioned bridge fixture.
// Android admission, permissions and receipt proof have separate native tests.
export async function checkCutlistLocal({
  context,
  offline,
  dir,
  shell,
  defaults,
}) {
  const owner =
    '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
  const parent = '33333333-3333-4333-8333-333333333333';
  const remote = '44444444-4444-4444-8444-444444444444';
  const path = '/dashboard/execution/cutlist/new';
  const address = 'https://local.test' + path + '#local-' + parent;
  const savedAddress =
    'https://local.test/dashboard/execution/cutlist/' + remote + '/cutlist';
  const generation = 'fixture-cutlist-local';
  const document = {
    projectName: 'Unfinished workshop',
    selectedProjectId: '',
    customerName: 'Fixture customer',
    leadName: '',
    projectCode: '',
    contactPhone: '',
    siteAddress: '',
    panels: [],
    buildOptions: defaults,
    boardKey: '2440x1220',
    allowRotation: true,
  };
  const original = {
    key: parent,
    kind: 'cutlist',
    state: 'pending',
    label: document.projectName,
    input: { document },
  };
  let rows = [structuredClone(original)];
  let version = 1;
  let capability = 1;
  let full = true;
  let rejectPromotion = false;
  let promotions = 0;
  let documents = 0;
  const errors = [];
  const networkWrites = [];
  const data = () => ({
    module: 'cutlist',
    verified: Date.now(),
    version: 'a'.repeat(64),
    props: {
      projects:
        rows[0].state === 'done'
          ? [
              {
                id: remote,
                title: document.projectName,
                version: 1,
                updated_at: 'Today',
                document,
              },
            ]
          : [],
      choices: [],
      defaults,
      canCreate: true,
      canEdit: true,
      org: owner.split(':')[1],
    },
    shell: { ...shell, currentHref: path },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      networkWrites.push({ url: url.href, method: request.method() });
    if (url.pathname === path) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(data())}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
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
  await page.exposeFunction('cutlistLocalSnapshot', () =>
    structuredClone(rows),
  );
  await page.exposeFunction('cutlistLocalModule', (url) => {
    assert.equal(url, savedAddress);
    const value = data();
    return {
      ...value,
      version: 'b'.repeat(64),
      shell: { ...value.shell, currentHref: new URL(url).pathname },
    };
  });
  await page.exposeFunction('cutlistLocalExchange', (request) => {
    const result = {
      id: request.id,
      ok: true,
      generation,
      localCutlistDrafts: capability,
    };
    try {
      assert.equal(request.owner, owner);
      if (request.rows || request.localCutlistDraft) {
        assert.equal(request.version, version);
        assert.equal(request.generation, generation);
        if (full) throw Error('Fixture storage is full');
      }
      if (request.rows) {
        const next = request.rows;
        assert.deepEqual(
          next.find((row) => row.key === parent),
          rows[0],
        );
        const children = next.filter(
          (row) => row.input.localCutlistParent === parent,
        );
        assert.ok(children.length <= 1);
        for (const child of children) {
          assert.equal(child.state, 'draft');
          assert.deepEqual(child.input.creation, original.input);
        }
        rows = structuredClone(next);
        version++;
      }
      if (request.localCutlistDraft) {
        promotions++;
        if (rejectPromotion) throw Error('Saved project version changed');
        const command = request.localCutlistDraft;
        const source = rows.find((row) => row.key === command.parent);
        const child = rows.find((row) => row.key === command.key);
        assert.equal(command.action, 'promote');
        assert.equal(command.parent, parent);
        assert.equal(source.state, 'done');
        assert.equal(source.remote, command.remote);
        assert.equal(source.input.version, command.version);
        assert.equal(child.input.editToken, command.editToken);
        assert.equal(child.input.localCutlistParent, parent);
        assert.deepEqual(child.input.creation.document, document);
        const editToken = randomUUID();
        child.input = {
          cutlistParent: remote,
          version: 1,
          editToken,
          document: child.input.document,
          ...(child.input.controls ? { controls: child.input.controls } : {}),
        };
        version++;
        result.localCutlistDraft = {
          promoted: true,
          key: child.key,
          remote,
          version: 1,
          editToken,
        };
      }
      Object.assign(result, { rows: structuredClone(rows), version });
    } catch (error) {
      result.ok = false;
      result.message = error.message;
    }
    return result;
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      async postMessage(raw) {
        const result = await window.cutlistLocalExchange(JSON.parse(raw));
        this.onmessage?.({ data: JSON.stringify(result) });
      },
    };
    window.BusinessModules = {
      onmessage: null,
      async postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        const options = await window.cutlistLocalModule(request.url);
        this.onmessage?.({
          data: JSON.stringify({ url: request.url, options }),
        });
      },
    };
  });
  const view = page.locator('.interior-cutlist-page:visible');
  const wardrobe = view.locator('.wardrobe-unit-form');
  const manual = view.locator('form.unit-workbench-card');
  const child = () =>
    rows.find((row) => row.input.localCutlistParent === parent);

  // A failed first seed must not expose controls whose edits could disappear.
  await page.goto(address);
  await page
    .getByText('Unable to read this phone cutlist. Check saved changes.')
    .waitFor();
  assert.equal(await view.count(), 0);
  assert.deepEqual(rows, [original]);
  full = false;
  await page.reload();
  await view
    .getByRole('heading', { name: 'Prepare cutlist', exact: true })
    .waitFor();
  assert.equal(rows.length, 2);
  assert.equal(child().state, 'draft');
  assert.deepEqual(rows[0], original);

  await view
    .getByRole('button', { name: '＋ Add Unit', exact: true })
    .first()
    .click();
  await view.getByRole('button', { name: 'Wardrobe', exact: true }).click();
  await wardrobe.getByLabel('Length (mm)', { exact: true }).fill('1480');
  await wardrobe.getByLabel('Height (mm)', { exact: true }).fill('2180');
  await wardrobe
    .getByLabel('Shelf type', { exact: true })
    .selectOption('loose');
  await wardrobe.getByLabel('Bay', { exact: true }).selectOption('Right');
  await wardrobe.getByLabel('Height from bottom (mm)').fill('450');
  await wardrobe.getByLabel('Shelf depth (mm)').fill('520');
  // An unfinished shelf width is intentionally zero and is never a server input.
  await page.waitForFunction(async () => {
    const state = await window.cutlistLocalSnapshot();
    const controls = state.find((row) => row.input.localCutlistParent)?.input
      .controls;
    return (
      controls?.wardrobe?.entry.width === 1480 &&
      controls.wardrobe.entry.shelves[0]?.depth === 520
    );
  });
  await page.reload();
  await wardrobe.waitFor();
  assert.equal(
    await wardrobe.getByLabel('Length (mm)', { exact: true }).inputValue(),
    '1480',
  );
  assert.equal(
    await wardrobe.getByLabel('Height (mm)', { exact: true }).inputValue(),
    '2180',
  );
  assert.equal(
    await wardrobe.getByLabel('Shelf type', { exact: true }).inputValue(),
    'loose',
  );
  assert.equal(await wardrobe.getByLabel('Shelf width (mm)').inputValue(), '');
  assert.equal(
    await wardrobe.getByLabel('Shelf depth (mm)').inputValue(),
    '520',
  );

  await view.getByRole('button', { name: '＋ Add Panel', exact: true }).click();
  await manual.getByLabel('Name', { exact: true }).fill('Unfinished shelf');
  await manual.getByLabel('Length (mm)', { exact: true }).fill('620');
  await manual.getByLabel('Qty', { exact: true }).fill('2');
  await page.waitForFunction(async () => {
    const state = await window.cutlistLocalSnapshot();
    return (
      state.find((row) => row.input.localCutlistParent)?.input.controls
        ?.singlePanel?.quantity === '2'
    );
  });
  await page.reload();
  await manual.waitFor();
  assert.equal(
    await manual.getByLabel('Name', { exact: true }).inputValue(),
    'Unfinished shelf',
  );
  assert.equal(
    await manual.getByLabel('Length (mm)', { exact: true }).inputValue(),
    '620',
  );
  assert.equal(
    await manual.getByLabel('Width (mm)', { exact: true }).inputValue(),
    '',
  );
  assert.deepEqual(rows[0], original);
  assert.equal(child().input.document.panels.length, 0);

  full = true;
  await manual.getByLabel('Name', { exact: true }).fill('Retried shelf');
  await view.getByText(/^Draft not saved\./).waitFor();
  assert.equal(child().input.controls.singlePanel.name, 'Unfinished shelf');
  full = false;
  await view
    .getByRole('button', { name: 'Save phone draft', exact: true })
    .click();
  await view.getByText(/^Draft saved on this phone\./).waitFor();
  assert.equal(child().input.controls.singlePanel.name, 'Retried shelf');
  await manual.getByLabel('Width (mm)', { exact: true }).fill('250');
  await manual.getByRole('button', { name: 'Add Panel', exact: true }).click();
  await page.waitForFunction(async () => {
    const state = await window.cutlistLocalSnapshot();
    return (
      state.find((row) => row.input.localCutlistParent)?.input.document.panels
        .length === 1
    );
  });
  assert.deepEqual(rows[0], original);
  assert.equal(child().input.document.panels[0].panel, 'Retried shelf');

  rows[0].state = 'review';
  version++;
  await page.reload();
  await page.getByText(/^Project creation needs confirmation\./).waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Continue in synced project' })
      .count(),
    0,
  );
  await wardrobe.getByLabel('Length (mm)', { exact: true }).fill('1500');
  await view
    .getByRole('button', { name: 'Save phone draft', exact: true })
    .click();
  await view.getByText(/^Draft saved on this phone\./).waitFor();
  assert.equal(rows[0].state, 'review');
  assert.deepEqual(rows[0].input, original.input);
  const retained = structuredClone(child().input);

  rows[0] = {
    ...rows[0],
    state: 'done',
    remote,
    input: { id: remote, version: 1 },
  };
  version++;
  const receipt = structuredClone(rows[0]);
  await page.reload();
  const continueButton = page.getByRole('button', {
    name: 'Continue in synced project',
    exact: true,
  });
  await continueButton.waitFor();
  assert.equal(page.url(), address);
  assert.equal(promotions, 0);
  rejectPromotion = true;
  await continueButton.click();
  await page.getByText(/^Your phone draft is retained\./).waitFor();
  assert.equal(page.url(), address);
  assert.deepEqual(child().input, retained);
  assert.equal(
    await wardrobe.getByLabel('Length (mm)', { exact: true }).inputValue(),
    '1500',
  );

  rejectPromotion = false;
  const beforeNavigation = documents;
  await continueButton.click();
  await page.waitForURL(savedAddress);
  await wardrobe.waitFor();
  assert.equal(documents, beforeNavigation);
  assert.equal(promotions, 2);
  assert.deepEqual(rows[0], receipt);
  const promoted = rows.find((row) => row.input.cutlistParent === remote);
  assert.equal(promoted.state, 'draft');
  assert.deepEqual(promoted.input.document, retained.document);
  assert.deepEqual(promoted.input.controls, retained.controls);
  assert.equal(
    await wardrobe.getByLabel('Length (mm)', { exact: true }).inputValue(),
    '1500',
  );
  assert.equal(
    rows.some((row) => row.state === 'pending'),
    false,
  );

  // Submission is still a separate, explicit existing-project update.
  await view.getByRole('button', { name: 'Save cutlist', exact: true }).click();
  await view
    .getByText('Saved on this phone. Pending sync.', { exact: true })
    .waitFor();
  const pending = rows.filter((row) => row.state === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].input.id, remote);
  assert.equal(pending[0].input.version, 1);
  assert.equal(pending[0].input.document.panels.length, 1);
  assert.equal('controls' in pending[0].input, false);
  assert.deepEqual(rows[0], receipt);

  capability = undefined;
  const beforeUnsupported = structuredClone(rows);
  await page.goto(address);
  await page
    .getByText('Unable to read this phone cutlist. Check saved changes.')
    .waitFor();
  assert.equal(await view.count(), 0);
  assert.deepEqual(rows, beforeUnsupported);
  assert.deepEqual(networkWrites, []);
  assert.deepEqual(errors, []);
  console.log(
    offline ? 'offline' : 'online',
    'cutlist immutable creation, unfinished unit recovery and explicit saved-project continuation',
  );
  await page.close();
}
