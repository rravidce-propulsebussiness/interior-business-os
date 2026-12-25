import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecordStore } from './record-store.ts';
import { workspaceFixture } from './workspace-test-fixture.mjs';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const cursor = (n, generation = id(3)) => ({ generation, revision: String(n) });
const record = (n, name = 'Synthetic') => ({
  id: id(n),
  body: JSON.stringify({ name }),
});
const snapshot = {
  scope,
  domain: 'lead',
  expected: null,
  next: cursor(2),
  records: [record(4), record(5)],
};
const delta = {
  scope,
  domain: 'lead',
  expected: cursor(2),
  next: cursor(3),
  records: [record(4, 'Updated')],
  upsertIds: [id(4)],
  deleteIds: [id(5)],
};

function fixture(t) {
  const open = workspaceFixture(t, scope);
  return async (owner = scope) => {
    const connection = await open(owner);
    return { ...connection, store: createRecordStore(connection.workspace) };
  };
}

test('snapshot persists through close and reopen; scoped local paging', async (t) => {
  const open = fixture(t);
  const first = await open();
  await first.store.initialize();
  await first.store.replaceSnapshot(snapshot);
  await first.close();
  const second = (await open()).store;
  assert.deepEqual({ ...(await second.cursor('lead')) }, cursor(2));
  const page = await second.page('lead', null, 1);
  assert.equal(page[0].id, id(4));
  assert.equal((await second.page('lead', page[0].id, 1))[0].id, id(5));
  assert.equal((await second.page('lead', id(5), 1)).length, 0);
});

test('delta commits updated bodies, deletes and cursor together', async (t) => {
  const { store } = await fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  await store.applyDelta(delta);
  assert.deepEqual({ ...(await store.cursor('lead')) }, cursor(3));
  assert.deepEqual(
    (await store.page('lead', null)).map((row) => ({ ...row })),
    delta.records,
  );
  await assert.rejects(store.applyDelta(delta), /Stale/);
});

test('missing body, extra body, overlap, stale generation and cursor regression are refused', async (t) => {
  const { store } = await fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  for (const batch of [
    { ...delta, records: [] },
    { ...delta, records: [...delta.records, record(6)] },
    { ...delta, deleteIds: [id(4)] },
    { ...delta, next: cursor(3, id(9)) },
    { ...delta, next: cursor(1) },
    { ...delta, next: cursor(2) },
  ])
    await assert.rejects(
      store.applyDelta(batch),
      /Inconsistent|inconsistent|backwards/,
    );
  assert.equal((await store.page('lead', null)).length, 2);
  assert.deepEqual({ ...(await store.cursor('lead')) }, cursor(2));
});

test('interrupted write rolls back prior deletions and leaves cursor unchanged', async (t) => {
  const { store, raw } = await fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  raw.exec(
    "CREATE TRIGGER reject_checkpoint BEFORE INSERT ON v3_workspace_meta WHEN NEW.key = 'feed:lead' BEGIN SELECT RAISE(ABORT, 'Simulated storage full'); END;",
  );
  await assert.rejects(store.applyDelta(delta), /storage full/);
  assert.deepEqual(
    (await store.page('lead', null)).map((row) => ({ ...row })),
    snapshot.records,
  );
  assert.deepEqual({ ...(await store.cursor('lead')) }, cursor(2));
});

test('scope boundaries and generation rotation never alter another tenant', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  const other = { ...scope, organizationId: id(9) };
  const b = (await open(other)).store;
  await a.initialize();
  await a.replaceSnapshot(snapshot);
  await assert.rejects(b.replaceSnapshot(snapshot), /Scope mismatch/);
  await b.replaceSnapshot({ ...snapshot, scope: other });
  await a.replaceSnapshot({
    ...snapshot,
    expected: cursor(2),
    next: cursor(0, id(8)),
    records: [record(7)],
  });
  assert.equal((await a.page('lead', null))[0].id, id(7));
  assert.equal((await b.page('lead', null)).length, 2);
  await a.invalidate('lead');
  assert.equal(await a.cursor('lead'), null);
  assert.equal((await a.page('lead', null)).length, 0);
  assert.equal((await b.page('lead', null)).length, 2);
});

