import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  leadReadFixture,
  leadReadFixtureIds as ids,
} from '../../../../tests/fixtures/universal-lead-snapshot.ts';
import { createSqliteOutbox, outboxSchema } from '../data/sqlite-outbox.ts';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import { LeadSnapshotTransport } from './lead-snapshot-transport.ts';
import { SessionEpoch } from './session-epoch.ts';

// Fixture HTTP passes through the actual strict transport and shared SQLite engine.
// This suite does not establish provider authenticity, deployed RLS, or physical SQLCipher proof.
const configuration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://testprojectref.supabase.co',
    projectRef: 'testprojectref',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
const scope = { userId: ids.user, organizationId: ids.organization };
const draftId = '77777777-7777-4777-8777-777777777777';
const commandId = '88888888-8888-4888-8888-888888888888';
const rawDraft = '{"amount":"0.","quantity":"-","name":"Unsubmitted  "}';
const rawCommand = '{"operation":"gate_add", "notes":"Preserve  \\n"}';
const cleanup = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function responseFixture({
  name = 'Staging lead',
  observedOffset = 0,
  revision = '9007199254740993',
} = {}) {
  const value = leadReadFixture();
  value.authority.observedAt = new Date(
    Date.parse(value.authority.observedAt) + observedOffset,
  ).toISOString();
  value.authority.expiresAt = new Date(
    Date.parse(value.authority.expiresAt) + observedOffset,
  ).toISOString();
  value.snapshot.cursor.revision = revision;
  value.snapshot.records[0].name = name;
  value.snapshot.records[0].branch_id = ids.other;
  return value;
}
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lead-workspace-admission-'));
  const file = join(directory, 'workspace.sqlite');
  const epoch = new SessionEpoch();
  epoch.set(scope.userId, scope.organizationId);
  const admissions = [];
  const connections = [];
  const revocations = [];
  const listeners = [];
  const releases = [];
  let clock = 1000;
  let sequence = 0;
  const replies = [];
  const request = vi.fn(async (url) => {
    const reply = replies.shift() ?? responseFixture();
    if (typeof reply === 'number') return new Response('', { status: reply });
    const body = structuredClone(reply);
    body.requestId = new URL(url).searchParams.get('requestId');
    return Response.json(body);
  });
  const lifecycle = { isForeground: () => true, subscribe: () => () => {} };
  const transport = new LeadSnapshotTransport(
    configuration,
    {
      scope: epoch,
      getAccessToken: async () => 'fixture.access.token',
    },
    {
      request,
      lifecycle,
      monotonic: () => clock,
      requestId: () =>
        `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`,
    },
  );
  const settle = () => Promise.all(revocations);
  cleanup.push(async () => {
    for (const release of releases) release();
    for (const admission of admissions) admission.close();
    await settle();
    for (const stop of listeners) stop();
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    file,
    epoch,
    request,
    replies,
    settle,
    setClock(value) {
      clock = value;
    },
    barrier() {
      const gate = deferred();
      releases.push(gate.resolve);
      return gate;
    },
    async load(response = responseFixture()) {
      replies.push(response);
      const value = await transport.load();
      admissions.push(value);
      return value;
    },
    async open(admission, hooks = {}) {
      const connection = await openTestWorkspace(
        file,
        admission.options,
        hooks,
      );
      connections.push(connection);
      // Public retirement composition, as required of the app's lifecycle owner.
      listeners.push(
        admission.subscribeRetirement(() => {
          revocations.push(connection.workspace.revoke());
        }),
      );
      return connection;
    },
    async openFixture() {
      const connection = await openTestWorkspace(file, {
        scope,
        access: { kind: 'fixture' },
        now: () => 1000,
      });
      connections.push(connection);
      return connection;
    },
    inspect() {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return {
          records: db
            .prepare(
              "SELECT id, json FROM v3_workspace_rows WHERE namespace = 'verified' AND kind = 'record'",
            )
            .all(),
          drafts: db
            .prepare(
              "SELECT id, json FROM v3_workspace_rows WHERE namespace = 'verified' AND kind = 'draft'",
            )
            .all(),
          checkpoints: db
            .prepare(
              "SELECT key FROM v3_workspace_meta WHERE namespace = 'verified' AND key LIKE 'feed:%'",
            )
            .all(),
          binding: JSON.parse(
            db
              .prepare(
                "SELECT value FROM v3_workspace_meta WHERE namespace = 'verified' AND key = 'authority_binding'",
              )
              .get().value,
          ),
          commands: db.prepare('SELECT id, body, state FROM v3_outbox').all(),
        };
      } finally {
        db.close();
      }
    },
  };
}
function seedPriorRecoveryData(connection) {
  // Model retained, inaccessible data from prior authority. This is fixture setup,
  // not a new verified draft/command capability or a production ingestion path.
  connection.raw
    .prepare(
      `INSERT INTO v3_workspace_rows
    (namespace,user_id,organization_id,kind,module,id,status,revision,updated_at,deleted,json,authorization_json)
    VALUES ('verified',?,?,'draft','leads',?,'draft',7,0,0,?,?)`,
    )
    .run(
      scope.userId,
      scope.organizationId,
      draftId,
      rawDraft,
      JSON.stringify({ fingerprint: '0'.repeat(64), branchId: ids.other }),
    );
  connection.raw.exec(outboxSchema);
  connection.raw
    .prepare(
      "INSERT INTO v3_outbox VALUES (?,?,?,'gate_add',?,'unknown',1,0,NULL)",
    )
    .run(scope.userId, scope.organizationId, commandId, rawCommand);
}
function expectPreservedRecovery(state) {
  expect(state.drafts).toEqual([{ id: draftId, json: rawDraft }]);
  expect(state.commands).toEqual([
    { id: commandId, body: rawCommand, state: 'unknown' },
  ]);
}

