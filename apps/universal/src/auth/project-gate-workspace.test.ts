import { foregroundSubmissions } from '../data/foreground-submissions';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createProjectGateWorkspaceFixture,
  gateFields,
  ids,
} from '../data/project-gate-workspace.test-support';
import { deferred } from './project-gate-fixture.test-support';
import type { ProjectGateEnvironment } from '../data/project-gate-workspace';
import { canOpenWorkspaceRoute } from '../ui/workspace-navigation';

const fixtures: ReturnType<typeof createProjectGateWorkspaceFixture>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0).reverse()) await f.close();
});
async function opened() {
  const f = createProjectGateWorkspaceFixture();
  fixtures.push(f);
  const owner = await f.open();
  const editor = await owner.coordinator.newEntry(f.environment);
  return { f, ...owner, editor };
}
async function save(
  owner: Awaited<ReturnType<typeof opened>>,
  values: { kind: string; description: string; notes: string } = {
    ...gateFields,
  },
) {
  const before = await owner.store.getDraftState(
    'project-gate-drafts',
    owner.editor.draftId,
  );
  return owner.store.saveDraft(
    'project-gate-drafts',
    owner.editor.draftId,
    values,
    before.revision,
  );
}
function rawDraft(owner: Awaited<ReturnType<typeof opened>>) {
  return owner.connection.raw
    .prepare(
      "SELECT revision,json,authorization_json,deleted FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='project-gate-drafts' AND id=?",
    )
    .get(owner.editor.draftId) as {
    revision: number;
    json: string;
    authorization_json: string;
    deleted: number;
  };
}
describe('one project capture through the actual SQLite workspace and authenticated transports', () => {
  it('opens the exact assigned header and an empty raw draft without dispatch or wider read permissions', async () => {
    const owner = await opened();
    expect(owner.store.mode).toBe('verified');
    expect(owner.store.can('record:read', 'leads')).toBe(false);
    expect(owner.store.can('settings:write', 'workspace')).toBe(false);
    expect(canOpenWorkspaceRoute(owner.store, '/')).toBe(true);
    expect(canOpenWorkspaceRoute(owner.store, '/modules')).toBe(true);
    expect(canOpenWorkspaceRoute(owner.store, '/modules/projects')).toBe(true);
    expect(canOpenWorkspaceRoute(owner.store, '/modules/leads')).toBe(false);
    expect(canOpenWorkspaceRoute(owner.store, '/lead-create')).toBe(false);
    expect(canOpenWorkspaceRoute(owner.store, '/quotations')).toBe(false);
    expect(
      (await owner.store.getDraft('project-gate-drafts', owner.editor.draftId))
        ?.data,
    ).toEqual({ kind: '', description: '', notes: '' });
    expect(owner.editor.submission()).toBeNull();
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(owner.f.held()).toBe(0);
  });
  it('preserves raw partial input, then queues the exact full capture offline with atomic draft binding', async () => {
    const owner = await opened();
    await save(owner, { kind: '', description: ' ', notes: '\n  Raw ' });
    const saved = await save(owner);
    owner.f.setOnline(false);
    const result = await owner.editor.submit(gateFields, owner.f.environment);
    expect(result.state).toBe('queued');
    expect(result.id).not.toBe(owner.editor.draftId);
    const command = owner.f.savedCommands()[0]!;
    expect(command).toMatchObject({
      version: 3,
      origin: { draftId: owner.editor.draftId, projectId: ids.project },
      submittedDraft: { revision: saved.revision },
    });
    expect(JSON.parse(command.entry.body).values).toEqual(gateFields);
    const row = rawDraft(owner);
    expect(row.revision).toBe(saved.revision + 1);
    expect(JSON.parse(row.json)).toEqual(gateFields);
    expect(JSON.parse(row.authorization_json).submission).toEqual({
      id: result.id,
      revision: saved.revision,
    });
    expect(owner.f.calls('commit')).toHaveLength(0);
  });
  it('discovers the same unsubmitted raw draft after real database reopen without a route ID', async () => {
    const owner = await opened();
    await save(owner);
    const draftId = owner.editor.draftId;
    await owner.connection.close();
    const next = await owner.f.open();
    const directory = await next.coordinator.openDrafts(owner.f.environment);
    expect(await directory.nextPage()).toEqual({ ids: [draftId], done: true });
    const editor = await next.coordinator.openEditor(
      draftId,
      owner.f.environment,
    );
    expect(editor.submission()).toBeNull();
    expect(
      (await next.store.getDraft('project-gate-drafts', draftId))?.data,
    ).toEqual(gateFields);
    expect(owner.f.calls('commit')).toHaveLength(0);
  });
  it('restores the same queued submission after restart and sends only on an explicit action', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    const original = owner.f.savedCommands()[0]!;
    const draftId = owner.editor.draftId;
    await owner.connection.close();
    owner.f.setOnline(true);
    const next = await owner.f.open();
    const editor = await next.coordinator.openEditor(
      draftId,
      owner.f.environment,
    );
    expect(editor.submission()).toEqual(first);
    expect(owner.f.calls('commit')).toHaveLength(0);
    const sent = await editor.submit(
      editor.submissionFields()!,
      owner.f.environment,
    );
    expect(sent).toEqual({ id: first.id, state: 'confirmed' });
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.savedCommands()[0]!.entry.body).toBe(original.entry.body);
  });
  it('coalesces duplicate taps into one durable claim and one HTTP append', async () => {
    const owner = await opened();
    await save(owner);
    const reached = deferred<void>(),
      release = deferred<void>();
    owner.f.releaseOnCleanup(() => release.resolve());
    const reply = owner.f.auth.request.getMockImplementation()!;
    owner.f.auth.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/commit')) {
        reached.resolve();
        await release.promise;
      }
      return reply(url, init);
    });
    const first = owner.editor.submit(gateFields, owner.f.environment);
    await reached.promise;
    const repeated = owner.editor.submit(gateFields, owner.f.environment);
    expect(repeated).toBe(first);
    release.resolve();
    expect((await repeated).state).toBe('confirmed');
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.savedCommands()).toHaveLength(1);
    expect(owner.f.held()).toBe(0);
  });
  it('does not resend an unknown original and cannot infer success from absent receipts', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('unknown');
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    expect(first.state).toBe('unknown');
    await owner.editor.submit(gateFields, owner.f.environment);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual(first);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual(first);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.calls('receipt')).toHaveLength(2);
  });
  it('recovers a lost successful response without changing the raw draft or resending', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    const before = rawDraft(owner);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual({
      id: first.id,
      state: 'confirmed',
    });
    expect(rawDraft(owner)).toEqual(before);
    expect(owner.editor.submission()?.state).toBe('confirmed');
    expect(owner.f.calls('commit')).toHaveLength(1);
  });
  it('starts a genuinely separate capture after confirmation while retaining the old original and receipt', async () => {
    const owner = await opened();
    await save(owner);
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    const retained = owner.f.savedCommands()[0]!;
    const editor = await owner.coordinator.newEntry(owner.f.environment);
    expect(editor.draftId).not.toBe(owner.editor.draftId);
    const state = await owner.store.getDraftState(
      'project-gate-drafts',
      editor.draftId,
    );
    await owner.store.saveDraft(
      'project-gate-drafts',
      editor.draftId,
      gateFields,
      state.revision,
    );
    const second = await editor.submit(gateFields, owner.f.environment);
    expect(second.id).not.toBe(first.id);
    expect(second.state).toBe('confirmed');
    expect(
      owner.f.savedCommands().find((command) => command.entry.id === first.id),
    ).toEqual(retained);
    expect(owner.f.calls('commit')).toHaveLength(2);
  });
  it('cancels only an undispatched original and does not recycle its draft into another append', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    expect(await owner.editor.cancel(owner.f.environment)).toEqual({
      id: first.id,
      state: 'cancelled',
    });
    owner.f.setOnline(true);
    expect(
      (await owner.editor.submit(gateFields, owner.f.environment)).state,
    ).toBe('cancelled');
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(owner.f.savedCommands()).toHaveLength(1);
  });
  it('rejects edits to a retained original and keeps its exact raw values', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    await owner.editor.submit(gateFields, owner.f.environment);
    expect(() =>
      owner.editor.submit(
        { ...gateFields, notes: 'Changed' },
        owner.f.environment,
      ),
    ).toThrow(/original/);
    expect(owner.editor.submissionFields()).toEqual(gateFields);
    expect(owner.f.savedCommands()).toHaveLength(1);
  });
  it('fails closed when a saved pointer remains but its binding was removed', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    await owner.editor.submit(gateFields, owner.f.environment);
    owner.connection.raw
      .prepare(
        "DELETE FROM v3_workspace_rows WHERE module='workspace-gate-submissions'",
      )
      .run();
    owner.f.setOnline(true);
    await expect(
      owner.coordinator.openEditor(
        owner.editor.draftId,
        owner.f.environment,
        true,
      ),
    ).rejects.toThrow();
    expect(owner.f.savedCommands()).toHaveLength(1);
    expect(owner.f.calls('commit')).toHaveLength(0);
  });
  it('blocks replacement access while an accepted raw-input write failed', async () => {
    const owner = await opened();
    const state = await owner.store.getDraftState(
      'project-gate-drafts',
      owner.editor.draftId,
    );
    const raw = owner.store.createDraftEditor(
      'project-gate-drafts',
      owner.editor.draftId,
      state.revision,
    );
    owner.f.afterRun((sql, params) => {
      if (
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('project-gate-drafts')
      )
        throw new Error('Synthetic storage failure');
    });
    await expect(raw.save(gateFields)).rejects.toThrow();
    const requests = owner.f.calls('admission').length;
    await expect(
      owner.coordinator.newEntry(owner.f.environment),
    ).rejects.toThrow();
    await expect(
      owner.coordinator.openDrafts(owner.f.environment),
    ).rejects.toThrow();
    expect(owner.f.calls('admission')).toHaveLength(requests);
    expect(owner.coordinator.currentEditor()).toBe(owner.editor);
    expect(() =>
      owner.coordinator.currentEditor()!.assertCurrent(),
    ).not.toThrow();
    owner.f.afterRun(undefined);
    await raw.discard();
    raw.close();
  });
  it('retains a failed immutable enqueue for an explicit same-original retry and never dispatches early', async () => {
    const owner = await opened();
    await save(owner);
    let failed = false;
    owner.f.afterRun((sql, params) => {
      if (
        !failed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        failed = true;
        throw new Error('Synthetic command storage failure');
      }
    });
    await expect(
      owner.editor.submit(gateFields, owner.f.environment),
    ).rejects.toThrow();
    const first = owner.editor.submission();
    expect(first?.state).toBe('prepared');
    expect(owner.f.calls('commit')).toHaveLength(0);
    owner.f.afterRun(undefined);
    const next = await owner.editor.submit(gateFields, owner.f.environment);
    expect(next).toEqual({ id: first!.id, state: 'confirmed' });
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.savedCommands()).toHaveLength(1);
  });
  it('does not expose a result after the update hold release retires access', async () => {
    const owner = await opened();
    await save(owner);
    const environment: ProjectGateEnvironment = {
      online: () => true,
      holdTransaction: () => () => owner.parent.close(),
    };
    await expect(
      owner.editor.submit(gateFields, environment),
    ).rejects.toThrow();
    expect(owner.f.savedCommands()[0]!.entry.state).toBe('confirmed');
    expect(() => owner.editor.submissionFields()).toThrow();
    expect(owner.f.calls('commit')).toHaveLength(1);
  });
  it('preserves sent originals but denies recovery after project deletion/recreation', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    await owner.connection.close();
    owner.f.setIncarnation(ids.other);
    const next = await owner.f.open();
    const recovery = await next.coordinator.openRecovery(owner.f.environment);
    expect((await recovery.nextPage()).entries).toEqual([]);
    await expect(
      recovery.check(first.id, owner.f.environment),
    ).rejects.toThrow();
    expect(owner.f.calls('receipt')).toHaveLength(0);
    expect(owner.f.calls('commit')).toHaveLength(1);
  });
  it('allows receipt-only recovery after append access ends without reopening draft fields', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(gateFields, owner.f.environment);
    await owner.connection.close();
    owner.f.setMaySubmit(false);
    const next = await owner.f.open();
    expect(next.parent.canSubmit).toBe(false);
    const recovery = await next.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual({
      id: first.id,
      state: 'confirmed',
    });
    expect(next.store.can('draft:read', 'project-gate-drafts')).toBe(false);
    expect(owner.f.calls('commit')).toHaveLength(1);
  });
  it('permanently retires old editor and directory handles across foreground and account ABA', async () => {
    const owner = await opened();
    await save(owner);
    const directory = await owner.coordinator.openDrafts(owner.f.environment);
    owner.f.auth.transition(false);
    owner.f.auth.transition(true);
    expect(() => owner.editor.assertCurrent()).toThrow();
    await expect(directory.nextPage()).rejects.toThrow();
    owner.f.auth.epoch.set(ids.user, ids.other);
    owner.f.auth.epoch.set(ids.user, ids.organization);
    expect(() => owner.parent.assertCurrent()).toThrow();
    expect(owner.f.calls('commit')).toHaveLength(0);
  });
  it.each(['openEditor', 'openDrafts', 'openRecovery'] as const)(
    '%s rejects retirement between its private operation and public return',
    async (method) => {
      const owner = await opened();
      const runtime = owner.coordinator as unknown as {
        run(...args: unknown[]): Promise<unknown>;
      };
      const original = runtime.run.bind(runtime);
      runtime.run = async (...args) => {
        const value = await original(...args);
        queueMicrotask(() => owner.parent.close());
        return value;
      };
      const pending =
        method === 'openEditor'
          ? owner.coordinator.openEditor(ids.request, owner.f.environment)
          : owner.coordinator[method](owner.f.environment);
      await expect(pending).rejects.toThrow();
    },
  );
  it('newEntry rejects retirement between its editor and public return', async () => {
    const owner = await opened();
    const original = owner.coordinator.openEditor.bind(owner.coordinator);
    owner.coordinator.openEditor = async (...args) => {
      const value = await original(...args);
      queueMicrotask(() => owner.parent.close());
      return value;
    };
    await expect(
      owner.coordinator.newEntry(owner.f.environment),
    ).rejects.toThrow();
  });
});

