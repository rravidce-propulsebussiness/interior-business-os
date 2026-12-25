import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRecordStore } from './record-store.ts';
import { openTestWorkspace } from './workspace-test-fixture.mjs';
import {
  fixtureLeadRows,
  leadFixtureScope,
  readFixtureLeads,
  seedFixtureLeads,
} from './lead-fixture.ts';

async function open(file, scope = leadFixtureScope) {
  const connection = await openTestWorkspace(file, {
    scope,
    access: { kind: 'fixture' },
  });
  return { ...connection, store: createRecordStore(connection.workspace) };
}

test('synthetic directory seed and query survive close/reopen and do not overwrite a newer cursor', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'v3-lead-fixture-'));
  const file = path.join(dir, 'leads.sqlite');
  let conn = await open(file);
  try {
    await conn.store.initialize();
    await seedFixtureLeads(conn.store);
    assert.deepEqual(await readFixtureLeads(conn.store), fixtureLeadRows());
    const cursor = await conn.store.cursor('lead');
    await conn.store.replaceSnapshot({
      scope: leadFixtureScope,
      domain: 'lead',
      expected: cursor,
      next: { ...cursor, revision: '2' },
      records: [],
    });
    await conn.close();
    conn = await open(file);
    await conn.store.initialize();
    await seedFixtureLeads(conn.store);
    assert.deepEqual(await readFixtureLeads(conn.store), []);
    assert.equal((await conn.store.cursor('lead')).revision, '2');
  } finally {
    await conn.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('synthetic rows are scope isolated and malformed stored identities fail closed', async () => {
  const { close, store } = await open(':memory:');
  try {
    await store.initialize();
    await seedFixtureLeads(store);
    const row = fixtureLeadRows()[0];
    const cursor = await store.cursor('lead');
    await store.applyDelta({
      scope: leadFixtureScope,
      domain: 'lead',
      expected: cursor,
      next: { ...cursor, revision: '2' },
      upsertIds: [row.id],
      deleteIds: [],
      records: [
        {
          id: row.id,
          body: JSON.stringify({ ...row, id: fixtureLeadRows()[1].id }),
        },
      ],
    });
    await assert.rejects(() => readFixtureLeads(store), /identity mismatch/);
    const other = await open(':memory:', {
      ...leadFixtureScope,
      organizationId: '00000000-0000-0000-0000-000000000099',
    });
    try {
      await other.store.initialize();
      await assert.rejects(
        () => seedFixtureLeads(other.store),
        /Scope mismatch/,
      );
      assert.deepEqual(await readFixtureLeads(other.store), []);
    } finally {
      await other.close();
    }
  } finally {
    await close();
  }
});
