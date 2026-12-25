// Real Chromium IndexedDB + WebCrypto, actual shared workspace/command engine,
// and explicitly synthetic live authority ports. No hosted or native proof.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser, server, origin;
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
      import {admitProjectGateDraft,discoverProjectGateDrafts} from './data/project-gate-draft-admission.ts';
      import {ProjectGateCommandAuthority} from './data/project-gate-command-authority.ts';
      import {openWorkspaceCommandStore} from './data/workspace-command-registry.ts';
      import {admitLeadDraft} from './data/lead-draft-admission.ts';
      import {syntheticReadParent,syntheticEdit} from './data/lead-draft-test-fixture.mjs';
      import * as gate from './data/project-gate-test-fixture.mjs';
      window.fixture={openWorkspaceStore,admitProjectGateDraft,discoverProjectGateDrafts,ProjectGateCommandAuthority,
        openWorkspaceCommandStore,admitLeadDraft,syntheticReadParent,syntheticEdit,...gate};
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
        : '<!doctype html><title>Encrypted gate fixture</title><script src="/fixture.js"></script>',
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
    f.open = async ({
      read = f.syntheticGateParent(),
      childOptions = {},
      identity = childOptions.purpose === 'receipt-recovery'
        ? undefined
        : { draftId: f.draftId, submissionId: f.submissionId },
      draft = true,
    } = {}) => {
      const store = await f.openWorkspaceStore(read.options);
      read.install(store);
      const child = f.syntheticGateAdmission(read.parent, childOptions);
      const handle = draft
        ? f.admitProjectGateDraft(
            store,
            read.parent,
            child.admission,
            identity?.draftId ?? f.draftId,
          )
        : null;
      const policy = new f.ProjectGateCommandAuthority(store, read.parent);
      const registration = policy.admitGrant(child.admission, identity);
      const commands = f.openWorkspaceCommandStore(store, read.options, policy);
      return { store, read, child, handle, policy, registration, commands };
    };
    f.denied = async (work) => {
      try {
        await work();
        return false;
      } catch {
        return true;
      }
    };
    f.defer = () => {
      let resolve;
      const promise = new Promise((done) => {
        resolve = done;
      });
      return { promise, resolve };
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
        (byte) => byte.toString(16).padStart(2, '0'),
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
    f.change = async (
      work,
      scope = f.scope,
      namespace = 'verified',
      stores = ['rows'],
    ) => {
      const db = await f.database(scope, namespace);
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(stores, 'readwrite');
          work(tx);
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

test('Chromium gate draft, exact command and immutable binding survive reopen as encrypted records', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    const body =
      '{ "values": ' +
      JSON.stringify(f.gateFields) +
      ', "target": {}, "projectId": "' +
      f.projectId +
      '", "operation": "gate_add" }';
    await first.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    await first.commands.enqueue(f.gateCommand({ body }));
    await first.store.flush();
    const disk = await f.inspect();
    const encrypted =
      disk.rows.length === 3 &&
      disk.rows.every(
        (row) =>
          row.json === undefined &&
          !new TextDecoder()
            .decode(row.ciphertext)
            .includes(f.gateFields.description),
      );
    const draft = disk.rows.find((row) => row.module === 'project-gate-drafts');
    const nonExtractable =
      !disk.key.extractable &&
      (await f.denied(() => crypto.subtle.exportKey('raw', disk.key)));
    const genericPrivateDenied = await f.denied(() =>
      first.store.getDraft('workspace-gate-submissions', f.draftId),
    );
    await first.store.close();
    const next = await f.open({
      read: f.syntheticGateParent({ issuedAt: 1000 }),
      identity: { draftId: f.draftId },
    });
    const retainedId = await next.commands.submissionForDraft(f.draftId);
    const lookupCannotDispatch =
      (await next.commands.next(3000)) === null &&
      (await f.denied(() => next.commands.get(f.submissionId)));
    const oldGuard = next.policy.captureDraftLookup(f.draftId).assertCurrent;
    next.policy.admitGrant(next.child.admission, {
      draftId: f.draftId,
      submissionId: retainedId,
    });
    const guardRetired = await f.denied(oldGuard);
    const retained = await next.commands.get(retainedId);
    const raw = await next.store.getDraftState(
      'project-gate-drafts',
      f.draftId,
    );
    await next.store.close();
    return {
      encrypted,
      nonExtractable,
      genericPrivateDenied,
      envelope: draft.envelopeVersion,
      revision: draft.revision,
      pointer: draft.authorization.submission,
      retainedId,
      lookupCannotDispatch,
      guardRetired,
      body: retained.body,
      raw: raw.draft.data,
      rawRevision: raw.revision,
      expectedBody: body,
    };
  });
  assert.equal(result.encrypted, true);
  assert.equal(result.nonExtractable, true);
  assert.equal(result.genericPrivateDenied, true);
  assert.equal(result.envelope, 5);
  assert.equal(result.revision, 2);
  assert.equal(result.rawRevision, 2);
  assert.deepEqual(result.pointer, { id: result.retainedId, revision: 1 });
  assert.equal(result.lookupCannotDispatch, true);
  assert.equal(result.guardRetired, true);
  assert.equal(result.body, result.expectedBody);
  assert.equal(result.raw.description, '  Door check  ');
  assert.equal(result.raw.notes, 'Raw\n  保留 🪵');
});