it('automatically sends a saved gate entry without preparing a new original', async () => {
  const owner = await opened();
  await save(owner);
  const scheduler = foregroundSubmissions(owner.store);
  owner.f.setOnline(false);
  const queued = await owner.editor.submit(gateFields, owner.f.environment);
  const before = owner.f.savedCommands()[0]!;
  owner.f.setOnline(true);
  scheduler.configure(true);
  await scheduler.settle();
  expect(owner.editor.submission()).toMatchObject({
    id: queued.id,
    state: 'confirmed',
  });
  expect(owner.f.calls('commit')).toHaveLength(1);
  expect(owner.f.savedCommands()[0]!.entry.body).toBe(before.entry.body);
  expect(owner.f.savedCommands()[0]!.origin).toEqual(before.origin);
  scheduler.close();
});

it('registers a retained queued gate entry after fresh project access and database reopen', async () => {
  const owner = await opened();
  await save(owner);
  owner.f.setOnline(false);
  const queued = await owner.editor.submit(gateFields, owner.f.environment);
  const original = owner.f.savedCommands()[0]!;
  const draftId = owner.editor.draftId;
  await owner.connection.close();
  owner.f.setOnline(true);
  const next = await owner.f.open();
  const editor = await next.coordinator.openEditor(
    draftId,
    owner.f.environment,
  );
  const scheduler = foregroundSubmissions(next.store);
  expect(editor.submission()).toEqual(queued);
  expect(owner.f.calls('commit')).toHaveLength(0);
  scheduler.configure(true);
  await scheduler.settle();
  expect(editor.submission()).toEqual({ id: queued.id, state: 'confirmed' });
  expect(owner.f.calls('commit')).toHaveLength(1);
  expect(owner.f.savedCommands()[0]!.entry.body).toBe(original.entry.body);
  expect(owner.f.savedCommands()[0]!.origin).toEqual(original.origin);
  scheduler.close();
});
