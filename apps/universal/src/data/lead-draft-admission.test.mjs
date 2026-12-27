import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { admitLeadDraft } from './lead-draft-admission.ts';
import { openTestWorkspace } from './workspace-test-fixture.mjs';
import {
  fixtureId as id,
  fixtureScope as scope,
  syntheticEdit,
  syntheticReadParent,
} from './lead-draft-test-fixture.mjs';

// Real SQLite/serialized transactions with deliberately synthetic admission
// ports. This suite does not claim server proof or device SQLCipher coverage.
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-admitted-draft-'));
  const opened = new Set();
  t.after(async () => {
    for (const connection of opened)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (read = syntheticReadParent(), hooks = {}, install = true) => {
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
function attach(store, read, patch = {}) {
  const edit = syntheticEdit(read.parent, patch);
  return { ...edit, handle: admitLeadDraft(store, read.parent, edit.edit) };
}
const denied = (work) =>
  assert.rejects(
    async () => work(),
    /permit|retired|authority|closed|installed|parent/i,
  );
function row(raw, recordId = id(11), owner = scope, namespace = 'verified') {
  return (
    raw
      .prepare(
        `SELECT revision, deleted, json, authorization_json FROM v3_workspace_rows
    WHERE namespace = ? AND user_id = ? AND organization_id = ? AND kind = 'draft' AND module = 'leads' AND id = ?`,
      )
      .get(namespace, owner.userId, owner.organizationId, recordId) ?? null
  );
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('SQLite scoped edit overlay leaves read authority unchanged and grants only this lead draft', async (t) => {
  const { store, read, raw } = await fixture(t)();
  const before = JSON.stringify(read.authority);
  assert.equal(store.hasEverAdmittedEdit, false);
  assert.equal(store.can('draft:write', 'leads'), false);
  let publishedSticky = false;
  store.subscribe(() => {
    if (store.can('draft:write', 'leads', { id: id(11) }))
      publishedSticky = store.hasEverAdmittedEdit;
  });
  const admitted = attach(store, read);
  assert.equal(publishedSticky, true);
  assert.equal(JSON.stringify(read.authority), before);
  assert.equal(
    store.can('draft:read', 'leads', { id: id(11), branchId: id(21) }),
    true,
  );
  assert.equal(store.can('draft:read', 'leads', { id: id(12) }), false);
  assert.equal(
    store.can('draft:write', 'leads', { id: id(11), branchId: id(22) }),
    false,
  );
  for (const action of [
    'draft:recover',
    'command:create',
    'command:read',
    'record:export',
  ])
    assert.equal(store.can(action, 'leads', { id: id(11) }), false);
  for (const [module, recordId] of [
    ['quotes', id(11)],
    ['documents', id(11)],
    ['workspace-commands', id(11)],
    ['leads', id(12)],
  ]) {
    assert.equal(store.can('draft:write', module, { id: recordId }), false);
    await denied(() =>
      store.saveDraft(module, recordId, { name: 'Blocked' }, null),
    );
    await denied(() => store.getDraft(module, recordId));
  }
  await denied(() => store.getSettings());
  await denied(() => store.setSyncEnabled(true));
  const input = {
    name: '',
    phone: '+',
    location: '  Bengaluru\n',
    notes: 'Raw  \n₹ 🪵',
  };
  const pending = store.saveDraft('leads', id(11), input, null);
  input.notes = 'Later mutation';
  const saved = await pending;
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.data, {
    name: '',
    phone: '+',
    location: '  Bengaluru\n',
    notes: 'Raw  \n₹ 🪵',
  });
  assert.equal((await store.listDrafts('leads')).length, 1);
  assert.deepEqual(JSON.parse(row(raw).authorization_json), {
    fingerprint: read.authority.fingerprint,
    branchId: id(21),
    edit: admitted.handle.metadata,
  });
  admitted.retire();
  assert.equal(store.can('draft:read', 'leads'), false);
  await denied(() => store.getDraft('leads', id(11)));
  assert.equal(store.hasEverAdmittedEdit, true);
  assert.throws(() => {
    store.hasEverAdmittedEdit = false;
  }, TypeError);
  assert.throws(
    () => Object.defineProperty(store, 'hasEverAdmittedEdit', { value: false }),
    TypeError,
  );
});

test('SQLite local input stays partial and raw while four string keys and size remain bounded', async (t) => {
  const { store, read } = await fixture(t)();
  attach(store, read);
  const partial = { notes: 'x'.repeat(3000) };
  assert.deepEqual(
    (await store.saveDraft('leads', id(11), partial, null)).data,
    partial,
  );
  for (const input of [
    { name: null },
    { phone: 123 },
    { notes: [] },
    { status: 'confirmed' },
    { notes: 'x'.repeat(1_048_577) },
  ]) {
    const editor = store.createDraftEditor('leads', id(11), 1);
    await assert.rejects(async () => editor.save(input), /raw|size limit/);
    await assert.rejects(() => store.flush(), /previous local write failed/);
    await editor.discard();
    await store.flush();
  }
  assert.deepEqual((await store.getDraft('leads', id(11))).data, partial);
});

test('draft adapter requires the exact live installed V2 parent and command-purpose admission', async (t) => {
  const open = fixture(t);
  const first = await open();
  const edit = syntheticEdit(first.read.parent);
  const second = await open(first.read, {}, false);
  assert.throws(
    () => admitLeadDraft(second.store, first.read.parent, edit.edit),
    /installed/,
  );
  assert.throws(
    () => admitLeadDraft(first.store, { ...first.read.parent }, edit.edit),
    /parent/,
  );
  const unrelated = syntheticReadParent();
  unrelated.install(first.store);
  const copiedEdit = syntheticEdit(unrelated.parent);
  assert.throws(
    () => admitLeadDraft(first.store, unrelated.parent, copiedEdit.edit),
    /permit/,
  );
  const recovery = syntheticEdit(first.read.parent, {
    purpose: 'receipt-recovery',
  });
  assert.throws(
    () => admitLeadDraft(first.store, first.read.parent, recovery.edit),
    /permit/,
  );
  const invalidClock = { ...first.read.options, now: () => 3000 };
  assert.throws(
    () =>
      first.store.admitLeadDraft({
        readOptions: invalidClock,
        leadId: id(11),
        branchId: null,
        metadata: {
          kind: 'lead-edit-v1',
          fingerprint: 'e'.repeat(64),
          enrollmentGeneration: id(91),
          baseVersion: 7,
        },
        assertCurrent() {},
        subscribeRetirement: () => () => {},
      }),
    /permit/,
  );
  assert.equal(first.store.hasEverAdmittedEdit, false);
  assert.equal(second.store.hasEverAdmittedEdit, false);
});

test('SQLite matching fresh runtime admission reopens the durable tagged draft and advances its revision', async (t) => {
  const open = fixture(t);
  const first = await open();
  attach(first.store, first.read, { branchId: null });
  await first.store.saveDraft(
    'leads',
    id(11),
    { name: '', notes: 'Keep exactly\n ' },
    null,
  );
  await first.store.flush();
  await first.close();
  const next = await open(syntheticReadParent({ issuedAt: 1000 }));
  await denied(() => next.store.getDraft('leads', id(11)));
  attach(next.store, next.read, { branchId: null });
  const loaded = await next.store.getDraftState('leads', id(11));
  assert.equal(loaded.revision, 1);
  assert.deepEqual(loaded.draft.data, { name: '', notes: 'Keep exactly\n ' });
  const editor = next.store.createDraftEditor('leads', id(11), loaded.revision);
  assert.equal(
    (await editor.save({ name: 'Completed', phone: '+' })).revision,
    2,
  );
  await next.store.flush();
});

test('SQLite new edit incarnation, fingerprint, branch or base version cannot recover or overwrite an old draft', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read);
  await store.saveDraft(
    'leads',
    id(11),
    { notes: 'Preserved old origin' },
    null,
  );
  const original = { ...row(raw) };
  for (const patch of [
    { generation: id(92) },
    { fingerprint: 'f'.repeat(64) },
    { baseVersion: 8 },
    { branchId: id(22) },
    { branchId: null },
  ]) {
    attach(store, read, patch);
    assert.deepEqual(await store.getDraftState('leads', id(11)), {
      draft: null,
      revision: null,
    });
    assert.deepEqual(await store.listDrafts('leads'), []);
    await denied(() =>
      store.saveDraft('leads', id(11), { notes: 'Replacement' }, null),
    );
    await denied(() => store.deleteDraft('leads', id(11), 1));
    assert.deepEqual({ ...row(raw) }, original);
  }
  attach(store, read);
  assert.equal(
    (await store.getDraft('leads', id(11))).data.notes,
    'Preserved old origin',
  );
  assert.equal(
    (
      await store.saveDraft(
        'leads',
        id(11),
        { notes: 'Explicit same origin' },
        1,
      )
    ).revision,
    2,
  );
  await store.flush();
});

test('SQLite read-authority rotation and legacy recovery permission cannot expose edit-tagged drafts', async (t) => {
  const open = fixture(t);
  const first = await open();
  attach(first.store, first.read);
  await first.store.saveDraft(
    'leads',
    id(11),
    { notes: 'Old read origin' },
    null,
  );
  await first.close();
  const nextRead = syntheticReadParent({
    fingerprint: 'b'.repeat(64),
    issuedAt: 1000,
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
          'draft:recover',
        ],
      },
    ],
  });
  const next = await open(nextRead);
  assert.equal(await next.store.getDraft('leads', id(11)), null);
  await denied(() =>
    next.store.saveDraft('leads', id(11), { notes: 'Legacy recovery' }, 1),
  );
  attach(next.store, nextRead);
  assert.equal(await next.store.getDraft('leads', id(11)), null);
  await denied(() => next.store.deleteDraft('leads', id(11), 1));
  assert.equal(row(next.raw).revision, 1);
});

