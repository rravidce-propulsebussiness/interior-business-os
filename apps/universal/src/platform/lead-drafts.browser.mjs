// Actual Chromium IndexedDB + WebCrypto with synthetic live admission ports.
// This covers local persistence/lifetime boundaries, not a server or native device.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser;
let server;
let origin;
before(async () => {
  const directory = fileURLToPath(new URL('../', import.meta.url));
  const result = await build({
    absWorkingDir: directory,
    write: false,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    stdin: {
      resolveDir: directory,
      contents: `
        import {openWorkspaceStore} from './data/workspace-store.web.ts';
        import {admitLeadDraft} from './data/lead-draft-admission.ts';
        import {fixtureId,fixtureScope,syntheticEdit,syntheticReadParent} from './data/lead-draft-test-fixture.mjs';
        window.fixture={openWorkspaceStore,admitLeadDraft,id:fixtureId,scope:fixtureScope,syntheticEdit,syntheticReadParent};
      `,
    },
  });
  const script = result.outputFiles[0].text;
  server = createServer((request, response) => {
    response.writeHead(200, {
      'Content-Type':
        request.url === '/fixture.js' ? 'text/javascript' : 'text/html',
    });
    response.end(
      request.url === '/fixture.js'
        ? script
        : '<!doctype html><title>Encrypted draft fixture</title><script src="/fixture.js"></script>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BUSINESS_OS_BROWSER_EXECUTABLE,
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
  await page.evaluate(() => {
    const f = window.fixture;
    f.open = async (read = f.syntheticReadParent()) => {
      const store = await f.openWorkspaceStore(read.options);
      read.install(store);
      return { store, read };
    };
    f.attach = (store, read, patch = {}) => {
      const edit = f.syntheticEdit(read.parent, patch);
      return {
        ...edit,
        handle: f.admitLeadDraft(store, read.parent, edit.edit),
      };
    };
    f.denied = async (work) => {
      try {
        await work();
        return false;
      } catch {
        return true;
      }
    };
    f.database = async (scope = f.scope, namespace = 'verified') => {
      const identity = JSON.stringify([
        namespace,
        scope.userId,
        scope.organizationId,
      ]);
      const digest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(identity),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(
          `business-os-v3-${namespace}-${digest}`,
          1,
        );
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    };
    f.inspect = async (scope = f.scope, namespace = 'verified') => {
      const db = await f.database(scope, namespace);
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['rows', 'keys'], 'readonly');
          const rows = tx.objectStore('rows').getAll();
          const key = tx.objectStore('keys').get('encryption');
          tx.oncomplete = () => resolve({ rows: rows.result, key: key.result });
          tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    };
    f.put = async (value) => {
      const db = await f.database();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('rows', 'readwrite');
          tx.objectStore('rows').put(value);
          tx.oncomplete = resolve;
          tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    };
  });
  return page;
}

test('Chromium admitted raw draft is encrypted, durable and hidden until the exact fresh origin is installed', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const first = await f.open();
    f.attach(first.store, first.read);
    const data = {
      name: '',
      phone: '+',
      location: '  Raw\n',
      notes: 'Unique private draft 🪵\n  ',
    };
    await first.store.saveDraft('leads', f.id(11), data, null);
    await first.store.flush();
    const disk = await f.inspect();
    const row = disk.rows[0];
    const encrypted =
      row.json === undefined &&
      !new TextDecoder().decode(row.ciphertext).includes(data.notes);
    const nonExtractable =
      !disk.key.extractable &&
      (await f.denied(() => crypto.subtle.exportKey('raw', disk.key)));
    await first.store.close();
    const second = await f.open(f.syntheticReadParent({ issuedAt: 1000 }));
    const hiddenWithoutGrant = await f.denied(() =>
      second.store.getDraft('leads', f.id(11)),
    );
    f.attach(second.store, second.read);
    const loaded = await second.store.getDraftState('leads', f.id(11));
    const changed = await second.store.saveDraft(
      'leads',
      f.id(11),
      { ...data, notes: 'Next raw value' },
      loaded.revision,
    );
    await second.store.close();
    return {
      encrypted,
      nonExtractable,
      envelope: row.envelopeVersion,
      hiddenWithoutGrant,
      loaded,
      revision: changed.revision,
    };
  });
  assert.equal(result.encrypted, true);
  assert.equal(result.nonExtractable, true);
  assert.equal(result.envelope, 4);
  assert.equal(result.hiddenWithoutGrant, true);
  assert.equal(result.loaded.revision, 1);
  assert.deepEqual(result.loaded.draft.data, {
    name: '',
    phone: '+',
    location: '  Raw\n',
    notes: 'Unique private draft 🪵\n  ',
  });
  assert.equal(result.revision, 2);
});