test('Chromium v5 authenticates gate origin and submission metadata while v4 lead bytes remain compatible', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    await current.commands.enqueue(f.gateCommand());
    const original = (await f.inspect()).rows.find(
      (row) => row.module === 'project-gate-drafts',
    );
    const mutations = [
      (row) => {
        row.authorization.edit.authorizationEpoch = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.projectIncarnation = f.id(82);
      },
      (row) => {
        row.authorization.edit.enrollmentGeneration = f.id(92);
      },
      (row) => {
        row.authorization.edit.fingerprint = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.projectId = f.id(32);
      },
      (row) => {
        row.authorization.branchId = f.id(22);
      },
      (row) => {
        row.authorization.fingerprint = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.submission.id = f.id(52);
      },
      (row) => {
        row.authorization.submission.revision = 2;
      },
      (row) => {
        delete row.authorization.submission;
      },
      (row) => {
        row.envelopeVersion = 4;
      },
      (row) => {
        row.revision++;
      },
      (row) => {
        row.authorization.edit.baseVersion = 7;
      },
    ];
    const rejected = [];
    for (const mutate of mutations) {
      const changed = structuredClone(original);
      mutate(changed);
      await f.change((tx) => tx.objectStore('rows').put(changed));
      rejected.push(
        await f.denied(() =>
          current.store.getDraft('project-gate-drafts', f.draftId),
        ),
      );
      await f.change((tx) => tx.objectStore('rows').put(original));
    }
    const restored = await current.store.getDraft(
      'project-gate-drafts',
      f.draftId,
    );
    await current.store.close();
    const legacyScope = { ...f.scope, userId: f.id(3) };
    const read = f.syntheticReadParent({ scope: legacyScope });
    const legacy = await f.openWorkspaceStore(read.options);
    read.install(legacy);
    const edit = f.syntheticEdit(read.parent, {
      leadId: f.id(11),
      branchId: f.branchId,
    });
    f.admitLeadDraft(legacy, read.parent, edit.edit);
    const raw = {
      name: '',
      phone: '+',
      location: '  未完成',
      notes: 'Legacy v4 exact\n',
    };
    await legacy.saveDraft('leads', f.id(11), raw, null);
    const disk = await f.inspect(legacyScope),
      row = disk.rows[0],
      auth = row.authorization;
    // This is the previously published v4 AAD sequence, written explicitly.
    const aad = [
      JSON.stringify([
        'verified',
        legacyScope.userId,
        legacyScope.organizationId,
      ]),
      row.kind,
      row.module,
      row.id,
      row.status,
      row.revision,
      row.updatedAt,
      row.deleted,
      4,
      row.feed?.generation ?? null,
      row.feed?.revision ?? null,
      auth.fingerprint,
      auth.projection ?? null,
      auth.branchId ?? null,
      auth.projectId ?? null,
      auth.edit.kind,
      auth.edit.fingerprint,
      auth.edit.enrollmentGeneration,
      auth.edit.baseVersion,
    ];
    const decoded = JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: row.iv,
            additionalData: new TextEncoder().encode(JSON.stringify(aad)),
          },
          disk.key,
          row.ciphertext,
        ),
      ),
    );
    await legacy.close();
    return {
      rejected,
      restored: restored.data,
      legacyVersion: row.envelopeVersion,
      decoded,
      raw,
    };
  });
  assert.deepEqual(result.rejected, Array(13).fill(true));
  assert.equal(result.restored.description, '  Door check  ');
  assert.equal(result.legacyVersion, 4);
  assert.deepEqual(result.decoded, result.raw);
});

