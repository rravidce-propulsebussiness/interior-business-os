// Actual Chromium IndexedDB + WebCrypto and the existing production store and
// command adapter. Synthetic live policy ports isolate storage races; this is
// not a hosted issuer, canonical SQL proof, native device or production UI test.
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
        import {openWorkspaceCommandStore} from './data/workspace-command-registry.ts';
        import {admitLeadDraft} from './data/lead-draft-admission.ts';
        import {WorkspaceCommandAccessError} from './data/workspace-command-types.ts';
        import {sameOriginal} from './data/outbox.ts';
        import {fixtureId,fixtureScope,syntheticEdit,syntheticReadParent} from './data/lead-draft-test-fixture.mjs';
        window.fixture={openWorkspaceStore,openWorkspaceCommandStore,admitLeadDraft,WorkspaceCommandAccessError,
          sameOriginal,id:fixtureId,scope:fixtureScope,syntheticEdit,syntheticReadParent};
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
        : '<!doctype html><title>Encrypted completion fixture</title><script src="/fixture.js"></script>',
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
    f.denied = async (work) => {
      try {
        await work();
        return false;
      } catch {
        return true;
      }
    };
    f.fields = {
      name: ' Raw first name ',
      phone: '+91 90000',
      location: '  Pune\n',
      notes: 'Unique unsent \ud83e\udeb5\n  ',
    };
    f.freshFields = {
      name: 'Fresh server baseline',
      phone: '+91 90000',
      location: 'Pune',
      notes: 'Fresh server value only',
    };
    f.receipt = (entry) => {
      const body = JSON.parse(entry.body);
      return {
        scope: { ...entry.scope },
        id: entry.id,
        operation: entry.operation,
        body: entry.body,
        receipt: JSON.stringify({
          operation: 'lead_edit',
          submissionId: entry.id,
          leadId: body.leadId,
          baseVersion: body.baseVersion,
          committedVersion: body.baseVersion + 1,
        }),
      };
    };
    f.open = async (patch = {}) => {
      const read = f.syntheticReadParent({ issuedAt: patch.issuedAt ?? 0 });
      const store = await f.openWorkspaceStore(read.options);
      read.install(store);
      let selected;
      const state = { store, read, completionAllowed: true };
      const fail = () => {
        throw new f.WorkspaceCommandAccessError();
      };
      const current = () => read.parent.assertInstalled(store);
      const capture = (target) => () => {
        current();
        if (target !== selected) fail();
        target.handle.assertCurrent();
      };
      state.select = (next = {}) => {
        const edit = f.syntheticEdit(read.parent, next);
        const handle = f.admitLeadDraft(store, read.parent, edit.edit);
        const target = edit.proof.authority.target;
        selected = {
          edit,
          handle,
          fields: Object.freeze({ ...(next.fields ?? f.fields) }),
          origin: Object.freeze({
            kind: 'lead-edit-v1',
            readFingerprint: read.authority.fingerprint,
            editFingerprint: edit.proof.authority.fingerprint,
            enrollmentGeneration:
              edit.proof.authority.editEnrollment.generation,
            leadId: target.leadId,
            branchId: target.branchId,
            baseVersion: target.currentVersion,
          }),
        };
        return selected;
      };
      state.select(patch);
      const policy = {
        assertCurrent: current,
        admit(command) {
          const target = selected;
          const guard = capture(target);
          guard();
          const body = JSON.parse(command.body);
          if (
            body.leadId !== target.origin.leadId ||
            body.baseVersion !== target.origin.baseVersion
          )
            fail();
          return { origin: target.origin, assertCurrent: guard };
        },
        capture(action, envelope, next) {
          const target = selected;
          const guard = capture(target);
          guard();
          if (JSON.stringify(envelope.origin) !== JSON.stringify(target.origin))
            fail();
          if (next && !f.sameOriginal(envelope.entry, next)) fail();
          if (
            action === 'confirm' &&
            next?.receipt !== f.receipt(envelope.entry).receipt
          )
            fail();
          return guard;
        },
        captureDraftCompletion(envelope) {
          const target = selected;
          const guard = capture(target);
          guard();
          if (
            JSON.stringify(envelope.origin) !== JSON.stringify(target.origin) ||
            !state.completionAllowed
          )
            return null;
          return () => {
            guard();
            if (!state.completionAllowed) fail();
          };
        },
        captureDraftHandoff(envelope) {
          const target = selected;
          const guard = capture(target);
          guard();
          if (
            envelope.entry.state !== 'confirmed' ||
            envelope.entry.receipt !== f.receipt(envelope.entry).receipt ||
            target.origin.baseVersion !== envelope.origin.baseVersion + 1
          )
            fail();
          return {
            origin: target.origin,
            fields: target.fields,
            assertCurrent: guard,
          };
        },
      };
      state.commands = f.openWorkspaceCommandStore(store, read.options, policy);
      state.original = {
        scope: { ...f.scope },
        id: f.id(100),
        operation: 'lead_edit',
        body: JSON.stringify({
          leadId: f.id(11),
          baseVersion: selected.origin.baseVersion,
          fields: selected.fields,
        }),
      };
      state.saved = () => store.getDraftState('leads', f.id(11));
      state.prepare = async () => {
        await store.saveDraft('leads', f.id(11), selected.fields, null);
        await state.commands.enqueue(state.original);
        await state.commands.claim(state.original.id, 3000);
      };
      return state;
    };
    f.inspect = async () => {
      const identity = JSON.stringify([
        'verified',
        f.scope.userId,
        f.scope.organizationId,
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
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(`business-os-v3-verified-${digest}`, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('rows', 'readonly');
          const request = tx.objectStore('rows').getAll();
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    };
    f.pauseEncryption = (predicate) => {
      const original = crypto.subtle.encrypt.bind(crypto.subtle);
      const reached = Promise.withResolvers();
      const release = Promise.withResolvers();
      let paused = false;
      crypto.subtle.encrypt = async (...args) => {
        const value = JSON.parse(new TextDecoder().decode(args[2]));
        if (!paused && predicate(value)) {
          paused = true;
          reached.resolve();
          await release.promise;
        }
        return original(...args);
      };
      return {
        reached: reached.promise,
        release: () => release.resolve(),
        restore: () => {
          crypto.subtle.encrypt = original;
        },
      };
    };
  });
  return page;
}

