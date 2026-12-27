import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sameOriginal, sameScope } from './outbox.ts';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { openWorkspaceCommandStore } from './workspace-command-registry.ts';
import { WorkspaceCommandAccessError } from './workspace-command-types.ts';
import { testWorkspaceAuthority } from './workspace-test-fixture.mjs';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const moduleKey = 'workspace-commands';
const readFingerprint = 'a'.repeat(64);
const editFingerprint = 'b'.repeat(64);
const command = (n = 100, owner = scope, leadId = id(20)) => ({
  scope: { ...owner },
  id: id(n),
  operation: 'lead_edit',
  // Deliberately retain whitespace, member order, escape spelling and raw fields.
  body:
    '{\n "fields": {"notes":"किरण\\nraw \\\\ value","location":"  Pune  ",' +
    '"phone":"+91 90000 00000","name":"  Original caf\\u00e9  "}, ' +
    '"baseVersion": 7, "leadId": "' +
    leadId +
    '"\n}',
});
const receipt = (original) => {
  const body = JSON.parse(original.body);
  return {
    ...original,
    scope: { ...original.scope },
    receipt: JSON.stringify({
      operation: 'lead_edit',
      submissionId: original.id,
      leadId: body.leadId,
      baseVersion: body.baseVersion,
      committedVersion: body.baseVersion + 1,
    }),
  };
};
const deferred = () => Promise.withResolvers();
function denied() {
  throw new WorkspaceCommandAccessError();
}

