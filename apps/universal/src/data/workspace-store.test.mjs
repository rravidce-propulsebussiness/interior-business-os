import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { createSqliteOutbox } from './sqlite-outbox.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';
import { testWorkspaceAuthority } from './workspace-test-fixture.mjs';

const scope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
};
const baseOptions = { scope, access: { kind: 'fixture' }, now: () => 1000 };
const upsert = (
  id,
  revision = 1,
  data = { name: 'Synthetic customer' },
  status = 'open',
) => ({ kind: 'upsert', module: 'leads', id, revision, data, status });
const batch = (
  changes,
  expectedCursor = null,
  nextCursor = 'cursor-1',
  owner = scope,
) => ({ scope: owner, expectedCursor, nextCursor, changes });

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-workspace-'));
  const connections = new Set();
  t.after(async () => {
    for (const db of connections) db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return async (options = baseOptions, hooks = {}) => {
    const db = new DatabaseSync(join(directory, 'workspace.sqlite'));
    connections.add(db);
    const executor = {
      async exec(sql) {
        db.exec(sql);
      },
      async get(sql, ...params) {
        return db.prepare(sql).get(...params) ?? null;
      },
      async all(sql, ...params) {
        return db.prepare(sql).all(...params);
      },
      async run(sql, ...params) {
        db.prepare(sql).run(...params);
        await hooks.afterRun?.(sql, params);
      },
    };
    const driver = createSerializedWorkspaceDriver(executor, async () => {
      db.close();
      connections.delete(db);
    });
    const persistence = await createSqliteWorkspacePersistence(driver, options);
    return {
      store: createWorkspaceStore(persistence, options),
      driver,
      raw: db,
    };
  };
}

test('confirmed rows and local drafts survive database closure independently', async (t) => {
  const open = fixture(t);
  const first = await open();
  await first.store.applyChangeBatch(batch([upsert('lead-1')]));
  await first.store.saveDraft(
    'leads',
    'lead-1',
    {
      name: 'Edited offline',
      budget: 250000,
    },
    null,
  );
  await first.store.setSyncEnabled(true);
  await first.store.close();
  const second = (await open()).store;
  assert.equal(
    (await second.get('leads', 'lead-1')).data.name,
    'Synthetic customer',
  );
  assert.equal((await second.get('leads', 'lead-1')).confirmation, 'server');
  assert.equal(
    (await second.getDraft('leads', 'lead-1')).data.name,
    'Edited offline',
  );
  assert.equal(
    (await second.getDraft('leads', 'lead-1')).confirmation,
    'local-draft',
  );
  assert.equal(await second.getCursor(), 'cursor-1');
  assert.deepEqual(await second.getSettings(), { syncEnabled: true });
});

test('private keyed connection serializes reads behind complete transactions and preserves rollback', async (t) => {
  const { driver } = await fixture(t)();
  await driver.exec('CREATE TABLE serialization_probe (id TEXT PRIMARY KEY)');
  let release;
  let entered;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const write = driver.transaction(async (tx) => {
    await tx.run('INSERT INTO serialization_probe VALUES (?)', 'uncommitted');
    entered();
    await waiting;
    throw new Error('Interrupted transaction');
  });
  const rejected = assert.rejects(write, /Interrupted transaction/);
  await started;
  let readFinished = false;
  const read = driver
    .get('SELECT count(*) AS total FROM serialization_probe')
    .then((value) => {
      readFinished = true;
      return value;
    });
  await Promise.resolve();
  assert.equal(readFinished, false);
  release();
  await rejected;
  assert.equal((await read).total, 0);
});

test('flush drains accepted drafts before voluntary scope closure', async (t) => {
  const open = fixture(t);
  const first = (await open()).store;
  const pending = first.saveDraft(
    'leads',
    'before-switch',
    {
      name: 'Survives switch',
    },
    null,
  );
  await first.flush();
  await first.close();
  await pending;
  const second = (await open()).store;
  assert.equal(
    (await second.getDraft('leads', 'before-switch')).data.name,
    'Survives switch',
  );
  await assert.rejects(first.flush(), /closed/);
});

test('flush rejects a failed pending save and a revoked access lease', async (t) => {
  const { store, raw } = await fixture(t)();
  raw.exec(`CREATE TRIGGER reject_draft BEFORE INSERT ON v3_workspace_rows
    WHEN NEW.id = 'failed-draft' BEGIN SELECT RAISE(ABORT, 'disk failure'); END;`);
  const pending = store.saveDraft(
    'leads',
    'failed-draft',
    { name: 'Unsaved' },
    null,
  );
  const assertion = assert.rejects(pending, /disk failure/);
  await assert.rejects(store.flush(), /disk failure/);
  await assertion;
  await store.saveDraft(
    'leads',
    'another-draft',
    {
      name: 'Different success',
    },
    null,
  );
  await assert.rejects(store.flush(), /previous local write failed/);
  raw.exec('DROP TRIGGER reject_draft');
  await store.saveDraft(
    'leads',
    'failed-draft',
    { name: 'Retry succeeded' },
    null,
  );
  await store.flush();
  let lease = testWorkspaceAuthority(scope);
  const real = (
    await fixture(t)({
      scope,
      now: () => 1000,
      access: {
        kind: 'verified',
        fingerprint: lease.fingerprint,
        getAuthority: () => lease,
      },
    })
  ).store;
  lease = null;
  await assert.rejects(real.flush(), /revoked/);
});

test('draft edits do not enqueue or mutate an immutable business command', async (t) => {
  const { store, driver } = await fixture(t)();
  const outbox = createSqliteOutbox(driver, store);
  await outbox.initialize();
  const command = {
    scope,
    id: '00000000-0000-0000-0000-000000000003',
    operation: 'cmd_create_lead',
    body: '{"name":"original"}',
  };
  const entry = await outbox.enqueue(command);
  await store.saveDraft(
    'leads',
    command.id,
    { name: 'New unsent value' },
    null,
  );
  assert.deepEqual(await outbox.get(command.id), entry);
  assert.deepEqual(await store.list('leads'), []);
  assert.equal((await store.listDrafts('leads')).length, 1);
});

test('account, organization and fixture namespaces remain isolated in one SQLite file', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  await a.applyChangeBatch(batch([upsert('lead-1')]));
  await a.saveDraft('leads', 'draft-1', { name: 'A only' }, null);
  await a.setSyncEnabled(true);
  for (const other of [
    { ...scope, userId: 'user-b' },
    { ...scope, organizationId: 'org-b' },
  ]) {
    const b = (await open({ ...baseOptions, scope: other })).store;
    assert.equal(await b.get('leads', 'lead-1'), null);
    assert.equal(await b.getDraft('leads', 'draft-1'), null);
    assert.equal(await b.getCursor(), null);
    assert.deepEqual(await b.getSettings(), { syncEnabled: false });
    await assert.rejects(b.applyChangeBatch(batch([upsert('intruder')])));
    await b.saveDraft('leads', 'draft-1', { name: 'B only' }, null);
  }
  const verified = (
    await open({
      scope,
      now: () => 1000,
      access: {
        kind: 'verified',
        fingerprint: 'a'.repeat(64),
        getAuthority: () => testWorkspaceAuthority(scope),
      },
    })
  ).store;
  assert.equal(await verified.get('leads', 'lead-1'), null);
  assert.equal(await verified.getDraft('leads', 'draft-1'), null);
  assert.equal((await a.getDraft('leads', 'draft-1')).data.name, 'A only');
});