test(
  'Chromium receipt completes an encrypted linked draft and fresh authority seeds only the new baseline at n+2',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      const confirmed = await owner.commands.confirm(f.receipt(owner.original));
      const oldState = await owner.saved();
      const disk = (await f.inspect()).find((row) => row.module === 'leads');
      const encrypted =
        disk.json === undefined &&
        !new TextDecoder()
          .decode(disk.ciphertext)
          .includes('lead-edit-completed-v1') &&
        !new TextDecoder().decode(disk.ciphertext).includes(f.fields.notes);
      owner.select({
        baseVersion: 8,
        fingerprint: 'f'.repeat(64),
        fields: f.freshFields,
      });
      const hidden = await owner.saved();
      const seeded = await owner.commands.beginDraftAfterConfirmation(f.id(11));
      const state = await owner.saved();
      await owner.store.flush();
      await owner.store.close();
      const reopened = await f.open({
        issuedAt: 1000,
        baseVersion: 8,
        fingerprint: 'f'.repeat(64),
        fields: f.freshFields,
      });
      const durable = await reopened.saved();
      await reopened.store.close();
      return {
        confirmed: confirmed.state,
        original: confirmed.body === owner.original.body,
        oldState,
        encrypted,
        envelope: disk.envelopeVersion,
        hidden,
        seeded,
        state,
        durable,
      };
    });
    assert.equal(result.confirmed, 'confirmed');
    assert.equal(result.original, true);
    assert.deepEqual(result.oldState, { draft: null, revision: 2 });
    assert.equal(result.encrypted, true);
    assert.equal(result.envelope, 4);
    assert.deepEqual(result.hidden, { draft: null, revision: null });
    assert.equal(result.seeded, true);
    assert.equal(result.state.revision, 3);
    assert.deepEqual(result.state.draft.data, {
      name: 'Fresh server baseline',
      phone: '+91 90000',
      location: 'Pune',
      notes: 'Fresh server value only',
    });
    assert.deepEqual(result.durable.draft.data, result.state.draft.data);
    assert.equal(result.durable.revision, 3);
  },
);

