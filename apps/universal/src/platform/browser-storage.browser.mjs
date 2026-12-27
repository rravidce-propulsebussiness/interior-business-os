// Real-browser tests. Run explicitly from the repository root:
// node --experimental-strip-types --test apps/universal/src/platform/browser-storage.browser.mjs
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { before, after } from 'node:test';
import { chromium } from '@playwright/test';
import ts from 'typescript';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const files = new Map([
  [
    'data/workspace-store.web.ts',
    new URL('../data/workspace-store.web.ts', import.meta.url),
  ],
  [
    'data/workspace-types.ts',
    new URL('../data/workspace-types.ts', import.meta.url),
  ],
  [
    'data/workspace-core.ts',
    new URL('../data/workspace-core.ts', import.meta.url),
  ],
  ['data/outbox.ts', new URL('../data/outbox.ts', import.meta.url)],
  [
    'data/contact-review.ts',
    new URL('../data/contact-review.ts', import.meta.url),
  ],
  [
    'data/workspace-command-registry.ts',
    new URL('../data/workspace-command-registry.ts', import.meta.url),
  ],
  [
    'data/workspace-command-store.ts',
    new URL('../data/workspace-command-store.ts', import.meta.url),
  ],
  [
    'data/workspace-command-codec.ts',
    new URL('../data/workspace-command-codec.ts', import.meta.url),
  ],
  [
    'data/lead-create-draft-data.ts',
    new URL('../data/lead-create-draft-data.ts', import.meta.url),
  ],
  [
    'data/project-gate-draft-data.ts',
    new URL('../data/project-gate-draft-data.ts', import.meta.url),
  ],
  [
    'data/project-site-report-draft-data.ts',
    new URL('../data/project-site-report-draft-data.ts', import.meta.url),
  ],
  [
    'data/workspace-command-types.ts',
    new URL('../data/workspace-command-types.ts', import.meta.url),
  ],
  [
    'data/workspace-authority.ts',
    new URL('../data/workspace-authority.ts', import.meta.url),
  ],
  ['data/record-store.ts', new URL('../data/record-store.ts', import.meta.url)],
  [
    'data/register-page.ts',
    new URL('../data/register-page.ts', import.meta.url),
  ],
  ['data/draft-store.ts', new URL('../data/draft-store.ts', import.meta.url)],
  [
    'data/workspace-projection.ts',
    new URL('../data/workspace-projection.ts', import.meta.url),
  ],
  [
    'data/workspace-draft-completion.ts',
    new URL('../data/workspace-draft-completion.ts', import.meta.url),
  ],
  [
    'platform/attachment-vault.web.ts',
    new URL('./attachment-vault.web.ts', import.meta.url),
  ],
  [
    'platform/attachment-metadata.ts',
    new URL('./attachment-metadata.ts', import.meta.url),
  ],
  ['platform/device-policy.ts', new URL('./device-policy.ts', import.meta.url)],
]);
let browser;
let server;
let origin;
before(async () => {
  // Resolve the allowlisted graph before launch so missing runtime imports
  // identify the actual dependency instead of a parent module fetch failure.
  const modules = new Map();
  for (const [route, file] of files) {
    const source = await readFile(file, 'utf8');
    // Report field names come from the actual shared core package. Bundle
    // that one package-bearing leaf; all local edges remain allowlisted below.
    const compiled =
      route === 'data/project-site-report-draft-data.ts'
        ? (
            await build({
              entryPoints: [fileURLToPath(file)],
              bundle: true,
              format: 'esm',
              platform: 'browser',
              target: 'es2022',
              write: false,
            })
          ).outputFiles[0].text
        : ts.transpileModule(source, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
            },
          }).outputText;
    for (const entry of ts.preProcessFile(compiled).importedFiles) {
      const dependency = new URL(entry.fileName, file);
      const key = [...files].find(([, url]) => url.href === dependency.href);
      assert.ok(key, `${route} needs a fixture mapping for ${entry.fileName}`);
    }
    modules.set(route, compiled);
  }
  server = createServer((request, response) => {
    const route = new URL(request.url, 'http://localhost').pathname.slice(1);
    if (!route) {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<!doctype html><title>Local fixture test</title>');
      return;
    }
    const file = files.get(route);
    if (!file) {
      response.writeHead(404);
      response.end();
      return;
    }
    try {
      const compiled = modules.get(route);
      response.writeHead(200, {
        'Content-Type': 'text/javascript',
        'Cache-Control': 'no-store',
      });
      response.end(compiled);
    } catch {
      response.writeHead(500);
      response.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.BUSINESS_OS_BROWSER_EXECUTABLE ??
      (existsSync('/usr/lib/chromium/chromium')
        ? '/usr/lib/chromium/chromium'
        : undefined),
    args: ['--no-sandbox'],
  });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function pageFor(t) {
  const context = await browser.newContext();
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(origin + '/')
      ? route.continue()
      : route.abort(),
  );
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin);
  return page;
}

async function authorityPage(t) {
  const page = await pageFor(t);
  await page.evaluate(() => {
    // Synthetic policy objects test local enforcement, not real server admission.
    const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
    const scope = { userId: id(1), organizationId: id(2) };
    window.authorityFixture = {
      id,
      scope,
      grant(letter, issuedAt, actions, target = { kind: 'organization' }) {
        return {
          scope,
          fingerprint: letter.repeat(64),
          issuedAt,
          expiresAt: 10000,
          capabilities: [
            {
              module: 'leads',
              domain: 'lead',
              projection: 'lead-root-v1',
              scope: target,
              actions,
            },
          ],
        };
      },
      options(grant, now = () => 6000) {
        return {
          scope,
          access: {
            kind: 'verified',
            fingerprint: grant.fingerprint,
            getAuthority: () => grant,
          },
          now,
        };
      },
      snapshot(grant, rows, expected = null, revision = '1') {
        return {
          scope,
          domain: 'lead',
          authorityFingerprint: grant.fingerprint,
          projection: 'lead-root-v1',
          expected,
          next: { generation: id(99), revision },
          records: rows.map(([n, name, branch]) => ({
            id: id(n),
            body: JSON.stringify({ name }),
            target: { branchId: id(branch) },
          })),
        };
      },
    };
  });
  return page;
}

