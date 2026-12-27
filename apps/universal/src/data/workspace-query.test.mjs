import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';
import { readRegisterPage } from './register-page.ts';
import { testWorkspaceAuthority } from './workspace-test-fixture.mjs';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const fixtureOptions = { scope, access: { kind: 'fixture' }, now: () => 1000 };
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-query-'));
  const stores = [];
  t.after(async () => {
    for (const store of stores) await store.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (options = fixtureOptions) => {
    const raw = new DatabaseSync(join(directory, 'workspace.sqlite'));
    const reads = [];
    let afterRead;
    const executor = {
      async exec(sql) {
        raw.exec(sql);
      },
      async run(sql, ...params) {
        raw.prepare(sql).run(...params);
      },
      async get(sql, ...params) {
        return raw.prepare(sql).get(...params) ?? null;
      },
      async all(sql, ...params) {
        const rows = raw.prepare(sql).all(...params);
        if (sql.startsWith('SELECT') && sql.includes('v3_workspace_rows')) {
          reads.push({ sql, params, ids: rows.map((row) => row.id) });
          await afterRead?.();
        }
        return rows;
      },
    };
    const driver = createSerializedWorkspaceDriver(executor, async () =>
      raw.close(),
    );
    const persistence = await createSqliteWorkspacePersistence(driver, options);
    const store = createWorkspaceStore(persistence, options);
    stores.push(store);
    return {
      store,
      raw,
      reads,
      onRead: (hook) => {
        afterRead = hook;
      },
    };
  };
}
const changes = (module, count) =>
  Array.from({ length: count }, (_, n) => ({
    kind: 'upsert',
    module,
    id: id(n + 1000),
    revision: 1,
    status: n % 2 ? 'open' : 'won',
    data: {
      name: 'Original interior ' + n,
      note: n === count - 1 ? 'last-needle' : 'ordinary',
      amount: '00113.0600',
      size: '62.00',
      raw: 'किरण café 100% _ \\value',
    },
  }));

for (const moduleKey of ['leads', 'projects', 'quotations']) {
  test(`SQLite ${moduleKey} register seeks existing index once per bounded page`, async (t) => {
    const { store, reads, raw } = await fixture(t)();
    await store.applyChangeBatch({
      scope,
      expectedCursor: null,
      nextCursor: 'unchanged-feed',
      changes: changes(moduleKey, 1000),
    });
    reads.length = 0;
    const page = await readRegisterPage(store, moduleKey, {
      search: 'interior',
      offset: 500,
      limit: 25,
      includeDrafts: false,
    });
    assert.deepEqual(
      page.rows.map((entry) => entry.row.id),
      Array.from({ length: 25 }, (_, n) => id(n + 1500)),
    );
    assert.equal(page.hasMore, true);
    assert.equal(
      reads.reduce((sum, read) => sum + read.ids.length, 0),
      550,
    );
    assert.equal(new Set(reads.flatMap((read) => read.ids)).size, 550);
    assert.ok(
      reads.every((read) => read.ids.length <= 50 && read.params.at(-1) === 0),
    );
    assert.ok(reads.slice(1).every((read) => read.sql.includes('id > ?')));
    const sample = reads[1];
    assert.match(
      raw
        .prepare('EXPLAIN QUERY PLAN ' + sample.sql)
        .all(...sample.params)
        .map((row) => row.detail)
        .join(' '),
      /USING INDEX v3_workspace_module_page.*id>\?/,
    );
    assert.equal(page.rows[0].row.data.amount, '00113.0600');
    assert.equal(page.rows[0].row.data.raw, 'किरण café 100% _ \\value');
    assert.equal(await store.getCursor(), 'unchanged-feed');
    reads.length = 0;
    assert.deepEqual(
      await store.list(moduleKey, { search: 'absent-token', limit: 25 }),
      [],
    );
    assert.equal(
      reads.reduce((sum, read) => sum + read.ids.length, 0),
      1000,
    );
    assert.equal(new Set(reads.flatMap((read) => read.ids)).size, 1000);
    assert.ok(
      reads.every((read) => read.params.at(-1) === 0 && read.ids.length <= 50),
    );
  });
}

test('keyset and logical offsets retain status, literal substring, draft shadowing and tenant boundaries', async (t) => {
  const open = fixture(t);
  const { store, reads } = await open();
  await store.applyChangeBatch({
    scope,
    expectedCursor: null,
    nextCursor: 'one',
    changes: changes('leads', 120),
  });
  for (let n = 0; n < 10; n++)
    await store.saveDraft(
      'leads',
      id(n + 1000),
      { name: 'Renamed local draft', amount: '00113.0600' },
      null,
    );
  const page = await readRegisterPage(store, 'leads', {
    search: 'original',
    offset: 40,
    limit: 5,
  });
  assert.deepEqual(
    page.rows.map((entry) => entry.row.id),
    [1050, 1051, 1052, 1053, 1054].map(id),
  );
  const filtered = await store.list('leads', {
    after: id(1040),
    status: 'open',
    offset: 2,
    limit: 3,
    search: '100% _',
  });
  assert.deepEqual(
    filtered.map((row) => row.id),
    [1045, 1047, 1049].map(id),
  );
  const another = await open({
    ...fixtureOptions,
    scope: { ...scope, organizationId: id(3) },
  });
  assert.deepEqual(
    await another.store.list('leads', { after: id(1000), search: 'interior' }),
    [],
  );
  const before = reads.length;
  for (const after of ['', 'x'.repeat(201), id(1) + "' OR 1=1", null, 5]) {
    await assert.rejects(store.list('leads', { after }), /identity/);
  }
  assert.equal(reads.length, before);
});

test('verified keyset reads still filter resource grants and reject retirement during a physical scan', async (t) => {
  const grant = testWorkspaceAuthority(scope, {
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['projection:replace'],
      },
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'branch', branchId: id(20) },
        actions: ['record:read'],
      },
    ],
  });
  let authority = grant;
  const { store, reads, onRead } = await fixture(t)({
    scope,
    access: {
      kind: 'verified',
      fingerprint: grant.fingerprint,
      getAuthority: () => authority,
    },
    now: () => 1000,
  });
  const cursor = { generation: id(99), revision: '9007199254740993' };
  await store.replaceSnapshot({
    scope,
    domain: 'lead',
    authorityFingerprint: grant.fingerprint,
    projection: 'lead-root-v1',
    expected: null,
    next: cursor,
    records: Array.from({ length: 60 }, (_, n) => ({
      id: id(n + 1000),
      body: JSON.stringify({
        name: 'Visible candidate ' + n,
        amount: '00113.0600',
      }),
      target: { branchId: id(n % 3 === 0 ? 20 : 21) },
    })),
  });
  assert.deepEqual(
    (
      await store.list('leads', {
        after: id(1001),
        offset: 1,
        limit: 2,
        search: 'candidate',
      })
    ).map((row) => row.id),
    [id(1006), id(1009)],
  );
  assert.deepEqual(await store.cursor('lead'), cursor);
  reads.length = 0;
  onRead(() => {
    authority = null;
  });
  await assert.rejects(
    store.list('leads', { search: 'missing', after: id(1001), limit: 25 }),
    /authority|closed|retired/i,
  );
  assert.equal(reads.length, 1);
  assert.ok(reads[0].ids.length <= 50);
});