// Synthetic grants test the persistence boundary, not a server issuer. The
// authenticated command-policy tests separately exercise canonical admission.
function policyFor(owner, fingerprint, configuration = {}) {
  let parentActive = true;
  let handle = {
    mode: 'command',
    editFingerprint,
    enrollmentGeneration: id(500),
    branchId: id(30),
    deniedIds: new Set(),
    ...configuration,
  };
  const captures = [];
  let onCapture;
  function assertCurrent() {
    if (!parentActive) denied();
  }
  function captured(selected) {
    return () => {
      assertCurrent();
      if (selected !== handle || selected.mode === 'none') denied();
    };
  }
  function originFor(original, selected = handle) {
    const body = JSON.parse(original.body);
    const value = {
      kind: 'lead-edit-v1',
      readFingerprint: fingerprint,
      editFingerprint: selected.editFingerprint,
      enrollmentGeneration: selected.enrollmentGeneration,
      leadId: body.leadId,
      branchId: selected.branchId,
      baseVersion: body.baseVersion,
    };
    return selected.changeOrigin ? selected.changeOrigin(value) : value;
  }
  const policy = {
    assertCurrent,
    admit(original) {
      assertCurrent();
      const selected = handle;
      if (
        selected.mode !== 'command' ||
        !sameScope(original.scope, owner) ||
        selected.deniedIds.has(original.id)
      )
        denied();
      return {
        origin: originFor(original, selected),
        assertCurrent: captured(selected),
      };
    },
    capture(action, envelope, next) {
      assertCurrent();
      const selected = handle;
      const before = envelope.entry;
      if (
        !sameScope(before.scope, owner) ||
        selected.deniedIds.has(before.id) ||
        selected.mode === 'none'
      )
        denied();
      const sameOrigin =
        JSON.stringify(envelope.origin) ===
        JSON.stringify(originFor(before, selected));
      if (selected.mode === 'command' && !sameOrigin) denied();
      if (
        selected.mode === 'recovery' &&
        (!['sending', 'unknown', 'confirmed'].includes(before.state) ||
          !['read', 'hold', 'confirm'].includes(action))
      )
        denied();
      if (action === 'retry') denied();
      if (next && !sameOriginal(before, next)) denied();
      if (action === 'dispatch') {
        if (before.state !== 'queued' || before.attempts !== 0) denied();
        if (next && (next.state !== 'sending' || next.attempts !== 1)) denied();
      }
      if (
        action === 'hold' &&
        (before.state !== 'sending' || next?.state !== 'unknown')
      )
        denied();
      if (
        action === 'cancel' &&
        (before.state !== 'queued' ||
          before.attempts !== 0 ||
          next?.state !== 'cancelled')
      )
        denied();
      if (action === 'confirm') {
        if (
          !['sending', 'unknown', 'confirmed'].includes(before.state) ||
          next?.state !== 'confirmed'
        )
          denied();
        const exact = receipt({
          scope: before.scope,
          id: before.id,
          operation: before.operation,
          body: before.body,
        });
        if (next.receipt !== exact.receipt) denied();
      }
      const guard = captured(selected);
      captures.push({ action, id: before.id, next: next?.state });
      onCapture?.(action, envelope, next);
      return guard;
    },
    captureDraftCompletion(envelope) {
      assertCurrent();
      const selected = handle;
      if (
        !selected.completion ||
        envelope.version !== 2 ||
        !envelope.submittedDraft ||
        envelope.origin.readFingerprint !== fingerprint ||
        envelope.origin.enrollmentGeneration !==
          selected.enrollmentGeneration ||
        envelope.origin.branchId !== selected.branchId ||
        !['command', 'recovery'].includes(selected.mode)
      )
        return null;
      return captured(selected);
    },
    captureDraftHandoff(envelope) {
      assertCurrent();
      const selected = handle;
      const body = JSON.parse(envelope.entry.body);
      if (
        !selected.completion ||
        selected.mode !== 'command' ||
        envelope.version !== 2 ||
        !envelope.submittedDraft ||
        envelope.entry.state !== 'confirmed' ||
        envelope.entry.receipt !== receipt(envelope.entry).receipt ||
        selected.baseVersion !== body.baseVersion + 1
      )
        denied();
      return {
        origin: {
          ...originFor(envelope.entry, selected),
          baseVersion: selected.baseVersion,
        },
        fields: { ...(selected.fields ?? body.fields) },
        assertCurrent: captured(selected),
      };
    },
  };
  return {
    policy,
    captures,
    originFor,
    renew(overrides = {}) {
      handle = { ...handle, ...overrides };
    },
    retire() {
      parentActive = false;
    },
    setCaptureHook(callback) {
      onCapture = callback;
    },
  };
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-workspace-command-'));
  const file = join(directory, 'workspace.sqlite');
  const workspaces = [];
  t.after(async () => {
    for (const workspace of workspaces)
      await workspace.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  async function open(configuration = {}) {
    const owner = configuration.scope ?? scope;
    const fingerprint = configuration.fingerprint ?? readFingerprint;
    let readAuthority = testWorkspaceAuthority(owner, {
      fingerprint,
      issuedAt: configuration.issuedAt ?? 0,
      ...(configuration.capabilities
        ? { capabilities: configuration.capabilities }
        : {}),
    });
    const options = {
      scope: { ...owner },
      access: {
        kind: 'verified',
        fingerprint,
        getAuthority: () => readAuthority,
      },
      now: () => 1000,
    };
    const raw = new DatabaseSync(file);
    const hooks = {};
    const scans = [];
    const executor = {
      async exec(sql) {
        await hooks.beforeExec?.(sql);
        raw.exec(sql);
        await hooks.afterExec?.(sql);
      },
      async run(sql, ...params) {
        await hooks.beforeRun?.(sql, params);
        raw.prepare(sql).run(...params);
        await hooks.afterRun?.(sql, params);
      },
      async get(sql, ...params) {
        const value = raw.prepare(sql).get(...params) ?? null;
        await hooks.afterGet?.(sql, params, value);
        return value;
      },
      async all(sql, ...params) {
        const rows = raw.prepare(sql).all(...params);
        if (sql.includes('v3_workspace_rows'))
          scans.push({ sql, params, count: rows.length });
        await hooks.afterAll?.(sql, params, rows);
        return rows;
      },
    };
    const driver = createSerializedWorkspaceDriver(executor, async () =>
      raw.close(),
    );
    const persistence = await createSqliteWorkspacePersistence(driver, options);
    const workspace = createWorkspaceStore(persistence, options);
    workspaces.push(workspace);
    const grants = policyFor(owner, fingerprint, configuration.policy);
    const commands = openWorkspaceCommandStore(
      workspace,
      options,
      grants.policy,
    );
    const saved = (key) =>
      raw
        .prepare(
          `SELECT * FROM v3_workspace_rows WHERE namespace = 'verified' AND user_id = ? AND organization_id = ? AND kind = 'draft' AND module = ? AND id = ?`,
        )
        .get(owner.userId, owner.organizationId, moduleKey, key);
    return {
      raw,
      file,
      workspace,
      commands,
      grants,
      hooks,
      scans,
      saved,
      options,
      revokeRead() {
        readAuthority = null;
      },
    };
  }
  return { open, file };
}
function commandWrite(sql, params) {
  return (
    sql.includes('INSERT INTO v3_workspace_rows') && params[4] === moduleKey
  );
}
function commandRead(sql, params) {
  return (
    sql.startsWith('SELECT') &&
    sql.includes('v3_workspace_rows') &&
    params[4] === moduleKey
  );
}
function rawDraft(f, leadId = id(20)) {
  return f.raw
    .prepare(
      "SELECT * FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='leads' AND id=?",
    )
    .get(leadId);
}
function admitDraft(f, original = command()) {
  const admission = f.grants.policy.admit(original);
  const origin = admission.origin;
  return f.workspace.admitLeadDraft({
    readOptions: f.options,
    leadId: origin.leadId,
    branchId: origin.branchId,
    metadata: {
      kind: origin.kind,
      fingerprint: origin.editFingerprint,
      enrollmentGeneration: origin.enrollmentGeneration,
      baseVersion: origin.baseVersion,
    },
    assertCurrent: admission.assertCurrent,
    subscribeRetirement: () => () => {},
  });
}
async function saveLinkedDraft(f, original = command()) {
  const grant = admitDraft(f, original);
  const body = JSON.parse(original.body);
  const before = await f.workspace.getDraftState('leads', body.leadId);
  const saved = await f.workspace.saveDraft(
    'leads',
    body.leadId,
    body.fields,
    before.revision,
  );
  return { grant, saved, fields: body.fields, original };
}

test('immutable workspace command retains exact raw original and origin across durable reopen', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  const original = command();
  assert.equal(first.workspace.hasEverAdmittedEdit, false);
  const accepted = first.commands.enqueue(original);
  assert.equal(first.workspace.hasEverAdmittedEdit, true);
  original.body = '{}';
  original.scope.userId = id(99);
  const queued = await accepted;
  assert.equal(queued.body, command().body);
  assert.equal(queued.scope.userId, scope.userId);
  assert.ok(Object.isFrozen(queued) && Object.isFrozen(queued.scope));
  const saved = first.saved(queued.id);
  assert.equal(saved.revision, 1);
  assert.equal(saved.status, 'queued');
  assert.deepEqual(JSON.parse(saved.authorization_json), {
    fingerprint: readFingerprint,
  });
  const retained = JSON.parse(saved.json);
  assert.deepEqual(Object.keys(retained).sort(), [
    'entry',
    'origin',
    'submittedDraft',
    'version',
  ]);
  assert.equal(retained.version, 2);
  assert.equal(retained.submittedDraft, null);
  assert.deepEqual(retained.origin, first.grants.originFor(command()));
  assert.equal(saved.json.includes('Original'), true);
  // This Node fixture proves SQLite/CAS behavior; native SQLCipher and browser
  // encryption use the existing persistence path and are separate gates.
  assert.equal(
    first.raw
      .prepare("SELECT name FROM sqlite_master WHERE name = 'v3_outbox'")
      .get(),
    undefined,
  );
  await first.workspace.flush();
  await first.workspace.close();
  const reopened = await open();
  assert.deepEqual(await reopened.commands.get(queued.id), queued);
  assert.deepEqual(await reopened.commands.enqueue(command()), queued);
  assert.equal(reopened.saved(queued.id).revision, 1);
});

test('enqueue retains an exact submitted-draft link without changing the raw original', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  const retained = JSON.parse(f.saved(draft.original.id).json);
  assert.equal(retained.version, 2);
  assert.deepEqual(retained.submittedDraft, { revision: draft.saved.revision });
  assert.equal(retained.entry.body, draft.original.body);
  assert.equal(rawDraft(f).revision, draft.saved.revision);
});

test('a different raw draft is retained without inventing a submitted-draft link', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  const newer = { ...draft.fields, notes: '  Not the submitted raw notes  ' };
  await f.workspace.saveDraft('leads', id(20), newer, draft.saved.revision);
  const before = rawDraft(f);
  await f.commands.enqueue(draft.original);
  assert.equal(
    JSON.parse(f.saved(draft.original.id).json).submittedDraft,
    null,
  );
  await f.commands.claim(draft.original.id, 1000);
  await f.commands.confirm(receipt(draft.original));
  assert.deepEqual(rawDraft(f), before);
  assert.equal(f.saved(draft.original.id).status, 'confirmed');
});

