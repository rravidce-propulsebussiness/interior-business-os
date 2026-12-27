import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { admitProjectGateDraft } from './project-gate-draft-admission.ts';
import { PROJECT_GATE_DRAFT_MODULE as moduleKey } from './project-gate-draft-data.ts';
import { openTestWorkspace } from './workspace-test-fixture.mjs';
import {
  id,
  scope,
  projectId,
  draftId,
  branchId,
  gateFields,
  gateSnapshot,
  syntheticGateParent,
  syntheticGateAdmission,
} from './project-gate-test-fixture.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'gate-draft-sqlite-'));
  const opened = new Set();
  t.after(async () => {
    for (const value of opened) await value.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (read = syntheticGateParent(), hooks = {}, install = true) => {
    const connection = await openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      read.options,
      hooks,
    );
    opened.add(connection);
    if (install) read.install(connection.workspace);
    return { ...connection, store: connection.workspace, read };
  };
}
function attach(store, read, options = {}, captureId = draftId) {
  const child = syntheticGateAdmission(read.parent, options);
  return {
    ...child,
    handle: admitProjectGateDraft(
      store,
      read.parent,
      child.admission,
      captureId,
    ),
  };
}
const denied = (work) =>
  assert.rejects(
    async () => work(),
    /permit|retired|authority|closed|installed|parent|Invalid/i,
  );