const projectionCursor = (revision) => ({
  generation: id(99),
  revision: String(revision),
});
const projectionRecord = (recordId, branchId = id(20)) => ({
  id: recordId,
  body: JSON.stringify({
    name: 'Synchronized lead ' + recordId,
    amount: '00113.0600',
    raw: 'किरण café 100% _ \\value',
  }),
  target: { branchId },
});

// Synthetic authority only; production admissions come from trusted adapters.
async function verifiedProjection(t, count = 16) {
  const grant = testWorkspaceAuthority(scope, {
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: [
          'record:read',
          'projection:replace',
          'draft:read',
          'draft:write',
        ],
      },
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'branch', branchId: id(20) },
        actions: ['projection:delta'],
      },
    ],
  });
  let authority = grant;
  let clock = 1000;
  const options = {
    scope,
    access: {
      kind: 'verified',
      fingerprint: grant.fingerprint,
      getAuthority: () => authority,
    },
    now: () => clock,
  };
  const open = fixture(t);
  const connection = await open(options);
  const batch = {
    scope,
    domain: 'lead',
    authorityFingerprint: grant.fingerprint,
    projection: 'lead-root-v1',
  };
  const records = Array.from({ length: count }, (_, n) =>
    projectionRecord(id(n + 1000), id(n % 2 ? 21 : 20)),
  );
  await connection.store.replaceSnapshot({
    ...batch,
    expected: null,
    next: projectionCursor(1),
    records,
  });
  connection.reads.length = 0;
  return {
    ...connection,
    grant,
    batch,
    records,
    open: () => open(options),
    storedRows: () =>
      connection.raw
        .prepare('SELECT * FROM v3_workspace_rows ORDER BY kind, module, id')
        .all(),
    delta: (records = [], deleteIds = [], from = 1, to = 2) => ({
      ...batch,
      expected: projectionCursor(from),
      next: projectionCursor(to),
      records,
      upsertIds: records.map((record) => record.id),
      deleteIds,
    }),
    expire() {
      clock = grant.expiresAt;
    },
    revoke() {
      authority = null;
    },
    restore() {
      authority = grant;
      clock = 1000;
    },
  };
}