test('Chromium fingerprint rotation retires an older tab, isolates new confirmed cache and preserves hidden drafts', async (t) => {
  const first = await authorityPage(t);
  const second = await first.context().newPage();
  await second.goto(origin);
  const initial = await first.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const f = window.authorityFixture;
    const grant = f.grant('a', 0, [
      'record:read',
      'projection:replace',
      'draft:read',
      'draft:write',
    ]);
    const store = await openWorkspaceStore(f.options(grant));
    await store.replaceSnapshot(
      f.snapshot(grant, [[11, 'Private old branch', 22]]),
    );
    await store.saveDraft('leads', f.id(11), { amount: '.', title: '' }, null);
    window.oldAuthorityStore = store;
    return {
      scope: f.scope,
      id: f.id(11),
      branch1: f.id(21),
      branch2: f.id(22),
      generation: f.id(99),
    };
  });
  const admitted = await second.evaluate(async (input) => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const grant = {
      scope: input.scope,
      fingerprint: 'b'.repeat(64),
      issuedAt: 2000,
      expiresAt: 10000,
      capabilities: [
        {
          module: 'leads',
          domain: 'lead',
          projection: 'lead-root-v1',
          scope: { kind: 'branch', branchId: input.branch1 },
          actions: ['record:read', 'projection:replace', 'draft:read'],
        },
      ],
    };
    const store = await openWorkspaceStore({
      scope: input.scope,
      access: {
        kind: 'verified',
        fingerprint: grant.fingerprint,
        getAuthority: () => grant,
      },
      now: () => 6000,
    });
    const before = {
      rows: await store.list('leads'),
      cursor: await store.cursor('lead'),
      hidden: await store.getDraft('leads', input.id),
    };
    await store.replaceSnapshot({
      scope: input.scope,
      domain: 'lead',
      authorityFingerprint: grant.fingerprint,
      projection: 'lead-root-v1',
      expected: null,
      next: { generation: input.generation, revision: '1' },
      records: [
        {
          id: input.id,
          body: '{"name":"New allowed row"}',
          target: { branchId: input.branch1 },
        },
      ],
    });
    window.newAuthorityStore = store;
    return before;
  }, initial);
  assert.deepEqual(admitted, { rows: [], cursor: null, hidden: null });
  const retired = await first.evaluate(async () => {
    let blocked = false;
    try {
      await window.oldAuthorityStore.list('leads');
    } catch {
      blocked = true;
    }
    await window.oldAuthorityStore.close();
    return blocked && !window.oldAuthorityStore.isActive();
  });
  assert.equal(retired, true);
  const recovered = await second.evaluate(async (input) => {
    const kept = (await window.newAuthorityStore.get('leads', input.id)).data
      .name;
    await window.newAuthorityStore.close();
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const grant = {
      scope: input.scope,
      fingerprint: 'c'.repeat(64),
      issuedAt: 4000,
      expiresAt: 10000,
      capabilities: [
        {
          module: 'leads',
          scope: { kind: 'branch', branchId: input.branch2 },
          actions: ['draft:read', 'draft:recover'],
        },
      ],
    };
    const store = await openWorkspaceStore({
      scope: input.scope,
      access: {
        kind: 'verified',
        fingerprint: grant.fingerprint,
        getAuthority: () => grant,
      },
      now: () => 6000,
    });
    const draft = await store.getDraft('leads', input.id);
    await store.close();
    return { kept, data: draft.data, revision: draft.revision };
  }, initial);
  assert.deepEqual(recovered, {
    kept: 'New allowed row',
    data: { amount: '.', title: '' },
    revision: 1,
  });
});

for (const issuedAt of [1000, 0]) {
  test(`Chromium same-fingerprint renewal survives older cleanup and broadcasts with issuedAt ${issuedAt}`, async (t) => {
    const first = await authorityPage(t);
    const second = await first.context().newPage();
    await second.goto(origin);
    const input = await first.evaluate(async (issuedAt) => {
      const { openWorkspaceStore } =
        await import('/data/workspace-store.web.ts');
      const f = window.authorityFixture;
      const earlier = {
        ...f.grant('a', 0, ['record:read', 'projection:replace']),
        expiresAt: 5000,
      };
      const later = { ...earlier, issuedAt, expiresAt: 10000 };
      let now = 3000;
      const store = await openWorkspaceStore(f.options(earlier, () => now));
      const initial = f.snapshot(earlier, [[11, 'Original', 21]]);
      await store.replaceSnapshot(initial);
      window.earlierStore = store;
      window.expireEarlier = () => {
        now = 5000;
      };
      return {
        grant: later,
        snapshot: f.snapshot(
          later,
          [[11, 'Renewed observation', 21]],
          initial.next,
          '2',
        ),
        id: f.id(11),
      };
    }, issuedAt);
    await second.evaluate(async ({ grant, snapshot }) => {
      const { openWorkspaceStore } =
        await import('/data/workspace-store.web.ts');
      const store = await openWorkspaceStore({
        scope: grant.scope,
        access: {
          kind: 'verified',
          fingerprint: grant.fingerprint,
          getAuthority: () => grant,
        },
        now: () => 3000,
      });
      await store.replaceSnapshot(snapshot);
      window.newerStore = store;
      const [{ name }] = await indexedDB.databases();
      const observer = new BroadcastChannel(name);
      window.olderRetirementObserved = new Promise((resolve) => {
        observer.onmessage = (event) => {
          if (event.data.revoked === true && event.data.activation === '1') {
            observer.close();
            resolve();
          }
        };
      });
    }, input);
    assert.equal(
      await first.evaluate(async () => {
        window.expireEarlier();
        let rejected = false;
        try {
          await window.earlierStore.list('leads');
        } catch {
          rejected = true;
        }
        await window.earlierStore.close();
        return rejected;
      }),
      true,
    );
    const retained = await second.evaluate(async ({ id }) => {
      await window.olderRetirementObserved;
      // Let all queued channel listeners run before checking the active newer handle.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = {
        active: window.newerStore.isActive(),
        name: (await window.newerStore.get('leads', id)).data.name,
        revision: (await window.newerStore.cursor('lead')).revision,
      };
      await window.newerStore.close();
      return result;
    }, input);
    assert.deepEqual(retained, {
      active: true,
      name: 'Renewed observation',
      revision: '2',
    });
  });
}