test('link capture asserts the draft image atomically against another owner save before enqueue commit', async (t) => {
  const { open } = fixture(t);
  const first = await open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(first);
  const second = await open({ policy: { completion: true } });
  admitDraft(second);
  const reached = deferred();
  const release = deferred();
  t.after(() => release.resolve());
  let paused = false;
  first.hooks.afterGet = async (sql, params) => {
    if (!paused && sql.includes('v3_workspace_rows') && params[4] === 'leads') {
      paused = true;
      reached.resolve();
      await release.promise;
    }
  };
  const pending = first.commands
    .enqueue(draft.original)
    .catch((error) => error);
  await reached.promise;
  const updated = {
    ...draft.fields,
    notes: 'Other editor saved during capture',
  };
  await second.workspace.saveDraft(
    'leads',
    id(20),
    updated,
    draft.saved.revision,
  );
  release.resolve();
  assert.equal((await pending).name, 'WorkspaceDraftConflictError');
  assert.equal(first.saved(draft.original.id), undefined);
  assert.deepEqual(JSON.parse(rawDraft(first).json), updated);
});

test('confirmation completes only the linked draft and terminal marker rejects old-grant reread writes', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  await f.commands.claim(draft.original.id, 1000);
  const result = await f.commands.confirm(receipt(draft.original));
  assert.equal(result.state, 'confirmed');
  const completed = rawDraft(f);
  assert.equal(completed.deleted, 1);
  assert.equal(completed.revision, draft.saved.revision + 1);
  assert.deepEqual(JSON.parse(completed.json), {
    kind: 'lead-edit-completed-v1',
    submissionId: draft.original.id,
    submittedDraftRevision: draft.saved.revision,
  });
  const reread = await f.workspace.getDraftState('leads', id(20));
  assert.equal(reread.draft, null);
  assert.equal(reread.revision, completed.revision);
  await assert.rejects(
    f.workspace.saveDraft('leads', id(20), draft.fields, reread.revision),
    { name: 'WorkspaceDraftCompletedError' },
  );
  await assert.rejects(
    f.workspace.deleteDraft('leads', id(20), reread.revision),
    {
      name: 'WorkspaceDraftCompletedError',
    },
  );
  assert.deepEqual(rawDraft(f), completed);
  assert.equal(
    JSON.parse(f.saved(draft.original.id).json).entry.body,
    draft.original.body,
  );
});

for (const kind of ['new-values', 'same-values']) {
  test(`confirmation preserves a newer draft revision with ${kind}`, async (t) => {
    const f = await fixture(t).open({ policy: { completion: true } });
    const draft = await saveLinkedDraft(f);
    await f.commands.enqueue(draft.original);
    await f.commands.claim(draft.original.id, 1000);
    const data =
      kind === 'same-values'
        ? draft.fields
        : { ...draft.fields, notes: '  Raw input accepted after submission  ' };
    await f.workspace.saveDraft('leads', id(20), data, draft.saved.revision);
    const before = rawDraft(f);
    await f.commands.confirm(receipt(draft.original));
    assert.equal(f.saved(draft.original.id).status, 'confirmed');
    assert.deepEqual(rawDraft(f), before);
  });
}

test('optional completion mismatch during commit preserves the concurrent draft and still records receipt', async (t) => {
  const { open } = fixture(t);
  const first = await open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(first);
  await first.commands.enqueue(draft.original);
  await first.commands.claim(draft.original.id, 1000);
  const second = await open({ policy: { completion: true } });
  admitDraft(second);
  const reached = deferred();
  const release = deferred();
  t.after(() => release.resolve());
  let paused = false;
  first.hooks.afterGet = async (sql, params) => {
    if (!paused && sql.includes('v3_workspace_rows') && params[4] === 'leads') {
      paused = true;
      reached.resolve();
      await release.promise;
    }
  };
  const pending = first.commands.confirm(receipt(draft.original));
  await reached.promise;
  const newer = { ...draft.fields, name: 'New accepted input' };
  await second.workspace.saveDraft(
    'leads',
    id(20),
    newer,
    draft.saved.revision,
  );
  release.resolve();
  assert.equal((await pending).state, 'confirmed');
  assert.deepEqual(JSON.parse(rawDraft(first).json), newer);
  assert.equal(rawDraft(first).deleted, 0);
  assert.equal(first.saved(draft.original.id).status, 'confirmed');
});

test('failed newer editor input skips completion while retaining receipt and its failure barrier', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  await f.commands.claim(draft.original.id, 1000);
  const editor = f.workspace.createDraftEditor(
    'leads',
    id(20),
    draft.saved.revision,
  );
  assert.throws(() => editor.save({ ...draft.fields, name: 12 }), /raw name/);
  const before = rawDraft(f);
  assert.equal(
    (await f.commands.confirm(receipt(draft.original))).state,
    'confirmed',
  );
  assert.deepEqual(rawDraft(f), before);
  await assert.rejects(f.workspace.flush(), /previous local write failed/);
  await editor.discard();
  await f.workspace.flush();
  // Explicitly recording this already-known exact receipt may finish the
  // unmodified linked draft. It performs no HTTP or replay operation.
  await f.commands.confirm(receipt(draft.original));
  assert.equal(rawDraft(f).deleted, 1);
});

test('new input during optional SQL write suppresses only completion, never the canonical receipt', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  await f.commands.claim(draft.original.id, 1000);
  const editor = f.workspace.createDraftEditor(
    'leads',
    id(20),
    draft.saved.revision,
  );
  const before = rawDraft(f);
  let invalidated = false;
  f.hooks.afterRun = (sql, params) => {
    if (
      !invalidated &&
      sql.includes('INSERT INTO v3_workspace_rows') &&
      params[4] === 'leads'
    ) {
      invalidated = true;
      assert.throws(
        () => editor.save({ ...draft.fields, notes: 5 }),
        /raw name/,
      );
    }
  };
  assert.equal(
    (await f.commands.confirm(receipt(draft.original))).state,
    'confirmed',
  );
  assert.equal(invalidated, true);
  assert.deepEqual(rawDraft(f), before);
  assert.equal(f.saved(draft.original.id).status, 'confirmed');
  await assert.rejects(f.workspace.flush(), /previous local write failed/);
  await editor.discard();
});

