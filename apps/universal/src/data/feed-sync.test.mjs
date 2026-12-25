import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createFeedSynchronizer } from './feed-sync.ts';
import { createRecordStore } from './record-store.ts';
import { createSessionController } from './session-grant.ts';

const scope = { userId: 'u1', organizationId: 'o1' };
const gen = '11111111-1111-1111-1111-111111111111';
const id1 = '22222222-2222-2222-2222-222222222222';
const id2 = '33333333-3333-3333-3333-333333333333';
const version = 'a'.repeat(64);

function makeDriver(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  const txObj = {
    run: async (sql, ...params) => { db.prepare(sql).run(...params); },
    get: async (sql, ...params) => db.prepare(sql).get(...params) ?? null,
    all: async (sql, ...params) => db.prepare(sql).all(...params),
  };
  return {
    db,
    ...txObj,
    transaction: async (work) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await work(txObj);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

test('feed sync respects Sync OFF default, snapshots, deltas, revocation, and account switch', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bos-v3-feed-'));
  const driver = makeDriver(path.join(dir, 'feed.sqlite'));
  let clock = 2000;
  try {
    const store = createRecordStore(driver, scope);
    await store.initialize();
    const sessions = createSessionController(() => clock);
    const handle = sessions.activate({
      scope,
      sessionId: 's1',
      issuedAt: 1000,
      expiresAt: 100_000,
      permissions: ['lead.view'],
      version,
    });
    let calls = 0;
    let nextReply = () => ({ kind: 'unchanged' });
    const sync = createFeedSynchronizer(
      store,
      {
        fetch: async (domain, cursor, forceSnapshot) => {
          calls++;
          return nextReply(domain, cursor, forceSnapshot);
        },
      },
      {
        active: handle.active,
        enabled: handle.syncEnabled,
        online: () => true,
        mayRead: (d) => handle.hasPermission(`${d}.view`),
        now: () => clock,
      },
    );

    // Sync defaults OFF -> zero network calls
    assert.equal(await sync.refresh('lead'), 'blocked');
    assert.equal(calls, 0);

    // Enable sync -> initial snapshot
    handle.setSyncEnabled(true);
    nextReply = () => ({
      kind: 'snapshot',
      snapshot: {
        scope,
        domain: 'lead',
        expected: null,
        next: { generation: gen, revision: '1' },
        records: [{ id: id1, body: '{"name":"Alpha"}' }],
      },
    });
    assert.equal(await sync.refresh('lead'), 'snapshot');
    assert.equal((await store.page('lead', null)).length, 1);

    // Delta update adds id2
    nextReply = () => ({
      kind: 'delta',
      delta: {
        scope,
        domain: 'lead',
        expected: { generation: gen, revision: '1' },
        next: { generation: gen, revision: '2' },
        upsertIds: [id2],
        deleteIds: [],
        records: [{ id: id2, body: '{"name":"Beta"}' }],
      },
    });
    assert.equal(await sync.refresh('lead'), 'updated');
    assert.equal((await store.page('lead', null)).length, 2);

    // Permission check prevents unauthorized domain read
    assert.equal(await sync.refresh('invoice'), 'blocked');

    // Revocation invalidates domain records immediately
    nextReply = () => ({ kind: 'revoked' });
    assert.equal(await sync.refresh('lead'), 'revoked');
    assert.equal((await store.page('lead', null)).length, 0);
    assert.equal(await store.cursor('lead'), null);

    // Error schedules bounded backoff
    nextReply = () => ({ kind: 'error', retryable: true });
    assert.equal(await sync.refresh('lead'), 'error');
    const callsBefore = calls;
    assert.equal(await sync.refresh('lead'), 'blocked');
    assert.equal(calls, callsBefore);
    clock += 1500;
    nextReply = () => ({ kind: 'unchanged' });
    assert.equal(await sync.refresh('lead'), 'unchanged');

    // Retired scope during fetch blocks writing late response
    nextReply = () => {
      handle.retire();
      return {
        kind: 'snapshot',
        snapshot: {
          scope,
          domain: 'lead',
          expected: null,
          next: { generation: gen, revision: '5' },
          records: [{ id: id1, body: '{"name":"Late"}' }],
        },
      };
    };
    assert.equal(await sync.refresh('lead'), 'blocked');
    assert.equal((await store.page('lead', null)).length, 0);
  } finally {
    driver.db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('stale delta triggers one authoritative snapshot recovery and overlapping refreshes return busy', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bos-v3-feed-rec-'));
  const driver = makeDriver(path.join(dir, 'feed.sqlite'));
  try {
    const store = createRecordStore(driver, scope);
    await store.initialize();
    let release;
    let calls = 0;
    const sync = createFeedSynchronizer(
      store,
      {
        fetch: async (_domain, _cursor, forceSnapshot) => {
          calls++;
          if (calls === 1) {
            await new Promise((r) => { release = r; });
            return {
              kind: 'snapshot',
              snapshot: {
                scope,
                domain: 'project',
                expected: null,
                next: { generation: gen, revision: '1' },
                records: [{ id: id1, body: '{"name":"First"}' }],
              },
            };
          }
          if (!forceSnapshot) {
            return {
              kind: 'delta',
              delta: {
                scope,
                domain: 'project',
                expected: { generation: gen, revision: '999' },
                next: { generation: gen, revision: '1000' },
                upsertIds: [id2],
                deleteIds: [],
                records: [{ id: id2, body: '{"name":"Wrong"}' }],
              },
            };
          }
          return {
            kind: 'snapshot',
            snapshot: {
              scope,
              domain: 'project',
              expected: { generation: gen, revision: '1' },
              next: { generation: gen, revision: '10' },
              records: [{ id: id2, body: '{"name":"Recovered"}' }],
            },
          };
        },
      },
      { active: () => true, enabled: () => true, online: () => true, mayRead: () => true, now: () => 5000 },
    );

    const first = sync.refresh('project');
    assert.equal(await sync.refresh('project'), 'busy');
    release();
    assert.equal(await first, 'snapshot');

    // Stale delta automatically recovers with authoritative full snapshot
    assert.equal(await sync.refresh('project'), 'snapshot');
    const rows = await store.page('project', null);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, id2);
  } finally {
    driver.db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