test('Chromium persisted retirement history rejects old reopen proofs and pre-revocation handles without BroadcastChannel', async (t) => {
  const page = await authorityPage(t);
  const result = await page.evaluate(async () => {
    globalThis.BroadcastChannel = undefined;
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const f = window.authorityFixture;
    const earlier = f.grant('a', 0, ['record:read', 'projection:replace']);
    const later = { ...earlier, issuedAt: 1000 };
    const first = await openWorkspaceStore(f.options(earlier));
    const second = await openWorkspaceStore(f.options(later));
    await second.replaceSnapshot(
      f.snapshot(later, [[11, 'Before revocation', 21]]),
    );
    await second.revoke();
    const reopenDenied = [];
    for (const issuedAt of [0, 500, 1000]) {
      try {
        const reopened = await openWorkspaceStore(
          f.options({ ...later, issuedAt }),
        );
        await reopened.close();
        reopenDenied.push(false);
      } catch {
        reopenDenied.push(true);
      }
    }
    const fresh = { ...later, issuedAt: 2000 };
    const third = await openWorkspaceStore(f.options(fresh));
    const empty =
      (await third.list('leads')).length === 0 &&
      (await third.cursor('lead')) === null;
    await third.replaceSnapshot(
      f.snapshot(fresh, [[11, 'Fresh after revocation', 21]]),
    );
    let oldRejected = false;
    try {
      await first.get('leads', f.id(11));
    } catch {
      oldRejected = true;
    }
    await first.close();
    const name = (await third.get('leads', f.id(11))).data.name;
    await third.close();
    return { reopenDenied, empty, oldRejected, name };
  });
  assert.deepEqual(result, {
    reopenDenied: [true, true, true],
    empty: true,
    oldRejected: true,
    name: 'Fresh after revocation',
  });
});

test('Chromium authority expiry during an IndexedDB write aborts it and preserves the prior raw draft', async (t) => {
  const page = await authorityPage(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const f = window.authorityFixture;
    const grant = f.grant('a', 0, ['draft:read', 'draft:write']);
    let now = 1000;
    const store = await openWorkspaceStore(f.options(grant, () => now));
    await store.saveDraft('leads', f.id(11), { amount: '.', title: '' }, null);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (
        this.name === 'rows' &&
        value.kind === 'draft' &&
        value.revision === 2
      )
        queueMicrotask(() => {
          now = 10000;
        });
      return request;
    };
    let blocked = false;
    try {
      await store.saveDraft('leads', f.id(11), { amount: '999' }, 1);
    } catch {
      blocked = true;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    await store.close();
    const recovered = await openWorkspaceStore(
      f.options(f.grant('b', 2000, ['draft:read', 'draft:recover'])),
    );
    const draft = await recovered.getDraft('leads', f.id(11));
    await recovered.close();
    return {
      blocked,
      retired: !store.isActive(),
      revision: draft.revision,
      data: draft.data,
    };
  });
  assert.deepEqual(result, {
    blocked: true,
    retired: true,
    revision: 1,
    data: { amount: '.', title: '' },
  });
});

test('Chromium verifies authority target metadata as authenticated ciphertext metadata', async (t) => {
  const page = await authorityPage(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const f = window.authorityFixture;
    const grant = f.grant('a', 0, ['record:read', 'projection:replace']);
    const store = await openWorkspaceStore(f.options(grant));
    await store.replaceSnapshot(
      f.snapshot(grant, [[11, 'Authorized target', 21]]),
    );
    const [{ name }] = await indexedDB.databases();
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    let envelopeVersion;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('rows', 'readwrite');
      const rows = tx.objectStore('rows');
      const request = rows.get(['record', 'leads', f.id(11)]);
      request.onsuccess = () => {
        envelopeVersion = request.result.envelopeVersion;
        rows.put({
          ...request.result,
          authorization: {
            ...request.result.authorization,
            branchId: f.id(22),
          },
        });
      };
      tx.oncomplete = resolve;
      tx.onerror = reject;
    });
    db.close();
    let rejected = false;
    try {
      await store.get('leads', f.id(11));
    } catch (error) {
      rejected = /integrity/.test(error.message);
    }
    await store.close();
    return { envelopeVersion, rejected };
  });
  assert.deepEqual(result, { envelopeVersion: 3, rejected: true });
});

test('Chromium persisted authority CAS blocks a pending encrypted commit even without BroadcastChannel', async (t) => {
  const page = await authorityPage(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const f = window.authorityFixture;
    const originalChannel = window.BroadcastChannel;
    window.BroadcastChannel = undefined;
    const a = f.grant('a', 0, ['record:read', 'projection:replace']);
    const first = await openWorkspaceStore(f.options(a));
    const seed = f.snapshot(a, [[11, 'Old', 21]]);
    await first.replaceSnapshot(seed);
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let entered;
    let release;
    const started = new Promise((resolve) => {
      entered = resolve;
    });
    crypto.subtle.encrypt = (...args) =>
      new Promise((resolve) => {
        release = () => resolve(encrypt(...args));
        entered();
      });
    const pending = first
      .replaceSnapshot(f.snapshot(a, [[11, 'Late old', 21]], seed.next, '2'))
      .then(
        () => false,
        () => true,
      );
    await started;
    crypto.subtle.encrypt = encrypt;
    const b = f.grant('b', 2000, ['record:read', 'projection:replace']);
    const second = await openWorkspaceStore(f.options(b));
    await second.replaceSnapshot(
      f.snapshot(b, [[12, 'New authoritative', 22]]),
    );
    release();
    const blocked = await pending;
    await first.close();
    const name = (await second.get('leads', f.id(12))).data.name;
    const absent = await second.get('leads', f.id(11));
    const cursor = await second.cursor('lead');
    await second.close();
    window.BroadcastChannel = originalChannel;
    return { blocked, name, absent, revision: cursor.revision };
  });
  assert.deepEqual(result, {
    blocked: true,
    name: 'New authoritative',
    absent: null,
    revision: '1',
  });
});

test('Chromium persists encrypted records, drafts, cursors and sync settings across reload', async (t) => {
  const page = await pageFor(t);
  await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = { userId: 'fixture-user', organizationId: 'fixture-org' };
    const store = await openWorkspaceStore({
      scope,
      access: { kind: 'fixture' },
    });
    await store.applyChangeBatch({
      scope,
      expectedCursor: null,
      nextCursor: 'c1',
      changes: [
        {
          kind: 'upsert',
          module: 'leads',
          id: 'lead-1',
          revision: 1,
          data: { name: 'ENCRYPTED-CUSTOMER-MARKER' },
          status: 'open',
        },
      ],
    });
    await store.saveDraft(
      'leads',
      'lead-1',
      {
        name: 'ENCRYPTED-DRAFT-MARKER',
      },
      null,
    );
    await store.setSyncEnabled(true);
    await store.flush();
    await store.close();
  });
  await page.reload();
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const store = await openWorkspaceStore({
      scope: { userId: 'fixture-user', organizationId: 'fixture-org' },
      access: { kind: 'fixture' },
    });
    const rows = await store.list('leads');
    const draft = await store.getDraft('leads', 'lead-1');
    const settings = await store.getSettings();
    const cursor = await store.getCursor();
    const databases = await indexedDB.databases();
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(databases[0].name);
      request.onsuccess = () => resolve(request.result);
    });
    const raw = await new Promise((resolve) => {
      const tx = db.transaction('rows');
      const request = tx.objectStore('rows').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    const key = await new Promise((resolve) => {
      const tx = db.transaction('keys');
      const request = tx.objectStore('keys').get('encryption');
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    await store.close();
    return {
      record: rows[0].data.name,
      draft: draft.data.name,
      settings,
      cursor,
      rawContainsPayload: JSON.stringify(raw).includes('ENCRYPTED-'),
      nonExtractable: !key.extractable,
      encrypted: raw.every(
        (row) =>
          row.ciphertext instanceof ArrayBuffer &&
          row.iv.byteLength === 12 &&
          !('json' in row),
      ),
    };
  });
  assert.deepEqual(result, {
    record: 'ENCRYPTED-CUSTOMER-MARKER',
    draft: 'ENCRYPTED-DRAFT-MARKER',
    settings: { syncEnabled: true },
    cursor: 'c1',
    rawContainsPayload: false,
    nonExtractable: true,
    encrypted: true,
  });
});