test(
  'Chromium completed marker stays terminal to an old grant even after rereading its revision',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      await owner.commands.confirm(f.receipt(owner.original));
      const state = await owner.saved();
      const editor = owner.store.createDraftEditor(
        'leads',
        f.id(11),
        state.revision,
      );
      const saveDenied = await f.denied(() => editor.save(f.fields));
      const deleteDenied = await f.denied(() =>
        owner.store.deleteDraft('leads', f.id(11), state.revision),
      );
      const after = await owner.saved();
      const receipt = (await owner.commands.get(owner.original.id)).state;
      await owner.store.close();
      return { saveDenied, deleteDenied, after, receipt };
    });
    assert.deepEqual(result, {
      saveDenied: true,
      deleteDenied: true,
      after: { draft: null, revision: 2 },
      receipt: 'confirmed',
    });
  },
);

test(
  'Chromium mandatory draft-image link rejects a command when another owner saves during encryption',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.store.saveDraft('leads', f.id(11), f.fields, null);
      const other = await f.open();
      const pause = f.pauseEncryption(
        (value) => value.entry?.state === 'queued',
      );
      const queued = owner.commands.enqueue(owner.original).then(
        () => false,
        () => true,
      );
      await pause.reached;
      try {
        await other.store.saveDraft(
          'leads',
          f.id(11),
          { ...f.fields, notes: 'Other editor input' },
          1,
        );
      } finally {
        pause.release();
      }
      const blocked = await queued;
      pause.restore();
      const saved = await other.saved();
      const noCommand = !(await f.inspect()).some(
        (row) => row.module === 'workspace-commands',
      );
      await owner.store.close();
      await other.store.close();
      return { blocked, noCommand, saved };
    });
    assert.equal(result.blocked, true);
    assert.equal(result.noCommand, true);
    assert.equal(result.saved.revision, 2);
    assert.equal(result.saved.draft.data.notes, 'Other editor input');
  },
);

test(
  'Chromium optional completion loses a cross-owner race without losing the confirmed receipt',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      const other = await f.open();
      const pause = f.pauseEncryption(
        (value) => value.kind === 'lead-edit-completed-v1',
      );
      const confirmation = owner.commands.confirm(f.receipt(owner.original));
      await pause.reached;
      try {
        await other.store.saveDraft(
          'leads',
          f.id(11),
          { ...f.fields, notes: 'Newer unsent input' },
          1,
        );
      } finally {
        pause.release();
      }
      const confirmed = await confirmation;
      pause.restore();
      const state = await other.saved();
      await owner.store.close();
      await other.store.close();
      return {
        confirmed: confirmed.state,
        original: confirmed.body === owner.original.body,
        state,
      };
    });
    assert.equal(result.confirmed, 'confirmed');
    assert.equal(result.original, true);
    assert.equal(result.state.revision, 2);
    assert.equal(result.state.draft.data.notes, 'Newer unsent input');
  },
);

test(
  'Chromium input failure after optional put aborts cleanup, retains receipt and keeps the explicit discard barrier',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      const editor = owner.store.createDraftEditor('leads', f.id(11), 1);
      const originalPut = IDBObjectStore.prototype.put;
      let optionalPuts = 0;
      let invalidRejected = false;
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = originalPut.call(this, value, ...args);
        if (
          this.name === 'rows' &&
          value.module === 'leads' &&
          value.deleted === 1
        ) {
          optionalPuts++;
          try {
            editor.save({ ...f.fields, notes: 42 });
          } catch {
            invalidRejected = true;
          }
        }
        return request;
      };
      let confirmed;
      try {
        confirmed = await owner.commands.confirm(f.receipt(owner.original));
      } finally {
        IDBObjectStore.prototype.put = originalPut;
      }
      const blockedFlush = await f.denied(() => owner.store.flush());
      const state = await owner.saved();
      await editor.discard();
      await owner.store.flush();
      await owner.store.close();
      return {
        confirmed: confirmed.state,
        optionalPuts,
        invalidRejected,
        blockedFlush,
        state,
      };
    });
    assert.equal(result.confirmed, 'confirmed');
    assert.equal(result.optionalPuts, 1);
    assert.equal(result.invalidRejected, true);
    assert.equal(result.blockedFlush, true);
    assert.equal(result.state.revision, 1);
    assert.equal(
      result.state.draft.data.notes,
      'Unique unsent \ud83e\udeb5\n  ',
    );
  },
);