function saved(raw, recordId = draftId, owner = scope, namespace = 'verified') {
  return (
    raw
      .prepare(
        `SELECT revision,deleted,json,authorization_json FROM v3_workspace_rows
    WHERE namespace=? AND user_id=? AND organization_id=? AND kind='draft' AND module=? AND id=?`,
      )
      .get(
        namespace,
        owner.userId,
        owner.organizationId,
        moduleKey,
        recordId,
      ) ?? null
  );
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('SQLite exact-project parent remains read-only while a gate overlay permits only its separate raw draft', async (t) => {
  const { store, read, raw } = await fixture(t)();
  const child = syntheticGateAdmission(read.parent);
  const before = JSON.stringify(read.authority);
  await store.replaceSnapshot(gateSnapshot(child.proof));
  assert.equal((await store.list('projects')).length, 1);
  assert.equal(
    (await store.get('projects', projectId)).data.name,
    'Synthetic assigned site',
  );
  assert.equal(await store.get('projects', id(32)), null);
  await denied(() => store.list('leads'));
  await denied(() => store.getSettings());
  await denied(() => store.saveDraft('projects', projectId, gateFields, null));
  let observedSticky = false;
  store.subscribe(() => {
    if (store.can('draft:write', moduleKey, { id: draftId }))
      observedSticky = store.hasEverAdmittedEdit;
  });
  const handle = admitProjectGateDraft(
    store,
    read.parent,
    child.admission,
    draftId,
  );
  assert.equal(observedSticky, true);
  assert.equal(JSON.stringify(read.authority), before);
  assert.equal(
    store.can('draft:write', moduleKey, { id: draftId, projectId, branchId }),
    true,
  );
  assert.equal(store.can('draft:write', moduleKey, { id: id(42) }), false);
  assert.equal(
    store.can('draft:write', moduleKey, { id: draftId, projectId: id(32) }),
    false,
  );
  for (const action of [
    'draft:recover',
    'record:read',
    'command:create',
    'record:export',
  ])
    assert.equal(store.can(action, moduleKey, { id: draftId }), false);
  for (const moduleName of [
    'documents',
    'leads',
    'workspace-commands',
    'workspace-gate-submissions',
  ]) {
    assert.equal(store.can('draft:write', moduleName, { id: draftId }), false);
    await denied(() => store.getDraft(moduleName, draftId));
    await denied(() => store.saveDraft(moduleName, draftId, gateFields, null));
  }
  const input = { kind: '', description: '  Raw\n', notes: 'Untouched 🪵\n  ' };
  const writing = store.saveDraft(moduleKey, draftId, input, null);
  input.notes = 'mutated caller';
  assert.equal((await writing).data.notes, 'Untouched 🪵\n  ');
  assert.deepEqual(JSON.parse(saved(raw).authorization_json), {
    fingerprint: read.authority.fingerprint,
    branchId,
    projectId,
    edit: handle.metadata,
  });
  assert.equal(handle.metadata.baseVersion, undefined);
  child.retire();
  await denied(() => store.getDraft(moduleKey, draftId));
  assert.equal(store.isActive(), true);
  assert.equal(store.hasEverAdmittedEdit, true);
});

test('gate draft adapter requires a live command child and its exact installed project parent/store', async (t) => {
  const open = fixture(t);
  const first = await open();
  const child = syntheticGateAdmission(first.read.parent);
  const uninstalled = await open(first.read, {}, false);
  assert.throws(
    () =>
      admitProjectGateDraft(
        uninstalled.store,
        first.read.parent,
        child.admission,
        draftId,
      ),
    /installed/,
  );
  assert.throws(
    () =>
      admitProjectGateDraft(
        first.store,
        { ...first.read.parent },
        child.admission,
        draftId,
      ),
    /parent/,
  );
  const recovery = syntheticGateAdmission(first.read.parent, {
    purpose: 'receipt-recovery',
  });
  assert.throws(
    () =>
      admitProjectGateDraft(
        first.store,
        first.read.parent,
        recovery.admission,
        draftId,
      ),
    /permit/,
  );
  const anotherParent = syntheticGateParent();
  anotherParent.install(first.store);
  const anotherChild = syntheticGateAdmission(anotherParent.parent);
  assert.throws(
    () =>
      admitProjectGateDraft(
        first.store,
        anotherParent.parent,
        anotherChild.admission,
        draftId,
      ),
    /permit/,
  );
  assert.throws(
    () =>
      admitProjectGateDraft(
        first.store,
        first.read.parent,
        child.admission,
        'not-a-uuid',
      ),
    /permit/,
  );
  assert.equal(first.store.hasEverAdmittedEdit, false);
});

test('SQLite gate input is partial and exact; invalid key/type/size never discards accepted raw input', async (t) => {
  const { store, read } = await fixture(t)();
  attach(store, read);
  const partial = { notes: '\u0000 raw incomplete value\n ' };
  assert.deepEqual(
    (await store.saveDraft(moduleKey, draftId, partial, null)).data,
    partial,
  );
  for (const invalid of [
    { notes: null },
    { kind: 1 },
    { description: [] },
    { baseVersion: 7 },
    { projectId },
    { notes: 'x'.repeat(16001) },
    { notes: '\ud800' },
  ]) {
    const editor = store.createDraftEditor(moduleKey, draftId, 1);
    await assert.rejects(async () => editor.save(invalid), /bounded raw|UTF-8/);
    await assert.rejects(() => store.flush(), /previous local write failed/);
    await editor.discard();
    await store.flush();
  }
  assert.deepEqual((await store.getDraft(moduleKey, draftId)).data, partial);
});

test('SQLite gate draft reopen requires fresh exact origin; changed authority/incarnation cannot expose or overwrite it', async (t) => {
  const open = fixture(t);
  const first = await open();
  attach(first.store, first.read);
  await first.store.saveDraft(moduleKey, draftId, gateFields, null);
  await first.close();
  const next = await open(syntheticGateParent({ issuedAt: 1000 }));
  await denied(() => next.store.getDraft(moduleKey, draftId));
  const before = { ...saved(next.raw) };
  for (const patch of [
    { generation: id(92) },
    { incarnation: id(82) },
    { fingerprint: 'e'.repeat(64) },
    { authorizationEpoch: 'f'.repeat(64) },
    { branchId: null },
    { branchId: id(22) },
  ]) {
    attach(next.store, next.read, patch);
    assert.deepEqual(await next.store.getDraftState(moduleKey, draftId), {
      draft: null,
      revision: null,
    });
    assert.deepEqual(await next.store.listDrafts(moduleKey), []);
    await denied(() =>
      next.store.saveDraft(moduleKey, draftId, { notes: 'overwrite' }, null),
    );
    await denied(() => next.store.deleteDraft(moduleKey, draftId, 1));
    assert.deepEqual({ ...saved(next.raw) }, before);
  }
  attach(next.store, next.read);
  assert.deepEqual(
    (await next.store.getDraft(moduleKey, draftId)).data,
    gateFields,
  );
  assert.equal(
    (
      await next.store.saveDraft(
        moduleKey,
        draftId,
        { notes: 'Explicit same origin' },
        1,
      )
    ).revision,
    2,
  );
});

test('SQLite gate CAS/tombstones cannot reset under stale editors or a new enrollment', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read);
  const first = store.createDraftEditor(moduleKey, draftId, null);
  const stale = store.createDraftEditor(moduleKey, draftId, null);
  await first.save(gateFields);
  await assert.rejects(() => stale.save({ notes: 'stale' }), /another editor/);
  await stale.discard();
  await store.deleteDraft(moduleKey, draftId, 1);
  assert.deepEqual(await store.getDraftState(moduleKey, draftId), {
    draft: null,
    revision: 2,
  });
  await assert.rejects(() => first.save({ notes: 'old' }), /another editor/);
  await first.discard();
  attach(store, read, { generation: id(92) });
  await denied(() => store.saveDraft(moduleKey, draftId, gateFields, null));
  assert.equal(saved(raw).revision, 2);
  attach(store, read);
  assert.equal(
    (
      await store.saveDraft(
        moduleKey,
        draftId,
        { notes: 'Explicit revision' },
        2,
      )
    ).revision,
    3,
  );
  await store.flush();
});

