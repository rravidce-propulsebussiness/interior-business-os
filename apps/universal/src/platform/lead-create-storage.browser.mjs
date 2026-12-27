// Real Chromium IndexedDB + WebCrypto, actual shared lead-create workspace engine,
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
      import {admitLeadCreateDraft,discoverLeadCreateDrafts} from './data/lead-create-draft-admission.ts';
      import {LeadCreateCommandAuthority} from './data/lead-create-command-authority.ts';
      import {LeadCommandAuthority} from './data/lead-command-authority.ts';
      import {LeadEditCommandAuthority} from './auth/lead-edit-command-authority.ts';
      import {openWorkspaceCommandStore} from './data/workspace-command-registry.ts';
      import {admitLeadDraft} from './data/lead-draft-admission.ts';
      import {syntheticReadParent,syntheticEdit} from './data/lead-draft-test-fixture.mjs';
      import {admitProjectGateDraft} from './data/project-gate-draft-admission.ts';
      import {ProjectGateCommandAuthority} from './data/project-gate-command-authority.ts';
      import * as gate from './data/project-gate-test-fixture.mjs';
      import * as create from './data/lead-create-test-fixture.mjs';
      window.fixture={openWorkspaceStore,admitLeadCreateDraft,discoverLeadCreateDrafts,LeadCreateCommandAuthority,
        LeadCommandAuthority,LeadEditCommandAuthority,openWorkspaceCommandStore,admitLeadDraft,syntheticReadParent,syntheticEdit,
        admitProjectGateDraft,ProjectGateCommandAuthority,gate,...create};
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
        : '<!doctype html><title>Encrypted lead capture fixture</title><script src="/fixture.js"></script>',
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
      read = f.syntheticCreateParent(),
      childOptions = {},
      draft = true,
      identity,
      router = false,
    } = {}) => {
      const store = await f.openWorkspaceStore(read.options);
      read.install(store);
      const child = f.syntheticCreateAdmission(read.parent, childOptions);
      const handle = draft
        ? f.admitLeadCreateDraft(store, read.parent, child.child)
        : null;
      const policy = new f.LeadCreateCommandAuthority(store, read.parent);
      const registration = policy.admitGrant(
        child.child,
        identity ??
          (childOptions.purpose && childOptions.purpose !== 'command'
            ? undefined
            : {
                draftId: childOptions.draftId ?? f.createDraftId,
                submissionId: f.createSubmissionId,
              }),
      );
      const edit = router
        ? new f.LeadEditCommandAuthority(store, read.parent)
        : null;
      const authority = router
        ? new f.LeadCommandAuthority({ edit, create: policy })
        : policy;
      const commands = f.openWorkspaceCommandStore(
        store,
        read.options,
        authority,
      );
      return {
        store,
        read,
        child,
        handle,
        policy,
        registration,
        authority,
        commands,
      };
    };
    f.save = (
      current,
      data = f.createRaw(),
      revision = null,
      id = f.createDraftId,
    ) => current.store.saveDraft('lead-create-drafts', id, data, revision);
    f.enqueue = (
      current,
      expectedRevision = 1,
      submissionId = f.createSubmissionId,
      draftId = f.createDraftId,
    ) =>
      current.commands.enqueueLeadCreate({
        draftId,
        submissionId,
        expectedRevision,
      });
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
    f.database = async (scope = f.createScope, namespace = 'verified') => {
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
    f.inspect = async (scope = f.createScope, namespace = 'verified') => {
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
      scope = f.createScope,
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

test('Chromium encrypted raw capture, canonical CREATE and immutable binding reopen without remapping', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open({ router: true }),
      raw = f.createRaw();
    await f.save(first, raw);
    const entry = await f.enqueue(first);
    await first.store.flush();
    const disk = await f.inspect(),
      draft = disk.rows.find((row) => row.module === 'lead-create-drafts');
    const encrypted =
      disk.rows.length === 3 &&
      disk.rows.every(
        (row) =>
          row.json === undefined &&
          !new TextDecoder().decode(row.ciphertext).includes('New customer'),
      );
    const keyIsPrivate =
      !disk.key.extractable &&
      (await f.denied(() => crypto.subtle.exportKey('raw', disk.key)));
    const genericDenied = await f.denied(() =>
      first.store.getDraft('workspace-create-submissions', f.createDraftId),
    );
    await first.store.close();
    const next = await f.open({ identity: { draftId: f.createDraftId } }),
      retainedId = await next.commands.submissionForCreateDraft(
        f.createDraftId,
      );
    const bodyHidden = await f.denied(() => next.commands.get(retainedId));
    const captured = next.policy.captureLeadCreateDraftLookup(f.createDraftId);
    next.policy.admitGrant(next.child.child, {
      draftId: f.createDraftId,
      submissionId: retainedId,
    });
    const lookupRetired = await f.denied(captured.assertCurrent),
      retained = await f.enqueue(next, 2),
      saved = await next.store.getDraftState(
        'lead-create-drafts',
        f.createDraftId,
      );
    await next.store.close();
    return {
      encrypted,
      keyIsPrivate,
      genericDenied,
      bodyHidden,
      lookupRetired,
      version: draft.envelopeVersion,
      revision: draft.revision,
      pointer: draft.authorization.submission,
      retainedId,
      expectedId: entry.id,
      exact: retained.body === entry.body,
      raw: saved.draft.data,
      expectedRaw: raw,
      rawRevision: saved.revision,
    };
  });
  for (const key of [
    'encrypted',
    'keyIsPrivate',
    'genericDenied',
    'bodyHidden',
    'lookupRetired',
    'exact',
  ])
    assert.equal(result[key], true, key);
  assert.equal(result.version, 6);
  assert.equal(result.revision, 2);
  assert.equal(result.rawRevision, 2);
  assert.equal(result.retainedId, result.expectedId);
  assert.deepEqual(result.pointer, { id: result.expectedId, revision: 1 });
  assert.deepEqual(result.raw, result.expectedRaw);
});