test('tombstones persist with cursors and older updates cannot resurrect records', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  await a.applyChangeBatch(batch([upsert('lead-1')]));
  await a.saveDraft('leads', 'lead-1', { name: 'Unsubmitted work' }, null);
  await a.applyChangeBatch(
    batch(
      [{ kind: 'delete', module: 'leads', id: 'lead-1', revision: 3 }],
      'cursor-1',
      'cursor-2',
    ),
  );
  await a.close();
  const b = (await open()).store;
  await b.applyChangeBatch(
    batch([upsert('lead-1', 2)], 'cursor-2', 'cursor-3'),
  );
  assert.equal(await b.get('leads', 'lead-1'), null);
  assert.deepEqual(await b.list('leads'), []);
  assert.equal(
    (await b.getDraft('leads', 'lead-1')).data.name,
    'Unsubmitted work',
  );
  await b.applyChangeBatch(
    batch([upsert('lead-1', 4)], 'cursor-3', 'cursor-4'),
  );
  assert.equal((await b.get('leads', 'lead-1')).revision, 4);
});

test('a mid-batch database failure rolls back every row, tombstone and cursor', async (t) => {
  const { store, raw } = await fixture(t)();
  await store.applyChangeBatch(batch([upsert('lead-1')]));
  raw.exec(`CREATE TRIGGER simulate_disk_failure BEFORE INSERT ON v3_workspace_rows
    WHEN NEW.id = 'fail' BEGIN SELECT RAISE(ABORT, 'simulated interrupted write'); END;`);
  await assert.rejects(
    store.applyChangeBatch(
      batch(
        [
          { kind: 'delete', module: 'leads', id: 'lead-1', revision: 2 },
          upsert('lead-2'),
          upsert('fail'),
        ],
        'cursor-1',
        'cursor-2',
      ),
    ),
    /simulated interrupted write/,
  );
  assert.equal((await store.get('leads', 'lead-1')).revision, 1);
  assert.equal(await store.get('leads', 'lead-2'), null);
  assert.equal(await store.getCursor(), 'cursor-1');
});