test('SQLite gate retirement during SQL rolls back and retains its failed-editor drain barrier', async (t) => {
  const reached = deferred(),
    resume = deferred();
  let held = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    async afterRun(sql) {
      if (held && sql.includes('INSERT INTO v3_workspace_rows')) {
        held = false;
        reached.resolve();
        await resume.promise;
      }
    },
  });
  const child = attach(store, read);
  await store.saveDraft(moduleKey, draftId, gateFields, null);
  const editor = store.createDraftEditor(moduleKey, draftId, 1);
  held = true;
  const pending = editor.save({ notes: 'Must not commit' });
  await reached.promise;
  child.retire();
  resume.resolve();
  await denied(() => pending);
  assert.equal(saved(raw).revision, 1);
  assert.equal(JSON.parse(saved(raw).json).notes, gateFields.notes);
  await assert.rejects(() => store.flush(), /previous local write failed/);
  await editor.discard();
  await store.flush();
  assert.equal(store.hasEverAdmittedEdit, true);
});

test('SQLite a new gate overlay does not renew an accepted old editor or pending transaction', async (t) => {
  const reached = deferred(),
    resume = deferred();
  let held = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    async afterRun(sql) {
      if (held && sql.includes('INSERT INTO v3_workspace_rows')) {
        held = false;
        reached.resolve();
        await resume.promise;
      }
    },
  });
  attach(store, read);
  const editor = store.createDraftEditor(moduleKey, draftId, null);
  held = true;
  const pending = editor.save(gateFields);
  await reached.promise;
  attach(store, read);
  resume.resolve();
  await denied(() => pending);
  assert.equal(saved(raw), null);
  await denied(() => editor.save(gateFields));
  await editor.discard();
  assert.equal(
    (await store.saveDraft(moduleKey, draftId, gateFields, null)).revision,
    1,
  );
});

test('SQLite gate reads/commit publication reject late retirement without claiming an already-dispatched commit was canceled', async (t) => {
  let retire,
    readArmed = false,
    commitArmed = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    afterGet(sql) {
      if (readArmed && sql.includes('SELECT kind, module, id')) {
        readArmed = false;
        retire();
      }
    },
    afterExec(sql) {
      if (commitArmed && sql === 'COMMIT') {
        commitArmed = false;
        retire();
      }
    },
  });
  let child = attach(store, read);
  retire = child.retire;
  await store.saveDraft(moduleKey, draftId, gateFields, null);
  readArmed = true;
  await denied(() => store.getDraft(moduleKey, draftId));
  child = attach(store, read);
  retire = child.retire;
  commitArmed = true;
  await denied(() =>
    store.saveDraft(moduleKey, draftId, { notes: 'Durable but hidden' }, 1),
  );
  assert.equal(saved(raw).revision, 2);
  await denied(() => store.getDraft(moduleKey, draftId));
  attach(store, read);
  assert.equal(
    (await store.getDraft(moduleKey, draftId)).data.notes,
    'Durable but hidden',
  );
});

