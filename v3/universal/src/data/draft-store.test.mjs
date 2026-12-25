import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDraftStore } from './draft-store.ts';
import { createRecordStore } from './record-store.ts';

const scope = { userId: 'user-fixture', organizationId: 'org-fixture' };
const key = 'new-lead';
const body = '{"name":"Sample unfinished"}';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'v3-drafts-'));
  const connections = new Set();
  t.after(() => { for (const db of connections) db.close(); rmSync(dir, { recursive: true, force: true }); });
  return (owner = scope) => {
    const db = new DatabaseSync(join(dir, 'db.sqlite'));
    connections.add(db);
    const driver = {
      async exec(sql) { db.exec(sql); },
      async get(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
      async run(sql, ...params) { db.prepare(sql).run(...params); },
      async all(sql, ...params) { return db.prepare(sql).all(...params); },
      async transaction(work) {
        db.exec('BEGIN IMMEDIATE');
        try { const result = await work(driver); db.exec('COMMIT'); return result; }
        catch (error) { db.exec('ROLLBACK'); throw error; }
      },
    };
    return { drafts: createDraftStore(driver, owner), records: createRecordStore(driver, owner), close() { db.close(); connections.delete(db); } };
  };
}

test('draft survives closure, reopen and revisioned edit', async (t) => {
  const open = fixture(t);
  const a = open(); await a.drafts.initialize();
  assert.equal(await a.drafts.read(key), null);
  const first = await a.drafts.save(key, null, body);
  a.close();
  const b = open();
  assert.deepEqual({ ...await b.drafts.read(key) }, { revision: 1, body });
  const next = await b.drafts.save(key, first.revision, '{}');
  assert.equal(next.revision, 2);
  assert.equal(next.body, '{}');
});

test('two database connections cannot overwrite the same revision', async (t) => {
  const open = fixture(t);
  const a = open().drafts; const b = open().drafts;
  await a.initialize();
  const first = await a.save(key, null, body);
  await assert.rejects(b.save(key, null, '{}'), /another editor/);
  const attempts = await Promise.allSettled([a.save(key, first.revision, '{"a":1}'), b.save(key, first.revision, '{"b":1}')]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await a.read(key)).revision, 2);
});

test('account and organization separation; feed cache invalidation preserves drafts', async (t) => {
  const open = fixture(t);
  const a = open(); await a.drafts.initialize(); await a.records.initialize();
  await a.drafts.save(key, null, body);
  const b = open({ ...scope, organizationId: 'other-org' });
  const c = open({ ...scope, userId: 'other-user' });
  assert.equal(await b.drafts.read(key), null);
  assert.equal(await c.drafts.read(key), null);
  await b.drafts.save(key, null, '{}');
  await a.records.invalidate('lead');
  assert.equal((await a.drafts.read(key)).body, body);
  assert.equal((await b.drafts.read(key)).body, '{}');
});

test('rejects malformed draft writes and leaves prior revision intact', async (t) => {
  const { drafts } = fixture(t)(); await drafts.initialize();
  await drafts.save(key, null, body);
  for (const invalid of ['null', '[]', 'invalid', ' '.repeat(65537)]) await assert.rejects(drafts.save(key, 1, invalid));
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER]) await assert.rejects(drafts.save(key, revision, '{}'));
  await assert.rejects(drafts.save('invalid key', null, '{}'));
  assert.equal((await drafts.read(key)).revision, 1);
});
