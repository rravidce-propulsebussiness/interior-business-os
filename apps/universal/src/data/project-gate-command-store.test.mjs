import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';

// Bundle the actual shared contract + runtime policy with the actual SQLite
// engine, avoiding Node's unsupported extensionless core-package resolution.
// Every authority/HTTP input below remains explicitly synthetic.
let f, compiled;
before(async () => {
  compiled = mkdtempSync(join(tmpdir(), 'gate-policy-bundle-'));
  const outfile = join(compiled, 'fixture.mjs');
  await build({
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile,
    stdin: {
      resolveDir: fileURLToPath(new URL('./', import.meta.url)),
      contents: `
      export {ProjectGateCommandAuthority} from './project-gate-command-authority.ts';
      export {admitProjectGateDraft} from './project-gate-draft-admission.ts';
      export {openWorkspaceCommandStore} from './workspace-command-registry.ts';
      export {WorkspaceCommandAccessError} from './workspace-command-types.ts';
      export {envelope as decodeEnvelope} from './workspace-command-codec.ts';
      export {openTestWorkspace} from './workspace-test-fixture.mjs';
      export {createSyncWorker} from './sync-worker.ts';
      export * from './project-gate-test-fixture.mjs';
    `,
    },
  });
  f = await import(pathToFileURL(outfile).href);
});
after(() => {
  if (compiled) rmSync(compiled, { recursive: true, force: true });
});
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'gate-command-sqlite-'));
  const opened = new Set();
  t.after(async () => {
    for (const connection of opened)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async ({
    read = f.syntheticGateParent(),
    hooks = {},
    childOptions = {},
    identity = childOptions.purpose === 'receipt-recovery'
      ? undefined
      : { draftId: f.draftId, submissionId: f.submissionId },
    draft = true,
  } = {}) => {
    const connection = await f.openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      read.options,
      hooks,
    );
    opened.add(connection);
    const store = connection.workspace;
    read.install(store);
    const child = f.syntheticGateAdmission(read.parent, childOptions);
    if (draft)
      f.admitProjectGateDraft(
        store,
        read.parent,
        child.admission,
        identity?.draftId ?? f.draftId,
      );
    const policy = new f.ProjectGateCommandAuthority(store, read.parent);
    const registration = policy.admitGrant(child.admission, identity);
    const commands = f.openWorkspaceCommandStore(store, read.options, policy);
    return {
      ...connection,
      store,
      read,
      child,
      policy,
      registration,
      commands,
    };
  };
}
const deny = (work) =>
  assert.rejects(
    async () => work(),
    /authority|permit|retired|closed|Invalid|identity|capture|revision|origin|original|scope|another editor|eligible/i,
  );