test('Chromium keeps fixture, account and organization scopes isolated', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = {
      userId: '00000000-0000-0000-0000-000000000001',
      organizationId: '00000000-0000-0000-0000-000000000002',
    };
    const original = await openWorkspaceStore({
      scope,
      access: { kind: 'fixture' },
    });
    await original.saveDraft('leads', 'one', { name: 'Only A' }, null);
    const results = [];
    for (const other of [
      { scope: { ...scope, userId: 'user-b' }, access: { kind: 'fixture' } },
      {
        scope: { ...scope, organizationId: 'org-b' },
        access: { kind: 'fixture' },
      },
      {
        scope,
        access: {
          kind: 'verified',
          fingerprint: 'a'.repeat(64),
          getAuthority: () => ({
            scope,
            fingerprint: 'a'.repeat(64),
            issuedAt: Date.now() - 1000,
            expiresAt: Date.now() + 100000,
            capabilities: [
              {
                module: 'leads',
                scope: { kind: 'organization' },
                actions: ['draft:read'],
              },
            ],
          }),
        },
      },
    ]) {
      const store = await openWorkspaceStore(other);
      results.push(await store.getDraft('leads', 'one'));
      await store.close();
    }
    await original.close();
    return results;
  });
  assert.deepEqual(result, [null, null, null]);
});

test('Chromium interrupted batches atomically preserve prior records, tombstones and cursor', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = { userId: 'user-a', organizationId: 'org-a' };
    const store = await openWorkspaceStore({
      scope,
      access: { kind: 'fixture' },
    });
    const upsert = (id, revision) => ({
      kind: 'upsert',
      module: 'leads',
      id,
      revision,
      data: { name: id },
    });
    await store.applyChangeBatch({
      scope,
      expectedCursor: null,
      nextCursor: 'c1',
      changes: [upsert('lead-1', 1)],
    });
    await store.saveDraft('leads', 'lead-1', { name: 'Offline draft' }, null);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === 'rows' && value.id === 'interrupt')
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {}
        });
      return request;
    };
    let rejected = false;
    try {
      await store.applyChangeBatch({
        scope,
        expectedCursor: 'c1',
        nextCursor: 'c2',
        changes: [
          { kind: 'delete', module: 'leads', id: 'lead-1', revision: 2 },
          upsert('interrupt', 1),
        ],
      });
    } catch {
      rejected = true;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    const state = {
      rejected,
      cursor: await store.getCursor(),
      record: (await store.get('leads', 'lead-1'))?.revision,
      interrupted: await store.get('leads', 'interrupt'),
      draft: (await store.getDraft('leads', 'lead-1')).data.name,
    };
    await store.applyChangeBatch({
      scope,
      expectedCursor: 'c1',
      nextCursor: 'c3',
      changes: [{ kind: 'delete', module: 'leads', id: 'lead-1', revision: 3 }],
    });
    await store.applyChangeBatch({
      scope,
      expectedCursor: 'c3',
      nextCursor: 'c4',
      changes: [upsert('lead-1', 2)],
    });
    state.deletedRemainsDeleted = (await store.get('leads', 'lead-1')) === null;
    await store.close();
    return state;
  });
  assert.deepEqual(result, {
    rejected: true,
    cursor: 'c1',
    record: 1,
    interrupted: null,
    draft: 'Offline draft',
    deletedRemainsDeleted: true,
  });
});

test('Chromium rejects tampered authenticated metadata and lost encryption keys without resetting data', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const options = {
      scope: { userId: 'user-a', organizationId: 'org-a' },
      access: { kind: 'fixture' },
    };
    const store = await openWorkspaceStore(options);
    await store.saveDraft('leads', 'one', { name: 'Private draft' }, null);
    const [{ name }] = await indexedDB.databases();
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('rows', 'readwrite');
      const rows = tx.objectStore('rows');
      const request = rows.get(['draft', 'leads', 'one']);
      request.onsuccess = () =>
        rows.put({ ...request.result, status: 'tampered' });
      tx.oncomplete = resolve;
    });
    let integrityRejected = false;
    try {
      await store.getDraft('leads', 'one');
    } catch {
      integrityRejected = true;
    }
    await store.close();
    await new Promise((resolve) => {
      const tx = db.transaction('keys', 'readwrite');
      tx.objectStore('keys').delete('encryption');
      tx.oncomplete = resolve;
    });
    db.close();
    let lostKeyRejected = false;
    try {
      await openWorkspaceStore(options);
    } catch {
      lostKeyRejected = true;
    }
    return { integrityRejected, lostKeyRejected };
  });
  assert.deepEqual(result, { integrityRejected: true, lostKeyRejected: true });
});