test('Chromium v6 authenticates create epoch, pointer, scope and version metadata', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await f.save(current);
    await f.enqueue(current);
    const original = (await f.inspect()).rows.find(
      (row) => row.module === 'lead-create-drafts',
    );
    const mutations = [
      (row) => {
        row.authorization.edit.catalogEpoch = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.authorizationEpoch = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.fingerprint = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.enrollmentGeneration = f.createId(92);
      },
      (row) => {
        row.authorization.fingerprint = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.branchId = f.createId(22);
      },
      (row) => {
        row.authorization.submission.id = f.createId(52);
      },
      (row) => {
        row.authorization.submission.revision = 2;
      },
      (row) => {
        delete row.authorization.submission;
      },
      (row) => {
        row.envelopeVersion = 5;
      },
      (row) => {
        row.revision++;
      },
      (row) => {
        row.authorization.edit.baseVersion = 1;
      },
    ];
    const rejected = [];
    for (const mutate of mutations) {
      const changed = structuredClone(original);
      mutate(changed);
      await f.change((tx) => tx.objectStore('rows').put(changed));
      rejected.push(
        await f.denied(() =>
          current.store.getDraft('lead-create-drafts', f.createDraftId),
        ),
      );
      await f.change((tx) => tx.objectStore('rows').put(original));
    }
    const restored = await current.store.getDraft(
      'lead-create-drafts',
      f.createDraftId,
    );
    await current.store.close();
    return { rejected, restored: restored.data, expected: f.createRaw() };
  });
  assert.deepEqual(result.rejected, Array(12).fill(true));
  assert.deepEqual(result.restored, result.expected);
});

