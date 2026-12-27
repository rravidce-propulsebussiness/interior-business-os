import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { admitLeadDraft } from './lead-draft-admission.ts';
import {
  draftMatchesOrigin,
  makeCompletedDraft,
  parseCompletedDraft,
  sameWorkspaceRowImage,
} from './workspace-draft-completion.ts';
import {
  fixtureId as id,
  syntheticEdit,
  syntheticReadParent,
} from './lead-draft-test-fixture.mjs';

// Actual SQLite and the production serialized driver. Synthetic live authority
// and receipt rows isolate local atomicity; canonical receipts are tested by
// the command-policy/HTTP suites. This is not native SQLCipher device proof.
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-draft-completion-'));
  const raw = new DatabaseSync(join(directory, 'workspace.sqlite'));
  const read = syntheticReadParent();
  const hooks = {};
  const statements = [];
  const executor = {
    async exec(sql) {
      statements.push(sql);
      await hooks.beforeExec?.(sql);
      raw.exec(sql);
      await hooks.afterExec?.(sql);
    },
    async get(sql, ...params) {
      const result = raw.prepare(sql).get(...params) ?? null;
      await hooks.afterGet?.(sql, params);
      return result;
    },
    async all(sql, ...params) {
      return raw.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      raw.prepare(sql).run(...params);
      await hooks.afterRun?.(sql, params);
    },
  };
  const driver = createSerializedWorkspaceDriver(executor, async () =>
    raw.close(),
  );
  const persistence = await createSqliteWorkspacePersistence(
    driver,
    read.options,
  );
  const store = createWorkspaceStore(persistence, read.options);
  read.install(store);
  const edit = syntheticEdit(read.parent);
  admitLeadDraft(store, read.parent, edit.edit);
  t.after(async () => {
    await store.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  const fields = {
    name: '  Original caf\u00e9  ',
    phone: '+91 90000 00000',
    location: ' Pune\n',
    notes: 'Raw \n\u20b9 \ud83e\udeb5',
  };
  await store.saveDraft('leads', id(11), fields, null);
  const saved = await persistence.get('draft', 'leads', id(11));
  const origin = {
    kind: 'lead-edit-v1',
    readFingerprint: read.authority.fingerprint,
    editFingerprint: edit.proof.authority.fingerprint,
    enrollmentGeneration: id(91),
    leadId: id(11),
    branchId: id(21),
    baseVersion: 7,
  };
  const receipt = {
    kind: 'draft',
    module: 'workspace-commands',
    id: id(100),
    status: 'confirmed',
    revision: 1,
    updatedAt: 3000,
    deleted: 0,
    json: JSON.stringify({ syntheticReceipt: true }),
    authorization: { fingerprint: read.authority.fingerprint },
  };
  const completed = makeCompletedDraft(saved, receipt.id, saved.revision, 3000);
  const receiptWrite = { type: 'draft', row: receipt, expectedRevision: null };
  return {
    store,
    read,
    edit,
    fields,
    origin,
    persistence,
    raw,
    hooks,
    statements,
    saved,
    receipt,
    completed,
    receiptWrite,
  };
}

test('lead capture CAS rejects changed authority epochs and submission links', async (t) => {
  const f = await fixture(t);
  let saved = {
    ...f.saved,
    id: id(202),
    module: 'lead-create-drafts',
    revision: 1,
    authorization: {
      fingerprint: f.read.authority.fingerprint,
      edit: {
        kind: 'lead-create-v1',
        fingerprint: 'c'.repeat(64),
        enrollmentGeneration: id(91),
        authorizationEpoch: 'a'.repeat(64),
        catalogEpoch: 'b'.repeat(64),
      },
    },
  };
  for (let revision = 1; revision <= 3; revision++) {
    saved = {
      ...saved,
      revision,
      authorization: {
        ...saved.authorization,
        ...(revision === 3 ? { submission: { id: id(203), revision: 1 } } : {}),
      },
    };
    await f.persistence.commit(
      {
        writes: [
          {
            type: 'draft',
            row: saved,
            expectedRevision: revision === 1 ? null : revision - 1,
          },
        ],
      },
      () => {},
    );
  }
  const actual = await f.persistence.get('draft', saved.module, saved.id);
  assert.equal(sameWorkspaceRowImage(actual, saved), true);
  for (const authorization of [
    {
      ...saved.authorization,
      edit: { ...saved.authorization.edit, authorizationEpoch: 'd'.repeat(64) },
    },
    {
      ...saved.authorization,
      edit: { ...saved.authorization.edit, catalogEpoch: 'd'.repeat(64) },
    },
    { ...saved.authorization, submission: { id: id(204), revision: 1 } },
    { ...saved.authorization, submission: { id: id(203), revision: 2 } },
  ]) {
    const stale = { ...saved, authorization };
    assert.equal(sameWorkspaceRowImage(actual, stale), false);
    await assert.rejects(
      f.persistence.commit(
        { writes: [f.receiptWrite], assertRows: [stale] },
        () => {},
      ),
      { name: 'WorkspaceDraftConflictError' },
    );
    assert.equal(
      await f.persistence.get('draft', f.receipt.module, f.receipt.id),
      null,
    );
    assert.equal(
      sameWorkspaceRowImage(
        await f.persistence.get('draft', saved.module, saved.id),
        actual,
      ),
      true,
    );
  }
});

test('exact draft linkage compares the entire image and all raw fields', async (t) => {
  const f = await fixture(t);
  assert.equal(draftMatchesOrigin(f.saved, f.origin, f.fields), true);
  assert.equal(
    draftMatchesOrigin(f.saved, f.origin, {
      ...f.fields,
      name: f.fields.name.trim(),
    }),
    false,
  );
  assert.equal(
    draftMatchesOrigin(f.saved, { ...f.origin, baseVersion: 8 }, f.fields),
    false,
  );
  assert.equal(
    draftMatchesOrigin(f.saved, f.origin, { ...f.fields, extra: 'no' }),
    false,
  );
  for (const patch of [
    { updatedAt: 3001 },
    { json: JSON.stringify({ ...f.fields, notes: 'changed' }) },
    {
      authorization: {
        ...f.saved.authorization,
        edit: { ...f.saved.authorization.edit, fingerprint: 'f'.repeat(64) },
      },
    },
  ])
    assert.equal(
      sameWorkspaceRowImage(f.saved, { ...f.saved, ...patch }),
      false,
    );
  const expected = { ...f.saved, updatedAt: 3001 };
  await assert.rejects(
    () =>
      f.persistence.commit(
        {
          writes: [f.receiptWrite],
          assertRows: [expected],
          cursor: { expected: null, next: 'must-not-advance' },
        },
        () => {},
      ),
    /changed in another editor/,
  );
  assert.equal(
    await f.persistence.get('draft', 'workspace-commands', f.receipt.id),
    null,
  );
  assert.equal(await f.persistence.getCursor(), null);
  assert.equal(
    sameWorkspaceRowImage(
      await f.persistence.get('draft', 'leads', id(11)),
      f.saved,
    ),
    true,
  );
});

test('SQLite commits the exact receipt and terminal draft marker in one transaction', async (t) => {
  const f = await fixture(t);
  const start = f.statements.length;
  await f.persistence.commit(
    {
      writes: [f.receiptWrite],
      completeDraft: {
        expected: f.saved,
        row: f.completed,
        eligible: () => true,
      },
    },
    () => {},
  );
  assert.equal(
    sameWorkspaceRowImage(
      await f.persistence.get('draft', 'workspace-commands', f.receipt.id),
      f.receipt,
    ),
    true,
  );
  const saved = await f.persistence.get('draft', 'leads', id(11));
  assert.deepEqual(parseCompletedDraft(saved), {
    kind: 'lead-edit-completed-v1',
    submissionId: f.receipt.id,
    submittedDraftRevision: 1,
  });
  assert.equal(saved.revision, 2);
  assert.equal(saved.json.includes(f.fields.name), false);
  const writes = f.statements
    .slice(start)
    .filter((sql) => ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));
  assert.deepEqual(writes, ['BEGIN IMMEDIATE', 'COMMIT']);
});