test('SQLite untagged drafts remain inaccessible to a new edit admission and fixture data stays separate', async (t) => {
  const open = fixture(t);
  const legacyRead = syntheticReadParent({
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
  const legacy = await open(legacyRead);
  await legacy.store.saveDraft(
    'leads',
    id(11),
    { notes: 'Untagged local input' },
    null,
  );
  await legacy.close();
  const read = syntheticReadParent({
    fingerprint: 'b'.repeat(64),
    issuedAt: 1000,
  });
  const verified = await open(read);
  attach(verified.store, read);
  assert.equal(await verified.store.getDraft('leads', id(11)), null);
  await denied(() =>
    verified.store.saveDraft(
      'leads',
      id(11),
      { notes: 'Adopt old input' },
      null,
    ),
  );
  const fixtureRead = {
    options: { scope, access: { kind: 'fixture' }, now: () => 3000 },
    install() {},
  };
  const isolated = await open(fixtureRead);
  await isolated.store.saveDraft(
    'leads',
    id(11),
    { notes: 'Fixture only', arbitrary: null },
    null,
  );
  assert.equal(row(isolated.raw, id(11), scope, 'fixture').revision, 1);
  assert.equal(
    JSON.parse(row(verified.raw).json).notes,
    'Untagged local input',
  );
  const edit = syntheticEdit(read.parent);
  assert.throws(
    () => admitLeadDraft(isolated.store, read.parent, edit.edit),
    /installed|permit/,
  );
  assert.equal(isolated.store.hasEverAdmittedEdit, false);
});

test('SQLite admitted drafts retain CAS revisions and tombstones across concurrent editors', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read);
  const first = store.createDraftEditor('leads', id(11), null);
  const stale = store.createDraftEditor('leads', id(11), null);
  assert.equal((await first.save({ name: 'First' })).revision, 1);
  await assert.rejects(() => stale.save({ name: 'Stale' }), /another editor/);
  await stale.discard();
  await store.deleteDraft('leads', id(11), 1);
  assert.deepEqual(await store.getDraftState('leads', id(11)), {
    draft: null,
    revision: 2,
  });
  await assert.rejects(
    () => first.save({ name: 'Before deletion' }),
    /another editor/,
  );
  await first.discard();
  attach(store, read, { generation: id(92) });
  await denied(() =>
    store.saveDraft('leads', id(11), { name: 'Wrong incarnation' }, null),
  );
  assert.equal(row(raw).revision, 2);
  attach(store, read);
  assert.equal(
    (await store.saveDraft('leads', id(11), { name: 'Explicit new draft' }, 2))
      .revision,
    3,
  );
  await store.flush();
});

