import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// This simulates the scoped bridge contract only. Native recovery authorization
// and transactional holds are covered by the Android tests, not this fixture.
export async function checkPhoneRecovery({ context, offline, dir, entries }) {
  const address = 'https://local.test/dashboard/settings';
  const leads = 'https://local.test/dashboard/crm/leads';
  const owner =
    '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
  const generation = 'fixture-recovery-generation';
  const earlier = [
    ['Recoverable lead draft', 'draft', false, false, 'Retained scope notes'],
    [
      'Unconfirmed lead update',
      'sending',
      true,
      false,
      'Unconfirmed site visit',
    ],
    [
      'Changed lead record',
      'pending',
      false,
      true,
      'Earlier server-version notes',
    ],
  ].map(([label, state, ambiguous, conflict, notes], index) => ({
    source: 'a'.repeat(64),
    key: '33333333-3333-4333-8333-' + String(index + 1).padStart(12, '0'),
    fingerprint: String(index + 4).repeat(64),
    handle: String(index + 7).repeat(64),
    kind: 'record',
    label,
    state,
    ambiguous,
    conflict,
    input: {
      section: 'lead',
      values: {
        id: '44444444-4444-4444-8444-' + String(index + 1).padStart(12, '0'),
        version: 4,
        name: 'Synthetic saved homeowner',
        notes,
      },
    },
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const failures = [];
  const mutations = [];
  const confirmations = [];
  let documents = 0;
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('dialog', async (dialog) => {
    confirmations.push(dialog.message());
    await dialog.accept();
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ url: url.href, method: request.method() });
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
    failures.push(url.href);
    return route.abort();
  });
  await page.addInitScript(
    ({ owner, generation, earlier, entries }) => {
      const state = (window.recoveryFixture = {
        rows: [],
        version: 0,
        available: false,
        requests: [],
        writes: [],
        errors: [],
        reads: 0,
        restored: [],
      });
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          const request = JSON.parse(raw);
          state.requests.push(request);
          const reply = { id: request.id, ok: true, generation };
          try {
            if (request.owner !== owner) throw Error('Wrong recovery owner');
            if (
              'rows' in request ||
              'part' in request ||
              'contactDraft' in request
            )
              throw Error('Unexpected ordinary editor write');
            const operation = request.recovery;
            if (!operation) state.reads++;
            else {
              if (request.generation !== generation)
                throw Error(
                  'Recovery request did not echo the read generation',
                );
              if (operation.action === 'list') {
                if (operation.cursor !== '')
                  throw Error('Unexpected recovery cursor');
                reply.recovery = {
                  items: earlier
                    .filter((item) => !state.restored.includes(item.key))
                    .map(
                      ({
                        source,
                        key,
                        fingerprint,
                        kind,
                        label,
                        state,
                        conflict,
                      }) => ({
                        source,
                        key,
                        fingerprint,
                        kind,
                        label,
                        state,
                        conflict,
                      }),
                    ),
                  next: null,
                };
              } else if (operation.action === 'release') {
                const row = state.rows.find(
                  (item) => item.key === operation.key,
                );
                if (
                  !row?.recovery ||
                  row.recovery.handle !== operation.handle ||
                  row.recovery.ambiguous ||
                  row.recovery.conflict
                )
                  throw Error(
                    'Release did not bind the reviewed eligible hold',
                  );
                state.writes.push(operation);
                row.state = row.recovery.state;
                delete row.recovery;
                delete row.error;
                state.version++;
                reply.recovery = { continued: true };
              } else {
                const item = earlier.find(
                  (item) =>
                    item.source === operation.source &&
                    item.key === operation.key &&
                    item.fingerprint === operation.fingerprint,
                );
                if (!item) throw Error('Wrong earlier copy identity');
                const row = {
                  key: item.key,
                  kind: item.kind,
                  label: item.label,
                  state: item.state,
                  input: structuredClone(item.input),
                };
                if (operation.action === 'inspect') {
                  reply.recoveryRow = row;
                  reply.recovery = { conflict: item.conflict };
                } else if (operation.action === 'restore') {
                  if (state.restored.includes(item.key))
                    throw Error('Duplicate restore');
                  state.writes.push(operation);
                  state.rows.push({
                    ...row,
                    state: 'review',
                    error: 'Recovered copy held for review',
                    recovery: {
                      handle: item.handle,
                      state: item.state,
                      ambiguous: item.ambiguous,
                      conflict: item.conflict,
                    },
                  });
                  state.restored.push(item.key);
                  state.version++;
                  reply.recovery = {
                    restored: true,
                    already: false,
                    continued: false,
                  };
                } else throw Error('Unexpected recovery action');
              }
            }
          } catch (error) {
            state.errors.push(error.message);
            reply.ok = false;
            reply.message = error.message;
          }
          Object.assign(reply, {
            rows: state.rows,
            version: state.version,
            recoveryAvailable:
              state.available && state.restored.length < earlier.length,
          });
          const data = JSON.stringify(reply);
          queueMicrotask(() => this.onmessage?.({ data }));
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          const entry = entries[request.url];
          const options =
            request.version && request.version === entry?.version
              ? {
                  unchanged: true,
                  version: entry.version,
                  verified: entry.verified,
                }
              : (entry ?? null);
          queueMicrotask(() =>
            this.onmessage?.({
              data: JSON.stringify({ url: request.url, options }),
            }),
          );
        },
      };
    },
    { owner, generation, earlier, entries },
  );
  const navigate = async (url) => {
    await page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
      link.remove();
    }, url);
    await page.waitForURL(url);
  };
  await page.goto(address);
  await page.waitForFunction(() => window.recoveryFixture.reads > 0);
  const saves = page.getByRole('complementary', {
    name: 'Phone saves',
    exact: true,
  });
  assert.equal(
    await saves.count(),
    0,
    'an empty queue must not render a recovery panel',
  );
  await navigate(leads);
  await page.goBack();
  await page.waitForURL(address);
  assert.deepEqual(
    await page.evaluate(() => window.recoveryFixture.writes),
    [],
  );
  await page.evaluate(() => {
    window.recoveryFixture.available = true;
    window.dispatchEvent(new Event('phone-editor-updated'));
  });
  await saves.waitFor();
  const earlierPanel = saves.locator('details').filter({
    has: page.getByText('Earlier phone saves', { exact: true }),
  });
  const currentPanel = saves.locator(':scope > details').filter({
    has: page.locator('summary').filter({ hasText: /^Saved on this phone \(/ }),
  });
  const savedRow = (label) =>
    currentPanel.locator(':scope > div').filter({
      has: page.getByText(label, { exact: true }),
    });
  for (const item of earlier) {
    await earlierPanel.waitFor();
    if (!(await earlierPanel.evaluate((node) => node.open)))
      await earlierPanel.locator(':scope > summary').click();
    await earlierPanel
      .getByRole('button', { name: 'Find earlier saves', exact: true })
      .click();
    const listed = earlierPanel.locator(':scope > div').filter({
      has: page.getByText(item.label, { exact: true }),
    });
    await listed
      .getByRole('button', { name: 'Review saved copy', exact: true })
      .click();
    const preview = earlierPanel.getByRole('region', {
      name: 'Earlier phone copy',
      exact: true,
    });
    await preview.getByText(item.input.values.notes, { exact: true }).waitFor();
    if (item.conflict)
      await preview
        .getByText('The server record has changed.', { exact: false })
        .waitFor();
    assert.equal(await preview.getByRole('button').count(), 0);
    await listed
      .getByRole('button', { name: 'Restore for review', exact: true })
      .click();
    await page.waitForFunction(
      (key) =>
        window.recoveryFixture.rows.some(
          (row) => row.key === key && row.state === 'review' && row.recovery,
        ),
      item.key,
    );
    const row = savedRow(item.label);
    await row.getByText(item.label, { exact: true }).waitFor();
    await row.locator('details > summary').click();
    await row.getByText(item.input.values.notes, { exact: true }).waitFor();
    assert.equal(
      await row
        .getByRole('button', { name: /^(Continue draft|Resume pending sync)$/ })
        .count(),
      item.ambiguous || item.conflict ? 0 : 1,
    );
    assert.equal(
      await row
        .getByRole('button', { name: 'Submit online', exact: true })
        .count(),
      0,
    );
    assert.deepEqual(mutations, []);
  }
  const held = await page.evaluate(() => window.recoveryFixture.rows);
  assert.deepEqual(
    held.map((row) => row.state),
    ['review', 'review', 'review'],
  );
  assert.deepEqual(
    held.map((row) => row.recovery.handle),
    earlier.map((item) => item.handle),
  );
  const draft = savedRow(earlier[0].label);
  await draft
    .getByRole('button', { name: 'Continue draft', exact: true })
    .click();
  await draft
    .getByText('This preparation is saved for review only.', { exact: false })
    .waitFor();
  assert.equal(
    await draft
      .getByRole('button', { name: 'Submit online', exact: true })
      .count(),
    0,
    'a restored generic draft must not offer the unavailable bundled submit path',
  );
  assert.deepEqual(mutations, []);
  const expectedWrites = earlier.map(({ source, key, fingerprint }) => ({
    action: 'restore',
    source,
    key,
    fingerprint,
  }));
  expectedWrites.push({
    action: 'release',
    key: earlier[0].key,
    handle: earlier[0].handle,
  });
  assert.deepEqual(
    await page.evaluate(() => window.recoveryFixture.writes),
    expectedWrites,
  );
  const reads = await page.evaluate(() => {
    const count = window.recoveryFixture.reads;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('business-network-changed'));
    return count;
  });
  await page.waitForFunction(
    (count) => window.recoveryFixture.reads >= count + 2,
    reads,
  );
  await navigate(leads);
  await savedRow(earlier[1].label)
    .getByText('Unconfirmed site visit', { exact: true })
    .waitFor();
  assert.equal(
    await saves.count(),
    1,
    'cached pages must share one Phone saves panel',
  );
  for (const item of earlier.slice(1))
    assert.equal(
      await savedRow(item.label)
        .getByRole('button', {
          name: /^(Continue draft|Resume pending sync|Submit online)$/,
        })
        .count(),
      0,
    );
  const final = await page.evaluate(() => window.recoveryFixture);
  assert.equal(final.rows[0].state, 'draft');
  assert.equal(final.rows[0].recovery, undefined);
  assert.equal(final.rows[1].recovery.ambiguous, true);
  assert.equal(final.rows[2].recovery.conflict, true);
  assert.deepEqual(
    final.rows.map((row) => row.input),
    earlier.map((item) => item.input),
  );
  assert.deepEqual(final.writes, expectedWrites);
  assert.deepEqual(final.errors, []);
  assert.equal(
    final.requests.filter((request) => request.recovery?.action === 'inspect')
      .length,
    3,
  );
  assert.ok(
    final.requests
      .filter((request) => request.recovery)
      .every(
        (request) =>
          request.owner === owner && request.generation === generation,
      ),
  );
  assert.equal(confirmations.length, 4);
  assert.deepEqual(mutations, []);
  assert.deepEqual(failures, []);
  assert.equal(documents, 1);
  console.log(
    offline ? 'offline' : 'online',
    'shared Phone saves recovery inspection, held restore, explicit generation-bound continuation and no automatic delivery',
  );
  await page.close();
}