test('Chromium envelope v4 authenticates every edit-origin field and rejects metadata grafts or downgrades', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const { store, read } = await f.open();
    f.attach(store, read);
    await store.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Authenticated bytes' },
      null,
    );
    const original = (await f.inspect()).rows[0];
    const patches = [
      (row) => {
        row.authorization.edit.fingerprint = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.enrollmentGeneration = f.id(92);
      },
      (row) => {
        row.authorization.edit.baseVersion++;
      },
      (row) => {
        row.authorization.edit.kind = 'other';
      },
      (row) => {
        row.authorization.branchId = f.id(22);
      },
      (row) => {
        row.authorization.fingerprint = 'b'.repeat(64);
      },
      (row) => {
        row.envelopeVersion = 3;
      },
      (row) => {
        delete row.authorization.edit;
      },
      (row) => {
        row.revision++;
      },
    ];
    const blocked = [];
    for (const patch of patches) {
      const changed = structuredClone(original);
      patch(changed);
      await f.put(changed);
      try {
        await store.getDraft('leads', f.id(11));
        blocked.push(false);
      } catch (error) {
        blocked.push(/integrity/.test(error.message));
      }
      await f.put(original);
    }
    const restored = await store.getDraft('leads', f.id(11));
    await store.close();
    return { blocked, notes: restored.data.notes };
  });
  assert.deepEqual(result.blocked, Array(9).fill(true));
  assert.equal(result.notes, 'Authenticated bytes');
});

test('Chromium existing v3 authority AAD remains byte-compatible and is not adopted as an edit draft', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const read = f.syntheticReadParent({
      capabilities: [
        {
          module: 'leads',
          domain: 'lead',
          projection: 'lead-root-v1',
          scope: { kind: 'organization' },
          actions: [
            'record:read',
            'projection:replace',
            'projection:delta',
            'draft:read',
            'draft:write',
          ],
        },
      ],
    });
    const { store } = await f.open(read);
    await store.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Legacy v3 bytes' },
      null,
    );
    const { rows, key } = await f.inspect();
    const row = rows[0];
    const aad = new TextEncoder().encode(
      JSON.stringify([
        JSON.stringify(['verified', f.scope.userId, f.scope.organizationId]),
        row.kind,
        row.module,
        row.id,
        row.status,
        row.revision,
        row.updatedAt,
        row.deleted,
        3,
        null,
        null,
        row.authorization.fingerprint,
        null,
        null,
        null,
      ]),
    );
    const decrypted = new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: row.iv, additionalData: aad },
        key,
        row.ciphertext,
      ),
    );
    // Write an independently encoded v3 envelope using the frozen legacy layout.
    row.iv = crypto.getRandomValues(new Uint8Array(12));
    row.ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: row.iv, additionalData: aad },
      key,
      new TextEncoder().encode('{"notes":"Independent old v3"}'),
    );
    await f.put(row);
    const acceptedLegacy = (await store.getDraft('leads', f.id(11))).data.notes;
    f.attach(store, read);
    const deniedAdoption = await f.denied(() =>
      store.saveDraft('leads', f.id(11), { notes: 'New origin' }, 1),
    );
    await store.close();
    return {
      envelope: row.envelopeVersion,
      decrypted,
      acceptedLegacy,
      deniedAdoption,
    };
  });
  assert.equal(result.envelope, 3);
  assert.equal(result.decrypted, '{"notes":"Legacy v3 bytes"}');
  assert.equal(result.acceptedLegacy, 'Independent old v3');
  assert.equal(result.deniedAdoption, true);
});