test('fresh exact grant consumes completed tombstone once and preserves the original receipt', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  await f.commands.claim(draft.original.id, 1000);
  await f.commands.confirm(receipt(draft.original));
  const retained = JSON.parse(f.saved(draft.original.id).json);
  const freshFields = { ...draft.fields, notes: 'Fresh canonical baseline' };
  f.grants.renew({
    baseVersion: 8,
    editFingerprint: 'c'.repeat(64),
    fields: freshFields,
  });
  const freshOriginal = {
    ...command(101),
    body: JSON.stringify({
      ...JSON.parse(command(101).body),
      baseVersion: 8,
      fields: freshFields,
    }),
  };
  admitDraft(f, freshOriginal);
  assert.equal(await f.commands.beginDraftAfterConfirmation(id(20)), true);
  const fresh = await f.workspace.getDraftState('leads', id(20));
  assert.equal(fresh.revision, draft.saved.revision + 2);
  assert.deepEqual(fresh.draft.data, freshFields);
  assert.equal(await f.commands.beginDraftAfterConfirmation(id(20)), false);
  assert.deepEqual(JSON.parse(f.saved(draft.original.id).json), retained);
  // An authorized historical confirmation cannot erase the fresh n+2 image.
  f.grants.renew({ mode: 'recovery' });
  await f.commands.confirm(receipt(draft.original));
  assert.equal(rawDraft(f).revision, draft.saved.revision + 2);
  assert.deepEqual(JSON.parse(rawDraft(f).json), freshFields);
});

for (const changed of ['generation', 'branch', 'base']) {
  test(`fresh baseline handoff refuses changed ${changed} without modifying the marker`, async (t) => {
    const f = await fixture(t).open({ policy: { completion: true } });
    const draft = await saveLinkedDraft(f);
    await f.commands.enqueue(draft.original);
    await f.commands.claim(draft.original.id, 1000);
    await f.commands.confirm(receipt(draft.original));
    const before = rawDraft(f);
    f.grants.renew({
      baseVersion: changed === 'base' ? 9 : 8,
      editFingerprint: 'c'.repeat(64),
      ...(changed === 'generation' ? { enrollmentGeneration: id(501) } : {}),
      ...(changed === 'branch' ? { branchId: id(31) } : {}),
    });
    await assert.rejects(
      f.commands.beginDraftAfterConfirmation(id(20)),
      WorkspaceCommandAccessError,
    );
    assert.deepEqual(rawDraft(f), before);
    assert.equal(f.saved(draft.original.id).status, 'confirmed');
  });
}

test('legacy v1 remains recoverable without retroactively inventing a completion link', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  const { submittedDraft, ...old } = JSON.parse(
    f.saved(draft.original.id).json,
  );
  assert.equal(submittedDraft.revision, draft.saved.revision);
  f.raw
    .prepare('UPDATE v3_workspace_rows SET json=? WHERE module=? AND id=?')
    .run(JSON.stringify({ ...old, version: 1 }), moduleKey, draft.original.id);
  const before = rawDraft(f);
  await f.commands.claim(draft.original.id, 1000);
  f.grants.renew({ mode: 'recovery' });
  await f.commands.confirm(receipt(draft.original));
  assert.deepEqual(rawDraft(f), before);
  assert.equal(JSON.parse(f.saved(draft.original.id).json).version, 1);
  assert.equal(await f.commands.beginDraftAfterConfirmation(id(20)), false);
});

test('a marker cannot consume another edit origin even with matching lead, revision and committed base', async (t) => {
  const f = await fixture(t).open({ policy: { completion: true } });
  const draft = await saveLinkedDraft(f);
  await f.commands.enqueue(draft.original);
  await f.commands.claim(draft.original.id, 1000);
  await f.commands.confirm(receipt(draft.original));
  const completed = rawDraft(f);
  const metadata = JSON.parse(completed.authorization_json);
  metadata.edit.fingerprint = 'e'.repeat(64);
  f.raw
    .prepare(
      "UPDATE v3_workspace_rows SET authorization_json=? WHERE module='leads' AND id=?",
    )
    .run(JSON.stringify(metadata), id(20));
  const before = rawDraft(f);
  f.grants.renew({ baseVersion: 8, editFingerprint: 'c'.repeat(64) });
  const freshOriginal = {
    ...command(101),
    body: JSON.stringify({ ...JSON.parse(command(101).body), baseVersion: 8 }),
  };
  admitDraft(f, freshOriginal);
  await assert.rejects(
    f.commands.beginDraftAfterConfirmation(id(20)),
    /Invalid retained workspace command/,
  );
  assert.deepEqual(rawDraft(f), before);
  assert.equal(f.saved(draft.original.id).status, 'confirmed');
});

test('same ID cannot replace either the immutable raw body or its admitted origin', async (t) => {
  const f = await fixture(t).open();
  const original = command();
  const queued = await f.commands.enqueue(original);
  const before = f.saved(original.id).json;
  await assert.rejects(
    f.commands.enqueue({
      ...original,
      body: JSON.stringify(JSON.parse(original.body)),
    }),
    /another original or origin/,
  );
  assert.equal(f.saved(original.id).json, before);
  await assert.rejects(f.workspace.flush(), /previous local write/);
  assert.deepEqual(await f.commands.enqueue(original), queued);
  await f.workspace.flush();
  f.grants.renew({ editFingerprint: 'c'.repeat(64) });
  await assert.rejects(
    f.commands.enqueue(original),
    /another original or origin/,
  );
  assert.equal(f.saved(original.id).json, before);
});

test('generic verified workspace APIs cannot read or modify the reserved command module', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  assert.equal(f.workspace.can('draft:read', moduleKey), false);
  assert.equal(f.workspace.can('draft:write', moduleKey), false);
  await assert.rejects(
    f.workspace.getDraft(moduleKey, command().id),
    /permit|denied/i,
  );
  await assert.rejects(f.workspace.listDrafts(moduleKey), /permit|denied/i);
  await assert.rejects(
    f.workspace.saveDraft(moduleKey, command().id, { body: 'replacement' }, 1),
    /permit|denied/i,
  );
  await assert.rejects(
    f.workspace.deleteDraft(moduleKey, command().id, 1),
    /permit|denied/i,
  );
  assert.equal((await f.commands.get(command().id)).body, command().body);
});