test('SQLite gate grant expiry hides input and preserves failure until explicit editor discard', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read, { expiresAt: 4000 });
  await store.saveDraft(moduleKey, draftId, gateFields, null);
  const editor = store.createDraftEditor(moduleKey, draftId, 1);
  read.setTime(4000);
  await denied(() => store.getDraft(moduleKey, draftId));
  await denied(() => editor.save({ notes: 'Raw input after expiry' }));
  await assert.rejects(() => store.flush(), /previous local write failed/);
  assert.equal(saved(raw).revision, 1);
  assert.equal(store.isActive(), true);
  await editor.discard();
  await store.flush();
  assert.equal(store.hasEverAdmittedEdit, true);
});

test('SQLite gate rows stay isolated by user/org and fixture namespace; private bindings are never public modules', async (t) => {
  const open = fixture(t);
  const first = await open();
  attach(first.store, first.read);
  await first.store.saveDraft(moduleKey, draftId, gateFields, null);
  for (const owner of [
    { userId: id(3), organizationId: scope.organizationId },
    { userId: scope.userId, organizationId: id(4) },
  ]) {
    const other = await open(syntheticGateParent({ scope: owner }));
    attach(other.store, other.read);
    assert.equal(await other.store.getDraft(moduleKey, draftId), null);
    await other.store.saveDraft(
      moduleKey,
      draftId,
      { notes: 'Other owner' },
      null,
    );
    assert.deepEqual(
      (await first.store.getDraft(moduleKey, draftId)).data,
      gateFields,
    );
  }
  const fixtureRead = {
    options: { scope, access: { kind: 'fixture' }, now: () => 3000 },
    install() {},
  };
  const isolated = await open(fixtureRead);
  assert.equal(await isolated.store.getDraft(moduleKey, draftId), null);
  await isolated.store.saveDraft(moduleKey, draftId, { fixture: true }, null);
  assert.equal(saved(isolated.raw, draftId, scope, 'fixture').revision, 1);
  assert.equal(
    isolated.store.can('draft:write', 'workspace-gate-submissions'),
    false,
  );
  await denied(() =>
    isolated.store.saveDraft('workspace-gate-submissions', draftId, {}, null),
  );
  assert.deepEqual(
    (await first.store.getDraft(moduleKey, draftId)).data,
    gateFields,
  );
});

test('SQLite malformed gate metadata cannot become a lead draft, generic recovery row or a feed projection', async (t) => {
  const cases = [
    (original) => ({ ...original, projectId: undefined }),
    (original) => ({ ...original, edit: { ...original.edit, baseVersion: 7 } }),
    (original) => ({
      ...original,
      edit: { ...original.edit, projectIncarnation: 'bad' },
    }),
    (original) => ({
      ...original,
      edit: { ...original.edit, kind: 'lead-edit-v1' },
    }),
    null,
  ];
  for (const corrupt of cases) {
    const { store, read, raw } = await fixture(t)();
    attach(store, read);
    await store.saveDraft(moduleKey, draftId, gateFields, null);
    const original = JSON.parse(saved(raw).authorization_json);
    if (corrupt) {
      raw
        .prepare(
          'UPDATE v3_workspace_rows SET authorization_json=? WHERE module=? AND id=?',
        )
        .run(JSON.stringify(corrupt(original)), moduleKey, draftId);
    } else {
      raw
        .prepare(
          'UPDATE v3_workspace_rows SET feed_generation=?,feed_revision=? WHERE module=? AND id=?',
        )
        .run(id(81), '1', moduleKey, draftId);
    }
    await denied(() => store.getDraft(moduleKey, draftId));
  }
});