test('Chromium two owners cannot append two submissions from the same saved capture', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    await first.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    const second = await f.open({
      identity: { draftId: f.draftId, submissionId: f.id(52) },
    });
    const reached = f.defer(),
      release = f.defer(),
      originalEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.encrypt = async (algorithm, key, bytes) => {
      const value = JSON.parse(new TextDecoder().decode(bytes));
      if (armed && value.version === 3 && value.entry?.id === f.submissionId) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return originalEncrypt(algorithm, key, bytes);
    };
    const failed = f.denied(() => first.commands.enqueue(f.gateCommand()));
    await reached.promise;
    await second.commands.enqueue(f.gateCommand({ id: f.id(52) }));
    release.resolve();
    const firstRejected = await failed;
    crypto.subtle.encrypt = originalEncrypt;
    const disk = await f.inspect(),
      draft = disk.rows.find((row) => row.module === 'project-gate-drafts');
    const ids = disk.rows
      .filter((row) => row.module === 'workspace-commands')
      .map((row) => row.id);
    second.policy.admitGrant(second.child.admission, { draftId: f.draftId });
    const retainedId = await second.commands.submissionForDraft(f.draftId);
    const blockedFlush = await f.denied(() => first.store.flush());
    await first.store.close();
    await second.store.close();
    return {
      firstRejected,
      blockedFlush,
      ids,
      retainedId,
      expectedId: f.id(52),
      draftRevision: draft.revision,
      pointer: draft.authorization.submission,
      rowCount: disk.rows.length,
    };
  });
  assert.equal(result.firstRejected, true);
  assert.equal(result.blockedFlush, true);
  assert.deepEqual(result.ids, [result.expectedId]);
  assert.equal(result.retainedId, result.expectedId);
  assert.equal(result.draftRevision, 2);
  assert.deepEqual(result.pointer, { id: result.expectedId, revision: 1 });
  assert.equal(result.rowCount, 3);
});

test('Chromium retirement during encryption prevents command/binding/pointer commit and retains the failure barrier', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    const reached = f.defer(),
      release = f.defer(),
      originalEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.encrypt = async (algorithm, key, bytes) => {
      const value = JSON.parse(new TextDecoder().decode(bytes));
      if (armed && value.version === 3) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return originalEncrypt(algorithm, key, bytes);
    };
    const rejected = f.denied(() => current.commands.enqueue(f.gateCommand()));
    await reached.promise;
    current.child.retire();
    release.resolve();
    const failed = await rejected;
    crypto.subtle.encrypt = originalEncrypt;
    const disk = await f.inspect();
    const hidden = await f.denied(() =>
      current.store.getDraft('project-gate-drafts', f.draftId),
    );
    const blockedFlush = await f.denied(() => current.store.flush());
    const sticky = current.store.hasEverAdmittedEdit;
    await current.store.close();
    return {
      failed,
      hidden,
      blockedFlush,
      sticky,
      rows: disk.rows.map((row) => ({
        module: row.module,
        revision: row.revision,
        pointer: row.authorization.submission ?? null,
      })),
    };
  });
  assert.equal(result.failed, true);
  assert.equal(result.hidden, true);
  assert.equal(result.blockedFlush, true);
  assert.equal(result.sticky, true);
  assert.deepEqual(result.rows, [
    { module: 'project-gate-drafts', revision: 1, pointer: null },
  ]);
});