function row(raw, module, id) {
  return (
    raw
      .prepare(
        'SELECT * FROM v3_workspace_rows WHERE namespace=? AND user_id=? AND organization_id=? AND module=? AND id=?',
      )
      .get('verified', f.scope.userId, f.scope.organizationId, module, id) ??
    null
  );
}
async function save(current, fields = f.gateFields, draftId = f.draftId) {
  return current.store.saveDraft('project-gate-drafts', draftId, fields, null);
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('SQLite gate command atomically retains exact original, draft image and one immutable capture binding', async (t) => {
  const current = await fixture(t)();
  await save(current);
  const command = f.gateCommand({
    body:
      '{ "values": ' +
      JSON.stringify(f.gateFields) +
      ', "target": {}, "projectId": "' +
      f.projectId +
      '", "operation": "gate_add" }',
  });
  const retained = await current.commands.enqueue(command);
  assert.equal(retained.body, command.body);
  assert.equal(retained.state, 'queued');
  const savedCommand = JSON.parse(
    row(current.raw, 'workspace-commands', command.id).json,
  );
  assert.equal(savedCommand.version, 3);
  assert.deepEqual(savedCommand.submittedDraft, { revision: 1 });
  assert.equal(savedCommand.origin.draftId, f.draftId);
  assert.equal(savedCommand.origin.baseVersion, undefined);
  const binding = row(current.raw, 'workspace-gate-submissions', f.draftId);
  assert.equal(binding.revision, 1);
  assert.equal(JSON.parse(binding.json).submissionId, command.id);
  const capture = row(current.raw, 'project-gate-drafts', f.draftId);
  assert.equal(capture.revision, 2);
  assert.deepEqual(JSON.parse(capture.json), f.gateFields);
  assert.deepEqual(JSON.parse(capture.authorization_json).submission, {
    id: command.id,
    revision: 1,
  });
  assert.deepEqual(await current.commands.enqueue(command), retained);
  assert.equal(row(current.raw, 'workspace-commands', command.id).revision, 1);
  await current.store.flush();
});

test('SQLite gate enqueue requires exact saved full raw fields and cannot borrow a lead origin or missing draft', async (t) => {
  const open = fixture(t);
  for (const mode of ['missing', 'partial', 'whitespace', 'wrong-type']) {
    const current = await open({
      read: f.syntheticGateParent({
        scope: {
          ...f.scope,
          userId: f.id(
            200 +
              ['missing', 'partial', 'whitespace', 'wrong-type'].indexOf(mode),
          ),
        },
      }),
    });
    if (mode !== 'missing')
      await save(current, mode === 'partial' ? { notes: '' } : f.gateFields);
    const command = f.gateCommand({
      scope: current.read.options.scope,
      fields:
        mode === 'whitespace'
          ? { ...f.gateFields, description: f.gateFields.description.trim() }
          : f.gateFields,
    });
    if (mode === 'wrong-type') command.operation = 'lead_edit';
    await deny(() => current.commands.enqueue(command));
    assert.equal(
      current.raw
        .prepare(
          "SELECT count(*) AS count FROM v3_workspace_rows WHERE module='workspace-commands'",
        )
        .get().count,
      0,
    );
  }
});

test('SQLite gate lookup-only restart discovery reveals one ID without enabling dispatch or a full scan', async (t) => {
  const open = fixture(t);
  const first = await open();
  await save(first);
  await first.commands.enqueue(f.gateCommand());
  await first.close();
  const next = await open({
    read: f.syntheticGateParent({ issuedAt: 1000 }),
    identity: { draftId: f.draftId },
  });
  const queries = [],
    prepare = next.raw.prepare.bind(next.raw);
  next.raw.prepare = (sql) => {
    queries.push(sql);
    return prepare(sql);
  };
  const captured = next.policy.captureDraftLookup(f.draftId).assertCurrent;
  assert.equal(
    await next.commands.submissionForDraft(f.draftId),
    f.submissionId,
  );
  assert.ok(queries.length > 0 && queries.length <= 12);
  assert.equal(
    queries.some((sql) =>
      /ORDER BY|\bINSERT\b|\bUPDATE\b|\bDELETE\b/i.test(sql),
    ),
    false,
  );
  await deny(() => next.commands.get(f.submissionId));
  assert.equal(await next.commands.next(3000), null);
  let retired = 0;
  next.registration.subscribeRetirement(() => retired++);
  next.policy.admitGrant(next.child.admission, {
    draftId: f.draftId,
    submissionId: f.submissionId,
  });
  assert.equal(retired, 1);
  assert.throws(captured, /authority/);
  assert.equal((await next.commands.get(f.submissionId)).state, 'queued');
  assert.equal((await next.commands.claim(f.submissionId, 3000)).attempts, 1);
});

test('SQLite gate cancellation/restart cannot bind another submission to the same capture', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  await first.commands.enqueue(f.gateCommand());
  await first.commands.cancel(f.submissionId);
  await first.close();
  const next = await open({
    read: f.syntheticGateParent({ issuedAt: 1000 }),
    identity: { draftId: f.draftId },
  });
  assert.equal(
    await next.commands.submissionForDraft(f.draftId),
    f.submissionId,
  );
  next.policy.admitGrant(next.child.admission, {
    draftId: f.draftId,
    submissionId: f.id(52),
  });
  await deny(() => next.commands.enqueue(f.gateCommand({ id: f.id(52) })));
  assert.equal(row(next.raw, 'workspace-commands', f.id(52)), null);
  assert.equal(
    JSON.parse(row(next.raw, 'workspace-commands', f.submissionId).json).entry
      .state,
    'cancelled',
  );
});

test('SQLite gate a new explicit capture uses separate draft and submission IDs without changing the earlier binding', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  const before = row(current.raw, 'workspace-gate-submissions', f.draftId).json;
  f.admitProjectGateDraft(
    current.store,
    current.read.parent,
    current.child.admission,
    f.id(42),
  );
  await save(current, f.gateFields, f.id(42));
  current.policy.admitGrant(current.child.admission, {
    draftId: f.id(42),
    submissionId: f.id(52),
  });
  await current.commands.enqueue(f.gateCommand({ id: f.id(52) }));
  assert.equal(
    row(current.raw, 'workspace-gate-submissions', f.draftId).json,
    before,
  );
  assert.equal(
    JSON.parse(row(current.raw, 'workspace-gate-submissions', f.id(42)).json)
      .submissionId,
    f.id(52),
  );
  assert.throws(
    () =>
      current.policy.admitGrant(current.child.admission, {
        draftId: f.id(42),
        submissionId: f.id(42),
      }),
    /authority/,
  );
});

