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