test('Chromium attachment vault persists authenticated bytes and rejects altered handles across reload', async (t) => {
  const page = await pageFor(t);
  const handle = await page.evaluate(async () => {
    const { createDeviceScope } = await import('/platform/device-policy.ts');
    const { createBrowserAttachmentVault } =
      await import('/platform/attachment-vault.web.ts');
    const owner = createDeviceScope({
      scope: { userId: 'user-a', organizationId: 'org-a' },
      access: { kind: 'fixture' },
    });
    const vault = createBrowserAttachmentVault(owner);
    const attachment = await vault.save(
      new TextEncoder().encode('%PDF-1.7 encrypted fixture only'),
      'fixture.pdf',
      'application/pdf',
    );
    owner.close();
    await vault.close();
    return attachment;
  });
  await page.reload();
  const result = await page.evaluate(async (handle) => {
    const { createDeviceScope } = await import('/platform/device-policy.ts');
    const { createBrowserAttachmentVault } =
      await import('/platform/attachment-vault.web.ts');
    const options = {
      scope: { userId: 'user-a', organizationId: 'org-a' },
      access: { kind: 'fixture' },
    };
    const owner = createDeviceScope(options);
    const vault = createBrowserAttachmentVault(owner);
    const text = new TextDecoder().decode(await vault.read(handle));
    let metadataRejected = false;
    try {
      await vault.read({ ...handle, name: 'forged.pdf' });
    } catch {
      metadataRejected = true;
    }
    const other = createDeviceScope({
      ...options,
      scope: { ...options.scope, organizationId: 'org-b' },
    });
    const otherVault = createBrowserAttachmentVault(other);
    let scopeRejected = false;
    try {
      await otherVault.read(handle);
    } catch {
      scopeRejected = true;
    }
    owner.close();
    await vault.close();
    other.close();
    await otherVault.close();
    return { text, metadataRejected, scopeRejected };
  }, handle);
  assert.deepEqual(result, {
    text: '%PDF-1.7 encrypted fixture only',
    metadataRejected: true,
    scopeRejected: true,
  });
});

test('two Chromium tabs use editor-supplied revisions and cannot overwrite each other', async (t) => {
  const first = await pageFor(t);
  const second = await first.context().newPage();
  await second.goto(origin);
  const initialize = async (seed) => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const store = await openWorkspaceStore({
      scope: { userId: 'editor-user', organizationId: 'editor-org' },
      access: { kind: 'fixture' },
    });
    if (seed)
      await store.saveDraft(
        'quotations',
        'draft',
        { amount: '0.', note: 'Original' },
        null,
      );
    const draft = await store.getDraft('quotations', 'draft');
    window.editing = {
      store,
      editor: store.createDraftEditor('quotations', 'draft', draft.revision),
    };
  };
  await first.evaluate(initialize, true);
  await second.evaluate(initialize, false);
  const save = async (note) => {
    try {
      const draft = await window.editing.editor.save({ amount: '-', note });
      return { ok: true, revision: draft.revision, note };
    } catch (error) {
      return { ok: false, name: error.name, note };
    }
  };
  const results = await Promise.all([
    first.evaluate(save, 'First tab'),
    second.evaluate(save, 'Second tab'),
  ]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(
    results.find((result) => !result.ok).name,
    'WorkspaceDraftConflictError',
  );
  const winner = results.find((result) => result.ok).note;
  const loser = results[0].ok ? second : first;
  const state = await loser.evaluate(async () => {
    const draft = await window.editing.store.getDraft('quotations', 'draft');
    let staleRejected = false;
    let flushBlocked = false;
    try {
      await window.editing.editor.save({ note: 'Delayed stale attempt' });
    } catch {
      staleRejected = true;
    }
    try {
      await window.editing.store.flush();
    } catch {
      flushBlocked = true;
    }
    await window.editing.editor.discard();
    await window.editing.store.flush();
    return {
      data: draft.data,
      revision: draft.revision,
      staleRejected,
      flushBlocked,
    };
  });
  assert.deepEqual(state, {
    data: { amount: '-', note: winner },
    revision: 2,
    staleRejected: true,
    flushBlocked: true,
  });
  await Promise.all([
    first.evaluate(() => window.editing.store.close()),
    second.evaluate(() => window.editing.store.close()),
  ]);
});

test('Chromium domain snapshots and deltas commit string checkpoints, tombstones and drafts atomically', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = { userId: 'feed-user', organizationId: 'feed-org' };
    const options = { scope, access: { kind: 'fixture' } };
    const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
    const cursor = (revision) => ({ generation: id(1), revision });
    const records = [2, 3].map((n) => ({
      id: id(n),
      body: JSON.stringify({ name: 'Record ' + n }),
    }));
    const store = await openWorkspaceStore(options);
    await store.replaceSnapshot({
      scope,
      domain: 'lead',
      expected: null,
      next: cursor('9007199254740993'),
      records,
    });
    await store.replaceSnapshot({
      scope,
      domain: 'invoice',
      expected: null,
      next: cursor('2'),
      records: [],
    });
    await store.saveDraft('leads', id(3), { amount: '0.', note: '' }, null);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === 'rows' && value.id === id(4))
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {}
        });
      return request;
    };
    let interrupted = false;
    const batch = {
      scope,
      domain: 'lead',
      expected: cursor('9007199254740993'),
      next: cursor('9007199254740995'),
      upsertIds: [id(4)],
      deleteIds: [id(3)],
      records: [{ id: id(4), body: '{"name":"New"}' }],
    };
    try {
      await store.applyDelta(batch);
    } catch {
      interrupted = true;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    const rollback = {
      cursor: await store.cursor('lead'),
      oldPresent: !!(await store.get('leads', id(3))),
      newAbsent: (await store.get('leads', id(4))) === null,
    };
    await store.applyDelta(batch);
    let sameRevisionRejected = false;
    try {
      await store.replaceSnapshot({
        scope,
        domain: 'lead',
        expected: batch.next,
        next: batch.next,
        records: [],
      });
    } catch {
      sameRevisionRejected = true;
    }
    await store.close();
    const reopened = await openWorkspaceStore(options);
    const state = {
      interrupted,
      rollback,
      sameRevisionRejected,
      cursor: await reopened.cursor('lead'),
      invoiceCursor: await reopened.cursor('invoice'),
      deleted: (await reopened.get('leads', id(3))) === null,
      draft: (await reopened.getDraft('leads', id(3))).data,
    };
    await reopened.close();
    return state;
  });
  const cursor = (revision) => ({
    generation: '00000000-0000-0000-0000-000000000001',
    revision,
  });
  assert.deepEqual(result, {
    interrupted: true,
    rollback: {
      cursor: cursor('9007199254740993'),
      oldPresent: true,
      newAbsent: true,
    },
    sameRevisionRejected: true,
    cursor: cursor('9007199254740995'),
    invoiceCursor: cursor('2'),
    deleted: true,
    draft: { amount: '0.', note: '' },
  });
});