test('SQLite two owners racing different submission IDs for one saved capture commit exactly one binding/original', async (t) => {
  const open = fixture(t),
    reached = deferred(),
    resume = deferred();
  let held = false;
  const first = await open({
    hooks: {
      async afterGet(sql, params) {
        if (
          held &&
          sql.includes('SELECT kind, module, id') &&
          params.includes('project-gate-drafts')
        ) {
          held = false;
          reached.resolve();
          await resume.promise;
        }
      },
    },
  });
  await save(first);
  const second = await open({
    identity: { draftId: f.draftId, submissionId: f.id(52) },
  });
  held = true;
  const pending = first.commands.enqueue(f.gateCommand());
  await reached.promise;
  await second.commands.enqueue(f.gateCommand({ id: f.id(52) }));
  resume.resolve();
  await deny(() => pending);
  assert.equal(row(first.raw, 'workspace-commands', f.submissionId), null);
  assert.equal(
    JSON.parse(row(first.raw, 'workspace-gate-submissions', f.draftId).json)
      .submissionId,
    f.id(52),
  );
  assert.equal(
    first.raw
      .prepare(
        "SELECT count(*) AS count FROM v3_workspace_rows WHERE module='workspace-commands'",
      )
      .get().count,
    1,
  );
});

test('SQLite another owner changing the linked raw draft before command insertion aborts both command and binding', async (t) => {
  const open = fixture(t),
    reached = deferred(),
    resume = deferred();
  let held = false;
  const first = await open({
    hooks: {
      async afterGet(sql, params) {
        if (
          held &&
          sql.includes('SELECT kind, module, id') &&
          params.includes('project-gate-drafts')
        ) {
          held = false;
          reached.resolve();
          await resume.promise;
        }
      },
    },
  });
  await save(first);
  const second = await open();
  held = true;
  const pending = first.commands.enqueue(f.gateCommand());
  await reached.promise;
  await second.store.saveDraft(
    'project-gate-drafts',
    f.draftId,
    { ...f.gateFields, notes: 'newer input' },
    1,
  );
  resume.resolve();
  await deny(() => pending);
  assert.equal(row(first.raw, 'workspace-commands', f.submissionId), null);
  assert.equal(row(first.raw, 'workspace-gate-submissions', f.draftId), null);
  assert.equal(
    JSON.parse(row(first.raw, 'project-gate-drafts', f.draftId).json).notes,
    'newer input',
  );
});

test('SQLite retirement between command and binding SQL rolls back the complete enqueue and preserves drain failure', async (t) => {
  const reached = deferred(),
    resume = deferred();
  let held = false;
  const current = await fixture(t)({
    hooks: {
      async afterRun(sql, params) {
        if (
          held &&
          sql.includes('INSERT INTO v3_workspace_rows') &&
          params.includes('workspace-commands')
        ) {
          held = false;
          reached.resolve();
          await resume.promise;
        }
      },
    },
  });
  await save(current);
  held = true;
  const pending = current.commands.enqueue(f.gateCommand());
  await reached.promise;
  current.child.retire();
  resume.resolve();
  await deny(() => pending);
  assert.equal(row(current.raw, 'workspace-commands', f.submissionId), null);
  assert.equal(row(current.raw, 'workspace-gate-submissions', f.draftId), null);
  assert.equal(row(current.raw, 'project-gate-drafts', f.draftId).revision, 1);
  await assert.rejects(
    () => current.store.flush(),
    /previous local write failed/,
  );
  assert.equal(current.store.hasEverAdmittedEdit, true);
});

