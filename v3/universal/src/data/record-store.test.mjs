import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRecordStore } from './record-store.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const cursor = (n, generation = id(3)) => ({ generation, revision: String(n) });
const record = (n, name = 'Synthetic') => ({ id: id(n), body: JSON.stringify({ name }) });
const snapshot = { scope, domain: 'lead', expected: null, next: cursor(2), records: [record(4), record(5)] };
const delta = { scope, domain: 'lead', expected: cursor(2), next: cursor(3), records: [record(4, 'Updated')], upsertIds: [id(4)], deleteIds: [id(5)] };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'v3-records-'));
  const file = join(dir, 'records.sqlite');
  const open = new Set();
  t.after(() => {
    for (const db of open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return (owner = scope) => {
    const db = new DatabaseSync(file);
    open.add(db);
    const driver = {
      async run(sql, ...params) { db.prepare(sql).run(...params); },
      async get(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
      async all(sql, ...params) { return db.prepare(sql).all(...params); },
      async transaction(work) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = await work(driver);
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    };
    return { store: createRecordStore(driver, owner), driver, close() { db.close(); open.delete(db); } };
  };
}

test('snapshot persists through close and reopen; scoped local paging', async (t) => {
  const open = fixture(t);
  const first = open();
  await first.store.initialize();
  await first.store.replaceSnapshot(snapshot);
  first.close();
  const second = open().store;
  assert.deepEqual({ ...await second.cursor('lead') }, cursor(2));
  const page = await second.page('lead', null, 1);
  assert.equal(page[0].id, id(4));
  assert.equal((await second.page('lead', page[0].id, 1))[0].id, id(5));
  assert.equal((await second.page('lead', id(5), 1)).length, 0);
});

test('delta commits updated bodies, deletes and cursor together', async (t) => {
  const { store } = fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  await store.applyDelta(delta);
  assert.deepEqual({ ...await store.cursor('lead') }, cursor(3));
  assert.deepEqual((await store.page('lead', null)).map((row) => ({ ...row })), delta.records);
  await assert.rejects(store.applyDelta(delta), /Stale/);
});

test('missing body, extra body, overlap, stale generation and cursor regression are refused', async (t) => {
  const { store } = fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  for (const batch of [
    { ...delta, records: [] },
    { ...delta, records: [...delta.records, record(6)] },
    { ...delta, deleteIds: [id(4)] },
    { ...delta, next: cursor(3, id(9)) },
    { ...delta, next: cursor(1) },
    { ...delta, next: cursor(2) },
  ]) await assert.rejects(store.applyDelta(batch), /Inconsistent|inconsistent/);
  assert.equal((await store.page('lead', null)).length, 2);
  assert.deepEqual({ ...await store.cursor('lead') }, cursor(2));
});

test('interrupted write rolls back prior deletions and leaves cursor unchanged', async (t) => {
  const { store, driver } = fixture(t)();
  await store.initialize();
  await store.replaceSnapshot(snapshot);
  const run = driver.run;
  driver.run = async (sql, ...params) => {
    if (sql.includes('INSERT INTO v3_domain_cursor')) throw Error('Simulated storage full');
    return run(sql, ...params);
  };
  await assert.rejects(store.applyDelta(delta), /storage full/);
  assert.deepEqual((await store.page('lead', null)).map((row) => ({ ...row })), snapshot.records);
  assert.deepEqual({ ...await store.cursor('lead') }, cursor(2));
});

test('scope boundaries and generation rotation never alter another tenant', async (t) => {
  const open = fixture(t);
  const a = open().store;
  const other = { ...scope, organizationId: id(9) };
  const b = open(other).store;
  await a.initialize();
  await a.replaceSnapshot(snapshot);
  await assert.rejects(b.replaceSnapshot(snapshot), /Scope mismatch/);
  await b.replaceSnapshot({ ...snapshot, scope: other });
  await a.replaceSnapshot({ ...snapshot, expected: cursor(2), next: cursor(0, id(8)), records: [record(7)] });
  assert.equal((await a.page('lead', null))[0].id, id(7));
  assert.equal((await b.page('lead', null)).length, 2);
  await a.invalidate('lead');
  assert.equal(await a.cursor('lead'), null);
  assert.equal((await a.page('lead', null)).length, 0);
  assert.equal((await b.page('lead', null)).length, 2);
});

test('malformed records and duplicate identities cannot establish a snapshot', async (t) => {
  const { store } = fixture(t)();
  await store.initialize();
  for (const records of [[record(4), record(4)], [{ id: id(4), body: 'null' }], [{ id: 'invalid', body: '{}' }]]) {
    await assert.rejects(store.replaceSnapshot({ ...snapshot, records }));
  }
  assert.equal(await store.cursor('lead'), null);
});
