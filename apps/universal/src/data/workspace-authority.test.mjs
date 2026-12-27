import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createWorkspaceAuthorityBoundary } from './workspace-authority.ts';
import { createSqliteOutbox, outboxSchema } from './sqlite-outbox.ts';
import {
  openTestWorkspace,
  testWorkspaceAuthority,
} from './workspace-test-fixture.mjs';

const scope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
};
const id1 = '00000000-0000-0000-0000-000000000011';
const id2 = '00000000-0000-0000-0000-000000000012';
const branch1 = '00000000-0000-0000-0000-000000000021';
const branch2 = '00000000-0000-0000-0000-000000000022';
const generation = '00000000-0000-0000-0000-000000000099';
const organization = { kind: 'organization' };
function capability(
  actions,
  grantScope = organization,
  domain = 'lead',
  module = 'leads',
) {
  return {
    module,
    domain,
    projection: domain + '-root-v1',
    scope: grantScope,
    actions,
  };
}
function authority(capabilities, fingerprint = 'a', issuedAt = 0) {
  return testWorkspaceAuthority(scope, {
    capabilities,
    fingerprint: fingerprint.repeat(64),
    issuedAt,
    expiresAt: 10000,
  });
}
function snapshot(
  grant,
  records,
  expected = null,
  revision = '1',
  domain = 'lead',
) {
  return {
    scope,
    domain,
    authorityFingerprint: grant.fingerprint,
    projection: domain + '-root-v1',
    expected,
    next: { generation, revision },
    records: records.map(([id, body, target]) => ({
      id,
      body: JSON.stringify(body),
      ...(target ? { target } : {}),
    })),
  };
}
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-authority-'));
  const connections = new Set();
  t.after(async () => {
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (
    grant,
    { current = () => grant, now = () => 3000, hooks = {} } = {},
  ) => {
    const connection = await openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      {
        scope,
        access: {
          kind: 'verified',
          fingerprint: grant.fingerprint,
          getAuthority: current,
        },
        now,
      },
      hooks,
    );
    connections.add(connection);
    return { ...connection, store: connection.workspace };
  };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const denied = (operation) =>
  assert.rejects(
    async () => operation(),
    /permit|capability|retired|authority/i,
  );

test('verified workspace requires explicit trusted authority, fingerprint, current scope and bounded original deadline', () => {
  const good = authority([capability(['record:read'])]);
  for (const bad of [
    null,
    { ...good, scope: { ...scope, userId: id1 } },
    { ...good, fingerprint: 'bad' },
    { ...good, issuedAt: 4000 },
    { ...good, expiresAt: 3000 },
    { ...good, expiresAt: 86_400_001 },
    { ...good, capabilities: [] },
    { ...good, capabilities: [capability(['workspace:read'])] },
    {
      ...good,
      capabilities: [{ ...capability(['record:read']), module: 'invoices' }],
    },
  ]) {
    assert.throws(
      () =>
        createWorkspaceAuthorityBoundary({
          scope,
          access: {
            kind: 'verified',
            fingerprint: good.fingerprint,
            getAuthority: () => bad,
          },
          now: () => 3000,
        }),
      /authority/,
    );
  }
  assert.throws(() =>
    createWorkspaceAuthorityBoundary({
      scope,
      access: {
        kind: 'verified',
        getLease: () => ({ permissions: ['workspace:read'] }),
      },
      now: () => 3000,
    }),
  );
});

test('one lead-root read capability cannot admit other modules, drafts, delta, settings or outbox commands', async (t) => {
  const grant = authority([capability(['record:read', 'projection:replace'])]);
  const { store, driver } = await fixture(t)(grant);
  assert.equal(store.can('record:read', 'leads'), true);
  assert.equal(
    store.can('projection:replace', 'leads', { projection: 'lead-root-v1' }),
    true,
  );
  for (const action of [
    'draft:read',
    'draft:write',
    'draft:recover',
    'projection:delta',
    'record:export',
    'device:read',
    'command:read',
  ])
    assert.equal(store.can(action, 'leads'), false);
  assert.equal(store.can('settings:read', 'workspace'), false);
  assert.equal(store.can('record:read', 'invoices'), false);
  assert.equal(
    store.can('record:read', 'leads', { branchId: 'invalid' }),
    false,
  );
  assert.equal(store.isActive(), true);
  const initial = snapshot(grant, [
    [id1, { name: 'Allowed lead' }, { branchId: branch1 }],
  ]);
  await store.replaceSnapshot(initial);
  assert.equal((await store.get('leads', id1)).data.name, 'Allowed lead');
  assert.equal((await store.list('leads')).length, 1);
  assert.equal((await store.page('lead', null)).length, 1);
  assert.deepEqual(await store.cursor('lead'), initial.next);
  for (const operation of [
    () => store.list('invoices'),
    () => store.get('projects', id1),
    () => store.cursor('payment'),
    () => store.page('quotation', null),
    () => store.getDraft('leads', id1),
    () => store.getDraftState('leads', id1),
    () => store.listDrafts('leads'),
    () => store.saveDraft('leads', id1, { notes: 'Unadmitted draft' }, null),
    () => store.deleteDraft('leads', id1, null),
    () => store.createDraftEditor('leads', id1, null),
    () => store.getSettings(),
    () => store.setSyncEnabled(true),
    () =>
      store.applyDelta({
        ...snapshot(grant, [], initial.next, '2'),
        upsertIds: [],
        deleteIds: [id1],
      }),
  ])
    await denied(operation);
  const outbox = createSqliteOutbox(driver, store);
  assert.equal(outbox.isActive(), false);
  await denied(() => outbox.initialize());
  await denied(() => outbox.get(id1));
  assert.equal((await store.list('leads')).length, 1);
});

test('verified snapshot fingerprint and projection must match the captured capability', async (t) => {
  const grant = authority([capability(['record:read', 'projection:replace'])]);
  const { store } = await fixture(t)(grant);
  const initial = snapshot(grant, [[id1, { name: 'Original' }]]);
  for (const patch of [
    { authorityFingerprint: undefined },
    { authorityFingerprint: 'b'.repeat(64) },
    { projection: undefined },
    { projection: 'lead-detail-v1' },
    { domain: 'invoice' },
  ]) {
    await denied(() => store.replaceSnapshot({ ...initial, ...patch }));
    assert.equal(await store.cursor('lead'), null);
    assert.deepEqual(await store.list('leads'), []);
  }
  await store.replaceSnapshot(initial);
});

test('module, record, branch and project read scopes filter get, search, pagination and domain pages', async (t) => {
  const grant = authority([
    capability(['projection:replace']),
    capability(['record:read'], { kind: 'branch', branchId: branch1 }),
    capability(['projection:replace'], organization, 'quotation', 'quotations'),
    capability(
      ['record:read'],
      { kind: 'project', projectId: id1 },
      'quotation',
      'quotations',
    ),
    capability(['projection:replace'], organization, 'project', 'projects'),
    capability(
      ['record:read'],
      { kind: 'record', id: id2 },
      'project',
      'projects',
    ),
  ]);
  const { store } = await fixture(t)(grant);
  await store.replaceSnapshot(
    snapshot(grant, [
      [id1, { name: 'Branch one' }, { branchId: branch1 }],
      [id2, { name: 'Hidden branch two' }, { branchId: branch2 }],
    ]),
  );
  assert.equal(await store.get('leads', id2), null);
  assert.equal(
    store.can('record:read', 'leads', {
      id: id1,
      branchId: branch1,
      projection: 'lead-root-v1',
    }),
    true,
  );
  assert.equal(
    store.can('record:read', 'leads', {
      id: id2,
      branchId: branch2,
      projection: 'lead-root-v1',
    }),
    false,
  );
  assert.deepEqual(
    (await store.list('leads')).map((row) => row.id),
    [id1],
  );
  assert.deepEqual(await store.list('leads', { search: 'Hidden' }), []);
  assert.deepEqual(await store.list('leads', { limit: 1, offset: 1 }), []);
  assert.deepEqual(
    (await store.page('lead', null, 1)).map((row) => row.id),
    [id1],
  );
  await store.replaceSnapshot(
    snapshot(
      grant,
      [
        [id1, { name: 'Quote one' }, { projectId: id1 }],
        [id2, { name: 'Quote two' }, { projectId: id2 }],
      ],
      null,
      '1',
      'quotation',
    ),
  );
  assert.equal(await store.get('quotations', id2), null);
  assert.deepEqual(
    (await store.list('quotations')).map((row) => row.id),
    [id1],
  );
  await store.replaceSnapshot(
    snapshot(
      grant,
      [
        [id1, { name: 'Project one' }],
        [id2, { name: 'Project two' }],
      ],
      null,
      '1',
      'project',
    ),
  );
  assert.equal(await store.get('projects', id1), null);
  assert.equal((await store.get('projects', id2)).id, id2);
});

test('scoped projection writes reject out-of-scope upserts and tombstones atomically', async (t) => {
  const grant = authority([
    capability(['record:read', 'projection:replace']),
    capability(['projection:delta'], { kind: 'branch', branchId: branch1 }),
  ]);
  const { store } = await fixture(t)(grant);
  const initial = snapshot(grant, [
    [id1, { name: 'One' }, { branchId: branch1 }],
    [id2, { name: 'Two' }, { branchId: branch2 }],
  ]);
  await store.replaceSnapshot(initial);
  await denied(() =>
    store.applyDelta({
      ...snapshot(grant, [], initial.next, '2'),
      upsertIds: [],
      deleteIds: [id2],
    }),
  );
  await denied(() =>
    store.applyDelta({
      ...snapshot(
        grant,
        [[id2, { name: 'Replaced' }, { branchId: branch2 }]],
        initial.next,
        '2',
      ),
      upsertIds: [id2],
      deleteIds: [],
    }),
  );
  assert.deepEqual(await store.cursor('lead'), initial.next);
  assert.equal((await store.get('leads', id2)).data.name, 'Two');
  await store.applyDelta({
    ...snapshot(grant, [], initial.next, '2'),
    upsertIds: [],
    deleteIds: [id1],
  });
  assert.equal(await store.get('leads', id1), null);
  assert.equal((await store.get('leads', id2)).data.name, 'Two');
});

test('a project projection cannot forge a different project target', async (t) => {
  const grant = authority([
    capability(
      ['record:read', 'projection:replace'],
      organization,
      'project',
      'projects',
    ),
  ]);
  const { store } = await fixture(t)(grant);
  await denied(() =>
    store.replaceSnapshot(
      snapshot(
        grant,
        [[id1, { name: 'Wrong target' }, { projectId: id2 }]],
        null,
        '1',
        'project',
      ),
    ),
  );
  assert.equal(await store.cursor('project'), null);
});

test('narrower same-user/org admission clears confirmed checkpoints while preserving inaccessible drafts and commands', async (t) => {
  const open = fixture(t);
  const broad = authority([
    capability([
      'record:read',
      'projection:replace',
      'draft:read',
      'draft:write',
    ]),
  ]);
  const old = await open(broad);
  await old.store.replaceSnapshot(
    snapshot(broad, [[id1, { name: 'Private branch' }, { branchId: branch2 }]]),
  );
  await old.store.saveDraft(
    'leads',
    id1,
    { amount: '.', title: '', branch_id: branch2 },
    null,
  );
  old.raw.exec(outboxSchema);
  old.raw
    .prepare(
      `INSERT INTO v3_outbox VALUES (?, ?, ?, ?, ?, 'unknown', 1, 0, NULL)`,
    )
    .run(
      scope.userId,
      scope.organizationId,
      id1,
      'gate_add',
      '{"notes":"Retained original"}',
    );
  const narrow = authority(
    [
      capability(['record:read', 'projection:replace', 'draft:read'], {
        kind: 'branch',
        branchId: branch1,
      }),
    ],
    'b',
    2000,
  );
  const next = await open(narrow);
  assert.equal(await next.store.cursor('lead'), null);
  assert.deepEqual(await next.store.list('leads'), []);
  assert.equal(await next.store.getDraft('leads', id1), null);
  assert.deepEqual(await next.store.getDraftState('leads', id1), {
    draft: null,
    revision: null,
  });
  assert.deepEqual(await next.store.listDrafts('leads'), []);
  assert.equal(
    next.raw
      .prepare("SELECT count(*) AS n FROM v3_workspace_rows WHERE kind='draft'")
      .get().n,
    1,
  );
  assert.equal(
    next.raw.prepare('SELECT body FROM v3_outbox').get().body,
    '{"notes":"Retained original"}',
  );
  const outbox = createSqliteOutbox(next.driver, next.store);
  await denied(() => outbox.get(id1));
  await assert.rejects(old.store.get('leads', id1), /authority/);
  await old.close();
  assert.equal(old.store.isActive(), false);
});

test('late cleanup from an old fingerprint cannot erase a newer admitted projection', async (t) => {
  const open = fixture(t);
  const a = authority([capability(['record:read', 'projection:replace'])]);
  const first = await open(a);
  await first.store.replaceSnapshot(snapshot(a, [[id1, { name: 'Old' }]]));
  const b = authority(
    [capability(['record:read', 'projection:replace'])],
    'b',
    2000,
  );
  const second = await open(b);
  await second.store.replaceSnapshot(snapshot(b, [[id2, { name: 'New' }]]));
  await assert.rejects(first.store.list('leads'), /authority/);
  await first.close();
  assert.equal((await second.store.get('leads', id2)).data.name, 'New');
  assert.equal((await second.store.cursor('lead')).revision, '1');
  await assert.rejects(open(a), /older authority/);
});

test('old raw draft input requires explicit scoped recovery and cannot rewrite its authorization target', async (t) => {
  const open = fixture(t);
  const a = authority([
    capability([
      'record:read',
      'projection:replace',
      'draft:read',
      'draft:write',
    ]),
  ]);
  const first = await open(a);
  await first.store.replaceSnapshot(
    snapshot(a, [[id1, { name: 'Lead' }, { branchId: branch2 }]]),
  );
  await first.store.saveDraft(
    'leads',
    id1,
    { amount: '.', title: '', branch_id: branch1 },
    null,
  );
  await first.close();
  const b = authority(
    [
      capability(['draft:read', 'draft:write'], {
        kind: 'branch',
        branchId: branch2,
      }),
    ],
    'b',
    1000,
  );
  const hidden = await open(b);
  assert.equal(await hidden.store.getDraft('leads', id1), null);
  await denied(() =>
    hidden.store.saveDraft('leads', id1, { title: 'Replacement' }, 1),
  );
  await hidden.close();
  const c = authority(
    [
      capability(['draft:read', 'draft:write', 'draft:recover'], {
        kind: 'branch',
        branchId: branch2,
      }),
    ],
    'c',
    2000,
  );
  const recovered = await open(c);
  assert.deepEqual((await recovered.store.getDraft('leads', id1)).data, {
    amount: '.',
    title: '',
    branch_id: branch1,
  });
  await recovered.store.saveDraft(
    'leads',
    id1,
    { amount: '-', title: '', branch_id: branch1 },
    1,
  );
  const metadata = JSON.parse(
    recovered.raw
      .prepare(
        "SELECT authorization_json FROM v3_workspace_rows WHERE kind='draft'",
      )
      .get().authorization_json,
  );
  assert.equal(metadata.branchId, branch2);
  assert.equal(metadata.fingerprint, c.fingerprint);
  assert.equal((await recovered.store.getDraftState('leads', id1)).revision, 2);
});

test('expired authority during awaited draft SQL rolls back and permanently retires the handle', async (t) => {
  const open = fixture(t);
  const changed = deferred();
  const resume = deferred();
  let now = 1000;
  let armed = false;
  const grant = authority([capability(['draft:read', 'draft:write'])]);
  const current = await open(grant, {
    now: () => now,
    hooks: {
      async afterRun(sql) {
        if (armed && sql.includes('INSERT INTO v3_workspace_rows')) {
          changed.resolve();
          await resume.promise;
        }
      },
    },
  });
  await current.store.saveDraft('leads', id1, { amount: '.' }, null);
  armed = true;
  const pending = current.store.saveDraft('leads', id1, { amount: '999' }, 1);
  const rejected = assert.rejects(pending, /expired/);
  await changed.promise;
  now = grant.expiresAt;
  resume.resolve();
  await rejected;
  await current.close();
  now = 1000;
  await assert.rejects(current.store.getDraft('leads', id1), /closed/);
  const recovery = authority(
    [capability(['draft:read', 'draft:recover'])],
    'b',
    2000,
  );
  const reopened = await open(recovery);
  assert.equal((await reopened.store.getDraft('leads', id1)).data.amount, '.');
  assert.equal((await reopened.store.getDraftState('leads', id1)).revision, 1);
});

test('changed authority during confirmed SQL cannot commit its rows or checkpoint', async (t) => {
  const open = fixture(t);
  const changed = deferred();
  const resume = deferred();
  const a = authority([capability(['record:read', 'projection:replace'])]);
  const b = authority(
    [capability(['record:read', 'projection:replace'])],
    'b',
    2000,
  );
  let live = a;
  const current = await open(a, {
    current: () => live,
    hooks: {
      async afterRun(sql) {
        if (sql.includes('INSERT INTO v3_workspace_rows')) {
          changed.resolve();
          await resume.promise;
        }
      },
    },
  });
  const pending = current.store.replaceSnapshot(
    snapshot(a, [[id1, { name: 'Must not commit' }]]),
  );
  const rejected = assert.rejects(pending, /authority/);
  await changed.promise;
  live = b;
  resume.resolve();
  await rejected;
  await current.close();
  const next = await open(b);
  assert.deepEqual(await next.store.list('leads'), []);
  assert.equal(await next.store.cursor('lead'), null);
});

test('capability mutation with an unchanged fingerprint is rejected and cannot broaden the captured handle', async (t) => {
  const grant = authority([capability(['record:read', 'projection:replace'])]);
  const { store } = await fixture(t)(grant);
  await store.replaceSnapshot(snapshot(grant, [[id1, { name: 'Retained' }]]));
  grant.capabilities[0].actions.push('draft:read');
  await assert.rejects(store.list('leads'), /authority/);
  assert.equal(store.isActive(), false);
  assert.equal(store.can('record:read', 'leads'), false);
  await assert.rejects(store.getDraft('leads', id1), /closed/);
});

test('fresh getter timestamps cannot extend the original handle deadline', async (t) => {
  const original = authority([capability(['record:read'])]);
  let live = original;
  let now = 1000;
  const { store } = await fixture(t)(original, {
    current: () => live,
    now: () => now,
  });
  live = { ...original, issuedAt: 2000, expiresAt: 20000 };
  now = 10000;
  await assert.rejects(store.list('leads'), /expired/);
  assert.equal(store.isActive(), false);
});

for (const issuedAt of [1000, 0]) {
  test(`same-fingerprint renewal survives an older activation's cleanup with issuedAt ${issuedAt}`, async (t) => {
    const open = fixture(t);
    const capabilities = [capability(['record:read', 'projection:replace'])];
    const earlier = { ...authority(capabilities), expiresAt: 5000 };
    const later = authority(capabilities, 'a', issuedAt);
    let now = 3000;
    const first = await open(earlier, { now: () => now });
    const initial = snapshot(earlier, [[id1, { name: 'Original' }]]);
    await first.store.replaceSnapshot(initial);
    const second = await open(later);
    assert.equal((await second.store.get('leads', id1)).data.name, 'Original');
    await second.store.replaceSnapshot(
      snapshot(
        later,
        [[id1, { name: 'Fresh newer activation' }]],
        initial.next,
        '2',
      ),
    );
    now = 5000;
    await assert.rejects(first.store.get('leads', id1), /expired/);
    await first.close();
    assert.equal(
      (await second.store.get('leads', id1)).data.name,
      'Fresh newer activation',
    );
    assert.equal((await second.store.cursor('lead')).revision, '2');
    assert.equal(second.store.isActive(), true);
    const binding = JSON.parse(
      second.raw
        .prepare(
          "SELECT value FROM v3_workspace_meta WHERE key='authority_binding'",
        )
        .get().value,
    );
    assert.equal(binding.activation, '2');
    assert.equal(binding.revoked, false);
  });
}

test('current-activation revocation blocks older same-fingerprint handles through persisted metadata', async (t) => {
  const open = fixture(t);
  const a = authority([capability(['record:read', 'projection:replace'])]);
  const b = { ...a, issuedAt: 1000 };
  const first = await open(a);
  await first.store.replaceSnapshot(
    snapshot(a, [[id1, { name: 'Known row' }]]),
  );
  let live = b;
  const second = await open(b, { current: () => live });
  live = null;
  await assert.rejects(second.store.list('leads'), /revoked/);
  await second.close();
  await assert.rejects(first.store.list('leads'), /authority/);
  await first.close();
  await assert.rejects(open(a), /older authority/);
  await assert.rejects(open(b), /older authority/);
  await assert.rejects(open({ ...b, issuedAt: 500 }), /older authority/);
  const fresh = await open({ ...b, issuedAt: 2000 });
  assert.deepEqual(await fresh.store.list('leads'), []);
  assert.equal(await fresh.store.cursor('lead'), null);
});

test('an older same-fingerprint handle cannot revive after missing revocation and fresh readmission', async (t) => {
  const open = fixture(t);
  const a = authority([capability(['record:read', 'projection:replace'])]);
  const first = await open(a);
  const second = await open({ ...a, issuedAt: 1000 });
  await second.store.revoke();
  const fresh = await open({ ...a, issuedAt: 2000 });
  await fresh.store.replaceSnapshot(
    snapshot(a, [[id1, { name: 'Fresh after revocation' }]]),
  );
  await assert.rejects(first.store.get('leads', id1), /authority/);
  await first.close();
  assert.equal(
    (await fresh.store.get('leads', id1)).data.name,
    'Fresh after revocation',
  );
  const binding = JSON.parse(
    fresh.raw
      .prepare(
        "SELECT value FROM v3_workspace_meta WHERE key='authority_binding'",
      )
      .get().value,
  );
  assert.equal(binding.activation, '3');
  assert.equal(binding.retiredThrough, '2');
  assert.equal(binding.revoked, false);
});
