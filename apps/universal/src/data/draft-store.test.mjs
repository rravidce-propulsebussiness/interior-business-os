import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftStore } from './draft-store.ts';
import { createRecordStore } from './record-store.ts';
import { workspaceFixture } from './workspace-test-fixture.mjs';

const scope = { userId: 'user-fixture', organizationId: 'org-fixture' };
const key = 'new-lead';
const body = '{"name":"Sample unfinished"}';
function fixture(t) {
  const open = workspaceFixture(t, scope);
  return async (owner = scope) => {
    const connection = await open(owner);
    return {
      ...connection,
      drafts: createDraftStore(connection.workspace),
      records: createRecordStore(connection.workspace),
    };
  };
}

test('draft survives closure, reopen and revisioned edit', async (t) => {
  const open = fixture(t);
  const a = await open();
  await a.drafts.initialize();
  assert.equal(await a.drafts.read(key), null);
  const first = await a.drafts.save(key, null, body);
  await a.close();
  const b = await open();
  assert.deepEqual({ ...(await b.drafts.read(key)) }, { revision: 1, body });
  const next = await b.drafts.save(key, first.revision, '{}');
  assert.equal(next.revision, 2);
  assert.equal(next.body, '{}');
});

test('two database connections cannot overwrite the same revision', async (t) => {
  const open = fixture(t);
  const a = (await open()).drafts;
  const b = (await open()).drafts;
  await a.initialize();
  const first = await a.save(key, null, body);
  await assert.rejects(b.save(key, null, '{}'), /another editor/);
  const attempts = await Promise.allSettled([
    a.save(key, first.revision, '{"a":1}'),
    b.save(key, first.revision, '{"b":1}'),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await a.read(key)).revision, 2);
});

test('account and organization separation; feed cache invalidation preserves drafts', async (t) => {
  const open = fixture(t);
  const a = await open();
  await a.drafts.initialize();
  await a.records.initialize();
  await a.drafts.save(key, null, body);
  const b = await open({ ...scope, organizationId: 'other-org' });
  const c = await open({ ...scope, userId: 'other-user' });
  assert.equal(await b.drafts.read(key), null);
  assert.equal(await c.drafts.read(key), null);
  await b.drafts.save(key, null, '{}');
  await a.records.invalidate('lead');
  assert.equal((await a.drafts.read(key)).body, body);
  assert.equal((await b.drafts.read(key)).body, '{}');
});

test('rejects malformed draft writes and leaves prior revision intact', async (t) => {
  const { drafts } = await fixture(t)();
  await drafts.initialize();
  await drafts.save(key, null, body);
  for (const invalid of ['null', '[]', 'invalid', ' '.repeat(65537)])
    await assert.rejects(drafts.save(key, 1, invalid));
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER])
    await assert.rejects(drafts.save(key, revision, '{}'));
  await assert.rejects(drafts.save('invalid key', null, '{}'));
  assert.equal((await drafts.read(key)).revision, 1);
});

test('editor snapshots raw partial input and flush includes every accepted autosave', async (t) => {
  const open = workspaceFixture(t, scope);
  const { workspace } = await open();
  const editor = workspace.createDraftEditor('quotations', 'draft', null);
  const first = editor.save({ width: '.', quantity: '-', title: '' });
  const second = editor.save({ width: '0.', quantity: '-2', title: 'Second' });
  const last = { width: '0.5', quantity: '-2', title: 'Latest' };
  const third = editor.save(last);
  last.title = 'Changed after acceptance';
  editor.close();
  await workspace.flush();
  assert.deepEqual(
    (await Promise.all([first, second, third])).map((draft) => draft.revision),
    [1, 2, 3],
  );
  await workspace.close();
  const reopened = (await open()).workspace;
  assert.deepEqual((await reopened.getDraft('quotations', 'draft')).data, {
    quantity: '-2',
    title: 'Latest',
    width: '0.5',
  });
});

test('separate editors cannot silently rebase, and explicit discard clears only that editor failure', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  const first = workspace.createDraftEditor('leads', 'draft', null);
  const stale = workspace.createDraftEditor('leads', 'draft', null);
  await first.save({ name: 'First' });
  await assert.rejects(stale.save({ name: 'Stale input' }), /another editor/);
  await first.save({ name: 'Newer first input' });
  await assert.rejects(workspace.flush(), /previous local write failed/);
  assert.equal(
    (await workspace.getDraft('leads', 'draft')).data.name,
    'Newer first input',
  );
  await stale.discard();
  await workspace.flush();
});

test('storage failure preserves editor revision for raw-input retry and draft tombstones prevent ABA', async (t) => {
  const { workspace, raw } = await workspaceFixture(t, scope)();
  const editor = workspace.createDraftEditor('leads', 'draft', null);
  raw.exec(
    "CREATE TRIGGER reject_local BEFORE INSERT ON v3_workspace_rows WHEN NEW.kind = 'draft' BEGIN SELECT RAISE(ABORT, 'storage full'); END;",
  );
  await assert.rejects(editor.save({ amount: '-', name: '' }), /storage full/);
  await assert.rejects(workspace.flush(), /previous local write failed/);
  raw.exec('DROP TRIGGER reject_local');
  assert.equal((await editor.save({ amount: '-', name: '' })).revision, 1);
  await workspace.flush();
  await workspace.deleteDraft('leads', 'draft', 1);
  assert.equal(await workspace.getDraft('leads', 'draft'), null);
  assert.equal(
    (await workspace.saveDraft('leads', 'draft', { name: 'Recreated' }, 2))
      .revision,
    3,
  );
  await assert.rejects(editor.save({ name: 'Old editor' }), /another editor/);
  assert.equal(
    (await workspace.getDraft('leads', 'draft')).data.name,
    'Recreated',
  );
});

test('an initially empty stale editor cannot recreate a draft after another editor creates and deletes it', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  const empty = await workspace.getDraftState('leads', 'draft');
  assert.deepEqual(empty, { draft: null, revision: null });
  const stale = workspace.createDraftEditor('leads', 'draft', empty.revision);
  const created = await workspace.saveDraft(
    'leads',
    'draft',
    { name: 'Created elsewhere' },
    null,
  );
  await workspace.deleteDraft('leads', 'draft', created.revision);
  await assert.rejects(
    stale.save({ name: 'Stale empty editor' }),
    /another editor/,
  );
  const current = await workspace.getDraftState('leads', 'draft');
  assert.deepEqual(current, { draft: null, revision: 2 });
  const fresh = workspace.createDraftEditor('leads', 'draft', current.revision);
  assert.equal(
    (await fresh.save({ name: 'Explicit fresh recreation' })).revision,
    3,
  );
  assert.equal(
    (await workspace.getDraft('leads', 'draft')).data.name,
    'Explicit fresh recreation',
  );
});