test(
  'Chromium retired baseline attempts preserve marker/receipt and allow a later explicit fresh retry',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      await owner.commands.confirm(f.receipt(owner.original));
      const fresh = owner.select({
        baseVersion: 8,
        fingerprint: 'f'.repeat(64),
        fields: f.freshFields,
      });
      const pause = f.pauseEncryption(
        (value) => value.name === f.freshFields.name,
      );
      const handoff = owner.commands.beginDraftAfterConfirmation(f.id(11)).then(
        () => false,
        () => true,
      );
      await pause.reached;
      const activeDrain = f.denied(() => owner.store.flush());
      fresh.edit.retire();
      pause.release();
      const denied = await handoff;
      const runningDrainRejected = await activeDrain;
      pause.restore();
      const disk = await f.inspect();
      const draft = disk.find((row) => row.module === 'leads');
      const receipt = disk.find((row) => row.module === 'workspace-commands');
      const hidden = await f.denied(() => owner.saved());
      owner.select({
        baseVersion: 8,
        fingerprint: 'f'.repeat(64),
        fields: f.freshFields,
      });
      await owner.store.flush();
      const retried = await owner.commands.beginDraftAfterConfirmation(
        f.id(11),
      );
      const retryState = await owner.saved();
      await owner.store.close();
      return {
        denied,
        hidden,
        runningDrainRejected,
        retried,
        retryRevision: retryState.revision,
        draft: { revision: draft.revision, deleted: draft.deleted },
        receipt: receipt.status,
      };
    });
    assert.deepEqual(result, {
      denied: true,
      hidden: true,
      runningDrainRejected: true,
      retried: true,
      retryRevision: 3,
      draft: { revision: 2, deleted: 1 },
      receipt: 'confirmed',
    });
  },
);

test(
  'Chromium a failed baseline attempt cannot clear genuine input accepted during its encryption',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.prepare();
      const oldEditor = owner.store.createDraftEditor('leads', f.id(11), 1);
      await owner.commands.confirm(f.receipt(owner.original));
      owner.select({
        baseVersion: 8,
        fingerprint: 'f'.repeat(64),
        fields: f.freshFields,
      });
      const pause = f.pauseEncryption(
        (value) => value.name === f.freshFields.name,
      );
      const handoff = f.denied(() =>
        owner.commands.beginDraftAfterConfirmation(f.id(11)),
      );
      await pause.reached;
      const rawInputRejected = await f.denied(() =>
        oldEditor.save({
          ...f.fields,
          notes: 'Private unsaved input during handoff',
        }),
      );
      pause.release();
      const handoffRejected = await handoff;
      pause.restore();
      const inputBarrier = await f.denied(() => owner.store.flush());
      const marker = (await f.inspect()).find((row) => row.module === 'leads');
      await oldEditor.discard();
      await owner.store.flush();
      const retried = await owner.commands.beginDraftAfterConfirmation(
        f.id(11),
      );
      const state = await owner.saved();
      await owner.store.close();
      return {
        rawInputRejected,
        handoffRejected,
        inputBarrier,
        markerRevision: marker.revision,
        markerDeleted: marker.deleted,
        retried,
        revision: state.revision,
        notes: state.draft.data.notes,
      };
    });
    assert.deepEqual(result, {
      rawInputRejected: true,
      handoffRejected: true,
      inputBarrier: true,
      markerRevision: 2,
      markerDeleted: 1,
      retried: true,
      revision: 3,
      notes: 'Fresh server value only',
    });
  },
);

test(
  'Chromium older successful save cannot acknowledge a newer invalid input attempt from the same editor',
  { timeout: 15000 },
  async (t) => {
    const page = await pageFor(t);
    const result = await page.evaluate(async () => {
      const f = window.fixture;
      const owner = await f.open();
      await owner.store.saveDraft('leads', f.id(11), f.fields, null);
      const editor = owner.store.createDraftEditor('leads', f.id(11), 1);
      const pause = f.pauseEncryption(
        (value) => value.notes === 'Earlier accepted',
      );
      const first = editor.save({ ...f.fields, notes: 'Earlier accepted' });
      await pause.reached;
      let invalid = false;
      try {
        editor.save({ ...f.fields, notes: 42 });
      } catch {
        invalid = true;
      } finally {
        pause.release();
      }
      await first;
      pause.restore();
      const blocked = await f.denied(() => owner.store.flush());
      await editor.discard();
      await owner.store.flush();
      const state = await owner.saved();
      await owner.store.close();
      return { invalid, blocked, state };
    });
    assert.equal(result.invalid, true);
    assert.equal(result.blocked, true);
    assert.equal(result.state.revision, 2);
    assert.equal(result.state.draft.data.notes, 'Earlier accepted');
  },
);