test('Chromium upgrades authenticated legacy drafts without losing raw partial fields', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = { userId: 'migration-user', organizationId: 'migration-org' };
    const options = { scope, access: { kind: 'fixture' } };
    const store = await openWorkspaceStore(options);
    await store.saveDraft(
      'leads',
      'legacy',
      { amount: '.', quantity: '-', title: '' },
      null,
    );
    await store.close();
    const [{ name }] = await indexedDB.databases();
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    const key = await new Promise((resolve) => {
      const request = db
        .transaction('keys')
        .objectStore('keys')
        .get('encryption');
      request.onsuccess = () => resolve(request.result);
    });
    const legacy = {
      kind: 'draft',
      module: 'leads',
      id: 'legacy',
      status: 'draft',
      revision: 0,
      updatedAt: 2000,
      deleted: 0,
    };
    const aad = new TextEncoder().encode(
      JSON.stringify([
        JSON.stringify(['fixture', scope.userId, scope.organizationId]),
        legacy.kind,
        legacy.module,
        legacy.id,
        legacy.status,
        legacy.revision,
        legacy.updatedAt,
        legacy.deleted,
      ]),
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      new TextEncoder().encode('{"amount":".","quantity":"-","title":""}'),
    );
    await new Promise((resolve) => {
      const tx = db.transaction('rows', 'readwrite');
      tx.objectStore('rows').put({ ...legacy, iv, ciphertext });
      tx.oncomplete = resolve;
    });
    db.close();
    const upgraded = await openWorkspaceStore(options);
    const draft = await upgraded.getDraft('leads', 'legacy');
    const next = await upgraded.saveDraft(
      'leads',
      'legacy',
      { ...draft.data, title: 'After upgrade' },
      draft.revision,
    );
    await upgraded.close();
    return {
      revision: draft.revision,
      data: draft.data,
      nextRevision: next.revision,
    };
  });
  assert.deepEqual(result, {
    revision: 1,
    data: { amount: '.', quantity: '-', title: '' },
    nextRevision: 2,
  });
});

test('Chromium retirement during encryption rejects a late feed commit and new feed metadata is authenticated', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const scope = { userId: 'retire-user', organizationId: 'retire-org' };
    const options = { scope, access: { kind: 'fixture' } };
    const id = '00000000-0000-0000-0000-000000000002';
    const cursor = (revision) => ({
      generation: '00000000-0000-0000-0000-000000000001',
      revision,
    });
    const store = await openWorkspaceStore(options);
    await store.replaceSnapshot({
      scope,
      domain: 'lead',
      expected: null,
      next: cursor('1'),
      records: [{ id, body: '{"name":"Original"}' }],
    });
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let started;
    let release;
    const begun = new Promise((resolve) => {
      started = resolve;
    });
    crypto.subtle.encrypt = (...args) =>
      new Promise((resolve) => {
        release = () => resolve(encrypt(...args));
        started();
      });
    const saving = store
      .replaceSnapshot({
        scope,
        domain: 'lead',
        expected: cursor('1'),
        next: cursor('2'),
        records: [{ id, body: '{"name":"Must not commit"}' }],
      })
      .then(
        () => false,
        () => true,
      );
    await begun;
    const closing = store.close();
    crypto.subtle.encrypt = encrypt;
    release();
    const rejected = await saving;
    await closing;
    const reopened = await openWorkspaceStore(options);
    const preserved = {
      name: (await reopened.get('leads', id)).data.name,
      cursor: await reopened.cursor('lead'),
    };
    const [{ name }] = await indexedDB.databases();
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('rows', 'readwrite');
      const rows = tx.objectStore('rows');
      const request = rows.get(['record', 'leads', id]);
      request.onsuccess = () =>
        rows.put({ ...request.result, feed: cursor('999') });
      tx.oncomplete = resolve;
    });
    let metadataRejected = false;
    try {
      await reopened.get('leads', id);
    } catch {
      metadataRejected = true;
    }
    db.close();
    await reopened.close();
    return { rejected, preserved, metadataRejected };
  });
  assert.deepEqual(result, {
    rejected: true,
    preserved: {
      name: 'Original',
      cursor: {
        generation: '00000000-0000-0000-0000-000000000001',
        revision: '1',
      },
    },
    metadataRejected: true,
  });
});

test('Chromium tombstone tokens reject stale initially-empty editors and permit explicit recreation', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const options = {
      scope: {
        userId: 'empty-editor-user',
        organizationId: 'empty-editor-org',
      },
      access: { kind: 'fixture' },
    };
    const first = await openWorkspaceStore(options);
    const second = await openWorkspaceStore(options);
    const empty = await first.getDraftState('leads', 'draft');
    const stale = first.createDraftEditor('leads', 'draft', empty.revision);
    await second.saveDraft(
      'leads',
      'draft',
      { name: 'Created elsewhere' },
      null,
    );
    await second.deleteDraft('leads', 'draft', 1);
    let rejected = false;
    try {
      await stale.save({ name: 'Stale blank editor' });
    } catch (error) {
      rejected = error.name === 'WorkspaceDraftConflictError';
    }
    const tombstone = await first.getDraftState('leads', 'draft');
    const fresh = first.createDraftEditor('leads', 'draft', tombstone.revision);
    const recreated = await fresh.save({ name: 'Explicit new editor' });
    await stale.discard();
    await first.flush();
    await first.close();
    await second.close();
    return {
      rejected,
      tombstone,
      revision: recreated.revision,
      name: recreated.data.name,
    };
  });
  assert.deepEqual(result, {
    rejected: true,
    tombstone: { draft: null, revision: 2 },
    revision: 3,
    name: 'Explicit new editor',
  });
});

test('Chromium encrypted register keysets scan each matching prefix once in every representative module', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const { readRegisterPage } = await import('/data/register-page.ts');
    const scope = {
      userId: 'query-user',
      organizationId: 'query-organization',
    };
    const store = await openWorkspaceStore({
      scope,
      access: { kind: 'fixture' },
    });
    const originalDecrypt = SubtleCrypto.prototype.decrypt;
    const originalContinue = IDBCursor.prototype.continue;
    let metrics;
    SubtleCrypto.prototype.decrypt = function (...args) {
      if (metrics) metrics.decrypts++;
      return originalDecrypt.apply(this, args);
    };
    IDBCursor.prototype.continue = function (...args) {
      if (metrics) metrics.cursorSteps++;
      return originalContinue.apply(this, args);
    };
    const observed = [];
    let cursor = null;
    try {
      for (const moduleKey of ['leads', 'projects', 'quotations']) {
        const nextCursor = moduleKey + '-unchanged';
        await store.applyChangeBatch({
          scope,
          expectedCursor: cursor,
          nextCursor,
          changes: Array.from({ length: 250 }, (_, n) => ({
            kind: 'upsert',
            module: moduleKey,
            id: 'row-' + String(n).padStart(4, '0'),
            revision: 1,
            data: {
              name: 'Interior ' + n,
              amount: '00113.0600',
              raw: 'किरण café 100% _ \\value',
            },
          })),
        });
        cursor = nextCursor;
        metrics = { decrypts: 0, cursorSteps: 0 };
        const found = await readRegisterPage(store, moduleKey, {
          search: 'interior',
          offset: 150,
          limit: 25,
          includeDrafts: false,
        });
        const matched = { ...metrics };
        metrics = { decrypts: 0, cursorSteps: 0 };
        const missing = await store.list(moduleKey, {
          search: 'absent-token',
          limit: 25,
        });
        observed.push({
          module: moduleKey,
          matched,
          missingMetrics: { ...metrics },
          missing: missing.length,
          ids: found.rows.map((entry) => entry.row.id),
          amount: found.rows[0].row.data.amount,
          raw: found.rows[0].row.data.raw,
          hasMore: found.hasMore,
          cursor: await store.getCursor(),
        });
        metrics = undefined;
      }
    } finally {
      SubtleCrypto.prototype.decrypt = originalDecrypt;
      IDBCursor.prototype.continue = originalContinue;
      await store.close();
    }
    return observed;
  });
  for (const entry of result) {
    assert.deepEqual(entry.matched, { decrypts: 200, cursorSteps: 200 });
    assert.deepEqual(entry.missingMetrics, { decrypts: 250, cursorSteps: 250 });
    assert.equal(entry.missing, 0);
    assert.deepEqual(
      entry.ids,
      Array.from(
        { length: 25 },
        (_, n) => 'row-' + String(n + 150).padStart(4, '0'),
      ),
    );
    assert.equal(entry.hasMore, true);
    assert.equal(entry.amount, '00113.0600');
    assert.equal(entry.raw, 'किरण café 100% _ \\value');
    assert.equal(entry.cursor, entry.module + '-unchanged');
  }
});