test('a newer persisted draft suppresses only completion and retains the valid receipt', async (t) => {
  const f = await fixture(t);
  await f.store.saveDraft(
    'leads',
    id(11),
    { ...f.fields, notes: 'New unsent input' },
    1,
  );
  await f.persistence.commit(
    {
      writes: [f.receiptWrite],
      completeDraft: {
        expected: f.saved,
        row: f.completed,
        eligible: () => true,
      },
    },
    () => {},
  );
  assert.equal(
    (await f.persistence.get('draft', 'workspace-commands', f.receipt.id))
      .status,
    'confirmed',
  );
  const latest = await f.store.getDraft('leads', id(11));
  assert.equal(latest.revision, 2);
  assert.equal(latest.data.notes, 'New unsent input');
});

test('late optional input invalidation rolls back its tombstone and commits receipt only on the same SQLite connection', async (t) => {
  const f = await fixture(t);
  let eligible = true;
  let optionalWrites = 0;
  f.hooks.afterRun = (sql, params) => {
    if (
      sql.includes('INSERT INTO v3_workspace_rows') &&
      params[4] === 'leads' &&
      params[9] === 1
    ) {
      optionalWrites++;
      eligible = false;
    }
  };
  const start = f.statements.length;
  await f.persistence.commit(
    {
      writes: [f.receiptWrite],
      completeDraft: {
        expected: f.saved,
        row: f.completed,
        eligible: () => eligible,
      },
    },
    () => {},
  );
  assert.equal(optionalWrites, 1);
  assert.equal(
    sameWorkspaceRowImage(
      await f.persistence.get('draft', 'leads', id(11)),
      f.saved,
    ),
    true,
  );
  assert.equal(
    (await f.persistence.get('draft', 'workspace-commands', f.receipt.id))
      .status,
    'confirmed',
  );
  assert.deepEqual(
    f.statements
      .slice(start)
      .filter((sql) => ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql)),
    ['BEGIN IMMEDIATE', 'ROLLBACK', 'BEGIN IMMEDIATE', 'COMMIT'],
  );
});