test('Chromium receipt-only fresh authority can recover a sent historical original without draft or queued dispatch rights', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open(),
      original = f.gateCommand();
    await first.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    await first.commands.enqueue(original);
    await first.commands.claim(f.submissionId, 3000);
    await first.commands.hold(f.submissionId, 1);
    await first.store.close();
    const recovery = await f.open({
      read: f.syntheticGateParent({
        fingerprint: 'f'.repeat(64),
        issuedAt: 1000,
      }),
      childOptions: { purpose: 'receipt-recovery', generation: f.id(92) },
      draft: false,
    });
    const historical = await recovery.commands.get(f.submissionId);
    const delivery = recovery.policy.captureDelivery(historical, 'receipt');
    const noDraft = await f.denied(() =>
      recovery.store.getDraft('project-gate-drafts', f.draftId),
    );
    const noLookup = await f.denied(() =>
      recovery.commands.submissionForDraft(f.draftId),
    );
    const noDispatch =
      (await recovery.commands.next(3000)) === null &&
      (await f.denied(() => recovery.commands.claim(f.submissionId, 3000)));
    const noRetry = await f.denied(() =>
      recovery.commands.retryProvenUncommitted(f.submissionId, 1, 3000),
    );
    const wrongOriginal = f.gateReceipt({
      ...original,
      body: original.body + ' ',
    });
    const wrongDenied = await f.denied(() =>
      recovery.commands.confirm(wrongOriginal),
    );
    await recovery.commands.confirm(f.gateReceipt(original));
    const confirmed = await recovery.commands.get(f.submissionId),
      disk = await f.inspect();
    const draft = disk.rows.find((row) => row.module === 'project-gate-drafts');
    const sticky = recovery.store.hasEverAdmittedEdit;
    await recovery.store.close();
    return {
      noDraft,
      noLookup,
      noDispatch,
      noRetry,
      wrongDenied,
      sticky,
      state: confirmed.state,
      attempts: confirmed.attempts,
      exactBody: confirmed.body === original.body,
      generation: delivery.expected.enrollmentGeneration,
      expectedGeneration: f.id(92),
      incarnation: delivery.origin.projectIncarnation,
      expectedIncarnation: f.incarnation,
      draftRevision: draft.revision,
      deleted: draft.deleted,
    };
  });
  for (const name of [
    'noDraft',
    'noLookup',
    'noDispatch',
    'noRetry',
    'wrongDenied',
    'sticky',
    'exactBody',
  ])
    assert.equal(result[name], true, name);
  assert.equal(result.state, 'confirmed');
  assert.equal(result.attempts, 1);
  assert.equal(result.generation, result.expectedGeneration);
  assert.equal(result.incarnation, result.expectedIncarnation);
  assert.equal(result.draftRevision, 2);
  assert.equal(result.deleted, 0);
});

test('Chromium the authenticated draft pointer survives ordinary edits/deletion and detects binding-only loss', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    await current.commands.enqueue(f.gateCommand());
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      { ...f.gateFields, notes: 'New raw input' },
      2,
    );
    await current.store.deleteDraft('project-gate-drafts', f.draftId, 3);
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      4,
    );
    const before = (await f.inspect()).rows.find(
      (row) => row.module === 'project-gate-drafts',
    );
    await f.change((tx) =>
      tx
        .objectStore('rows')
        .delete(['draft', 'workspace-gate-submissions', f.draftId]),
    );
    current.policy.admitGrant(current.child.admission, { draftId: f.draftId });
    const noFalseAbsence = await f.denied(() =>
      current.commands.submissionForDraft(f.draftId),
    );
    current.policy.admitGrant(current.child.admission, {
      draftId: f.draftId,
      submissionId: f.id(52),
    });
    const noRebind = await f.denied(() =>
      current.commands.enqueue(f.gateCommand({ id: f.id(52) })),
    );
    const disk = await f.inspect();
    await current.store.close();
    return {
      beforeRevision: before.revision,
      pointer: before.authorization.submission,
      expectedId: f.submissionId,
      noFalseAbsence,
      noRebind,
      commandIds: disk.rows
        .filter((row) => row.module === 'workspace-commands')
        .map((row) => row.id),
    };
  });
  assert.equal(result.beforeRevision, 5);
  assert.deepEqual(result.pointer, { id: result.expectedId, revision: 1 });
  assert.equal(result.noFalseAbsence, true);
  assert.equal(result.noRebind, true);
  assert.deepEqual(result.commandIds, [result.expectedId]);
});