test('Chromium published lead v4 and gate v5 AAD remain byte-compatible after adding create v6', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    async function decode(scope, row, key) {
      const auth = row.authorization,
        base = [
          JSON.stringify(['verified', scope.userId, scope.organizationId]),
          row.kind,
          row.module,
          row.id,
          row.status,
          row.revision,
          row.updatedAt,
          row.deleted,
          row.envelopeVersion,
          row.feed?.generation ?? null,
          row.feed?.revision ?? null,
          auth.fingerprint,
          auth.projection ?? null,
          auth.branchId ?? null,
          auth.projectId ?? null,
        ];
      const tail =
        row.envelopeVersion === 4
          ? [
              auth.edit.kind,
              auth.edit.fingerprint,
              auth.edit.enrollmentGeneration,
              auth.edit.baseVersion,
            ]
          : [
              auth.edit.kind,
              auth.edit.fingerprint,
              auth.edit.enrollmentGeneration,
              auth.edit.authorizationEpoch,
              auth.edit.projectIncarnation,
              auth.submission?.id ?? null,
              auth.submission?.revision ?? null,
            ];
      return JSON.parse(
        new TextDecoder().decode(
          await crypto.subtle.decrypt(
            {
              name: 'AES-GCM',
              iv: row.iv,
              additionalData: new TextEncoder().encode(
                JSON.stringify([...base, ...tail]),
              ),
            },
            key,
            row.ciphertext,
          ),
        ),
      );
    }
    const leadScope = { ...f.createScope, userId: f.createId(3) },
      read = f.syntheticReadParent({ scope: leadScope }),
      lead = await f.openWorkspaceStore(read.options);
    read.install(lead);
    const edit = f.syntheticEdit(read.parent, {
      leadId: f.createId(11),
      branchId: f.createId(21),
    });
    f.admitLeadDraft(lead, read.parent, edit.edit);
    const raw = {
      name: '',
      phone: '+',
      location: '  unfinished',
      notes: 'v4 raw 保留',
    };
    await lead.saveDraft('leads', f.createId(11), raw, null);
    const disk4 = await f.inspect(leadScope),
      row4 = disk4.rows[0],
      decoded4 = await decode(leadScope, row4, disk4.key);
    await lead.close();
    const gate = f.gate,
      gateScope = { ...f.createScope, userId: f.createId(4) },
      parent = gate.syntheticGateParent({ scope: gateScope }),
      store = await f.openWorkspaceStore(parent.options);
    parent.install(store);
    const child = gate.syntheticGateAdmission(parent.parent);
    f.admitProjectGateDraft(
      store,
      parent.parent,
      child.admission,
      gate.draftId,
    );
    const policy = new f.ProjectGateCommandAuthority(store, parent.parent);
    policy.admitGrant(child.admission, {
      draftId: gate.draftId,
      submissionId: gate.submissionId,
    });
    const commands = f.openWorkspaceCommandStore(store, parent.options, policy);
    await store.saveDraft(
      'project-gate-drafts',
      gate.draftId,
      gate.gateFields,
      null,
    );
    await commands.enqueue({ ...gate.gateCommand(), scope: gateScope });
    const disk5 = await f.inspect(gateScope),
      row5 = disk5.rows.find((row) => row.module === 'project-gate-drafts'),
      decoded5 = await decode(gateScope, row5, disk5.key);
    await store.close();
    return {
      version4: row4.envelopeVersion,
      version5: row5.envelopeVersion,
      decoded4,
      decoded5,
      raw,
      gateRaw: gate.gateFields,
    };
  });
  assert.equal(result.version4, 4);
  assert.equal(result.version5, 5);
  assert.deepEqual(result.decoded4, result.raw);
  assert.deepEqual(result.decoded5, result.gateRaw);
});

test('Chromium concurrent owners atomically select only one create submission for a saved capture', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    await f.save(first);
    const second = await f.open({
        identity: { draftId: f.createDraftId, submissionId: f.createId(52) },
      }),
      reached = f.defer(),
      release = f.defer(),
      encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.encrypt = async (algorithm, key, bytes) => {
      const value = JSON.parse(new TextDecoder().decode(bytes));
      if (
        armed &&
        value.version === 4 &&
        value.entry?.id === f.createSubmissionId
      ) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return encrypt(algorithm, key, bytes);
    };
    const delayed = f.denied(() => f.enqueue(first));
    await reached.promise;
    const entry = await f.enqueue(second, 1, f.createId(52));
    release.resolve();
    const rejected = await delayed;
    crypto.subtle.encrypt = encrypt;
    const disk = await f.inspect(),
      draft = disk.rows.find((row) => row.module === 'lead-create-drafts'),
      commands = disk.rows
        .filter((row) => row.module === 'workspace-commands')
        .map((row) => row.id);
    const blockedFlush = await f.denied(() => first.store.flush());
    await first.store.close();
    await second.store.close();
    return {
      rejected,
      blockedFlush,
      commands,
      accepted: entry.id,
      revision: draft.revision,
      pointer: draft.authorization.submission,
      count: disk.rows.length,
    };
  });
  assert.equal(result.rejected, true);
  assert.equal(result.blockedFlush, true);
  assert.deepEqual(result.commands, [result.accepted]);
  assert.equal(result.count, 3);
  assert.equal(result.revision, 2);
  assert.deepEqual(result.pointer, { id: result.accepted, revision: 1 });
});