test('SQLite malformed, orphaned and mismatched bindings deny bounded discovery and never rebind', async (t) => {
  for (const corruption of [
    'missing-command',
    'other-origin',
    'wrong-revision',
    'malformed',
  ]) {
    const current = await fixture(t)();
    await save(current);
    await current.commands.enqueue(f.gateCommand());
    if (corruption === 'missing-command')
      current.raw
        .prepare(
          "DELETE FROM v3_workspace_rows WHERE module='workspace-commands'",
        )
        .run();
    else {
      const binding = JSON.parse(
        row(current.raw, 'workspace-gate-submissions', f.draftId).json,
      );
      if (corruption === 'other-origin')
        binding.origin.projectIncarnation = f.id(82);
      else if (corruption === 'wrong-revision')
        binding.submittedDraftRevision++;
      else binding.extra = true;
      current.raw
        .prepare(
          "UPDATE v3_workspace_rows SET json=? WHERE module='workspace-gate-submissions'",
        )
        .run(JSON.stringify(binding));
    }
    await deny(() => current.commands.submissionForDraft(f.draftId));
    await deny(() => current.commands.enqueue(f.gateCommand()));
  }
});

test('SQLite current-origin-inaccessible binding never reveals its queued submission to a fresh enrollment', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  await first.commands.enqueue(f.gateCommand());
  await first.close();
  const next = await open({
    read: f.syntheticGateParent({ issuedAt: 1000 }),
    childOptions: { generation: f.id(92) },
    identity: { draftId: f.draftId },
  });
  await deny(() => next.commands.submissionForDraft(f.draftId));
  next.policy.admitGrant(next.child.admission, {
    draftId: f.draftId,
    submissionId: f.submissionId,
  });
  await deny(() => next.commands.get(f.submissionId));
  assert.equal(await next.commands.next(3000), null);
  assert.equal(row(next.raw, 'workspace-commands', f.submissionId).revision, 1);
});

test('SQLite authenticated draft pointer detects binding-only loss and forbids a new submission ID', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  const retained = row(current.raw, 'workspace-commands', f.submissionId).json;
  current.raw
    .prepare(
      "DELETE FROM v3_workspace_rows WHERE module='workspace-gate-submissions'",
    )
    .run();
  await deny(() => current.commands.submissionForDraft(f.draftId));
  await deny(() => current.commands.get(f.submissionId));
  current.policy.admitGrant(current.child.admission, {
    draftId: f.draftId,
    submissionId: f.id(52),
  });
  await deny(() => current.commands.enqueue(f.gateCommand({ id: f.id(52) })));
  assert.equal(row(current.raw, 'workspace-commands', f.id(52)), null);
  assert.equal(
    row(current.raw, 'workspace-commands', f.submissionId).json,
    retained,
  );
  assert.deepEqual(
    JSON.parse(
      row(current.raw, 'project-gate-drafts', f.draftId).authorization_json,
    ).submission,
    { id: f.submissionId, revision: 1 },
  );
});

test('SQLite ordinary save/delete preserve the submission pointer and never turn the capture into a new append', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  const pointer = { id: f.submissionId, revision: 1 };
  assert.equal(
    (
      await current.store.saveDraft(
        'project-gate-drafts',
        f.draftId,
        { notes: 'New private input remains raw' },
        2,
      )
    ).revision,
    3,
  );
  await current.store.deleteDraft('project-gate-drafts', f.draftId, 3);
  assert.equal(row(current.raw, 'project-gate-drafts', f.draftId).revision, 4);
  assert.deepEqual(
    JSON.parse(
      row(current.raw, 'project-gate-drafts', f.draftId).authorization_json,
    ).submission,
    pointer,
  );
  assert.equal(
    (
      await current.store.saveDraft(
        'project-gate-drafts',
        f.draftId,
        f.gateFields,
        4,
      )
    ).revision,
    5,
  );
  assert.deepEqual(
    JSON.parse(
      row(current.raw, 'project-gate-drafts', f.draftId).authorization_json,
    ).submission,
    pointer,
  );
  assert.equal(
    await current.commands.submissionForDraft(f.draftId),
    f.submissionId,
  );
  current.policy.admitGrant(current.child.admission, {
    draftId: f.draftId,
    submissionId: f.id(52),
  });
  await deny(() => current.commands.enqueue(f.gateCommand({ id: f.id(52) })));
});

test('SQLite submission pointer CAS preserves a stale editor failure even after the independent command is confirmed', async (t) => {
  const current = await fixture(t)();
  await save(current);
  const editor = current.store.createDraftEditor(
    'project-gate-drafts',
    f.draftId,
    1,
  );
  await current.commands.enqueue(f.gateCommand());
  await assert.rejects(
    () => editor.save({ ...f.gateFields, notes: 'Unsaved user input' }),
    /another editor/,
  );
  await current.commands.claim(f.submissionId, 3000);
  await current.commands.confirm(f.gateReceipt(f.gateCommand()));
  assert.deepEqual(
    (await current.store.getDraft('project-gate-drafts', f.draftId)).data,
    f.gateFields,
  );
  await assert.rejects(
    () => current.store.flush(),
    /previous local write failed/,
  );
  await editor.discard();
  await current.store.flush();
});

