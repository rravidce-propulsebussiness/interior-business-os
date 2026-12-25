import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  admitProjectGateDraft,
  discoverProjectGateDrafts,
} from './project-gate-draft-admission.ts';
import { openTestWorkspace } from './workspace-test-fixture.mjs';
import {
  id,
  scope,
  draftId,
  gateFields,
  syntheticGateParent,
  syntheticGateAdmission,
} from './project-gate-test-fixture.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'gate-directory-sqlite-'));
  const connections = new Set();
  t.after(async () => {
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (read = syntheticGateParent()) => {
    const connection = await openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      read.options,
    );
    connections.add(connection);
    read.install(connection.workspace);
    return { ...connection, store: connection.workspace, read };
  };
}
async function save(current, child, recordId = draftId) {
  admitProjectGateDraft(
    current.store,
    current.read.parent,
    child.admission,
    recordId,
  );
  await current.store.saveDraft(
    'project-gate-drafts',
    recordId,
    gateFields,
    null,
  );
}
function discover(current, child) {
  return discoverProjectGateDrafts(
    current.store,
    current.read.parent,
    child.admission,
  );
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('SQLite reopened gate discovery returns only matching IDs in bounded keyset pages, without mounting draft authority', async (t) => {
  const open = fixture(t),
    first = await open(),
    child = syntheticGateAdmission(first.read.parent);
  for (let index = 1000; index < 1070; index++)
    await save(first, child, id(index));
  await first.store.deleteDraft('project-gate-drafts', id(1005), 1);
  await save(
    first,
    syntheticGateAdmission(first.read.parent, { fingerprint: 'e'.repeat(64) }),
    id(900),
  );
  await first.close();
  const next = await open(syntheticGateParent({ issuedAt: 1000 })),
    fresh = syntheticGateAdmission(next.read.parent);
  const queries = [],
    all = next.driver.all.bind(next.driver);
  next.driver.all = async (sql, ...params) => {
    queries.push({ sql, params });
    return all(sql, ...params);
  };
  const directory = discover(next, fresh);
  assert.equal(next.store.hasEverAdmittedEdit, false);
  assert.equal(next.store.can('draft:read', 'project-gate-drafts'), false);
  const [firstPage, secondPage] = await Promise.all([
    directory.nextPage(),
    directory.nextPage(),
  ]);
  const expected = Array.from({ length: 70 }, (_, index) =>
    id(1000 + index),
  ).filter((value) => value !== id(1005));
  assert.deepEqual([...firstPage.ids, ...secondPage.ids], expected);
  assert.equal(firstPage.ids.length, 63);
  assert.equal(firstPage.done, false);
  assert.equal(secondPage.done, true);
  assert.deepEqual(Object.keys(firstPage).sort(), ['done', 'ids']);
  assert.ok(Object.isFrozen(firstPage) && Object.isFrozen(firstPage.ids));
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.match(query.sql, /deleted = 0.*ORDER BY id LIMIT \? OFFSET \?/);
    assert.deepEqual(query.params.slice(-2), [64, 0]);
    assert.doesNotMatch(query.sql, /\bINSERT\b|\bUPDATE\b|\bDELETE\b/);
  }
  assert.match(queries[1].sql, /id > \?/);
  assert.deepEqual(await directory.nextPage(), { ids: [], done: true });
  assert.equal(queries.length, 2);
  await assert.rejects(
    () => next.store.getDraft('project-gate-drafts', expected[0]),
    /permit/,
  );
  admitProjectGateDraft(
    next.store,
    next.read.parent,
    fresh.admission,
    expected[0],
  );
  assert.deepEqual(
    (await next.store.getDraft('project-gate-drafts', expected[0])).data,
    gateFields,
  );
  directory.close();
  assert.throws(directory.assertCurrent, /permit/);
});

test('SQLite gate discovery rejects parent-only/recovery authority and filters every changed origin or namespace', async (t) => {
  const open = fixture(t),
    current = await open(),
    child = syntheticGateAdmission(current.read.parent);
  await save(current, child);
  assert.throws(
    () =>
      discover(
        current,
        syntheticGateAdmission(current.read.parent, {
          purpose: 'receipt-recovery',
        }),
      ),
    /permit/,
  );
  const copy = { ...current.read.parent };
  assert.throws(
    () => discoverProjectGateDrafts(current.store, copy, child.admission),
    /parent/,
  );
  for (const patch of [
    { fingerprint: 'e'.repeat(64) },
    { generation: id(92) },
    { authorizationEpoch: 'f'.repeat(64) },
    { incarnation: id(82) },
    { branchId: id(22) },
  ]) {
    const directory = discover(
      current,
      syntheticGateAdmission(current.read.parent, patch),
    );
    assert.deepEqual(await directory.nextPage(), { ids: [], done: true });
    directory.close();
  }
  await current.close();
  const other = await open(
    syntheticGateParent({ scope: { ...scope, userId: id(3) } }),
  );
  assert.deepEqual(
    await discover(other, syntheticGateAdmission(other.read.parent)).nextPage(),
    { ids: [], done: true },
  );
  const changedRead = await open(
    syntheticGateParent({ fingerprint: 'f'.repeat(64), issuedAt: 1000 }),
  );
  assert.deepEqual(
    await discover(
      changedRead,
      syntheticGateAdmission(changedRead.read.parent),
    ).nextPage(),
    { ids: [], done: true },
  );
  const fixtureStore = await openTestWorkspace(':memory:', {
    scope,
    access: { kind: 'fixture' },
    now: () => 3000,
  });
  current.read.install(fixtureStore.workspace);
  assert.throws(
    () =>
      discoverProjectGateDrafts(
        fixtureStore.workspace,
        current.read.parent,
        child.admission,
      ),
    /permit/,
  );
  await fixtureStore.close();
});

test('SQLite delayed directory rows never escape after child expiry; reopening a matching proof cannot revive its old cursor', async (t) => {
  const current = await fixture(t)(),
    child = syntheticGateAdmission(current.read.parent);
  await save(current, child);
  const directory = discover(current, child),
    reached = deferred(),
    resume = deferred();
  const all = current.driver.all.bind(current.driver);
  current.driver.all = async (sql, ...params) => {
    const rows = await all(sql, ...params);
    reached.resolve();
    await resume.promise;
    return rows;
  };
  const pending = directory.nextPage();
  await reached.promise;
  current.read.setTime(9001);
  resume.resolve();
  await assert.rejects(() => pending, /permit/);
  current.driver.all = all;
  const fresh = syntheticGateAdmission(current.read.parent, {
    expiresAt: 9900,
  });
  const replacement = discover(current, fresh);
  assert.deepEqual(await replacement.nextPage(), {
    ids: [draftId],
    done: true,
  });
  await assert.rejects(() => directory.nextPage(), /permit/);
  replacement.close();
  assert.throws(replacement.assertCurrent, /permit/);
  const last = discover(current, fresh);
  await current.close();
  await assert.rejects(() => last.nextPage(), /permit|closed/);
});