test('SQLite edit retirement during an awaited durable write rolls back and retains the failed editor barrier', async (t) => {
  const reached = deferred();
  const resume = deferred();
  let block = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    async afterRun(sql) {
      if (block && sql.includes('INSERT INTO v3_workspace_rows')) {
        block = false;
        reached.resolve();
        await resume.promise;
      }
    },
  });
  const admitted = attach(store, read);
  await store.saveDraft('leads', id(11), { notes: 'Saved' }, null);
  const editor = store.createDraftEditor('leads', id(11), 1);
  block = true;
  const saving = editor.save({ notes: 'Uncommitted raw input\n' });
  await reached.promise;
  admitted.retire();
  resume.resolve();
  await denied(() => saving);
  assert.equal(row(raw).revision, 1);
  assert.equal(JSON.parse(row(raw).json).notes, 'Saved');
  await assert.rejects(() => store.flush(), /previous local write failed/);
  await editor.discard();
  await store.flush();
  assert.equal(store.hasEverAdmittedEdit, true);
});

test('SQLite grant replacement never rescues work captured by a retired editor', async (t) => {
  const reached = deferred();
  const resume = deferred();
  let block = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    async afterRun(sql) {
      if (block && sql.includes('INSERT INTO v3_workspace_rows')) {
        block = false;
        reached.resolve();
        await resume.promise;
      }
    },
  });
  attach(store, read);
  const editor = store.createDraftEditor('leads', id(11), null);
  block = true;
  const old = editor.save({ name: 'Old pending editor' });
  await reached.promise;
  attach(store, read);
  resume.resolve();
  await denied(() => old);
  assert.equal(row(raw), null);
  await denied(() => editor.save({ name: 'Old editor retry' }));
  await editor.discard();
  const fresh = store.createDraftEditor('leads', id(11), null);
  assert.equal((await fresh.save({ name: 'Fresh editor' })).revision, 1);
  await store.flush();
});

