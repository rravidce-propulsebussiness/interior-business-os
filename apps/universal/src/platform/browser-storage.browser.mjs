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
  ['data/record-store.ts', new URL('../data/record-store.ts', import.meta.url)],
  ['data/draft-store.ts', new URL('../data/draft-store.ts', import.meta.url)],
  [
    'data/workspace-projection.ts',
    new URL('../data/workspace-projection.ts', import.meta.url),
  ],
  [
    'platform/attachment-vault.web.ts',
    new URL('./attachment-vault.web.ts', import.meta.url),
  ],
  ['platform/device-policy.ts', new URL('./device-policy.ts', import.meta.url)],
]);
let browser;
let server;
let origin;
before(async () => {
  server = createServer(async (request, response) => {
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
      const source = await readFile(file, 'utf8');
      const compiled = ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText;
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
    const scope = { userId: 'user-a', organizationId: 'org-a' };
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
          getLease: () => ({
            scope,
            issuedAt: 0,
            expiresAt: Date.now() + 100000,
            permissions: ['workspace:read'],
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