test('one existing sync worker holds uncertain gate outcomes and receipt absence never resends the original', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  let sends = 0,
    lookups = 0,
    confirmed = false;
  const worker = f.createSyncWorker(
    current.commands,
    {
      async send(entry) {
        sends++;
        current.policy.captureDelivery(entry, 'commit').assertCurrent();
        return { kind: 'unknown' };
      },
      async lookup(entry) {
        lookups++;
        current.policy.captureDelivery(entry, 'receipt').assertCurrent();
        return confirmed ? f.gateReceipt(f.gateCommand()) : null;
      },
    },
    {
      active: () => current.store.isActive(),
      enabled: () => true,
      online: () => true,
      maySend: () => true,
      mayReadReceipt: () => true,
      now: () => 3000,
    },
  );
  assert.equal(await worker.drainOne(), 'unknown');
  assert.equal((await current.commands.get(f.submissionId)).state, 'unknown');
  const recovery = f.syntheticGateAdmission(current.read.parent, {
    purpose: 'receipt-recovery',
  });
  current.policy.admitGrant(recovery.admission);
  assert.equal(await worker.recover(f.submissionId), 'unknown');
  assert.equal(await worker.drainOne(), 'idle');
  confirmed = true;
  assert.equal(await worker.recover(f.submissionId), 'confirmed');
  assert.equal(sends, 1);
  assert.equal(lookups, 2);
  assert.equal((await current.commands.get(f.submissionId)).attempts, 1);
});

test('SQLite fresh receipt recovery sees only sent same-incarnation history and never authorizes queued replay or draft lookup', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  await first.commands.enqueue(f.gateCommand());
  const claimed = await first.commands.claim(f.submissionId, 3000);
  await first.commands.hold(f.submissionId, claimed.attempts);
  await first.close();
  const recovery = await open({
    read: f.syntheticGateParent({
      fingerprint: 'e'.repeat(64),
      issuedAt: 1000,
    }),
    childOptions: {
      purpose: 'receipt-recovery',
      generation: f.id(92),
      siteStage: 'handover',
    },
    identity: undefined,
    draft: false,
  });
  assert.equal(recovery.store.hasEverAdmittedEdit, false);
  await deny(() => recovery.commands.submissionForDraft(f.draftId));
  assert.equal((await recovery.commands.get(f.submissionId)).state, 'unknown');
  assert.equal(await recovery.commands.next(3000), null);
  await deny(() =>
    recovery.commands.retryProvenUncommitted(f.submissionId, 1, 3000),
  );
  const delivery = recovery.policy.captureDelivery(
    await recovery.commands.get(f.submissionId),
    'receipt',
  );
  assert.equal(delivery.expected.purpose, 'receipt-recovery');
  assert.equal(delivery.expected.enrollmentGeneration, f.id(92));
  assert.equal(delivery.origin.projectIncarnation, f.incarnation);
  await recovery.commands.confirm(f.gateReceipt(f.gateCommand()));
  assert.equal(recovery.store.hasEverAdmittedEdit, true);
  assert.equal(row(recovery.raw, 'project-gate-drafts', f.draftId).deleted, 0);
  assert.equal(row(recovery.raw, 'project-gate-drafts', f.draftId).revision, 2);
});

test('SQLite recovery purpose cannot inspect queued originals or recover a recreated project incarnation', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  await first.commands.enqueue(f.gateCommand());
  await first.close();
  const queued = await open({
    read: f.syntheticGateParent({ issuedAt: 1000 }),
    childOptions: { purpose: 'receipt-recovery' },
    identity: undefined,
    draft: false,
  });
  await deny(() => queued.commands.get(f.submissionId));
  assert.deepEqual((await queued.commands.inspectNext(true)).entries, []);
  await queued.close();
  const sender = await open({
    read: f.syntheticGateParent({ issuedAt: 1001 }),
  });
  await sender.commands.claim(f.submissionId, 3000);
  await sender.close();
  const recreated = await open({
    read: f.syntheticGateParent({ issuedAt: 1002 }),
    childOptions: { purpose: 'receipt-recovery', incarnation: f.id(82) },
    identity: undefined,
    draft: false,
  });
  await deny(() => recreated.commands.get(f.submissionId));
  await deny(() => recreated.commands.confirm(f.gateReceipt(f.gateCommand())));
});