test('Chromium diary history keeps newest-first pages inside the exact project prefix', async (t) => {
  const page = await pageFor(t);
  const observed = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const store = await openWorkspaceStore({
      scope: { userId: 'diary-user', organizationId: 'diary-organization' },
      access: { kind: 'fixture' },
    });
    const moduleId = 'site_journals';
    const idPrefix = 'project-working-quotation:';
    const days = Array.from({ length: 61 }, (_, index) =>
      new Date(Date.UTC(2028, 0, index + 1)).toISOString().slice(0, 10),
    );
    try {
      for (const [index, date] of days.entries()) {
        await store.saveDraft(
          moduleId,
          idPrefix + date,
          { work: index === 0 ? 'First inspection' : 'Site work' },
          null,
        );
      }
      await store.saveDraft(
        moduleId,
        'project-working-quotation-extra:2028-05-01',
        { work: 'First inspection for ' + idPrefix },
        null,
      );
      const deleted = idPrefix + days.at(-1);
      await store.deleteDraft(moduleId, deleted, 1);
      const ids = async (query) =>
        (await store.listDrafts(moduleId, query)).map(({ id }) => id);
      const descending = { idPrefix, order: 'desc' };
      const first = await ids({ ...descending, limit: 25 });
      return {
        first,
        next: await ids({ ...descending, limit: 25, offset: 25 }),
        fromCursor: await ids({
          ...descending,
          limit: 25,
          after: first.at(-1),
        }),
        filtered: await ids({
          ...descending,
          search: 'first inspection',
          limit: 1,
        }),
        fromPrefix: await ids({ ...descending, after: idPrefix }),
        expected: days
          .slice(0, -1)
          .reverse()
          .map((day) => idPrefix + day),
      };
    } finally {
      await store.close();
    }
  });
  assert.deepEqual(observed.first, observed.expected.slice(0, 25));
  assert.deepEqual(observed.next, observed.expected.slice(25, 50));
  assert.deepEqual(observed.fromCursor, observed.next);
  assert.deepEqual(observed.filtered, [observed.expected.at(-1)]);
  assert.deepEqual(observed.fromPrefix, []);
});

test('Chromium keysets keep nonmatching drafts shadowed and reject authority loss during decryption', async (t) => {
  const page = await authorityPage(t);
  const result = await page.evaluate(async () => {
    const { openWorkspaceStore } = await import('/data/workspace-store.web.ts');
    const { readRegisterPage } = await import('/data/register-page.ts');
    const f = window.authorityFixture;
    const grant = f.grant('a', 0, [
      'record:read',
      'projection:replace',
      'draft:read',
      'draft:write',
    ]);
    let current = grant;
    const options = f.options(grant);
    const store = await openWorkspaceStore({
      ...options,
      access: { ...options.access, getAuthority: () => current },
    });
    await store.replaceSnapshot(
      f.snapshot(
        grant,
        Array.from({ length: 60 }, (_, n) => [
          n + 100,
          'Old searchable ' + n,
          22,
        ]),
        null,
        '9007199254740993',
      ),
    );
    await store.saveDraft(
      'leads',
      f.id(151),
      { name: 'Renamed local draft' },
      null,
    );
    const visible = await readRegisterPage(store, 'leads', {
      search: 'old',
      offset: 49,
      limit: 5,
    });
    const after = await store.list('leads', {
      search: 'old',
      after: f.id(151),
      offset: 1,
      limit: 2,
    });
    const cursor = await store.cursor('lead');
    const originalDecrypt = SubtleCrypto.prototype.decrypt;
    SubtleCrypto.prototype.decrypt = function (...args) {
      current = null;
      return originalDecrypt.apply(this, args);
    };
    let rejected = false;
    try {
      await store.list('leads', { search: 'missing', after: f.id(100) });
    } catch {
      rejected = true;
    } finally {
      SubtleCrypto.prototype.decrypt = originalDecrypt;
      await store.close();
    }
    return {
      visible: visible.rows.map((entry) => entry.row.id),
      after: after.map((row) => row.id),
      cursor,
      rejected,
    };
  });
  const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
  assert.deepEqual(result.visible, [149, 150, 152, 153, 154].map(id));
  assert.deepEqual(result.after, [153, 154].map(id));
  assert.equal(result.cursor.revision, '9007199254740993');
  assert.equal(result.rejected, true);
});