test('scope retirement is a full rollback, never an optional receipt-only fallback', async (t) => {
  const f = await fixture(t);
  let live = true;
  f.hooks.afterRun = (sql, params) => {
    if (
      sql.includes('INSERT INTO v3_workspace_rows') &&
      params[4] === 'leads' &&
      params[9] === 1
    )
      live = false;
  };
  const start = f.statements.length;
  await assert.rejects(
    () =>
      f.persistence.commit(
        {
          writes: [f.receiptWrite],
          completeDraft: {
            expected: f.saved,
            row: f.completed,
            eligible: () => true,
          },
        },
        () => {
          if (!live) throw new Error('Synthetic owner retired');
        },
      ),
    /owner retired/,
  );
  assert.equal(
    await f.persistence.get('draft', 'workspace-commands', f.receipt.id),
    null,
  );
  assert.equal(
    sameWorkspaceRowImage(
      await f.persistence.get('draft', 'leads', id(11)),
      f.saved,
    ),
    true,
  );
  assert.deepEqual(
    f.statements
      .slice(start)
      .filter((sql) => ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql)),
    ['BEGIN IMMEDIATE', 'ROLLBACK'],
  );
});

test('completed and malformed reserved markers cannot be revived or deleted through ordinary draft APIs', async (t) => {
  const f = await fixture(t);
  await f.persistence.commit(
    {
      writes: [f.receiptWrite],
      completeDraft: {
        expected: f.saved,
        row: f.completed,
        eligible: () => true,
      },
    },
    () => {},
  );
  const state = await f.store.getDraftState('leads', id(11));
  assert.equal(state.draft, null);
  assert.equal(state.revision, 2);
  const editor = f.store.createDraftEditor('leads', id(11), state.revision);
  await assert.rejects(
    () => editor.save(f.fields),
    /submitted draft is complete/,
  );
  await assert.rejects(
    () => f.store.deleteDraft('leads', id(11), 2),
    /submitted draft is complete/,
  );
  const invalid = {
    ...f.completed,
    json: JSON.stringify({
      ...parseCompletedDraft(f.completed),
      submittedDraftRevision: 999,
    }),
  };
  await f.raw
    .prepare(
      'UPDATE v3_workspace_rows SET json = ? WHERE module = ? AND id = ?',
    )
    .run(invalid.json, 'leads', id(11));
  await assert.rejects(() => editor.save(f.fields), /Invalid completed/);
  assert.throws(() => parseCompletedDraft(invalid), /Invalid completed/);
  f.raw
    .prepare(
      'UPDATE v3_workspace_rows SET deleted = 0, json = ? WHERE module = ? AND id = ?',
    )
    .run(f.completed.json, 'leads', id(11));
  await assert.rejects(() => editor.save(f.fields), /Invalid completed/);
  await assert.rejects(
    () => f.store.deleteDraft('leads', id(11), 2),
    /Invalid completed/,
  );
});