test('Chromium new origin metadata cannot expose, overwrite or delete retained draft revisions', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const { store, read } = await f.open();
    f.attach(store, read);
    await store.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Original origin' },
      null,
    );
    const outcomes = [];
    for (const patch of [
      { generation: f.id(92) },
      { fingerprint: 'f'.repeat(64) },
      { baseVersion: 8 },
      { branchId: null },
    ]) {
      f.attach(store, read, patch);
      const state = await store.getDraftState('leads', f.id(11));
      outcomes.push(
        state.draft === null &&
          state.revision === null &&
          (await f.denied(() =>
            store.saveDraft('leads', f.id(11), { notes: 'Recreated' }, null),
          )) &&
          (await f.denied(() => store.deleteDraft('leads', f.id(11), 1))),
      );
    }
    const disk = (await f.inspect()).rows[0];
    f.attach(store, read);
    const restored = await store.getDraft('leads', f.id(11));
    await store.close();
    const rotated = await f.open(
      f.syntheticReadParent({ fingerprint: 'b'.repeat(64), issuedAt: 1000 }),
    );
    f.attach(rotated.store, rotated.read);
    const readRotationHidden =
      (await rotated.store.getDraft('leads', f.id(11))) === null;
    await rotated.store.close();
    return {
      outcomes,
      revision: disk.revision,
      restored: restored.data.notes,
      readRotationHidden,
    };
  });
  assert.deepEqual(result.outcomes, [true, true, true, true]);
  assert.equal(result.revision, 1);
  assert.equal(result.restored, 'Original origin');
  assert.equal(result.readRotationHidden, true);
});

test('Chromium edit retirement during WebCrypto or IndexedDB commit leaves the prior durable draft intact', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const { store, read } = await f.open();
    let edit = f.attach(store, read);
    await store.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Durable prior input' },
      null,
    );
    const originalEncrypt = crypto.subtle.encrypt;
    crypto.subtle.encrypt = async function (...args) {
      const encrypted = await originalEncrypt.apply(this, args);
      edit.retire();
      return encrypted;
    };
    const cryptoDenied = await f.denied(() =>
      store.saveDraft('leads', f.id(11), { notes: 'Late encryption' }, 1),
    );
    crypto.subtle.encrypt = originalEncrypt;
    edit = f.attach(store, read);
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      const request = originalPut.call(this, value, ...args);
      if (this.name === 'rows' && value?.kind === 'draft')
        request.addEventListener('success', () => edit.retire());
      return request;
    };
    const transactionDenied = await f.denied(() =>
      store.saveDraft('leads', f.id(11), { notes: 'Late IDB transaction' }, 1),
    );
    IDBObjectStore.prototype.put = originalPut;
    f.attach(store, read);
    const saved = await store.getDraft('leads', f.id(11));
    const sticky = store.hasEverAdmittedEdit;
    await store.close();
    return { cryptoDenied, transactionDenied, saved, sticky };
  });
  assert.equal(result.cryptoDenied, true);
  assert.equal(result.transactionDenied, true);
  assert.equal(result.saved.revision, 1);
  assert.equal(result.saved.data.notes, 'Durable prior input');
  assert.equal(result.sticky, true);
});