test('Chromium retirement during create encryption hides raw input and prevents partial durable linkage', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await f.save(current);
    const reached = f.defer(),
      release = f.defer(),
      encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.encrypt = async (algorithm, key, bytes) => {
      const value = JSON.parse(new TextDecoder().decode(bytes));
      if (
        armed &&
        value.version === 4 &&
        value.entry?.operation === 'lead_create'
      ) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return encrypt(algorithm, key, bytes);
    };
    const delayed = f.denied(() => f.enqueue(current));
    await reached.promise;
    current.child.retire();
    release.resolve();
    const rejected = await delayed;
    crypto.subtle.encrypt = encrypt;
    const rawHidden = await f.denied(() =>
        current.store.getDraft('lead-create-drafts', f.createDraftId),
      ),
      blockedFlush = await f.denied(() => current.store.flush()),
      disk = await f.inspect();
    await current.store.close();
    return {
      rejected,
      rawHidden,
      blockedFlush,
      sticky: current.store.hasEverAdmittedEdit,
      count: disk.rows.length,
      revision: disk.rows[0].revision,
      pointer: disk.rows[0].authorization.submission ?? null,
    };
  });
  for (const key of ['rejected', 'rawHidden', 'blockedFlush', 'sticky'])
    assert.equal(result[key], true, key);
  assert.equal(result.count, 1);
  assert.equal(result.revision, 1);
  assert.equal(result.pointer, null);
});

test('Chromium explicit capture directory reopens IDs only and rejects a late decrypted result after expiry', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    await f.save(first);
    await first.store.close();
    const current = await f.open({
        draft: false,
        childOptions: { purpose: 'draft-directory' },
      }),
      directory = f.discoverLeadCreateDrafts(
        current.store,
        current.read.parent,
        current.child.child,
      );
    const before = await directory.nextPage(),
      hidden = await f.denied(() =>
        current.store.getDraft('lead-create-drafts', f.createDraftId),
      ),
      sticky = current.store.hasEverAdmittedEdit;
    const lateDirectory = f.discoverLeadCreateDrafts(
        current.store,
        current.read.parent,
        current.child.child,
      ),
      reached = f.defer(),
      release = f.defer(),
      decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let armed = true;
    crypto.subtle.decrypt = async (...args) => {
      const bytes = await decrypt(...args);
      if (armed) {
        armed = false;
        reached.resolve();
        await release.promise;
      }
      return bytes;
    };
    const pending = f.denied(() => lateDirectory.nextPage());
    await reached.promise;
    current.read.setTime(9000);
    release.resolve();
    const rejected = await pending;
    crypto.subtle.decrypt = decrypt;
    await current.store.close();
    return { before, hidden, sticky, rejected, expected: f.createDraftId };
  });
  assert.deepEqual(result.before, { ids: [result.expected], done: true });
  assert.equal(result.hidden, true);
  assert.equal(result.sticky, false);
  assert.equal(result.rejected, true);
});

test('Chromium receipt directory recovers attempted historical originals without raw access or replay', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      first = await f.open();
    await f.save(first);
    const entry = await f.enqueue(first);
    await first.commands.claim(entry.id, 3000);
    await first.commands.hold(entry.id, 1);
    await first.store.close();
    const read = f.syntheticCreateParent({
        fingerprint: '7'.repeat(64),
        issuedAt: 1000,
      }),
      current = await f.open({
        read,
        draft: false,
        childOptions: {
          purpose: 'receipt-directory',
          issuedAt: 1000,
          catalogEpoch: '8'.repeat(64),
          generation: f.createId(94),
        },
      });
    const listed = await current.commands
        .discoverLeadCreateReceipts()
        .nextPage(),
      bodyHidden = await f.denied(() => current.commands.get(entry.id)),
      rawHidden = await f.denied(() =>
        current.store.getDraft('lead-create-drafts', f.createDraftId),
      );
    const recovery = f.syntheticCreateAdmission(read.parent, {
      purpose: 'receipt-recovery',
      issuedAt: 1000,
      catalogEpoch: '8'.repeat(64),
      generation: f.createId(94),
    });
    current.policy.admitGrant(recovery.child);
    const exact = await current.commands.get(entry.id),
      delivery = current.policy.captureDelivery(exact, 'receipt'),
      replayDenied = await f.denied(() =>
        current.commands.claim(entry.id, 3000),
      );
    await current.commands.confirm(f.createReceipt(entry));
    const final = await current.commands.get(entry.id),
      disk = await f.inspect();
    await current.store.close();
    return {
      listed,
      expected: { draftId: f.createDraftId, submissionId: entry.id },
      bodyHidden,
      rawHidden,
      replayDenied,
      exact: exact.body === entry.body,
      old: delivery.origin.readFingerprint,
      current: delivery.expected.readFingerprint,
      state: final.state,
      draftDeleted: disk.rows.find((row) => row.module === 'lead-create-drafts')
        .deleted,
    };
  });
  assert.deepEqual(result.listed, { ids: [result.expected], done: true });
  for (const key of ['bodyHidden', 'rawHidden', 'replayDenied', 'exact'])
    assert.equal(result[key], true, key);
  assert.equal(result.old, 'a'.repeat(64));
  assert.equal(result.current, '7'.repeat(64));
  assert.equal(result.state, 'confirmed');
  assert.equal(result.draftDeleted, 0);
});