test('ordinary deletion retains its existing revisioned recreate behavior', async (t) => {
  const f = await fixture(t);
  await f.store.deleteDraft('leads', id(11), 1);
  const state = await f.store.getDraftState('leads', id(11));
  assert.equal(state.revision, 2);
  assert.equal(state.draft, null);
  assert.equal(
    parseCompletedDraft(await f.persistence.get('draft', 'leads', id(11))),
    null,
  );
  assert.equal(
    (await f.store.saveDraft('leads', id(11), f.fields, 2)).revision,
    3,
  );
  await f.store.flush();
});

test('an older successful save cannot clear the same editor newer synchronous failed-input barrier', async (t) => {
  const f = await fixture(t);
  const reached = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.hooks.afterRun = async (sql, params) => {
    if (
      sql.includes('INSERT INTO v3_workspace_rows') &&
      params[4] === 'leads'
    ) {
      reached.resolve();
      await release.promise;
    }
  };
  const editor = f.store.createDraftEditor('leads', id(11), 1);
  const earlier = editor.save({ ...f.fields, notes: 'Earlier accepted input' });
  await reached.promise;
  try {
    assert.throws(() => editor.save({ ...f.fields, notes: 42 }), /only raw/);
  } finally {
    release.resolve();
  }
  assert.equal((await earlier).revision, 2);
  await assert.rejects(() => f.store.flush(), /previous local write failed/);
  await editor.discard();
  await f.store.flush();
  assert.equal(
    (await f.store.getDraft('leads', id(11))).data.notes,
    'Earlier accepted input',
  );
});

test('explicit discard still drains earlier accepted work after a later unqueued expired-grant rejection', async (t) => {
  const f = await fixture(t);
  const reached = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.hooks.afterRun = async (sql, params) => {
    if (
      sql.includes('INSERT INTO v3_workspace_rows') &&
      params[4] === 'leads'
    ) {
      reached.resolve();
      await release.promise;
    }
  };
  const editor = f.store.createDraftEditor('leads', id(11), 1);
  const earlier = editor
    .save({ ...f.fields, notes: 'Pending before expiry' })
    .then(
      () => false,
      () => true,
    );
  await reached.promise;
  f.edit.retire();
  await assert.rejects(() => editor.save(f.fields), /permit|retired/);
  let discarded = false;
  const discard = editor.discard().then(() => {
    discarded = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  const returnedEarly = discarded;
  release.resolve();
  assert.equal(await earlier, true);
  await discard;
  await f.store.flush();
  assert.equal(returnedEarly, false);
  assert.equal(
    sameWorkspaceRowImage(
      await f.persistence.get('draft', 'leads', id(11)),
      f.saved,
    ),
    true,
  );
});
