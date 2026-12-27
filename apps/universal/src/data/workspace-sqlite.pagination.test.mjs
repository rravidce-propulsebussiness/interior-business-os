import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';

test('SQLite pages diary entries newest first within one project', async (t) => {
  const db = new DatabaseSync(':memory:');
  const driver = {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, ...params) {
      db.prepare(sql).run(...params);
    },
    async get(sql, ...params) {
      return db.prepare(sql).get(...params) ?? null;
    },
    async all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async transaction(work, guard) {
      guard?.();
      db.exec('BEGIN');
      try {
        const result = await work(driver);
        guard?.();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async close() {
      db.close();
    },
  };
  const options = {
    scope: {
      userId: 'diary-test-user',
      organizationId: 'diary-test-organization',
    },
    access: { kind: 'fixture' },
  };
  const persistence = await createSqliteWorkspacePersistence(driver, options);
  const store = createWorkspaceStore(persistence, options);
  t.after(() => store.close());
  const moduleId = 'site_journals';
  const idPrefix = 'project-working-quotation:';
  const entries = Array.from({ length: 61 }, (_, index) => {
    const day = new Date(Date.UTC(2028, 0, index + 1));
    return idPrefix + day.toISOString().slice(0, 10);
  });
  for (const [index, id] of entries.entries()) {
    await store.saveDraft(
      moduleId,
      id,
      { work: index === 0 ? 'First inspection' : 'Site work' },
      null,
    );
  }
  await store.deleteDraft(moduleId, entries.at(-1), 1);
  await store.saveDraft(
    moduleId,
    'project-working-quotation-extra:2028-05-01',
    { work: 'First inspection for ' + idPrefix },
    null,
  );
  const ids = async (query) =>
    (await store.listDrafts(moduleId, query)).map(({ id }) => id);
  const descending = { idPrefix, order: 'desc' };
  const oldestFirst = entries.slice(0, -1);
  const newestFirst = oldestFirst.slice().reverse();
  const first = await ids({ ...descending, limit: 25 });
  assert.deepEqual(first, newestFirst.slice(0, 25));
  assert.deepEqual(
    await ids({ ...descending, limit: 25, after: first.at(-1) }),
    newestFirst.slice(25, 50),
  );
  assert.deepEqual(
    await ids({ ...descending, limit: 25, offset: 25 }),
    newestFirst.slice(25, 50),
  );
  assert.deepEqual(
    await ids({ ...descending, search: 'first inspection', limit: 1 }),
    [oldestFirst[0]],
  );
  assert.deepEqual(
    await ids({ idPrefix, limit: 25 }),
    oldestFirst.slice(0, 25),
  );
  assert.deepEqual(await ids({ ...descending, after: idPrefix }), []);
});