test('Chromium binding loss, key loss and fixture namespace never silently recreate a captured submission', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open();
    await f.save(current);
    await f.enqueue(current);
    await f.change((tx) => {
      const request = tx.objectStore('rows').getAll();
      request.onsuccess = () => {
        for (const row of request.result)
          if (row.module === 'workspace-create-submissions')
            tx.objectStore('rows').delete([row.kind, row.module, row.id]);
      };
    });
    const lookupBlocked = await f.denied(() =>
      current.commands.submissionForCreateDraft(f.createDraftId),
    );
    current.policy.admitGrant(current.child.child, {
      draftId: f.createDraftId,
      submissionId: f.createId(52),
    });
    const rebindBlocked = await f.denied(() =>
      f.enqueue(current, 2, f.createId(52)),
    );
    await current.store.close();
    const fixture = await f.openWorkspaceStore({
      scope: f.createScope,
      access: { kind: 'fixture' },
      now: () => 3000,
    });
    const isolated = await fixture.getDraft(
        'lead-create-drafts',
        f.createDraftId,
      ),
      privateCan = fixture.can('draft:read', 'workspace-create-submissions');
    await fixture.close();
    await f.change(
      (tx) => tx.objectStore('keys').delete('encryption'),
      f.createScope,
      'verified',
      ['keys'],
    );
    const keyLossBlocked = await f.denied(() => f.open());
    return {
      lookupBlocked,
      rebindBlocked,
      isolated,
      privateCan,
      keyLossBlocked,
    };
  });
  assert.equal(result.lookupBlocked, true);
  assert.equal(result.rebindBlocked, true);
  assert.equal(result.isolated, null);
  assert.equal(result.privateCan, false);
  assert.equal(result.keyLossBlocked, true);
});

test('Chromium incomplete raw form remains editable after non-durable validation and retains inactive inputs', async (t) => {
  const page = await pageFor(t);
  const result = await page.evaluate(async () => {
    const f = window.fixture,
      current = await f.open(),
      raw = f.createRaw({ name: ' ', service: '' });
    await f.save(current, raw);
    const invalid = await f.denied(() => f.enqueue(current));
    await current.store.flush();
    const retained = await current.store.getDraft(
      'lead-create-drafts',
      f.createDraftId,
    );
    const complete = {
      ...raw,
      name: '  Later submitted  ',
      service: 'interior',
    };
    await f.save(current, complete, 1);
    const entry = await f.enqueue(current, 2);
    await current.store.flush();
    const body = JSON.parse(entry.body),
      disk = await f.inspect();
    await current.store.close();
    return {
      invalid,
      raw: retained.data,
      expected: raw,
      body,
      revision: disk.rows.find((row) => row.module === 'lead-create-drafts')
        .revision,
    };
  });
  assert.equal(result.invalid, true);
  assert.deepEqual(result.raw, result.expected);
  assert.equal(result.body.name, 'Later submitted');
  assert.equal(result.body.requirements.service, 'interior');
  assert.equal(result.body.requirements.plot_area_sq_yards, undefined);
  assert.equal(result.revision, 3);
});