test('Chromium expiry during a delayed decrypt prevents raw gate data returning to the caller', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    const reached = f.defer(),
      release = f.defer(),
      originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.decrypt = async (algorithm, key, bytes) => {
      const raw = await originalDecrypt(algorithm, key, bytes);
      const metadata = JSON.parse(
        new TextDecoder().decode(algorithm.additionalData),
      );
      if (armed && metadata[2] === 'project-gate-drafts') {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return raw;
    };
    let exposed = false;
    const pending = current.store
      .getDraft('project-gate-drafts', f.draftId)
      .then(
        () => {
          exposed = true;
          return false;
        },
        () => true,
      );
    await reached.promise;
    current.read.setTime(9001);
    release.resolve();
    const rejected = await pending;
    crypto.subtle.decrypt = originalDecrypt;
    const laterDenied = await f.denied(() =>
      current.store.getDraft('project-gate-drafts', f.draftId),
    );
    const disk = await f.inspect(),
      stillReadOnlyParent = current.store.isActive(),
      sticky = current.store.hasEverAdmittedEdit;
    await current.store.close();
    return {
      exposed,
      rejected,
      laterDenied,
      stillReadOnlyParent,
      sticky,
      revision: disk.rows[0].revision,
    };
  });
  assert.equal(result.exposed, false);
  assert.equal(result.rejected, true);
  assert.equal(result.laterDenied, true);
  assert.equal(result.stillReadOnlyParent, true);
  assert.equal(result.sticky, true);
  assert.equal(result.revision, 1);
});

test('Chromium scope and fixture namespaces remain isolated; lost keys cannot silently replace retained gate state', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await current.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    const original = (await f.inspect()).rows[0];
    await current.store.close();
    const otherScope = { ...f.scope, userId: f.id(3) };
    const other = await f.open({
      read: f.syntheticGateParent({ scope: otherScope }),
    });
    const initiallyEmpty =
      (await other.store.getDraft('project-gate-drafts', f.draftId)) === null;
    await f.change((tx) => tx.objectStore('rows').put(original), otherScope);
    const copiedCiphertextDenied = await f.denied(() =>
      other.store.getDraft('project-gate-drafts', f.draftId),
    );
    await other.store.close();
    const fixture = await f.openWorkspaceStore({
      scope: f.scope,
      access: { kind: 'fixture' },
      now: () => 3000,
    });
    const fixtureEmpty =
      (await fixture.getDraft('project-gate-drafts', f.draftId)) === null;
    const fixturePrivateDenied = await f.denied(() =>
      fixture.getDraft('workspace-gate-submissions', f.draftId),
    );
    await fixture.close();
    await f.change(
      (tx) => tx.objectStore('keys').delete('encryption'),
      f.scope,
      'verified',
      ['keys'],
    );
    const reopenDenied = await f.denied(() => f.open());
    const after = await f.inspect();
    return {
      initiallyEmpty,
      copiedCiphertextDenied,
      fixtureEmpty,
      fixturePrivateDenied,
      reopenDenied,
      keyMissing: after.key === undefined,
      rowsRetained: after.rows.length === 1,
      sameCiphertext:
        Array.from(new Uint8Array(original.ciphertext)).join(',') ===
        Array.from(new Uint8Array(after.rows[0].ciphertext)).join(','),
    };
  });
  for (const [name, value] of Object.entries(result))
    assert.equal(value, true, name);
});

