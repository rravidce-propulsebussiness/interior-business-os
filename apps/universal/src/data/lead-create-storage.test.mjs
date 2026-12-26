import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';

let f, compiled;
before(async () => {
  compiled = mkdtempSync(join(tmpdir(), 'create-policy-bundle-'));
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
      export {LeadCreateCommandAuthority} from './lead-create-command-authority.ts';
      export {LeadCommandAuthority} from './lead-command-authority.ts';
      export {LeadEditCommandAuthority} from '../auth/lead-edit-command-authority.ts';
      export {admitLeadCreateDraft,discoverLeadCreateDrafts} from './lead-create-draft-admission.ts';
      export {openWorkspaceCommandStore} from './workspace-command-registry.ts';
      export {WorkspaceCommandAccessError,WorkspaceCommandValidationError} from './workspace-command-types.ts';
      export {envelope as decodeEnvelope} from './workspace-command-codec.ts';
      export {openTestWorkspace} from './workspace-test-fixture.mjs';
      export {createSyncWorker} from './sync-worker.ts';
      export * from './lead-create-test-fixture.mjs';
    `,
    },
  });
  f = await import(pathToFileURL(outfile).href);
});
after(() => {
  if (compiled) rmSync(compiled, { recursive: true, force: true });
});
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'create-command-sqlite-')),
    opened = new Set();
  t.after(async () => {
    for (const connection of opened) await connection.close().catch(() => {});
    rmSync(directory, { recursive: true, force: true });
  });
  return async ({
    read = f.syntheticCreateParent(),
    hooks = {},
    childOptions = {},
    draft = true,
    identity,
    router = false,
  } = {}) => {
    const connection = await f.openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      read.options,
      hooks,
    );
    opened.add(connection);
    const store = connection.workspace;
    read.install(store);
    const child = f.syntheticCreateAdmission(read.parent, childOptions);
    const handle = draft
      ? f.admitLeadCreateDraft(store, read.parent, child.child)
      : null;
    const policy = new f.LeadCreateCommandAuthority(store, read.parent);
    const registration = policy.admitGrant(
      child.child,
      identity ??
        (childOptions.purpose && childOptions.purpose !== 'command'
          ? undefined
          : {
              draftId: childOptions.draftId ?? f.createDraftId,
              submissionId: f.createSubmissionId,
            }),
    );
    const edit = router
      ? new f.LeadEditCommandAuthority(store, read.parent)
      : null;
    const authority = router
      ? new f.LeadCommandAuthority({ edit, create: policy })
      : policy;
    const commands = f.openWorkspaceCommandStore(
      store,
      read.options,
      authority,
    );
    return {
      ...connection,
      store,
      read,
      child,
      handle,
      policy,
      registration,
      authority,
      edit,
      commands,
    };
  };
}
const deny = (work) =>
  assert.rejects(
    async () => work(),
    /authority|permit|retired|closed|Invalid|identity|capture|revision|origin|original|scope|submission|another editor|intake/i,
  );
function row(current, module, id) {
  return (
    current.raw
      .prepare(
        'SELECT * FROM v3_workspace_rows WHERE namespace=? AND user_id=? AND organization_id=? AND module=? AND id=?',
      )
      .get(
        'verified',
        current.read.options.scope.userId,
        current.read.options.scope.organizationId,
        module,
        id,
      ) ?? null
  );
}
const save = (
  current,
  data = f.createRaw(),
  revision = null,
  id = f.createDraftId,
) => current.store.saveDraft('lead-create-drafts', id, data, revision);
const enqueue = (
  current,
  expectedRevision = 1,
  submissionId = f.createSubmissionId,
  draftId = f.createDraftId,
) =>
  current.commands.enqueueLeadCreate({
    draftId,
    submissionId,
    expectedRevision,
  });
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('SQLite create captures preserve both raw service forms and atomically bind one mapped original', async (t) => {
  const current = await fixture(t)({ router: true });
  const raw = f.createRaw({
    customAnswers: { retained_inactive: '  Raw answer  ' },
  });
  await save(current, raw);
  const entry = await enqueue(current);
  assert.equal(entry.operation, 'lead_create');
  assert.equal(entry.state, 'queued');
  const body = JSON.parse(entry.body);
  assert.equal(body.name, 'New customer');
  assert.equal(body.requirements.plot_area_sq_yards, '0100.50');
  assert.equal(body.id, undefined);
  assert.equal(body.version, undefined);
  assert.equal(body.assigned_to, undefined);
  assert.equal(body.branch_id, null);
  const capture = row(current, 'lead-create-drafts', f.createDraftId);
  assert.equal(capture.revision, 2);
  assert.deepEqual(JSON.parse(capture.json), raw);
  const command = JSON.parse(
    row(current, 'workspace-commands', f.createSubmissionId).json,
  );
  assert.equal(command.version, 4);
  assert.deepEqual(command.submittedDraft, { revision: 1 });
  assert.equal(command.origin.kind, 'lead-create-v1');
  assert.equal(command.origin.baseVersion, undefined);
  assert.equal(
    JSON.parse(
      row(current, 'workspace-create-submissions', f.createDraftId).json,
    ).submissionId,
    entry.id,
  );
  assert.equal(
    await current.commands.submissionForCreateDraft(f.createDraftId),
    entry.id,
  );
  assert.equal((await enqueue(current, 2)).body, entry.body);
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 2);
  await deny(() => current.commands.submissionForDraft(f.createDraftId));
  await deny(() =>
    current.commands.enqueue({
      scope: entry.scope,
      id: f.createId(52),
      operation: entry.operation,
      body: entry.body,
    }),
  );
});

test('SQLite incomplete intake validation leaves no command failure barrier and never rewrites raw input', async (t) => {
  const current = await fixture(t)();
  const raw = f.createRaw({ name: '   ', service: '' });
  await save(current, raw);
  await assert.rejects(enqueue(current), f.WorkspaceCommandValidationError);
  await current.store.flush();
  assert.equal(row(current, 'workspace-commands', f.createSubmissionId), null);
  assert.deepEqual(
    (await current.store.getDraft('lead-create-drafts', f.createDraftId)).data,
    raw,
  );
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 1);
  await save(current, f.createRaw(), 1);
  assert.equal((await enqueue(current, 2)).state, 'queued');
});

test('SQLite create metadata cannot be reopened by a different catalog, enrollment or parent fingerprint', async (t) => {
  const open = fixture(t),
    old = await open();
  await save(old);
  await old.store.flush();
  await old.close();
  const next = await open({
    childOptions: { catalogEpoch: '8'.repeat(64), generation: f.createId(95) },
  });
  assert.equal(
    await next.store.getDraft('lead-create-drafts', f.createDraftId),
    null,
  );
  assert.deepEqual(
    await next.store.getDraftState('lead-create-drafts', f.createDraftId),
    { draft: null, revision: null },
  );
  await deny(() => save(next, f.createRaw(), null));
  assert.equal(row(next, 'lead-create-drafts', f.createDraftId).revision, 1);
});

test('SQLite explicit draft directory yields only IDs and grants no raw read or edit classification', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  await first.close();
  const current = await open({
    draft: false,
    childOptions: { purpose: 'draft-directory' },
  });
  assert.equal(current.store.hasEverAdmittedEdit, false);
  const directory = f.discoverLeadCreateDrafts(
    current.store,
    current.read.parent,
    current.child.child,
  );
  assert.deepEqual(await directory.nextPage(), {
    ids: [f.createDraftId],
    done: true,
  });
  assert.equal(current.store.hasEverAdmittedEdit, false);
  await deny(() =>
    current.store.getDraft('lead-create-drafts', f.createDraftId),
  );
  await deny(() => current.commands.submissionForCreateDraft(f.createDraftId));
  current.child.retire();
  await deny(() => directory.nextPage());
});

test('SQLite cancellation and binding-only loss never authorize another create from the same capture', async (t) => {
  const current = await fixture(t)();
  await save(current);
  await enqueue(current);
  await current.commands.cancel(f.createSubmissionId);
  current.policy.admitGrant(current.child.child, {
    draftId: f.createDraftId,
    submissionId: f.createId(52),
  });
  await deny(() => enqueue(current, 2, f.createId(52)));
  current.raw
    .prepare('DELETE FROM v3_workspace_rows WHERE module=? AND id=?')
    .run('workspace-create-submissions', f.createDraftId);
  await deny(() => current.commands.submissionForCreateDraft(f.createDraftId));
  await deny(() => enqueue(current, 2, f.createId(52)));
  assert.equal(row(current, 'workspace-commands', f.createId(52)), null);
});

test('SQLite fresh lookup registration cannot inspect a body and explicit registration retires captured guards', async (t) => {
  const open = fixture(t),
    first = await open();
  await save(first);
  const entry = await enqueue(first);
  await first.close();
  const current = await open({ identity: { draftId: f.createDraftId } });
  const lookup = current.policy.captureLeadCreateDraftLookup(f.createDraftId);
  assert.equal(
    await current.commands.submissionForCreateDraft(f.createDraftId),
    entry.id,
  );
  await deny(() => current.commands.get(entry.id));
  const registration = current.policy.admitGrant(current.child.child, {
    draftId: f.createDraftId,
    submissionId: entry.id,
  });
  assert.throws(lookup.assertCurrent);
  assert.throws(current.registration.assertCurrent);
  registration.assertCurrent();
  current.child.child.assertCurrent();
  assert.equal((await current.commands.get(entry.id)).body, entry.body);
});

test('SQLite attempted historical create recovers across epochs while receipt directory never exposes raw input', async (t) => {
  const open = fixture(t),
    old = await open();
  await save(old);
  const entry = await enqueue(old);
  await old.commands.claim(entry.id, 3000);
  await old.commands.hold(entry.id, 1);
  await old.close();
  const read = f.syntheticCreateParent({
    fingerprint: '7'.repeat(64),
    issuedAt: 1000,
  });
  const current = await open({
    read,
    draft: false,
    childOptions: {
      purpose: 'receipt-directory',
      issuedAt: 1000,
      catalogEpoch: '8'.repeat(64),
      generation: f.createId(94),
    },
  });
  const directory = current.commands.discoverLeadCreateReceipts();
  assert.deepEqual(await directory.nextPage(), {
    ids: [{ draftId: f.createDraftId, submissionId: entry.id }],
    done: true,
  });
  await deny(() => current.commands.get(entry.id));
  await deny(() =>
    current.store.getDraft('lead-create-drafts', f.createDraftId),
  );
  const recovery = f.syntheticCreateAdmission(read.parent, {
    purpose: 'receipt-recovery',
    issuedAt: 1000,
    catalogEpoch: '8'.repeat(64),
    generation: f.createId(94),
  });
  current.policy.admitGrant(recovery.child);
  const held = await current.commands.get(entry.id);
  assert.equal(held.body, entry.body);
  assert.equal(held.state, 'unknown');
  const delivery = current.policy.captureDelivery(held, 'receipt');
  assert.equal(delivery.origin.readFingerprint, 'a'.repeat(64));
  assert.equal(delivery.expected.readFingerprint, '7'.repeat(64));
  await assert.rejects(
    current.commands.claim(entry.id, 3000),
    /not eligible for dispatch/,
  );
  await assert.rejects(
    current.commands.retryProvenUncommitted(entry.id, 1, 3000),
    /not eligible for retry/,
  );
  const confirmed = await current.commands.confirm(f.createReceipt(entry));
  assert.equal(confirmed.state, 'confirmed');
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).deleted, 0);
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 2);
});

test('SQLite authority retirement during create commit rolls back command, binding and pointer together', async (t) => {
  let active = false,
    current;
  current = await fixture(t)({
    hooks: {
      afterRun(sql, params) {
        if (
          active &&
          sql.includes('INSERT INTO v3_workspace_rows') &&
          params.includes('workspace-commands')
        ) {
          active = false;
          current.child.retire();
        }
      },
    },
  });
  await save(current);
  active = true;
  await deny(() => enqueue(current));
  assert.equal(row(current, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(
    row(current, 'workspace-create-submissions', f.createDraftId),
    null,
  );
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 1);
});

test('SQLite another owner cannot race a different raw revision into a linked create', async (t) => {
  const held = deferred(),
    release = deferred();
  let active = false;
  const open = fixture(t),
    first = await open({
      hooks: {
        afterGet(sql, params) {
          if (
            active &&
            sql.includes('SELECT kind, module') &&
            params.includes('lead-create-drafts')
          ) {
            active = false;
            held.resolve();
            return release.promise;
          }
        },
      },
    });
  await save(first);
  const other = await open();
  active = true;
  const pending = enqueue(first);
  await held.promise;
  await save(other, f.createRaw({ name: 'Other owner' }), 1);
  release.resolve();
  await deny(() => pending);
  assert.equal(row(first, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(
    JSON.parse(row(first, 'lead-create-drafts', f.createDraftId).json).name,
    'Other owner',
  );
});

test('SQLite rolled-back create retries only its saved revision and clears only its own command failure', async (t) => {
  let fail = false;
  const current = await fixture(t)({
    hooks: {
      afterRun(sql, params) {
        if (
          fail &&
          sql.includes('INSERT INTO v3_workspace_rows') &&
          params.includes('workspace-commands')
        ) {
          fail = false;
          throw new Error('Injected create SQL failure');
        }
      },
    },
  });
  await save(current);
  fail = true;
  await assert.rejects(enqueue(current), /Injected create SQL failure/);
  assert.equal(row(current, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(
    row(current, 'workspace-create-submissions', f.createDraftId),
    null,
  );
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 1);
  await assert.rejects(current.store.flush(), /previous local write failed/);
  const otherId = f.createId(42),
    other = f.syntheticCreateAdmission(current.read.parent, {
      draftId: otherId,
    });
  f.admitLeadCreateDraft(current.store, current.read.parent, other.child);
  const unsaved = current.store.createDraftEditor(
    'lead-create-drafts',
    otherId,
    null,
  );
  other.retire();
  await deny(() =>
    unsaved.save(f.createRaw({ name: 'Unacknowledged raw input' })),
  );
  const entry = await enqueue(current);
  assert.equal(entry.id, f.createSubmissionId);
  assert.equal(entry.state, 'queued');
  await assert.rejects(current.store.flush(), /previous local write failed/);
  await unsaved.discard();
  await current.store.flush();
  assert.equal(row(current, 'lead-create-drafts', otherId), null);
});

test('SQLite failed create cannot retry against a subsequently changed raw revision', async (t) => {
  let fail = false;
  const current = await fixture(t)({
    hooks: {
      afterRun(sql, params) {
        if (
          fail &&
          sql.includes('INSERT INTO v3_workspace_rows') &&
          params.includes('workspace-commands')
        ) {
          fail = false;
          throw new Error('Injected pre-commit failure');
        }
      },
    },
  });
  await save(current);
  fail = true;
  await assert.rejects(enqueue(current), /Injected pre-commit failure/);
  await save(current, f.createRaw({ name: 'New unsent raw input' }), 1);
  await deny(() => enqueue(current, 1));
  assert.equal(row(current, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(
    JSON.parse(row(current, 'lead-create-drafts', f.createDraftId).json).name,
    'New unsent raw input',
  );
  await assert.rejects(current.store.flush(), /previous local write failed/);
});

test('SQLite concurrent owners cannot append two submissions from one exact capture', async (t) => {
  const held = deferred(),
    release = deferred();
  let pause = false;
  const open = fixture(t),
    first = await open({
      hooks: {
        afterGet(sql, params) {
          if (
            pause &&
            sql.includes('SELECT kind, module') &&
            params.includes('lead-create-drafts')
          ) {
            pause = false;
            held.resolve();
            return release.promise;
          }
        },
      },
    });
  await save(first);
  const second = await open({
    identity: { draftId: f.createDraftId, submissionId: f.createId(52) },
  });
  pause = true;
  const delayed = enqueue(first);
  await held.promise;
  const accepted = await enqueue(second, 1, f.createId(52));
  release.resolve();
  await deny(() => delayed);
  assert.equal(accepted.id, f.createId(52));
  assert.equal(row(first, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(
    JSON.parse(row(first, 'workspace-create-submissions', f.createDraftId).json)
      .submissionId,
    accepted.id,
  );
  assert.equal(row(first, 'lead-create-drafts', f.createDraftId).revision, 2);
});

test('SQLite flush waits for create preparation and later immutable writes in the same queue', async (t) => {
  const held = deferred(),
    release = deferred();
  let pause = false;
  const current = await fixture(t)({
    hooks: {
      afterGet(sql, params) {
        if (
          pause &&
          sql.includes('SELECT kind, module') &&
          params.includes('lead-create-drafts')
        ) {
          pause = false;
          held.resolve();
          return release.promise;
        }
      },
    },
  });
  await save(current);
  pause = true;
  const accepted = enqueue(current);
  await held.promise;
  let drained = false;
  const drain = current.store.flush().then(() => {
    drained = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drained, false);
  release.resolve();
  await accepted;
  await drain;
  assert.equal(drained, true);
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 2);
});

test('SQLite catalog and input are pinned before queue wait and cannot renew an accepted create', async (t) => {
  const held = deferred(),
    release = deferred();
  let pause = false;
  const current = await fixture(t)({
    hooks: {
      afterGet(sql, params) {
        if (
          pause &&
          sql.includes('SELECT kind, module') &&
          params.includes('lead-create-drafts')
        ) {
          pause = false;
          held.resolve();
          return release.promise;
        }
      },
    },
  });
  await save(current);
  pause = true;
  const supplied = {
    draftId: f.createDraftId,
    submissionId: f.createSubmissionId,
    expectedRevision: 1,
  };
  const pending = current.commands.enqueueLeadCreate(supplied);
  await held.promise;
  supplied.submissionId = f.createId(99);
  supplied.expectedRevision = 200;
  const next = f.syntheticCreateAdmission(current.read.parent, {
    catalogEpoch: '8'.repeat(64),
    issuedAt: 1000,
  });
  current.policy.admitGrant(next.child, {
    draftId: f.createDraftId,
    submissionId: f.createSubmissionId,
  });
  release.resolve();
  await deny(() => pending);
  assert.equal(row(current, 'workspace-commands', f.createSubmissionId), null);
  assert.equal(row(current, 'workspace-commands', f.createId(99)), null);
  assert.equal(row(current, 'lead-create-drafts', f.createDraftId).revision, 1);
});

test('SQLite delayed raw read and attempted-receipt directory reject after their child retires', async (t) => {
  const held = deferred(),
    release = deferred();
  let pause = false;
  const current = await fixture(t)({
    hooks: {
      afterGet(sql, params) {
        if (
          pause &&
          sql.includes('SELECT kind, module') &&
          params.includes('lead-create-drafts')
        ) {
          pause = false;
          held.resolve();
          return release.promise;
        }
      },
    },
  });
  await save(current);
  pause = true;
  const read = current.store.getDraft('lead-create-drafts', f.createDraftId);
  await held.promise;
  current.child.retire();
  release.resolve();
  await deny(() => read);
  assert.equal(current.store.hasEverAdmittedEdit, true);
  const fresh = f.syntheticCreateAdmission(current.read.parent);
  f.admitLeadCreateDraft(current.store, current.read.parent, fresh.child);
  current.policy.admitGrant(fresh.child, {
    draftId: f.createDraftId,
    submissionId: f.createSubmissionId,
  });
  const entry = await enqueue(current);
  await current.commands.claim(entry.id, 3000);
  await current.commands.hold(entry.id, 1);
  const directoryChild = f.syntheticCreateAdmission(current.read.parent, {
    purpose: 'receipt-directory',
  });
  current.policy.admitGrant(directoryChild.child);
  const directory = current.commands.discoverLeadCreateReceipts();
  directoryChild.retire();
  await deny(() => directory.nextPage());
});

test('SQLite metadata directories are bounded, exclude deleted and other incarnations, and require explicit purposes', async (t) => {
  const current = await fixture(t)();
  const expected = [];
  for (let n = 200; n < 267; n++) {
    const id = f.createId(n),
      child = f.syntheticCreateAdmission(current.read.parent, { draftId: id });
    f.admitLeadCreateDraft(current.store, current.read.parent, child.child);
    await save(current, f.createRaw({ name: 'Capture ' + n }), null, id);
    expected.push(id);
  }
  await current.store.deleteDraft('lead-create-drafts', expected[1], 1);
  expected.splice(1, 1);
  const changedId = expected.pop();
  current.raw
    .prepare(
      "UPDATE v3_workspace_rows SET authorization_json=json_set(authorization_json,'$.edit.catalogEpoch',?) WHERE module=? AND id=?",
    )
    .run('8'.repeat(64), 'lead-create-drafts', changedId);
  const child = f.syntheticCreateAdmission(current.read.parent, {
    purpose: 'draft-directory',
  });
  const directory = f.discoverLeadCreateDrafts(
    current.store,
    current.read.parent,
    child.child,
  );
  const first = await directory.nextPage(),
    second = await directory.nextPage();
  assert.equal(first.ids.length, 64);
  assert.equal(first.done, false);
  assert.equal(second.done, true);
  assert.deepEqual([...first.ids, ...second.ids], expected);
  assert.deepEqual(await directory.nextPage(), { ids: [], done: true });
  assert.throws(() =>
    f.discoverLeadCreateDrafts(
      current.store,
      current.read.parent,
      current.child.child,
    ),
  );
  const receipt = f.syntheticCreateAdmission(current.read.parent, {
    purpose: 'receipt-directory',
  });
  assert.throws(() =>
    f.admitLeadCreateDraft(current.store, current.read.parent, receipt.child),
  );
  assert.equal(
    current.store.can('draft:read', 'workspace-create-submissions'),
    false,
  );
});

test('SQLite malformed create envelopes and wrong exact receipt fields cannot confirm or dispatch', async (t) => {
  const current = await fixture(t)();
  await save(current);
  const entry = await enqueue(current);
  const command = JSON.parse(row(current, 'workspace-commands', entry.id).json);
  for (const mutate of [
    (v) => delete v.submittedDraft,
    (v) => {
      v.origin.baseVersion = 1;
    },
    (v) => {
      v.version = 3;
    },
    (v) => {
      v.origin.branchId = f.createId(20);
    },
    (v) => {
      v.origin.draftId = v.entry.id;
    },
  ]) {
    const bad = structuredClone(command);
    mutate(bad);
    assert.throws(() => f.decodeEnvelope(bad));
  }
  await current.commands.claim(entry.id, 3000);
  await current.commands.hold(entry.id, 1);
  const bad = f.createReceipt(entry, f.createId(42));
  await deny(() => current.commands.confirm(bad));
  assert.equal((await current.commands.get(entry.id)).state, 'unknown');
  const inexact = f.createReceipt({ ...entry, body: entry.body + ' ' });
  await deny(() => current.commands.confirm(inexact));
  assert.equal((await current.commands.get(entry.id)).body, entry.body);
  await current.commands.confirm(f.createReceipt(entry));
  await current.store.flush();
});

test('SQLite one closed lead router owns one command store and unknown recovery never replays CREATE', async (t) => {
  const current = await fixture(t)({ router: true });
  await save(current);
  const entry = await enqueue(current);
  assert.equal(
    f.openWorkspaceCommandStore(
      current.store,
      current.read.options,
      current.authority,
    ),
    current.commands,
  );
  assert.throws(() =>
    f.openWorkspaceCommandStore(
      current.store,
      current.read.options,
      current.policy,
    ),
  );
  let sends = 0,
    lookups = 0;
  const worker = f.createSyncWorker(
    current.commands,
    {
      async send(sent) {
        sends++;
        assert.equal(sent.body, entry.body);
        return { kind: 'unknown' };
      },
      async lookup(sent) {
        lookups++;
        assert.equal(sent.body, entry.body);
        return null;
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
  assert.equal(await worker.drainOne(), 'idle');
  const recovery = f.syntheticCreateAdmission(current.read.parent, {
    purpose: 'receipt-recovery',
  });
  current.policy.admitGrant(recovery.child);
  assert.equal(await worker.recover(entry.id), 'unknown');
  assert.equal(sends, 1);
  assert.equal(lookups, 1);
  assert.equal((await current.commands.get(entry.id)).state, 'unknown');
  assert.equal(
    await current.commands.beginDraftAfterConfirmation(f.createDraftId),
    false,
  );
});

test('SQLite create overlay requires the exact installed verified organization-wide lead parent', async (t) => {
  const open = fixture(t);
  const current = await open({ draft: false });
  const copiedParent = { ...current.read.parent };
  assert.throws(() =>
    f.admitLeadCreateDraft(current.store, copiedParent, current.child.child),
  );
  const otherRead = f.syntheticCreateParent();
  const otherChild = f.syntheticCreateAdmission(otherRead.parent);
  assert.throws(() =>
    f.admitLeadCreateDraft(current.store, otherRead.parent, otherChild.child),
  );
  const narrow = f.syntheticCreateParent({
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'record', id: f.createDraftId },
        actions: ['record:read', 'projection:replace'],
      },
    ],
  });
  const narrowed = await open({ read: narrow, draft: false });
  assert.throws(() =>
    f.admitLeadCreateDraft(narrowed.store, narrow.parent, narrowed.child.child),
  );
  assert.equal(narrowed.store.hasEverAdmittedEdit, false);
  const directoryChild = f.syntheticCreateAdmission(narrow.parent, {
    purpose: 'draft-directory',
  });
  assert.throws(() =>
    f.discoverLeadCreateDrafts(
      narrowed.store,
      narrow.parent,
      directoryChild.child,
    ),
  );
  assert.equal(narrowed.store.hasEverAdmittedEdit, false);
});