test('another connection with a stale cursor cannot replace newer synchronized state', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  const b = (await open()).store;
  assert.equal(await b.getCursor(), null);
  await a.applyChangeBatch(batch([upsert('lead-1')]));
  await assert.rejects(
    b.applyChangeBatch(batch([upsert('lead-2')])),
    /Stale synchronization cursor/,
  );
  assert.equal(await a.get('leads', 'lead-2'), null);
  assert.equal(await b.getCursor(), 'cursor-1');
});

test('equal revisions are idempotent but divergent equal revisions reject the whole batch', async (t) => {
  const store = (await fixture(t)()).store;
  await store.applyChangeBatch(batch([upsert('lead-1', 1, { a: 1, b: 2 })]));
  await store.applyChangeBatch(
    batch([upsert('lead-1', 1, { b: 2, a: 1 })], 'cursor-1', 'cursor-2'),
  );
  await assert.rejects(
    store.applyChangeBatch(
      batch(
        [upsert('lead-2'), upsert('lead-1', 1, { a: 3 })],
        'cursor-2',
        'cursor-3',
      ),
    ),
    /Conflicting server states/,
  );
  assert.equal(await store.get('leads', 'lead-2'), null);
  assert.equal(await store.getCursor(), 'cursor-2');
});

test('local indexed pagination, status filters and search retain module boundaries', async (t) => {
  const store = (await fixture(t)()).store;
  await store.applyChangeBatch(
    batch([
      upsert('a', 1, { name: 'Alpha' }, 'open'),
      upsert('b', 1, { name: 'Beta' }, 'won'),
      upsert('c', 1, { name: 'Gamma' }, 'open'),
      { ...upsert('a'), module: 'projects' },
    ]),
  );
  assert.deepEqual(
    (await store.list('leads', { offset: 1, limit: 1 })).map((row) => row.id),
    ['b'],
  );
  assert.deepEqual(
    (await store.list('leads', { status: 'open' })).map((row) => row.id),
    ['a', 'c'],
  );
  assert.deepEqual(
    (await store.list('leads', { search: 'ALPHA' })).map((row) => row.id),
    ['a'],
  );
  await assert.rejects(store.list('leads', { limit: 0 }));
});

test('draft save snapshots JSON before async work and rejects invalid non-JSON input', async (t) => {
  const store = (await fixture(t)()).store;
  const data = { name: 'Before', nested: { amount: 12 } };
  const saving = store.saveDraft('finance', 'draft-1', data, null);
  data.name = 'After';
  data.nested.amount = 99;
  assert.deepEqual((await saving).data, {
    name: 'Before',
    nested: { amount: 12 },
  });
  assert.throws(() =>
    store.saveDraft('finance', 'invalid', { value: NaN }, null),
  );
  const cycle = {};
  cycle.self = cycle;
  assert.throws(() => store.saveDraft('finance', 'invalid', cycle, null));
  await store.deleteDraft('finance', 'draft-1', 1);
  assert.equal(await store.getDraft('finance', 'draft-1'), null);
});

test('verified authority expiry is permanent and individual operations are explicit', async (t) => {
  let clock = 100;
  let lease = testWorkspaceAuthority(scope, {
    expiresAt: 200,
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read'],
      },
    ],
  });
  const open = fixture(t);
  const store = (
    await open({
      scope,
      access: {
        kind: 'verified',
        fingerprint: lease.fingerprint,
        getAuthority: () => lease,
      },
      now: () => clock,
    })
  ).store;
  await assert.rejects(
    async () => store.saveDraft('leads', 'draft-1', {}, null),
    /permit/,
  );
  await assert.rejects(async () => store.setSyncEnabled(true), /permit/);
  await assert.rejects(store.applyChangeBatch(batch([])), /fixture-only/);
  const projection = {
    scope,
    domain: 'lead',
    authorityFingerprint: lease.fingerprint,
    projection: 'lead-root-v1',
    expected: null,
    next: { generation: '00000000-0000-0000-0000-000000000010', revision: '1' },
    records: [],
  };
  await assert.rejects(store.replaceSnapshot(projection), /permit/);
  clock = 200;
  await assert.rejects(store.get('leads', 'draft-1'), /expired/);
  clock = 150;
  await assert.rejects(store.list('leads'), /closed/);
  lease = null;
  await assert.rejects(store.list('leads'), /closed/);
  await assert.rejects(
    open({
      scope,
      access: {
        kind: 'verified',
        fingerprint: 'a'.repeat(64),
        getAuthority: () => lease,
      },
      now: () => clock,
    }),
  );
});