test('Chromium reopened gate discovery pages matching IDs only, without installing raw-draft access', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    for (let index = 1000; index < 1066; index++) {
      const recordId = f.id(index);
      f.admitProjectGateDraft(
        first.store,
        first.read.parent,
        first.child.admission,
        recordId,
      );
      await first.store.saveDraft(
        'project-gate-drafts',
        recordId,
        { notes: 'Unsubmitted private input ' + index },
        null,
      );
    }
    await first.store.deleteDraft('project-gate-drafts', f.id(1005), 1);
    const other = f.syntheticGateAdmission(first.read.parent, {
      fingerprint: 'e'.repeat(64),
    });
    f.admitProjectGateDraft(
      first.store,
      first.read.parent,
      other.admission,
      f.id(900),
    );
    await first.store.saveDraft(
      'project-gate-drafts',
      f.id(900),
      { notes: 'Different grant private input' },
      null,
    );
    await first.store.close();
    const next = await f.open({
      read: f.syntheticGateParent({ issuedAt: 1000 }),
      draft: false,
    });
    const directory = f.discoverProjectGateDrafts(
      next.store,
      next.read.parent,
      next.child.admission,
    );
    const beforeSticky = next.store.hasEverAdmittedEdit;
    const [a, b] = await Promise.all([
      directory.nextPage(),
      directory.nextPage(),
    ]);
    const hidden = await f.denied(() =>
      next.store.getDraft('project-gate-drafts', a.ids[0]),
    );
    const expected = Array.from({ length: 66 }, (_, index) =>
      f.id(1000 + index),
    ).filter((value) => value !== f.id(1005));
    const final = await directory.nextPage();
    directory.close();
    const closed = await f.denied(() => directory.nextPage());
    await next.store.close();
    return { a, b, final, hidden, beforeSticky, expected, closed };
  });
  assert.deepEqual([...result.a.ids, ...result.b.ids], result.expected);
  assert.deepEqual(Object.keys(result.a).sort(), ['done', 'ids']);
  assert.equal(result.a.ids.length, 63);
  assert.equal(result.a.done, false);
  assert.equal(result.b.done, true);
  assert.deepEqual(result.final, { ids: [], done: true });
  assert.equal(result.hidden, true);
  assert.equal(result.beforeSticky, false);
  assert.equal(result.closed, true);
});

test('Chromium gate discovery rejects late decrypted IDs and cannot renew a retired continuation', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    await first.store.saveDraft(
      'project-gate-drafts',
      f.draftId,
      f.gateFields,
      null,
    );
    await first.store.close();
    const next = await f.open({
      read: f.syntheticGateParent({ issuedAt: 1000 }),
      draft: false,
    });
    const directory = f.discoverProjectGateDrafts(
      next.store,
      next.read.parent,
      next.child.admission,
    );
    const reached = f.defer(),
      release = f.defer(),
      originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.decrypt = async (algorithm, key, bytes) => {
      const value = await originalDecrypt(algorithm, key, bytes);
      if (armed) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return value;
    };
    let exposed = false;
    const pending = directory.nextPage().then(
      () => {
        exposed = true;
        return false;
      },
      () => true,
    );
    await reached.promise;
    next.child.retire();
    release.resolve();
    const rejected = await pending;
    crypto.subtle.decrypt = originalDecrypt;
    const fresh = f.syntheticGateAdmission(next.read.parent);
    const replacement = f.discoverProjectGateDrafts(
      next.store,
      next.read.parent,
      fresh.admission,
    );
    const restored = await replacement.nextPage();
    const oldDenied = await f.denied(() => directory.nextPage());
    const changed = f.syntheticGateAdmission(next.read.parent, {
      generation: f.id(92),
    });
    const mismatched = f.discoverProjectGateDrafts(
      next.store,
      next.read.parent,
      changed.admission,
    );
    const mismatch = await mismatched.nextPage();
    const recovery = f.syntheticGateAdmission(next.read.parent, {
      purpose: 'receipt-recovery',
    });
    const recoveryDenied = await f.denied(() =>
      f.discoverProjectGateDrafts(
        next.store,
        next.read.parent,
        recovery.admission,
      ),
    );
    replacement.close();
    mismatched.close();
    await next.store.close();
    return {
      exposed,
      rejected,
      oldDenied,
      restored,
      mismatch,
      recoveryDenied,
      expectedId: f.draftId,
    };
  });
  assert.equal(result.exposed, false);
  assert.equal(result.rejected, true);
  assert.equal(result.oldDenied, true);
  assert.deepEqual(result.restored, { ids: [result.expectedId], done: true });
  assert.deepEqual(result.mismatch, { ids: [], done: true });
  assert.equal(result.recoveryDenied, true);
});