test('malformed records and duplicate identities cannot establish a snapshot', async (t) => {
  const { store } = await fixture(t)();
  await store.initialize();
  for (const records of [
    [record(4), record(4)],
    [{ id: id(4), body: 'null' }],
    [{ id: 'invalid', body: '{}' }],
  ]) {
    await assert.rejects(store.replaceSnapshot({ ...snapshot, records }));
  }
  assert.equal(await store.cursor('lead'), null);
});

test('domain checkpoints preserve revision strings above safe integer range independently', async (t) => {
  const { store, workspace, raw } = await fixture(t)();
  const huge = cursor('9007199254740993');
  await store.replaceSnapshot({ ...snapshot, next: huge });
  await store.replaceSnapshot({
    ...snapshot,
    domain: 'invoice',
    next: cursor('9007199254740994'),
  });
  await store.applyDelta({
    ...delta,
    expected: huge,
    next: cursor('9007199254740995'),
  });
  assert.deepEqual(await store.cursor('lead'), cursor('9007199254740995'));
  assert.deepEqual(await store.cursor('invoice'), cursor('9007199254740994'));
  const row = await workspace.get('leads', id(4));
  assert.equal(row.revision, null);
  assert.equal(row.checkpoint.revision, '9007199254740995');
  assert.equal(
    raw
      .prepare(
        "SELECT count(*) AS count FROM sqlite_master WHERE name IN ('v3_domain_record','v3_domain_cursor','v3_local_draft')",
      )
      .get().count,
    0,
  );
});

test('same checkpoint snapshots are idempotent only for identical complete projections', async (t) => {
  const { store } = await fixture(t)();
  await store.replaceSnapshot(snapshot);
  await store.replaceSnapshot({ ...snapshot, expected: cursor(2) });
  for (const records of [
    [record(4, 'Changed'), record(5)],
    [record(4)],
    [record(4), record(5), record(6)],
  ]) {
    await assert.rejects(
      store.replaceSnapshot({ ...snapshot, expected: cursor(2), records }),
      /same feed revision/,
    );
  }
  assert.deepEqual(
    (await store.page('lead', null)).map((row) => JSON.parse(row.body).name),
    ['Synthetic', 'Synthetic'],
  );
});

test('snapshot replacement and tombstones preserve drafts, and retirement during awaited SQL rolls back', async (t) => {
  const open = workspaceFixture(t, scope);
  let retireDuringWrite = false;
  let active = true;
  const connection = await open(scope, {
    afterRun(sql) {
      if (retireDuringWrite && sql.includes('INSERT INTO v3_workspace_rows'))
        active = false;
    },
  });
  const { workspace, raw } = connection;
  await workspace.replaceSnapshot(snapshot);
  await workspace.saveDraft(
    'leads',
    id(4),
    { amount: '0.', units: '-', name: '' },
    null,
  );
  retireDuringWrite = true;
  await assert.rejects(
    workspace.applyDelta(delta, () => {
      if (!active) throw Error('retired during transaction');
    }),
    /retired/,
  );
  assert.deepEqual(await workspace.cursor('lead'), cursor(2));
  assert.equal((await workspace.list('leads')).length, 2);
  assert.deepEqual((await workspace.getDraft('leads', id(4))).data, {
    amount: '0.',
    name: '',
    units: '-',
  });
  retireDuringWrite = false;
  await workspace.replaceSnapshot({
    ...snapshot,
    expected: cursor(2),
    next: cursor(3),
    records: [record(4)],
  });
  const tombstone = raw
    .prepare(
      "SELECT deleted, feed_revision FROM v3_workspace_rows WHERE kind = 'record' AND id = ?",
    )
    .get(id(5));
  assert.deepEqual({ ...tombstone }, { deleted: 1, feed_revision: '3' });
  assert.equal((await workspace.getDraft('leads', id(4))).revision, 1);
});