test(
  'Chromium attachment close does not wait for a queued open',
  { timeout: 20_000 },
  async (t) => {
    const page = await pageFor(t);

    try {
      await page.evaluate(() => {
        const state = {
          stopped: false,
          failure: null,
          openRequested: false,
          deleteBlocked: false,
          deleteFinished: false,
          closed: false,
          verified: false,
          saveOutcome: 'pending',
          rows: null,
          originalOpen: IDBFactory.prototype.open,
        };
        window.attachmentCloseFixture = state;

        void (async () => {
          const { createDeviceScope } =
            await import('/platform/device-policy.ts');
          const { createBrowserAttachmentVault } =
            await import('/platform/attachment-vault.web.ts');
          if (state.stopped) return;

          const scope = {
            userId: 'attachment-close-user',
            organizationId: 'attachment-close-org',
          };
          const hash = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(
              JSON.stringify(['fixture', scope.userId, scope.organizationId]),
            ),
          );
          if (state.stopped) return;

          const suffix = [...new Uint8Array(hash)]
            .map((value) => value.toString(16).padStart(2, '0'))
            .join('');
          state.name = `business-os-v3-attachments-${suffix}`;
          state.blocker = await new Promise((resolve, reject) => {
            const request = indexedDB.open(state.name, 1);
            request.onupgradeneeded = () =>
              request.result.createObjectStore('files', { keyPath: 'id' });
            request.onerror = () =>
              reject(new Error('Fixture database could not open'));
            request.onblocked = () =>
              reject(new Error('Fixture database unexpectedly blocked'));
            request.onsuccess = () => {
              if (state.stopped) {
                request.result.close();
                reject(new Error('Fixture setup stopped'));
                return;
              }
              resolve(request.result);
            };
          });
          if (state.stopped) {
            state.blocker.close();
            return;
          }

          state.owner = createDeviceScope({
            scope,
            access: { kind: 'fixture' },
          });
          state.vault = createBrowserAttachmentVault(state.owner);

          let reportBlocked;
          let reportFailure;
          const blocked = new Promise((resolve, reject) => {
            reportBlocked = resolve;
            reportFailure = reject;
          });
          const deletion = indexedDB.deleteDatabase(state.name);
          state.deleted = new Promise((resolve, reject) => {
            deletion.onblocked = () => {
              state.deleteBlocked = true;
              reportBlocked();
            };
            deletion.onerror = () => {
              const error = new Error('Fixture deletion failed');
              reportFailure(error);
              reject(error);
            };
            deletion.onsuccess = () => {
              state.deleteFinished = true;
              reportBlocked();
              resolve();
            };
          });
          void state.deleted.catch(() => {});
          await blocked;
          if (state.stopped) return;

          // Observe the real open request without replacing its result.
          IDBFactory.prototype.open = function (...args) {
            const request = Reflect.apply(state.originalOpen, this, args);
            if (args[0] === state.name) state.openRequested = true;
            return request;
          };

          state.saving = state.vault
            .save(
              new TextEncoder().encode('queued attachment fixture'),
              'queued.txt',
              'text/plain',
            )
            .then(
              () => {
                state.saveOutcome = 'unexpected-save';
              },
              () => {
                state.saveOutcome = 'rejected';
              },
            );
        })().catch(() => {
          state.failure = 'setup';
        });
      });

      await page.waitForFunction(
        () => {
          const state = window.attachmentCloseFixture;
          return state.openRequested || state.failure !== null;
        },
        undefined,
        { timeout: 5000 },
      );
      assert.deepEqual(
        await page.evaluate(() => {
          const state = window.attachmentCloseFixture;
          return {
            failure: state.failure,
            openRequested: state.openRequested,
            deleteBlocked: state.deleteBlocked,
            deleteFinished: state.deleteFinished,
          };
        }),
        {
          failure: null,
          openRequested: true,
          deleteBlocked: true,
          deleteFinished: false,
        },
      );

      await page.evaluate(() => {
        const state = window.attachmentCloseFixture;
        state.owner.close();
        state.closing = state.vault.close().then(
          () => {
            state.closed = true;
          },
          () => {
            state.failure = 'close';
          },
        );
      });
      await page.waitForFunction(
        () => {
          const state = window.attachmentCloseFixture;
          return state.closed || state.failure !== null;
        },
        undefined,
        { timeout: 5000 },
      );
      assert.deepEqual(
        await page.evaluate(() => {
          const state = window.attachmentCloseFixture;
          return {
            failure: state.failure,
            closed: state.closed,
            deleteFinished: state.deleteFinished,
          };
        }),
        { failure: null, closed: true, deleteFinished: false },
      );

      await page.evaluate(() => {
        const state = window.attachmentCloseFixture;
        IDBFactory.prototype.open = state.originalOpen;
        state.blocker.close();

        void (async () => {
          await state.deleted;
          await state.saving;
          await state.closing;
          if (state.stopped) return;

          state.verificationDb = await new Promise((resolve, reject) => {
            const request = indexedDB.open(state.name, 1);
            request.onupgradeneeded = () =>
              request.result.createObjectStore('files', { keyPath: 'id' });
            request.onerror = () =>
              reject(new Error('Fixture verification could not open'));
            request.onblocked = () =>
              reject(new Error('Fixture verification unexpectedly blocked'));
            request.onsuccess = () => {
              if (state.stopped) {
                request.result.close();
                reject(new Error('Fixture verification stopped'));
                return;
              }
              resolve(request.result);
            };
          });
          if (state.stopped) {
            state.verificationDb.close();
            return;
          }

          state.rows = await new Promise((resolve, reject) => {
            const tx = state.verificationDb.transaction('files', 'readonly');
            const request = tx.objectStore('files').count();
            let count;
            request.onsuccess = () => {
              count = request.result;
            };
            tx.oncomplete = () => resolve(count);
            tx.onabort = () =>
              reject(new Error('Fixture verification was aborted'));
            tx.onerror = () => reject(new Error('Fixture verification failed'));
          });
          state.verificationDb.close();
          if (state.stopped) return;

          await new Promise((resolve, reject) => {
            const request = indexedDB.deleteDatabase(state.name);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(new Error('Fixture cleanup failed'));
            request.onblocked = () =>
              reject(new Error('A late attachment connection remained open'));
          });
          state.verified = true;
        })().catch(() => {
          state.failure = 'verification';
        });
      });
      await page.waitForFunction(
        () => {
          const state = window.attachmentCloseFixture;
          return state.verified || state.failure !== null;
        },
        undefined,
        { timeout: 5000 },
      );
      assert.deepEqual(
        await page.evaluate(() => {
          const state = window.attachmentCloseFixture;
          return {
            failure: state.failure,
            verified: state.verified,
            saveOutcome: state.saveOutcome,
            rows: state.rows,
          };
        }),
        {
          failure: null,
          verified: true,
          saveOutcome: 'rejected',
          rows: 0,
        },
      );
    } finally {
      // Never await a blocked open/deletion during failure cleanup.
      // pageFor also closes this isolated browser context through t.after.
      await page.evaluate(() => {
        const state = window.attachmentCloseFixture;
        if (!state) return;
        state.stopped = true;
        IDBFactory.prototype.open = state.originalOpen;
        state.owner?.close();
        state.blocker?.close();
        state.verificationDb?.close();
        if (state.vault) void state.vault.close().catch(() => {});
      });
    }
  },
);
