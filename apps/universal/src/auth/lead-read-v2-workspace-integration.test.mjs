import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import { outboxSchema } from '../data/sqlite-outbox.ts';
import { WorkspaceSession } from '../data/workspace-session.ts';
import { LeadSnapshotTransport } from './lead-snapshot-transport.ts';
import { LeadReadV2Transport } from './lead-read-v2-transport.ts';
import {
  bootstrapFixture,
  configuration,
  deltaFixture,
  ids,
  resetFixture,
} from './lead-read-v2-fixture.test-support.ts';
import { SessionEpoch } from './session-epoch.ts';

// Actual shared SQLite persistence/coordinator with synthetic authenticated I/O.
// This is not hosted-provider, production-tenant, or physical SQLCipher evidence.
const disposals = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0).reverse()) await dispose();
});
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lead-read-v2-'));
  const file = join(directory, 'workspace.sqlite');
  const scope = new SessionEpoch();
  scope.set(ids.user, ids.organization);
  let clock = 1000,
    sequence = 0,
    foreground = true;
  const listeners = new Set(),
    connections = [],
    admissions = [],
    releases = [],
    replies = [];
  const lifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const request = vi.fn(async (url) => {
    const reply = replies.shift();
    if (reply) return reply(url);
    if (new URL(url).pathname.endsWith('/delta'))
      return Response.json(deltaFixture(url));
    const body = bootstrapFixture();
    body.requestId = new URL(url).searchParams.get('requestId');
    return Response.json(body);
  });
  const tokens = { scope, getAccessToken: async () => 'fixture.access.token' };
  const dependencies = {
    request,
    lifecycle,
    monotonic: () => clock,
    requestId: () =>
      `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`,
  };
  const transport = new LeadReadV2Transport(
    configuration,
    tokens,
    dependencies,
  );
  disposals.push(async () => {
    for (const release of releases) release();
    for (const admission of admissions) admission.close();
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    scope,
    request,
    replies,
    transport,
    lifecycle,
    clock(value) {
      clock = value;
    },
    transition(value) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    barrier() {
      const gate = deferred();
      releases.push(gate.resolve);
      return gate;
    },
    v1: () => new LeadSnapshotTransport(configuration, tokens, dependencies),
    async connect(options, hooks = {}) {
      const connection = await openTestWorkspace(file, options, hooks);
      connections.push(connection);
      return connection.workspace;
    },
    async open(hooks = {}, limit = 100) {
      const admission = await transport.load();
      admissions.push(admission);
      const connection = await openTestWorkspace(
        file,
        admission.options,
        hooks,
      );
      connections.push(connection);
      await admission.install(connection.workspace);
      const sync = admission.createSynchronizer(connection.workspace, {
        enabled: () => true,
        online: () => true,
        limit,
      });
      return { admission, connection, store: connection.workspace, sync };
    },
    inspect() {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return {
          records: db
            .prepare(
              "SELECT id,json,deleted FROM v3_workspace_rows WHERE namespace='verified' AND kind='record' ORDER BY id",
            )
            .all(),
          drafts: db
            .prepare(
              "SELECT id,json FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' ORDER BY id",
            )
            .all(),
          cursors: db
            .prepare(
              "SELECT key,value FROM v3_workspace_meta WHERE namespace='verified' AND key LIKE 'feed:%'",
            )
            .all(),
          commands: db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='v3_outbox'",
            )
            .get()
            ? db.prepare('SELECT id,body,state FROM v3_outbox').all()
            : [],
        };
      } finally {
        db.close();
      }
    },
    retainRecovery() {
      const raw = new DatabaseSync(file);
      try {
        keepRecoveryFixture({ raw });
      } finally {
        raw.close();
      }
    },
  };
}
function keepRecoveryFixture(connection) {
  connection.raw
    .prepare(
      `INSERT INTO v3_workspace_rows
    (namespace,user_id,organization_id,kind,module,id,status,revision,updated_at,deleted,json,authorization_json)
    VALUES ('verified',?,?,'draft','leads',?,'draft',1,0,0,?,?)`,
    )
    .run(
      ids.user,
      ids.organization,
      ids.membership,
      '{"quantity":"-","name":"Unsubmitted  "}',
      JSON.stringify({ fingerprint: '0'.repeat(64), branchId: ids.other }),
    );
  connection.raw.exec(outboxSchema);
  connection.raw
    .prepare(
      "INSERT INTO v3_outbox VALUES (?,?,?,'gate_add',?,'unknown',1,0,NULL)",
    )
    .run(
      ids.user,
      ids.organization,
      ids.membership,
      '{"retained":"original  "}',
    );
}