test('verified upsert-only delta reads one SQLite backend image and preserves untouched rows', async (t) => {
  const { store, reads, records, delta, storedRows } = await verifiedProjection(
    t,
    1024,
  );
  const before = storedRows();
  const changed = {
    ...records[0],
    body: JSON.stringify({ name: 'Changed', amount: '00113.0600' }),
  };
  const added = projectionRecord(id(5000));
  await store.applyDelta(delta([changed, added]));
  assert.equal(reads.length, 1);
  assert.deepEqual(
    reads[0].ids,
    records.map((record) => record.id),
  );
  assert.deepEqual(reads[0].params, [
    'verified',
    scope.userId,
    scope.organizationId,
    'leads',
  ]);
  assert.deepEqual(
    storedRows().filter((row) => row.id !== changed.id && row.id !== added.id),
    before.filter((row) => row.id !== changed.id),
  );
  assert.deepEqual((await store.get('leads', changed.id)).data, {
    name: 'Changed',
    amount: '00113.0600',
  });
  assert.deepEqual(
    (await store.get('leads', added.id)).data,
    JSON.parse(added.body),
  );
  assert.deepEqual(await store.cursor('lead'), projectionCursor(2));
});

test('verified empty delta reads one SQLite backend image and changes only its checkpoint', async (t) => {
  const { store, reads, records, delta, storedRows } =
    await verifiedProjection(t);
  const before = storedRows();
  await store.applyDelta(delta());
  assert.equal(reads.length, 1);
  assert.deepEqual(
    reads[0].ids,
    records.map((record) => record.id),
  );
  assert.deepEqual(storedRows(), before);
  assert.deepEqual(await store.cursor('lead'), projectionCursor(2));
});

test('verified snapshots retain removal reads, tombstones and equal-revision image checks', async (t) => {
  const { store, reads, records, batch, storedRows } =
    await verifiedProjection(t);
  const omitted = records[1];
  await store.saveDraft('leads', omitted.id, { name: 'Unfinished' }, null);
  const retained = records.filter((record) => record.id !== omitted.id);
  await store.replaceSnapshot({
    ...batch,
    expected: projectionCursor(1),
    next: projectionCursor(2),
    records: retained,
  });
  assert.equal(reads.length, 2);
  assert.ok(reads.every((read) => read.ids.length === records.length));
  const tombstone = storedRows().find(
    (row) => row.kind === 'record' && row.id === omitted.id,
  );
  assert.equal(tombstone.deleted, 1);
  assert.deepEqual(JSON.parse(tombstone.authorization_json), {
    fingerprint: batch.authorityFingerprint,
    projection: batch.projection,
    branchId: id(21),
  });
  assert.equal(await store.get('leads', omitted.id), null);
  assert.equal(
    (await store.getDraft('leads', omitted.id)).data.name,
    'Unfinished',
  );
  const before = storedRows();
  reads.length = 0;
  await assert.rejects(
    store.replaceSnapshot({
      ...batch,
      expected: projectionCursor(2),
      next: projectionCursor(2),
      records: [
        { ...retained[0], body: '{"name":"Conflicting same revision"}' },
        ...retained.slice(1),
      ],
    }),
    /Conflicting snapshot/,
  );
  assert.equal(reads.length, 2);
  assert.deepEqual(storedRows(), before);
  assert.deepEqual(await store.cursor('lead'), projectionCursor(2));
});