test('every state transition retains original, attempt and exact receipt identities', async (t) => {
  const f = await fixture(t).open();
  const original = command();
  await f.commands.enqueue(original);
  const candidate = await f.commands.next(1000);
  assert.equal(candidate.id, original.id);
  const sending = await f.commands.claim(original.id, 1000);
  assert.equal(sending.state, 'sending');
  assert.equal(sending.attempts, 1);
  await assert.rejects(f.commands.hold(original.id, 2), /attempt/);
  const unknown = await f.commands.hold(original.id, 1);
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.body, original.body);
  assert.equal(await f.commands.next(2000), null);
  await assert.rejects(
    f.commands.confirm({
      ...receipt(original),
      body: JSON.stringify(JSON.parse(original.body)),
    }),
    /match original/,
  );
  const confirmed = await f.commands.confirm(receipt(original));
  assert.equal(confirmed.state, 'confirmed');
  assert.equal(confirmed.receipt, receipt(original).receipt);
  assert.equal(confirmed.attempts, 1);
  assert.equal(f.saved(original.id).revision, 4);
  assert.deepEqual(await f.commands.confirm(receipt(original)), confirmed);
  assert.equal(f.saved(original.id).revision, 4);
  assert.deepEqual(
    f.grants.captures.map(({ action }) => action),
    ['read', 'dispatch', 'dispatch', 'hold', 'confirm', 'confirm'],
  );
});

test('sending and unknown survive reopen; missing receipt or a new scan never authorizes replay', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  for (const n of [100, 101]) {
    await first.commands.enqueue(command(n));
    await first.commands.claim(id(n), 1000);
  }
  await first.commands.hold(id(101), 1);
  await first.workspace.close();
  const reopened = await open();
  assert.equal((await reopened.commands.get(id(100))).state, 'sending');
  assert.equal((await reopened.commands.get(id(101))).state, 'unknown');
  assert.equal(await reopened.commands.next(9000), null);
  await assert.rejects(
    reopened.commands.retryProvenUncommitted(id(100), 1, 9000),
    WorkspaceCommandAccessError,
  );
  await assert.rejects(reopened.commands.claim(id(100), 9000), /eligible/);
  await assert.rejects(reopened.commands.cancel(id(101)), /never dispatched/);
  assert.equal(reopened.saved(id(100)).revision, 2);
  assert.equal(reopened.saved(id(101)).revision, 3);
});

test('only an undispatched command can be cancelled, without removing its row', async (t) => {
  const f = await fixture(t).open();
  const queued = await f.commands.enqueue(command());
  const cancelled = await f.commands.cancel(queued.id);
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelled.attempts, 0);
  assert.equal(cancelled.body, queued.body);
  assert.equal(f.saved(queued.id).deleted, 0);
  assert.equal(f.saved(queued.id).revision, 2);
  assert.deepEqual(await f.commands.enqueue(command()), cancelled);
  await assert.rejects(f.commands.claim(queued.id, 1000), /eligible/);
});

test('an explicit current recovery grant confirms an old origin without changing that origin', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  await first.commands.claim(id(100), 1000);
  await first.commands.hold(id(100), 1);
  await first.commands.enqueue(command(101));
  const oldOrigin = JSON.parse(first.saved(id(100)).json).origin;
  await first.workspace.close();
  const recovered = await open({
    fingerprint: 'c'.repeat(64),
    issuedAt: 100,
    policy: { mode: 'recovery', editFingerprint: 'd'.repeat(64) },
  });
  assert.equal((await recovered.commands.get(id(100))).state, 'unknown');
  await assert.rejects(
    recovered.commands.get(id(101)),
    WorkspaceCommandAccessError,
  );
  await assert.rejects(
    recovered.commands.enqueue(command(102)),
    WorkspaceCommandAccessError,
  );
  await assert.rejects(
    recovered.commands.claim(id(101), 1000),
    WorkspaceCommandAccessError,
  );
  const confirmed = await recovered.commands.confirm(receipt(command()));
  assert.equal(confirmed.state, 'confirmed');
  const retained = recovered.saved(id(100));
  assert.deepEqual(JSON.parse(retained.json).origin, oldOrigin);
  assert.equal(JSON.parse(retained.json).entry.body, command().body);
  assert.deepEqual(JSON.parse(retained.authorization_json), {
    fingerprint: 'c'.repeat(64),
  });
  assert.deepEqual(
    (await recovered.commands.inspectNext()).entries.map((value) => value.id),
    [id(100)],
  );
});

test('reopened receipt transition is sticky before a failed write and preserves its retained original', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  await first.commands.claim(id(100), 1000);
  await first.commands.hold(id(100), 1);
  const original = JSON.parse(first.saved(id(100)).json);
  await first.workspace.close();
  const recovered = await open({
    fingerprint: 'c'.repeat(64),
    issuedAt: 100,
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read', 'projection:replace', 'projection:delta'],
      },
    ],
    policy: { mode: 'recovery', editFingerprint: 'd'.repeat(64) },
  });
  assert.equal(recovered.workspace.hasEverAdmittedEdit, false);
  await recovered.commands.get(id(100));
  await recovered.commands.inspectNext();
  assert.equal(recovered.workspace.hasEverAdmittedEdit, false);
  let stickyAtWrite = false;
  recovered.hooks.beforeRun = (sql, params) => {
    if (commandWrite(sql, params)) {
      stickyAtWrite = recovered.workspace.hasEverAdmittedEdit;
      throw new Error('Synthetic historical receipt storage failure');
    }
  };
  await assert.rejects(
    recovered.commands.confirm(receipt(command())),
    /historical receipt storage failure/,
  );
  assert.equal(stickyAtWrite, true);
  assert.equal(recovered.workspace.hasEverAdmittedEdit, true);
  assert.deepEqual(JSON.parse(recovered.saved(id(100)).json), original);
  await assert.rejects(recovered.workspace.flush(), /previous local write/);
  recovered.hooks.beforeRun = undefined;
  await recovered.commands.confirm(receipt(command()));
  await recovered.workspace.flush();
  recovered.grants.renew({ mode: 'none' });
  assert.equal(recovered.workspace.hasEverAdmittedEdit, true);
  assert.deepEqual(
    JSON.parse(recovered.saved(id(100)).json).origin,
    original.origin,
  );
});