test('SQLite draft reads reject retirement after the row is read but before public return', async (t) => {
  let retire;
  let armed = false;
  const { store, read } = await fixture(t)(undefined, {
    afterGet(sql) {
      if (armed && sql.includes('SELECT kind, module, id')) {
        armed = false;
        retire();
      }
    },
  });
  const admitted = attach(store, read);
  retire = admitted.retire;
  await store.saveDraft('leads', id(11), { name: 'Private' }, null);
  armed = true;
  await denied(() => store.getDraft('leads', id(11)));
  assert.equal(store.isActive(), true);
});

test('SQLite a completed commit cannot be canceled; retirement hides it and prevents an acknowledged return', async (t) => {
  let retire;
  let armed = false;
  const { store, read, raw } = await fixture(t)(undefined, {
    afterExec(sql) {
      if (armed && sql === 'COMMIT') {
        armed = false;
        retire();
      }
    },
  });
  const admitted = attach(store, read);
  retire = admitted.retire;
  armed = true;
  await denied(() =>
    store.saveDraft(
      'leads',
      id(11),
      { notes: 'Commit was already dispatched' },
      null,
    ),
  );
  assert.equal(row(raw).revision, 1);
  await denied(() => store.getDraft('leads', id(11)));
  attach(store, read);
  assert.equal((await store.getDraftState('leads', id(11))).revision, 1);
});

test('SQLite synchronous publication cannot return an acknowledged draft after its grant retires', async (t) => {
  const { store, read, raw } = await fixture(t)();
  const admitted = attach(store, read);
  let armed = true;
  store.subscribe(() => {
    if (armed) {
      armed = false;
      admitted.retire();
    }
  });
  await denied(() =>
    store.saveDraft('leads', id(11), { notes: 'Durable but hidden' }, null),
  );
  assert.equal(row(raw).revision, 1);
  await denied(() => store.listDrafts('leads'));
});