test('verified deletions retain the stored target read and preserve local drafts', async (t) => {
  const { store, reads, records, batch, delta, storedRows } =
    await verifiedProjection(t);
  const removed = records[0];
  await store.saveDraft('leads', removed.id, { name: 'Unfinished' }, null);
  await store.applyDelta(delta([], [removed.id]));
  assert.equal(reads.length, 2);
  assert.ok(reads.every((read) => read.ids.length === records.length));
  const tombstone = storedRows().find(
    (row) => row.kind === 'record' && row.id === removed.id,
  );
  assert.equal(tombstone.deleted, 1);
  assert.deepEqual(JSON.parse(tombstone.authorization_json), {
    fingerprint: batch.authorityFingerprint,
    projection: batch.projection,
    branchId: id(20),
  });
  assert.equal(await store.get('leads', removed.id), null);
  assert.equal(
    (await store.getDraft('leads', removed.id)).data.name,
    'Unfinished',
  );
  assert.deepEqual(await store.cursor('lead'), projectionCursor(2));
});

test('verified deltas still deny unauthorized upserts, stored deletions and unknown targets', async (t) => {
  const { store, reads, records, delta, storedRows } =
    await verifiedProjection(t);
  const before = storedRows();
  for (const [update, readCount] of [
    [delta([records[1]]), 0],
    [delta([], [records[1].id]), 1],
    [delta([], [id(5000)]), 1],
  ]) {
    reads.length = 0;
    await assert.rejects(store.applyDelta(update), /does not permit/);
    assert.equal(reads.length, readCount);
    assert.deepEqual(storedRows(), before);
    assert.deepEqual(await store.cursor('lead'), projectionCursor(1));
  }
});

test('verified upsert-only and empty deltas retain SQLite checkpoint CAS across connections', async (t) => {
  const first = await verifiedProjection(t);
  const second = await first.open();
  const added = projectionRecord(id(5000));
  await first.store.applyDelta(first.delta([added]));
  const before = first.storedRows();
  for (const records of [[projectionRecord(id(5001))], []]) {
    second.reads.length = 0;
    await assert.rejects(
      second.store.applyDelta(first.delta(records, [], 1, 3)),
      /Stale feed checkpoint/,
    );
    assert.equal(second.reads.length, 1);
    assert.equal(second.reads[0].ids.length, first.records.length + 1);
    assert.deepEqual(first.storedRows(), before);
    assert.deepEqual(await second.store.cursor('lead'), projectionCursor(2));
  }
});

for (const retirement of ['expire', 'revoke']) {
  test(`verified upsert-only delta retires during its backend read: ${retirement}`, async (t) => {
    const fixture = await verifiedProjection(t);
    fixture.onRead(() => fixture[retirement]());
    await assert.rejects(
      fixture.store.applyDelta(fixture.delta([projectionRecord(id(5000))])),
      /authority|expired|revoked|closed/i,
    );
    assert.equal(fixture.reads.length, 1);
    fixture.restore();
    assert.equal(fixture.store.isActive(), false);
    await assert.rejects(fixture.store.cursor('lead'), /closed/);
    await fixture.store.close();
  });
}

test('verified delta rechecks its transport admission after the backend read before writing', async (t) => {
  const { store, reads, delta, storedRows, onRead } =
    await verifiedProjection(t);
  const before = storedRows();
  let admitted = true;
  let notifications = 0;
  store.subscribe(() => notifications++);
  onRead(() => {
    admitted = false;
  });
  await assert.rejects(
    store.applyDelta(delta([projectionRecord(id(5000))]), () => {
      if (!admitted) throw new Error('Feed admission retired');
    }),
    /Feed admission retired/,
  );
  onRead(undefined);
  assert.equal(reads.length, 1);
  assert.deepEqual(storedRows(), before);
  assert.deepEqual(await store.cursor('lead'), projectionCursor(1));
  assert.equal(notifications, 0);
});

test('verified upsert-only delta rolls back earlier writes and checkpoint on SQLite failure', async (t) => {
  const { store, raw, reads, delta, storedRows } = await verifiedProjection(t);
  const before = storedRows();
  let notifications = 0;
  store.subscribe(() => notifications++);
  raw.exec(
    'CREATE TRIGGER reject_projection BEFORE INSERT ON v3_workspace_rows ' +
      "WHEN NEW.id = '00000000-0000-0000-0000-000000005001' " +
      "BEGIN SELECT RAISE(ABORT, 'synthetic projection failure'); END;",
  );
  await assert.rejects(
    store.applyDelta(
      delta([projectionRecord(id(5000)), projectionRecord(id(5001))]),
    ),
    /synthetic projection failure/,
  );
  assert.equal(reads.length, 1);
  assert.deepEqual(storedRows(), before);
  assert.deepEqual(await store.cursor('lead'), projectionCursor(1));
  assert.equal(notifications, 0);
});