test('closing a scope retires in-flight writes before commit and prevents later reuse', async (t) => {
  let entered;
  let resume;
  const paused = new Promise((resolve) => {
    entered = resolve;
  });
  const released = new Promise((resolve) => {
    resume = resolve;
  });
  const open = fixture(t);
  const store = (
    await open(baseOptions, {
      afterRun: async (sql) => {
        if (sql.includes('INSERT INTO v3_workspace_rows')) {
          entered();
          await released;
        }
      },
    })
  ).store;
  const saving = store.saveDraft(
    'leads',
    'late',
    { name: 'Must roll back' },
    null,
  );
  await paused;
  const rejection = assert.rejects(saving, /closed/);
  const closing = store.close();
  resume();
  await rejection;
  await closing;
  await assert.rejects(store.saveDraft('leads', 'later', {}, null), /closed/);
  await assert.rejects(store.list('leads'), /closed/);
  assert.equal(await (await open()).store.getDraft('leads', 'late'), null);
});

test('reactive listeners run only after a durable change and observer failures do not corrupt saves', async (t) => {
  const store = (await fixture(t)()).store;
  let events = 0;
  const unsubscribe = store.subscribe(() => {
    events++;
  });
  store.subscribe(() => {
    throw new Error('Rendering failure');
  });
  await store.saveDraft('leads', 'a', {}, null);
  await store.setSyncEnabled(true);
  assert.equal(events, 2);
  await assert.rejects(store.applyChangeBatch(batch([], 'stale')));
  assert.equal(events, 2);
  unsubscribe();
  await store.saveDraft('leads', 'b', {}, null);
  assert.equal(events, 2);
});

test('caller mutation cannot change the captured verified access mode or bypass revoked authority', async (t) => {
  let lease = testWorkspaceAuthority(scope);
  const access = {
    kind: 'verified',
    fingerprint: lease.fingerprint,
    getAuthority: () => lease,
  };
  const { store } = await fixture(t)({ scope, access, now: () => 1000 });
  access.kind = 'fixture';
  access.getAuthority = () => testWorkspaceAuthority(scope);
  lease = null;
  assert.equal(store.mode, 'verified');
  await assert.rejects(store.list('leads'), /revoked/);
});

test('SQLite v1 migration preserves rows, raw draft data and cursor while introducing revision tokens', async (t) => {
  const open = fixture(t);
  const first = await open();
  await first.store.applyChangeBatch(batch([upsert('legacy-record')]));
  await first.store.saveDraft(
    'leads',
    'legacy-draft',
    { amount: '.', quantity: '-', title: '' },
    null,
  );
  first.raw.exec(
    "ALTER TABLE v3_workspace_rows DROP COLUMN feed_generation; ALTER TABLE v3_workspace_rows DROP COLUMN feed_revision; UPDATE v3_workspace_rows SET revision = 0 WHERE kind = 'draft'; PRAGMA user_version = 1;",
  );
  await first.store.close();
  const second = await open();
  const draft = await second.store.getDraftState('leads', 'legacy-draft');
  assert.equal(draft.revision, 1);
  assert.deepEqual(draft.draft.data, { amount: '.', quantity: '-', title: '' });
  assert.equal((await second.store.get('leads', 'legacy-record')).revision, 1);
  assert.equal(await second.store.getCursor(), 'cursor-1');
  assert.equal(second.raw.prepare('PRAGMA user_version').get().user_version, 3);
});

test('only the exact fixture navigation draft has a navigation notification', async (t) => {
  const { store } = await fixture(t)();
  const changes = [];
  const unsubscribe = store.subscribe((change) => changes.push(change));
  await store.saveDraft(
    'preferences',
    'last-navigation',
    { path: '/quotations' },
    null,
  );
  const editor = store.createDraftEditor('preferences', 'last-navigation', 1);
  await editor.save({ path: '/boq' });
  editor.close();
  await store.saveDraft('preferences', 'other', { path: '/boq' }, null);
  await store.saveDraft('leads', 'last-navigation', { name: 'Test' }, null);
  assert.deepEqual(changes, [
    'navigation-preference',
    'navigation-preference',
    undefined,
    undefined,
  ]);
  unsubscribe();
  assert.equal(
    (await store.getDraft('preferences', 'last-navigation')).data.path,
    '/boq',
  );
});