test('denied historical transitions do not mark an owner as having admitted command writes', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  await first.commands.claim(id(100), 1000);
  await first.commands.hold(id(100), 1);
  await first.workspace.close();
  const recovered = await open({
    fingerprint: 'c'.repeat(64),
    issuedAt: 100,
    policy: { mode: 'recovery', deniedIds: new Set([id(100)]) },
  });
  assert.equal(recovered.workspace.hasEverAdmittedEdit, false);
  await assert.rejects(
    recovered.commands.confirm(receipt(command())),
    WorkspaceCommandAccessError,
  );
  await assert.rejects(
    recovered.commands.enqueue(command(101)),
    WorkspaceCommandAccessError,
  );
  assert.equal(recovered.workspace.hasEverAdmittedEdit, false);
  assert.equal(recovered.saved(id(100)).status, 'unknown');
  assert.equal(recovered.saved(id(101)), undefined);
});

test('authorized recovery preparation keeps sticky history when its captured grant retires before the write', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  await first.commands.claim(id(100), 1000);
  await first.commands.hold(id(100), 1);
  await first.workspace.close();
  const recovered = await open({
    fingerprint: 'c'.repeat(64),
    issuedAt: 100,
    policy: { mode: 'recovery', editFingerprint: 'd'.repeat(64) },
  });
  const original = recovered.saved(id(100)).json;
  assert.equal(recovered.workspace.hasEverAdmittedEdit, false);
  recovered.grants.setCaptureHook((action) => {
    if (action === 'confirm')
      queueMicrotask(() => recovered.grants.renew({ mode: 'none' }));
  });
  await assert.rejects(
    recovered.commands.confirm(receipt(command())),
    WorkspaceCommandAccessError,
  );
  assert.equal(recovered.workspace.hasEverAdmittedEdit, true);
  assert.equal(recovered.workspace.isActive(), true);
  assert.equal(recovered.saved(id(100)).json, original);
  assert.equal(recovered.saved(id(100)).status, 'unknown');
  await assert.rejects(recovered.workspace.flush(), /previous local write/);
});

test('inspection restart resets continuation only when its serialized read begins', async (t) => {
  const f = await fixture(t).open();
  for (let n = 100; n < 170; n++) await f.commands.enqueue(command(n));
  const paused = deferred();
  const release = deferred();
  let armed = true;
  f.scans.length = 0;
  f.hooks.afterAll = async (sql) => {
    if (armed && sql.includes('v3_workspace_rows')) {
      armed = false;
      paused.resolve();
      await release.promise;
    }
  };
  const first = f.commands.inspectNext();
  await paused.promise;
  const restarted = f.commands.inspectNext(true);
  const following = f.commands.inspectNext();
  const scansBeforeRelease = f.scans.length;
  release.resolve();
  const [initialPage, restartedPage, lastPage] = await Promise.all([
    first,
    restarted,
    following,
  ]);
  assert.equal(scansBeforeRelease, 1);
  assert.deepEqual(
    initialPage.entries.map((entry) => entry.id),
    Array.from({ length: 64 }, (_, i) => id(100 + i)),
  );
  assert.deepEqual(restartedPage, initialPage);
  assert.deepEqual(
    lastPage.entries.map((entry) => entry.id),
    Array.from({ length: 6 }, (_, i) => id(164 + i)),
  );
  assert.equal(initialPage.done, false);
  assert.equal(lastPage.done, true);
  assert.deepEqual(
    f.scans.map((scan) => scan.count),
    [64, 64, 6],
  );
  assert.equal(f.saved(id(100)).revision, 1);
  assert.equal(f.saved(id(169)).status, 'queued');
});

test('inspection rejects invalid restart flags without resetting the next authorized page', async (t) => {
  const f = await fixture(t).open();
  for (let n = 100; n < 170; n++) await f.commands.enqueue(command(n));
  assert.equal((await f.commands.inspectNext()).entries.length, 64);
  const scanned = f.scans.length;
  for (const restart of [null, 0, 1, 'true', {}])
    await assert.rejects(f.commands.inspectNext(restart), /inspection restart/);
  assert.equal(f.scans.length, scanned);
  const continuation = await f.commands.inspectNext(false);
  assert.deepEqual(
    continuation.entries.map((entry) => entry.id),
    Array.from({ length: 6 }, (_, i) => id(164 + i)),
  );
  assert.equal(continuation.done, true);
  assert.equal((await f.commands.inspectNext(true)).entries[0].id, id(100));
});

test('CAS arbitrates a transition that races another real SQLite connection', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  const second = await open();
  const paused = deferred();
  const release = deferred();
  let reads = 0;
  first.hooks.afterGet = async (sql, params) => {
    if (commandRead(sql, params) && ++reads === 2) {
      paused.resolve();
      await release.promise;
    }
  };
  const stale = first.commands.claim(id(100), 1000);
  const rejected = assert.rejects(
    stale,
    /changed in another editor|Stale retained/,
  );
  await paused.promise;
  const accepted = await second.commands.claim(id(100), 1000);
  release.resolve();
  await rejected;
  assert.equal(accepted.attempts, 1);
  assert.equal(first.saved(id(100)).revision, 2);
  assert.equal((await first.commands.get(id(100))).attempts, 1);
});

test('retirement after the SQL row write but before COMMIT rolls back the entire transition', async (t) => {
  const { open, file } = fixture(t);
  const f = await open();
  await f.commands.enqueue(command());
  let closing;
  f.hooks.afterRun = (sql, params) => {
    if (commandWrite(sql, params)) closing = f.workspace.close();
  };
  await assert.rejects(
    f.commands.claim(id(100), 1000),
    /closed|unavailable|retired/i,
  );
  await closing;
  const probe = new DatabaseSync(file);
  try {
    const row = probe
      .prepare(
        'SELECT status, revision, json FROM v3_workspace_rows WHERE module = ?',
      )
      .get(moduleKey);
    assert.equal(row.status, 'queued');
    assert.equal(row.revision, 1);
    assert.equal(JSON.parse(row.json).entry.attempts, 0);
  } finally {
    probe.close();
  }
});

test('renewal cannot rescue an already accepted grant during the SQL transaction', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  let renewed = false;
  f.hooks.afterRun = (sql, params) => {
    if (commandWrite(sql, params) && !renewed) {
      renewed = true;
      f.grants.renew();
    }
  };
  await assert.rejects(
    f.commands.claim(id(100), 1000),
    WorkspaceCommandAccessError,
  );
  assert.equal(f.saved(id(100)).revision, 1);
  assert.equal((await f.commands.get(id(100))).state, 'queued');
  const current = await f.commands.claim(id(100), 1000);
  assert.equal(current.attempts, 1);
  await f.workspace.flush();
});