function sessionFixture(f, hooks = {}) {
  const timers = new Set();
  const dependencies = {
    fixtures: [{ userId: ids.user, organizationId: ids.other }],
    open: (options) => f.connect(options, hooks),
    seed: async () => {},
    devices: (options) => ({ scope: options.scope, close: async () => {} }),
    loadAdmission: () => f.transport.load(),
    lifecycle: f.lifecycle,
    schedule(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  };
  const session = new WorkspaceSession(dependencies);
  session.setOnline(true);
  disposals.push(() => session.dispose());
  return {
    session,
    dependencies,
    timers,
    fireTimer() {
      const timer = [...timers][0];
      expect(timer).toBeDefined();
      timers.delete(timer);
      timer.callback();
    },
  };
}

describe('V2 authenticated fixture into the one SQLite feed engine', () => {
  it('commits exact upserts and explicit tombstones with a lossless decimal cursor and no other capability', async () => {
    const f = fixture();
    const { store, sync } = await f.open();
    expect(store.can('projection:delta', 'leads')).toBe(true);
    for (const action of [
      'draft:read',
      'draft:write',
      'draft:recover',
      'command:send',
      'export',
      'attachment:read',
    ])
      expect(store.can(action, 'leads')).toBe(false);
    expect(store.can('record:read', 'invoices')).toBe(false);
    await expect(store.getSettings()).rejects.toThrow();
    f.replies.push((url) => {
      const value = deltaFixture(url),
        page = value.delta;
      const first = BigInt(value.expected.cursor.revision) + 1n,
        last = first + 1n;
      page.changes = [
        { recordId: ids.record, revision: String(first), action: 'delete' },
        { recordId: ids.membership, revision: String(last), action: 'upsert' },
      ];
      page.changeCount = 2;
      page.cursor.revision = String(last);
      page.headRevision = String(last);
      page.records[0].id = ids.membership;
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('updated');
    expect(await store.get('leads', ids.record)).toBeNull();
    expect((await store.get('leads', ids.membership)).data.name).toBe(
      'Updated through a proven delta',
    );
    expect(await store.cursor('lead')).toEqual({
      generation: ids.other,
      revision: '9007199254740995',
    });
    const stored = f.inspect().records;
    expect(
      stored.filter((row) => row.deleted === 0).map((row) => row.id),
    ).toEqual([ids.membership]);
    expect(stored.find((row) => row.id === ids.record)?.deleted).toBe(1);
  });
  it('reads one bounded page per explicit refresh and preserves roots absent from the next page', async () => {
    const f = fixture();
    const { store, sync } = await f.open({}, 1);
    f.replies.push((url) => {
      const value = deltaFixture(url);
      value.delta.hasMore = true;
      value.delta.headRevision = String(
        BigInt(value.delta.cursor.revision) + 1n,
      );
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('updated');
    expect(f.request).toHaveBeenCalledTimes(2);
    f.replies.push((url) => {
      const value = deltaFixture(url);
      value.delta.changes[0].recordId = ids.membership;
      value.delta.records[0].id = ids.membership;
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('updated');
    expect(f.request).toHaveBeenCalledTimes(3);
    expect(
      new URL(f.request.mock.calls[2][0]).searchParams.get('afterRevision'),
    ).toBe('9007199254740994');
    expect((await store.list('leads')).map((row) => row.id).sort()).toEqual([
      ids.record,
      ids.membership,
    ]);
    expect(await store.cursor('lead')).toEqual({
      generation: ids.other,
      revision: '9007199254740995',
    });
  });
  it('retires a reset, clears only confirmed projection/checkpoint, and never bootstraps silently or replays originals', async () => {
    const f = fixture();
    const { store, sync, connection, admission } = await f.open();
    keepRecoveryFixture(connection);
    f.replies.push((url) => Response.json(resetFixture(url)));
    expect(await sync.refresh()).toBe('revoked');
    expect(store.isActive()).toBe(false);
    expect(() => admission.assertCurrent()).toThrow();
    const state = f.inspect();
    expect(state.records).toEqual([]);
    expect(state.cursors).toEqual([]);
    expect(state.drafts).toEqual([
      { id: ids.membership, json: '{"quantity":"-","name":"Unsubmitted  "}' },
    ]);
    expect(state.commands).toEqual([
      {
        id: ids.membership,
        body: '{"retained":"original  "}',
        state: 'unknown',
      },
    ]);
    expect(f.request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/universal/leads/v2/snapshot',
      '/api/universal/leads/v2/delta',
    ]);
  });
  it.each(['expiry', 'account', 'background'])(
    '%s inside a real delta transaction prevents commit and retains no accessible projection',
    async (cause) => {
      const f = fixture(),
        entered = f.barrier(),
        release = f.barrier();
      let armed = false;
      const { sync, store } = await f.open({
        async afterRun(sql) {
          if (armed && /INSERT INTO v3_workspace_rows/.test(sql)) {
            armed = false;
            entered.resolve();
            await release.promise;
          }
        },
      });
      armed = true;
      const pending = sync.refresh();
      await entered.promise;
      if (cause === 'expiry') f.clock(901000);
      else if (cause === 'account') f.scope.clear();
      else {
        f.transition(false);
        f.transition(true);
      }
      release.resolve();
      expect(await pending).toBe('revoked');
      expect(store.isActive()).toBe(false);
      expect(f.inspect().records).toEqual([]);
      expect(f.inspect().cursors).toEqual([]);
    },
  );
  it('keeps the bootstrap expiry after a newer server observation and cannot reuse the delta as a reopening grant', async () => {
    const f = fixture();
    const { admission, store, sync } = await f.open();
    f.replies.push((url) => {
      const value = deltaFixture(url);
      value.authority.observedAt = '2026-12-25T12:01:00.000Z';
      value.authority.expiresAt = '2026-12-25T12:16:00.000Z';
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('updated');
    expect(admission.options.access.getAuthority().expiresAt).toBe(
      Date.parse('2026-12-25T12:15:00.000Z'),
    );
    f.clock(901000);
    expect(await sync.refresh()).toBe('revoked');
    expect(store.isActive()).toBe(false);
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it('retires an actual cursor CAS conflict through the existing fallback without installing cached or fresh rows under an old grant', async () => {
    const f = fixture();
    const { admission, store, sync } = await f.open();
    const network = f.barrier();
    f.replies.push(() => network.promise);
    const pending = sync.refresh();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    const expected = await store.cursor('lead');
    await store.applyDelta(
      {
        scope: admission.options.scope,
        domain: 'lead',
        authorityFingerprint: bootstrapFixture().authority.fingerprint,
        projection: 'lead-root-v1',
        expected,
        next: { ...expected, revision: '9007199254740994' },
        upsertIds: [ids.record],
        deleteIds: [],
        records: [
          {
            id: ids.record,
            body: JSON.stringify({
              ...bootstrapFixture().snapshot.records[0],
              name: 'Competing accepted cache',
            }),
          },
        ],
      },
      admission.assertCurrent,
    );
    network.resolve(Response.json(deltaFixture(f.request.mock.calls[1][0])));
    expect(await pending).toBe('revoked');
    expect(store.isActive()).toBe(false);
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(f.inspect().records).toEqual([]);
  });
  it('rechecks the shared request sequence inside storage before a newer v1 read has even completed', async () => {
    const f = fixture(),
      entered = f.barrier(),
      release = f.barrier(),
      newerResponse = f.barrier();
    let armed = false;
    const { store, sync } = await f.open({
      async afterRun(sql) {
        if (armed && /INSERT INTO v3_workspace_rows/.test(sql)) {
          armed = false;
          entered.resolve();
          await release.promise;
        }
      },
    });
    armed = true;
    const pending = sync.refresh();
    await entered.promise;
    f.replies.push(() => newerResponse.promise);
    const newer = f
      .v1()
      .load()
      .catch((error) => error);
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(3));
    release.resolve();
    expect(await pending).toBe('blocked');
    expect((await store.get('leads', ids.record)).data.name).toBe(
      'Staging lead',
    );
    expect(await store.cursor('lead')).toEqual(
      bootstrapFixture().snapshot.cursor,
    );
    newerResponse.resolve(new Response('', { status: 503 }));
    await newer;
    expect(await sync.refresh()).toBe('updated');
    expect((await store.get('leads', ids.record)).data.name).toBe(
      'Updated through a proven delta',
    );
  });
});

describe('explicit staging UI session uses the same V2 admission and SQLite coordinator', () => {
  it('installs the drain before refreshing publication and never dispatches after a subscriber synchronously starts a switch', async () => {
    const f = fixture();
    const entered = f.barrier(),
      release = f.barrier();
    const { session, dependencies } = sessionFixture(f);
    await session.start();
    await session.openStaging();
    const open = dependencies.open;
    dependencies.open = async (options) => {
      entered.resolve();
      await release.promise;
      return open(options);
    };
    let switching;
    const stop = session.subscribe(() => {
      const state = session.getSnapshot();
      if (state.readSync?.refreshing && !state.switching && !switching)
        switching = session.returnToFixture();
    });
    const read = session.refreshStagingLeads();
    await entered.promise;
    await new Promise((resolve) => setImmediate(resolve));
    expect(f.request).toHaveBeenCalledOnce();
    expect(await read).toBe('revoked');
    release.resolve();
    await switching;
    stop();
    expect(session.getSnapshot().store.mode).toBe('fixture');
    expect(session.getSnapshot().readSync).toBeNull();
    expect(f.request).toHaveBeenCalledOnce();
  });
  it('schedules one bounded page, honors pause/offline, allows explicit paused refresh and retains the original deadline', async () => {
    const f = fixture();
    const { session, timers, fireTimer } = sessionFixture(f);
    await session.start();
    await session.openStaging();
    const store = session.getSnapshot().store;
    expect(store.mode).toBe('verified');
    expect(session.getSnapshot().readSync.paused).toBe(false);
    expect([...timers][0].delay).toBe(30_000);
    fireTimer();
    await vi.waitFor(() =>
      expect(session.getSnapshot().readSync.lastResult).toBe('updated'),
    );
    expect(f.request).toHaveBeenCalledTimes(2);
    expect((await store.cursor('lead')).revision).toBe('9007199254740994');
    session.setStagingReadsPaused(true);
    expect(timers.size).toBe(0);
    expect(await session.refreshStagingLeads()).toBe('updated');
    expect(session.getSnapshot().readSync.paused).toBe(true);
    expect(timers.size).toBe(0);
    await expect(session.setSyncEnabled(true)).rejects.toThrow('not available');
    session.setOnline(false);
    expect(await session.refreshStagingLeads()).toBe('blocked');
    expect(f.request).toHaveBeenCalledTimes(3);
    session.setStagingReadsPaused(false);
    expect(timers.size).toBe(0);
    session.setOnline(true);
    expect([...timers][0].delay).toBe(1);
    f.clock(901000);
    fireTimer();
    await vi.waitFor(() => expect(session.getSnapshot().store).toBeNull());
    expect(session.getSnapshot().readSync).toBeNull();
    expect(timers.size).toBe(0);
    expect(f.request).toHaveBeenCalledTimes(3);
  });
  it('retires an authoritative reset without scheduling another bootstrap', async () => {
    const f = fixture();
    const { session, timers } = sessionFixture(f);
    await session.start();
    await session.openStaging();
    f.replies.push((url) => Response.json(resetFixture(url)));
    expect(await session.refreshStagingLeads()).toBe('revoked');
    expect(session.getSnapshot().store).toBeNull();
    expect(timers.size).toBe(0);
    session.setOnline(false);
    session.setOnline(true);
    expect(await session.refreshStagingLeads()).toBe('revoked');
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it('drains an already-started page before a voluntary switch and never dispatches an overlapping manual read', async () => {
    const f = fixture();
    const network = f.barrier();
    const { session, timers, fireTimer } = sessionFixture(f);
    await session.start();
    await session.openStaging();
    const previous = session.getSnapshot().store;
    f.replies.push(() => network.promise);
    fireTimer();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    expect(await session.refreshStagingLeads()).toBe('busy');
    const switching = session.returnToFixture();
    expect(session.getSnapshot().switching).toBe(true);
    expect(timers.size).toBe(0);
    expect(await session.refreshStagingLeads()).toBe('revoked');
    network.resolve(Response.json(deltaFixture(f.request.mock.calls[1][0])));
    await switching;
    expect(previous.isActive()).toBe(false);
    expect(session.getSnapshot().kind).toBe('fixture');
    expect(session.getSnapshot().store.mode).toBe('fixture');
    expect(session.getSnapshot().readSync).toBeNull();
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(timers.size).toBe(0);
  });
  it.each(['pause', 'offline'])(
    '%s during an automatic SQLite write rejects that cache commit without a false updated status',
    async (cause) => {
      const f = fixture(),
        entered = f.barrier(),
        release = f.barrier();
      let armed = false;
      const { session, fireTimer } = sessionFixture(f, {
        async afterRun(sql) {
          if (armed && /INSERT INTO v3_workspace_rows/.test(sql)) {
            armed = false;
            entered.resolve();
            await release.promise;
          }
        },
      });
      await session.start();
      await session.openStaging();
      const store = session.getSnapshot().store;
      armed = true;
      fireTimer();
      await entered.promise;
      if (cause === 'pause') session.setStagingReadsPaused(true);
      else session.setOnline(false);
      release.resolve();
      await vi.waitFor(() =>
        expect(session.getSnapshot().readSync.refreshing).toBe(false),
      );
      expect(session.getSnapshot().readSync.lastResult).toBe('blocked');
      expect((await store.cursor('lead')).revision).toBe('9007199254740993');
      expect((await store.get('leads', ids.record)).data.name).toBe(
        'Staging lead',
      );
      f.retainRecovery();
      // The explicit switch retires this exact read-only owner. It does not
      // clear a failure barrier, renew its grant, or require an online retry.
      await session.returnToFixture();
      expect(session.getSnapshot().kind).toBe('fixture');
      expect(f.inspect().records).toEqual([]);
      expect(f.inspect().drafts[0].json).toBe(
        '{"quantity":"-","name":"Unsubmitted  "}',
      );
      expect(f.inspect().commands[0]).toEqual({
        id: ids.membership,
        body: '{"retained":"original  "}',
        state: 'unknown',
      });
      expect(f.request).toHaveBeenCalledTimes(2);
    },
  );
});
