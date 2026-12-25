import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRecordStore } from './record-store.ts';
import { fixtureLeadRows, leadFixtureScope, readFixtureLeads, seedFixtureLeads } from './lead-fixture.ts';

function open(file, scope = leadFixtureScope) {
  const db = new DatabaseSync(file);
  const tx = {
    run: async (sql, ...args) => { db.prepare(sql).run(...args); },
    get: async (sql, ...args) => db.prepare(sql).get(...args) ?? null,
    all: async (sql, ...args) => db.prepare(sql).all(...args),
  };
  const store = createRecordStore({ ...tx, transaction: async (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const value = await work(tx); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } }, scope);
  return { db, store };
}

test('synthetic directory seed and query survive close/reopen and do not overwrite a newer cursor', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'v3-lead-fixture-'));
  const file = path.join(dir, 'leads.sqlite');
  let conn = open(file);
  try {
    await conn.store.initialize();
    await seedFixtureLeads(conn.store);
    assert.deepEqual(await readFixtureLeads(conn.store), fixtureLeadRows());
    const cursor = await conn.store.cursor('lead');
    await conn.store.replaceSnapshot({ scope: leadFixtureScope, domain: 'lead', expected: cursor, next: { ...cursor, revision: '2' }, records: [] });
    conn.db.close();
    conn = open(file);
    await conn.store.initialize();
    await seedFixtureLeads(conn.store);
    assert.deepEqual(await readFixtureLeads(conn.store), []);
    assert.equal((await conn.store.cursor('lead')).revision, '2');
  } finally { conn.db.close(); await rm(dir, { recursive: true, force: true }); }
});

test('synthetic rows are scope isolated and malformed stored identities fail closed', async () => {
  const { db, store } = open(':memory:');
  try {
    await store.initialize();
    await seedFixtureLeads(store);
    const row = fixtureLeadRows()[0];
    const cursor = await store.cursor('lead');
    await store.applyDelta({ scope: leadFixtureScope, domain: 'lead', expected: cursor, next: { ...cursor, revision: '2' }, upsertIds: [row.id], deleteIds: [], records: [{ id: row.id, body: JSON.stringify({ ...row, id: fixtureLeadRows()[1].id }) }] });
    await assert.rejects(() => readFixtureLeads(store), /identity mismatch/);
    const other = open(':memory:', { ...leadFixtureScope, organizationId: '00000000-0000-0000-0000-000000000099' });
    try { await other.store.initialize(); await assert.rejects(() => seedFixtureLeads(other.store), /Scope mismatch/); assert.deepEqual(await readFixtureLeads(other.store), []); }
    finally { other.db.close(); }
  } finally { db.close(); }
});