test('enqueue captures its exact grant before joining the common workspace queue', async (t) => {
  const f = await fixture(t).open();
  const paused = deferred();
  const release = deferred();
  f.hooks.afterRun = async (sql, params) => {
    if (sql.includes('v3_workspace_meta') && params.includes('sync_enabled')) {
      paused.resolve();
      await release.promise;
    }
  };
  const prior = f.workspace.setSyncEnabled(true);
  await paused.promise;
  const accepted = f.commands.enqueue(command());
  const rejected = assert.rejects(accepted, WorkspaceCommandAccessError);
  f.grants.renew();
  release.resolve();
  await prior;
  await rejected;
  assert.equal(f.saved(id(100)), undefined);
  assert.equal(f.workspace.hasEverAdmittedEdit, true);
  await assert.rejects(f.workspace.flush(), /previous local write/);
  await f.commands.enqueue(command());
  await f.workspace.flush();
});

test('late grant retirement hides a committed result without inventing rollback or replay', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  let armed = true;
  const stop = f.workspace.subscribe(() => {
    if (armed) {
      armed = false;
      f.grants.renew({ mode: 'recovery' });
    }
  });
  await assert.rejects(
    f.commands.claim(id(100), 1000),
    WorkspaceCommandAccessError,
  );
  stop();
  assert.equal(f.saved(id(100)).status, 'sending');
  assert.equal(f.saved(id(100)).revision, 2);
  assert.equal((await f.commands.get(id(100))).attempts, 1);
  assert.equal(await f.commands.next(1000), null);
});

test('shared workspace flush waits for accepted command writes and preserves their failure barrier', async (t) => {
  const f = await fixture(t).open();
  const paused = deferred();
  const release = deferred();
  f.hooks.afterRun = async (sql, params) => {
    if (commandWrite(sql, params)) {
      paused.resolve();
      await release.promise;
    }
  };
  const accepted = f.commands.enqueue(command());
  let flushed = false;
  const flushing = f.workspace.flush().then(() => {
    flushed = true;
  });
  await paused.promise;
  assert.equal(flushed, false);
  release.resolve();
  await Promise.all([accepted, flushing]);
  assert.equal(flushed, true);
  let fail = true;
  f.hooks.afterRun = (sql, params) => {
    if (commandWrite(sql, params) && fail) {
      fail = false;
      throw new Error('Synthetic command disk failure');
    }
  };
  await assert.rejects(f.commands.enqueue(command(101)), /disk failure/);
  assert.equal(f.saved(id(101)), undefined);
  await f.workspace.setSyncEnabled(true);
  await assert.rejects(f.workspace.flush(), /previous local write/);
  await f.commands.enqueue(command(101));
  await f.workspace.flush();
});

test('workspace flush includes a confirmation paused in its private authority pre-read', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  await f.commands.claim(id(100), 1000);
  await f.commands.hold(id(100), 1);
  const paused = deferred();
  const release = deferred();
  let armed = true;
  f.hooks.afterGet = async (sql, params) => {
    if (commandRead(sql, params) && armed) {
      armed = false;
      paused.resolve();
      await release.promise;
    }
  };
  const confirmation = f.commands.confirm(receipt(command()));
  await paused.promise;
  let flushed = false;
  const flushing = f.workspace.flush().then(() => {
    flushed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  const completedBeforePreparation = flushed;
  release.resolve();
  await Promise.all([confirmation, flushing]);
  assert.equal(completedBeforePreparation, false);
  assert.equal(f.saved(id(100)).status, 'confirmed');
});

test('a failed transition pre-read stays in the drain and a same-ID draft discard cannot clear it', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  let fail = true;
  f.hooks.afterGet = (sql, params) => {
    if (commandRead(sql, params) && fail) {
      fail = false;
      throw new Error('Synthetic private command read failure');
    }
  };
  await assert.rejects(
    f.commands.claim(id(100), 1000),
    /private command read failure/,
  );
  assert.equal(f.saved(id(100)).status, 'queued');
  f.workspace.admitLeadDraft({
    readOptions: f.options,
    leadId: id(100),
    branchId: null,
    metadata: {
      kind: 'lead-edit-v1',
      fingerprint: editFingerprint,
      enrollmentGeneration: id(500),
      baseVersion: 7,
    },
    assertCurrent() {},
    subscribeRetirement: () => () => {},
  });
  const editor = f.workspace.createDraftEditor('leads', id(100), null);
  await editor.save({ name: 'Separate local draft' });
  await editor.discard();
  await f.workspace.deleteDraft('leads', id(100), 1);
  await assert.rejects(f.workspace.flush(), /previous local write/);
  // A successful operation on that exact command identity resolves its own
  // failure while preserving the previously stored original and state.
  await f.commands.enqueue(command());
  await f.workspace.flush();
  assert.equal(f.saved(id(100)).revision, 1);
});

test('bounded private scans filter unauthorized rows and scheduled entries without changing their state', async (t) => {
  const f = await fixture(t).open();
  for (let n = 100; n < 170; n++) await f.commands.enqueue(command(n));
  const future = f.saved(id(165));
  const futureEnvelope = JSON.parse(future.json);
  futureEnvelope.entry.nextAttemptAt = 9000;
  f.raw
    .prepare(
      'UPDATE v3_workspace_rows SET json = ? WHERE module = ? AND id = ?',
    )
    .run(JSON.stringify(futureEnvelope), moduleKey, id(165));
  f.grants.renew({
    deniedIds: new Set(Array.from({ length: 64 }, (_, n) => id(100 + n))),
  });
  f.scans.length = 0;
  assert.equal(await f.commands.next(1000), null);
  assert.equal(f.scans.length, 1);
  assert.equal(f.scans[0].count, 64);
  const eligible = await f.commands.next(1000);
  assert.equal(eligible.id, id(164));
  assert.equal(f.scans.length, 2);
  assert.match(f.scans[1].sql, /id > \?/);
  assert.equal((await f.commands.next(1000)).id, id(166));
  assert.equal(f.saved(id(165)).status, 'queued');
  assert.equal(JSON.parse(f.saved(id(165)).json).entry.nextAttemptAt, 9000);
  f.scans.length = 0;
  const first = await f.commands.inspectNext();
  assert.deepEqual(first, { entries: [], done: false });
  assert.equal(f.scans.length, 1);
  const second = await f.commands.inspectNext();
  assert.equal(second.done, true);
  assert.deepEqual(
    second.entries.map((value) => value.id),
    [164, 165, 166, 167, 168, 169].map(id),
  );
  assert.ok(
    f.scans.every((scan) => scan.count <= 64 && scan.params.at(-1) === 0),
  );
  assert.equal(
    f.raw
      .prepare(
        'SELECT COUNT(*) AS count FROM v3_workspace_rows WHERE module = ?',
      )
      .get(moduleKey).count,
    70,
  );
});