test('SQLite exact canonical gate receipt updates only the command; no lead completion marker or fresh-baseline path applies', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  await current.commands.claim(f.submissionId, 3000);
  const wrong = f.gateReceipt(f.gateCommand());
  wrong.receipt = JSON.stringify({
    ...JSON.parse(wrong.receipt),
    projectId: f.id(32),
  });
  await deny(() => current.commands.confirm(wrong));
  await current.commands.confirm(f.gateReceipt(f.gateCommand()));
  assert.equal((await current.commands.get(f.submissionId)).state, 'confirmed');
  assert.deepEqual(
    (await current.store.getDraft('project-gate-drafts', f.draftId)).data,
    f.gateFields,
  );
  assert.equal(row(current.raw, 'project-gate-drafts', f.draftId).revision, 2);
  assert.equal(
    await current.commands.beginDraftAfterConfirmation(f.projectId),
    false,
  );
  await current.store.flush();
});

test('gate request correlation and subscriptions remain pinned across registration replacement and child retirement', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await current.commands.enqueue(f.gateCommand());
  const sending = await current.commands.claim(f.submissionId, 3000);
  const delivery = current.policy.captureDelivery(sending, 'commit');
  assert.equal(delivery.expected.authorityFingerprint, 'c'.repeat(64));
  assert.equal(delivery.expected.purpose, 'command');
  let retired = 0;
  delivery.subscribeRetirement(() => retired++);
  current.policy.admitGrant(current.child.admission, { draftId: f.draftId });
  assert.equal(retired, 1);
  assert.throws(delivery.assertCurrent, /authority/);
  current.policy.admitGrant(current.child.admission, {
    draftId: f.draftId,
    submissionId: f.submissionId,
  });
  assert.throws(delivery.assertCurrent, /authority/);
  await current.commands.get(f.submissionId);
  const next = current.policy.captureDelivery(sending, 'commit');
  current.child.retire();
  assert.throws(next.assertCurrent, /authority/);
});

test('gate v3 decoder is closed and preserves legacy lead envelope v1/v2 recovery shapes', async () => {
  const lead = {
    scope: f.scope,
    id: f.id(151),
    operation: 'lead_edit',
    body: JSON.stringify({
      leadId: f.id(11),
      baseVersion: 7,
      fields: { name: 'Legacy', phone: '', location: '', notes: '' },
    }),
    state: 'unknown',
    attempts: 1,
    nextAttemptAt: 0,
    receipt: null,
  };
  const origin = {
    kind: 'lead-edit-v1',
    readFingerprint: 'a'.repeat(64),
    editFingerprint: 'c'.repeat(64),
    enrollmentGeneration: f.generation,
    leadId: f.id(11),
    branchId: null,
    baseVersion: 7,
  };
  for (const envelope of [
    { version: 1, entry: lead, origin },
    { version: 2, entry: lead, origin, submittedDraft: null },
  ])
    assert.deepEqual(f.decodeEnvelope(envelope), envelope);
  const gate = {
    ...f.gateCommand(),
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    receipt: null,
  };
  const gateOrigin = {
    kind: 'project-gate-v1',
    readFingerprint: 'a'.repeat(64),
    authorityFingerprint: 'c'.repeat(64),
    authorizationEpoch: 'b'.repeat(64),
    enrollmentGeneration: f.generation,
    projectId: f.projectId,
    branchId: f.branchId,
    projectIncarnation: f.incarnation,
    draftId: f.draftId,
  };
  const valid = {
    version: 3,
    entry: gate,
    origin: gateOrigin,
    submittedDraft: { revision: 1 },
  };
  assert.deepEqual(f.decodeEnvelope(valid), valid);
  for (const invalid of [
    { ...valid, version: 1 },
    { ...valid, version: 2 },
    { ...valid, submittedDraft: null },
    { ...valid, origin: { ...gateOrigin, baseVersion: 7 } },
    { ...valid, origin: { ...gateOrigin, draftId: gate.id } },
    { ...valid, entry: lead },
    { ...valid, origin: { ...gateOrigin, projectId: f.id(32) } },
    { ...valid, submittedDraft: { revision: 0 } },
    { ...valid, submittedDraft: { revision: 1, complete: true } },
  ])
    assert.throws(() => f.decodeEnvelope(invalid), /Invalid/);
});