test('Chromium late decryption and expired edit grants cannot return saved private input', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const { store, read } = await f.open();
    const edit = f.attach(store, read);
    await store.saveDraft('leads', f.id(11), { notes: 'Private input' }, null);
    const originalDecrypt = crypto.subtle.decrypt;
    crypto.subtle.decrypt = async function (...args) {
      const plaintext = await originalDecrypt.apply(this, args);
      edit.retire();
      return plaintext;
    };
    const lateDenied = await f.denied(() => store.getDraft('leads', f.id(11)));
    crypto.subtle.decrypt = originalDecrypt;
    f.attach(store, read, { expiresAt: 4000 });
    read.setTime(4000);
    const expiredDenied = await f.denied(() =>
      store.getDraft('leads', f.id(11)),
    );
    const activeRead = store.isActive();
    const sticky = store.hasEverAdmittedEdit;
    await store.close();
    return { lateDenied, expiredDenied, activeRead, sticky };
  });
  assert.deepEqual(result, {
    lateDenied: true,
    expiredDenied: true,
    activeRead: true,
    sticky: true,
  });
});

test('Chromium concurrent admitted editors use one encrypted CAS path and retain tombstone revisions', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const first = await f.open();
    const second = await f.open(first.read);
    f.attach(first.store, first.read);
    f.attach(second.store, second.read);
    const a = first.store.createDraftEditor('leads', f.id(11), null);
    const b = second.store.createDraftEditor('leads', f.id(11), null);
    const originalEncrypt = crypto.subtle.encrypt;
    let count = 0;
    let release;
    const together = new Promise((resolve) => {
      release = resolve;
    });
    crypto.subtle.encrypt = async function (...args) {
      const encrypted = await originalEncrypt.apply(this, args);
      if (++count === 2) release();
      await together;
      return encrypted;
    };
    const outcomes = await Promise.allSettled([
      a.save({ name: 'Editor A' }),
      b.save({ name: 'Editor B' }),
    ]);
    crypto.subtle.encrypt = originalEncrypt;
    const saved = await first.store.getDraftState('leads', f.id(11));
    await first.store.deleteDraft('leads', f.id(11), saved.revision);
    const deleted = await second.store.getDraftState('leads', f.id(11));
    const recreated = await second.store.saveDraft(
      'leads',
      f.id(11),
      { name: 'Explicit recreation' },
      deleted.revision,
    );
    await first.store.close();
    await second.store.close();
    return {
      statuses: outcomes.map((item) => item.status).sort(),
      savedRevision: saved.revision,
      deleted,
      recreatedRevision: recreated.revision,
    };
  });
  assert.deepEqual(result.statuses, ['fulfilled', 'rejected']);
  assert.equal(result.savedRevision, 1);
  assert.deepEqual(result.deleted, { draft: null, revision: 2 });
  assert.equal(result.recreatedRevision, 3);
});

test('Chromium fixture and foreign scope namespaces do not inherit a verified draft admission', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    const original = await f.open();
    f.attach(original.store, original.read);
    await original.store.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Verified only' },
      null,
    );
    const fixture = await f.openWorkspaceStore({
      scope: f.scope,
      access: { kind: 'fixture' },
    });
    const foreign = await f.open(
      f.syntheticReadParent({
        scope: { userId: f.id(3), organizationId: f.scope.organizationId },
      }),
    );
    f.attach(foreign.store, foreign.read);
    const empty =
      (await fixture.getDraft('leads', f.id(11))) === null &&
      (await foreign.store.getDraft('leads', f.id(11))) === null;
    const deniedFixture = await f.denied(() =>
      f.admitLeadDraft(
        fixture,
        original.read.parent,
        f.syntheticEdit(original.read.parent).edit,
      ),
    );
    await fixture.saveDraft(
      'leads',
      f.id(11),
      { notes: 'Fixture only', nullable: null },
      null,
    );
    const preserved = (await original.store.getDraft('leads', f.id(11))).data
      .notes;
    const names = (await indexedDB.databases()).map((entry) => entry.name);
    await original.store.close();
    await fixture.close();
    await foreign.store.close();
    return { empty, deniedFixture, preserved, count: names.length };
  });
  assert.deepEqual(result, {
    empty: true,
    deniedFixture: true,
    preserved: 'Verified only',
    count: 3,
  });
});