test('captured read guards are repeated before any original leaves get or inspect', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  let armed = true;
  f.grants.setCaptureHook((action) => {
    if (action === 'read' && armed) {
      armed = false;
      queueMicrotask(() => f.grants.renew());
    }
  });
  await assert.rejects(f.commands.get(id(100)), WorkspaceCommandAccessError);
  armed = true;
  await assert.rejects(f.commands.inspectNext(), WorkspaceCommandAccessError);
  f.grants.setCaptureHook(undefined);
  f.grants.renew({ mode: 'none' });
  await assert.rejects(f.commands.get(id(100)), WorkspaceCommandAccessError);
  assert.equal(await f.commands.get(id(999)), null);
  assert.equal(await f.commands.next(1000), null);
  assert.deepEqual(await f.commands.inspectNext(), { entries: [], done: true });
});

test('different users and organizations cannot read, claim or replace each other’s command IDs', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await first.commands.enqueue(command());
  for (const owner of [
    { ...scope, userId: id(3) },
    { ...scope, organizationId: id(4) },
  ]) {
    const another = await open({ scope: owner });
    assert.equal(await another.commands.get(id(100)), null);
    assert.equal(await another.commands.next(1000), null);
    await assert.rejects(another.commands.claim(id(100), 1000), /missing/);
    await assert.rejects(
      another.commands.enqueue(command()),
      WorkspaceCommandAccessError,
    );
    await another.commands.enqueue(command(100, owner));
    assert.deepEqual((await another.commands.get(id(100))).scope, owner);
  }
  assert.deepEqual((await first.commands.get(id(100))).scope, scope);
  assert.equal(
    first.raw
      .prepare(
        'SELECT COUNT(*) AS count FROM v3_workspace_rows WHERE module = ?',
      )
      .get(moduleKey).count,
    3,
  );
});

test('malformed origins, UUIDs, headers and byte bounds never become persisted commands', async (t) => {
  const { open } = fixture(t);
  const malformedOrigins = [
    (value) => ({ ...value, extra: true }),
    (value) => ({ ...value, kind: 'another-kind' }),
    (value) => ({ ...value, readFingerprint: 'c'.repeat(64) }),
    (value) => ({ ...value, editFingerprint: 'B'.repeat(64) }),
    (value) => ({ ...value, enrollmentGeneration: 'not-a-uuid' }),
    (value) => ({ ...value, leadId: id(21) }),
    (value) => ({ ...value, branchId: '' }),
    (value) => ({ ...value, baseVersion: 8 }),
  ];
  for (const changeOrigin of malformedOrigins) {
    const f = await open({ policy: { changeOrigin } });
    await assert.rejects(f.commands.enqueue(command()), /Invalid|unavailable/);
    assert.equal(f.saved(id(100)), undefined);
    await f.workspace.close();
  }
  const f = await open();
  for (const value of [
    { ...command(), id: 'bad' },
    { ...command(), extra: true },
    { ...command(), operation: 'other_operation' },
    { ...command(), scope: { ...scope, extra: true } },
    { ...command(), body: command().body + ' '.repeat(32768) },
    {
      ...command(),
      body: JSON.stringify({
        ...JSON.parse(command().body),
        fields: {
          name: 'x',
          phone: '123',
          location: '',
          notes: 'क'.repeat(12000),
        },
      }),
    },
    { ...command(), body: command().body + '\ud800' },
    {
      ...command(),
      body: JSON.stringify({ ...JSON.parse(command().body), extra: true }),
    },
  ])
    await assert.rejects(f.commands.enqueue(value), /Invalid/);
  assert.equal(f.saved(id(100)), undefined);
  await f.commands.enqueue(command());
  await f.commands.claim(id(100), 1000);
  await assert.rejects(
    f.commands.confirm({ ...receipt(command()), receipt: 'x'.repeat(131073) }),
    /Invalid/,
  );
  assert.equal(f.saved(id(100)).status, 'sending');
});

test('corrupt encrypted envelope or row-header disagreement fails closed without reconstruction', async (t) => {
  const f = await fixture(t).open();
  await f.commands.enqueue(command());
  const saved = f.saved(id(100));
  const changes = [
    { status: 'unknown' },
    { revision: 0 },
    { deleted: 1 },
    {
      authorization_json: JSON.stringify({
        fingerprint: readFingerprint,
        branchId: id(30),
      }),
    },
    { json: JSON.stringify({ ...JSON.parse(saved.json), extra: true }) },
    { json: JSON.stringify({ ...JSON.parse(saved.json), version: 3 }) },
    { json: JSON.stringify({ ...JSON.parse(saved.json), submittedDraft: {} }) },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        submittedDraft: { revision: 0 },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        submittedDraft: { revision: Number.MAX_SAFE_INTEGER },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        submittedDraft: { revision: 1, extra: true },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        entry: { ...JSON.parse(saved.json).entry, id: id(101) },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        entry: {
          ...JSON.parse(saved.json).entry,
          scope: { ...scope, userId: id(9) },
        },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        entry: {
          ...JSON.parse(saved.json).entry,
          attempts: Number.MAX_SAFE_INTEGER + 1,
        },
      }),
    },
    {
      json: JSON.stringify({
        ...JSON.parse(saved.json),
        origin: { ...JSON.parse(saved.json).origin, baseVersion: 999 },
      }),
    },
  ];
  for (const change of changes) {
    const changed = { ...saved, ...change };
    f.raw
      .prepare(
        'UPDATE v3_workspace_rows SET status = ?, revision = ?, deleted = ?, authorization_json = ?, json = ? WHERE module = ? AND id = ?',
      )
      .run(
        changed.status,
        changed.revision,
        changed.deleted,
        changed.authorization_json,
        changed.json,
        moduleKey,
        id(100),
      );
    await assert.rejects(f.commands.get(id(100)), /Invalid/);
    await assert.rejects(f.commands.enqueue(command()), /Invalid/);
    assert.equal(f.saved(id(100)).json, changed.json);
  }
});