test('SQLite read-parent retirement rejects pending draft commit and does not delete retained draft input', async (t) => {
  const open = fixture(t);
  const reached = deferred();
  const resume = deferred();
  let block = false;
  const { store, read } = await open(undefined, {
    async afterRun(sql) {
      if (block && sql.includes('INSERT INTO v3_workspace_rows')) {
        block = false;
        reached.resolve();
        await resume.promise;
      }
    },
  });
  attach(store, read);
  await store.saveDraft(
    'leads',
    id(11),
    { notes: 'Prior durable value' },
    null,
  );
  block = true;
  const pending = store.saveDraft('leads', id(11), { notes: 'Late value' }, 1);
  await reached.promise;
  read.retire();
  resume.resolve();
  await denied(() => pending);
  // Reopen through a fresh live parent, not the retired local handle.
  await store.close();
  assert.equal(store.isActive(), false);
  const reopened = await open(syntheticReadParent({ issuedAt: 1000 }));
  attach(reopened.store, reopened.read);
  assert.equal(
    (await reopened.store.getDraft('leads', id(11))).data.notes,
    'Prior durable value',
  );
  assert.equal(row(reopened.raw).revision, 1);
});

test('SQLite short edit expiry hides retained input while the read owner and sticky edit classification remain', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read, { expiresAt: 4000 });
  await store.saveDraft(
    'leads',
    id(11),
    { notes: 'Retain after expiry' },
    null,
  );
  read.setTime(4000);
  assert.equal(store.can('draft:read', 'leads'), false);
  await denied(() => store.getDraft('leads', id(11)));
  await denied(() => store.saveDraft('leads', id(11), { notes: 'Expired' }, 1));
  assert.equal(store.isActive(), true);
  assert.equal(store.hasEverAdmittedEdit, true);
  assert.equal(row(raw).revision, 1);
});

test('SQLite expiry before an admitted editor saves retains its unsaved-input drain barrier', async (t) => {
  const { store, read, raw } = await fixture(t)();
  attach(store, read, { expiresAt: 4000 });
  const editor = store.createDraftEditor('leads', id(11), null);
  read.setTime(4000);
  await denied(() =>
    editor.save({ name: '', notes: 'User input after grant expiry' }),
  );
  await assert.rejects(() => store.flush(), /previous local write failed/);
  assert.equal(row(raw), null);
  await editor.discard();
  await store.flush();
  assert.equal(store.hasEverAdmittedEdit, true);
});

test('SQLite callback retirement returning normally still aborts the pending transaction', async (t) => {
  let armed = false;
  let handle;
  const { store, read, raw } = await fixture(t)(undefined, {
    afterRun(sql) {
      if (sql.includes('INSERT INTO v3_workspace_rows')) armed = true;
    },
  });
  handle = store.admitLeadDraft({
    readOptions: read.options,
    leadId: id(11),
    branchId: id(21),
    metadata: {
      kind: 'lead-edit-v1',
      fingerprint: 'e'.repeat(64),
      enrollmentGeneration: id(91),
      baseVersion: 7,
    },
    assertCurrent() {
      if (armed) {
        armed = false;
        handle.close();
      }
    },
    subscribeRetirement: () => () => {},
  });
  await denied(() =>
    store.saveDraft('leads', id(11), { name: 'Reentrant callback' }, null),
  );
  assert.equal(row(raw), null);
});

test('SQLite identical lead IDs in another user or organization do not share draft contents', async (t) => {
  const open = fixture(t);
  const original = await open();
  attach(original.store, original.read);
  await original.store.saveDraft('leads', id(11), { notes: 'Owner A' }, null);
  for (const changed of [
    { userId: id(3), organizationId: scope.organizationId },
    { userId: scope.userId, organizationId: id(4) },
  ]) {
    const other = await open(syntheticReadParent({ scope: changed }));
    attach(other.store, other.read);
    assert.equal(await other.store.getDraft('leads', id(11)), null);
    await other.store.saveDraft(
      'leads',
      id(11),
      { notes: 'Other scope' },
      null,
    );
    assert.equal(
      (await original.store.getDraft('leads', id(11))).data.notes,
      'Owner A',
    );
  }
});