describe('fixture HTTP admission into the existing SQLite workspace', () => {
  it('installs exact confirmed roots and decimal cursor while denying draft, settings, other-module and outbox access', async () => {
    const f = fixture();
    const value = await f.load();
    const connection = await f.open(value);
    seedPriorRecoveryData(connection);
    const store = connection.workspace;
    await value.install(store);
    expect(await store.list('leads')).toHaveLength(1);
    expect((await store.get('leads', ids.record)).data).toEqual(
      responseFixture().snapshot.records[0],
    );
    expect(await store.cursor('lead')).toEqual(
      responseFixture().snapshot.cursor,
    );
    expect(store.can('record:read', 'leads')).toBe(true);
    expect(store.can('projection:replace', 'leads')).toBe(true);
    for (const action of [
      'draft:read',
      'draft:write',
      'draft:recover',
      'projection:delta',
      'export',
      'command:send',
    ])
      expect(store.can(action, 'leads')).toBe(false);
    for (const operation of [
      () => store.getDraft('leads', draftId),
      () => store.listDrafts('leads'),
      () => store.saveDraft('leads', draftId, { amount: '-' }, 7),
      () => store.getSettings(),
      () => store.setSyncEnabled(true),
      () => store.list('invoices'),
      () => store.get('projects', ids.other),
      () => store.cursor('invoice'),
    ])
      await expect(operation()).rejects.toThrow();
    const outbox = createSqliteOutbox(connection.driver, store);
    await expect(outbox.get(commandId)).rejects.toThrow(/retired/);
    await expect(outbox.initialize()).rejects.toThrow(/retired/);
    expectPreservedRecovery(f.inspect());
    expect(f.request).toHaveBeenCalledOnce();
    const [url, init] = f.request.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/universal/leads/snapshot');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    expect(init.body).toBeUndefined();
  });

  it.each(['expiry', 'denial', 'account'])(
    '%s during real SQLite installation rolls back and retires only confirmed data',
    async (cause) => {
      const f = fixture();
      const value = await f.load();
      const entered = f.barrier();
      const release = f.barrier();
      let armed = false;
      const connection = await f.open(value, {
        async afterRun(sql) {
          if (armed && /INSERT INTO v3_workspace_rows/.test(sql)) {
            armed = false;
            entered.resolve();
            await release.promise;
          }
        },
      });
      seedPriorRecoveryData(connection);
      armed = true;
      const installing = value.install(connection.workspace);
      const rejected = expect(installing).rejects.toThrow();
      await entered.promise;
      if (cause === 'expiry') f.setClock(901000);
      else if (cause === 'denial')
        await expect(f.load(403)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      else f.epoch.set(ids.other, ids.organization);
      release.resolve();
      await rejected;
      await f.settle();
      expect(connection.workspace.isActive()).toBe(false);
      expect(value.options.access.getAuthority()).toBeNull();
      await expect(value.install(connection.workspace)).rejects.toThrow();
      const state = f.inspect();
      expect(state.records).toEqual([]);
      expect(state.checkpoints).toEqual([]);
      expect(state.binding).toMatchObject({
        activation: '1',
        retiredThrough: '1',
        revoked: true,
      });
      expectPreservedRecovery(state);
    },
  );

  it.each([0, 1000])(
    'fresh same-fingerprint observation +%s ms survives an older activation cleanup',
    async (observedOffset) => {
      const f = fixture();
      const first = await f.load();
      const entered = f.barrier();
      const release = f.barrier();
      let delayCleanup = false;
      const older = await f.open(first, {
        async beforeExec(sql) {
          if (delayCleanup && sql === 'BEGIN IMMEDIATE') {
            delayCleanup = false;
            entered.resolve();
            await release.promise;
          }
        },
      });
      seedPriorRecoveryData(older);
      await first.install(older.workspace);
      delayCleanup = true;
      const next = await f.load(
        responseFixture({
          name: 'Fresh renewal',
          observedOffset,
          revision: '9007199254740994',
        }),
      );
      await entered.promise;
      const newer = await f.open(next);
      expect((await newer.workspace.get('leads', ids.record)).data.name).toBe(
        'Staging lead',
      );
      await next.install(newer.workspace);
      release.resolve();
      await f.settle();
      expect(older.workspace.isActive()).toBe(false);
      expect(newer.workspace.isActive()).toBe(true);
      expect((await newer.workspace.get('leads', ids.record)).data.name).toBe(
        'Fresh renewal',
      );
      expect((await newer.workspace.cursor('lead')).revision).toBe(
        '9007199254740994',
      );
      expect(f.inspect().binding).toMatchObject({
        activation: '2',
        retiredThrough: '0',
        revoked: false,
      });
      expectPreservedRecovery(f.inspect());
      await expect(openTestWorkspace(f.file, first.options)).rejects.toThrow(
        /authority/,
      );
    },
  );

  it('a fresh proof can reopen a revoked binding but retired options and an equal server observation cannot', async () => {
    const f = fixture();
    const original = await f.load();
    const connection = await f.open(original);
    seedPriorRecoveryData(connection);
    await original.install(connection.workspace);
    await expect(f.load(401)).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    await f.settle();
    const revoked = f.inspect();
    expect(revoked.records).toEqual([]);
    expect(revoked.checkpoints).toEqual([]);
    expect(revoked.binding.revoked).toBe(true);
    expectPreservedRecovery(revoked);
    await expect(openTestWorkspace(f.file, original.options)).rejects.toThrow(
      /authority/,
    );
    const equal = await f.load();
    await expect(f.open(equal)).rejects.toThrow(/older authority/);
    const fresh = await f.load(
      responseFixture({ observedOffset: 1000, name: 'New proof' }),
    );
    const reopened = await f.open(fresh);
    expect(await reopened.workspace.list('leads')).toEqual([]);
    expect(await reopened.workspace.cursor('lead')).toBeNull();
    await fresh.install(reopened.workspace);
    expect((await reopened.workspace.get('leads', ids.record)).data.name).toBe(
      'New proof',
    );
    expectPreservedRecovery(f.inspect());
  });

  it('fixture records and drafts remain separate for identical user and organization IDs', async () => {
    const f = fixture();
    const fixtureConnection = await f.openFixture();
    await fixtureConnection.workspace.applyChangeBatch({
      scope,
      expectedCursor: null,
      nextCursor: 'fixture-1',
      changes: [
        {
          kind: 'upsert',
          module: 'leads',
          id: ids.record,
          revision: 1,
          data: { name: 'Fixture record' },
        },
      ],
    });
    await fixtureConnection.workspace.saveDraft(
      'leads',
      ids.record,
      { amount: '.', name: 'Fixture draft' },
      null,
    );
    const admitted = await f.load();
    const verified = await f.open(admitted);
    seedPriorRecoveryData(verified);
    expect(await verified.workspace.list('leads')).toEqual([]);
    await admitted.install(verified.workspace);
    expect((await verified.workspace.get('leads', ids.record)).data.name).toBe(
      'Staging lead',
    );
    expect(
      (await fixtureConnection.workspace.get('leads', ids.record)).data.name,
    ).toBe('Fixture record');
    admitted.close();
    await f.settle();
    expect(
      (await fixtureConnection.workspace.get('leads', ids.record)).data.name,
    ).toBe('Fixture record');
    expect(
      (await fixtureConnection.workspace.getDraft('leads', ids.record)).data,
    ).toEqual({ amount: '.', name: 'Fixture draft' });
    expect(await fixtureConnection.workspace.getCursor()).toBe('fixture-1');
    expectPreservedRecovery(f.inspect());
  });
});
