import { foregroundSubmissions } from '../data/foreground-submissions';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareRawUniversalLeadCreate } from '@business-os/core/universal-lead-create';
import {
  openLeadCreateWorkspace,
  emptyLeadCreateDraft,
} from '../data/lead-create-workspace';
import { openLeadCommandRuntime } from '../data/lead-command-runtime';
import {
  createLeadCreateWorkspaceFixture,
  deferred,
  existingLeadId,
  ids,
  LEAD_CREATE_DRAFT_MODULE,
  validCreateRaw,
} from '../data/lead-create-workspace.test-support';
import { WorkspaceCommandValidationError } from '../data/workspace-command-types';
import type { LeadIntakeRawCapture } from '@business-os/core/lead-intake';

const fixtures: ReturnType<typeof createLeadCreateWorkspaceFixture>[] = [];
afterEach(async () => {
  for (const current of fixtures.splice(0).reverse()) await current.close();
});
async function fixture() {
  const f = createLeadCreateWorkspaceFixture();
  fixtures.push(f);
  return { f, ...(await f.open()) };
}
type Owner = Awaited<ReturnType<typeof fixture>>;
type Editor = Awaited<ReturnType<Owner['coordinator']['newEntry']>>;
async function capture(owner: Owner, raw?: LeadIntakeRawCapture) {
  const editor = await owner.coordinator.newEntry(owner.f.environment);
  await save(owner, editor, raw ?? validCreateRaw(editor.catalog()));
  return editor;
}
async function save(owner: Owner, editor: Editor, raw: LeadIntakeRawCapture) {
  const saved = await owner.store.getDraftState(
    LEAD_CREATE_DRAFT_MODULE,
    editor.draftId,
  );
  return owner.store.saveDraft(
    LEAD_CREATE_DRAFT_MODULE,
    editor.draftId,
    raw,
    saved.revision,
  );
}
function retained(owner: Owner, id: string) {
  const value = owner.f.savedCommands().find((row) => row.entry.id === id);
  if (!value) throw new Error('Expected retained test command');
  return value;
}

describe('new-lead capture through one production workspace and synthetic HTTP', () => {
  it('uses one cached coordinator, registry and runtime for creation and retained lead editing', async () => {
    const owner = await fixture();
    expect(openLeadCreateWorkspace(owner.dependencies)).toBe(owner.coordinator);
    expect(openLeadCommandRuntime(owner.dependencies)).toBe(owner.runtime);
    const edit = owner.openEdit();
    expect(owner.openEdit()).toBe(edit);
    const editor = await capture(owner);
    const created = await editor.submit(owner.f.environment);
    expect(created).toMatchObject({
      state: 'confirmed',
      draftId: editor.draftId,
    });
    expect(await owner.store.get('leads', created.leadId!)).toBeNull();
    const oldLead = await edit.openEditor(existingLeadId, owner.f.environment);
    const changed = {
      ...owner.f.lead.fields,
      notes: '  Existing lead update  ',
    };
    const saved = await owner.store.getDraftState('leads', existingLeadId);
    await owner.store.saveDraft(
      'leads',
      existingLeadId,
      changed,
      saved.revision,
    );
    expect((await oldLead.submit(changed, owner.f.environment)).state).toBe(
      'confirmed',
    );
    expect(
      owner.f
        .savedCommands()
        .map((value) => value.entry.operation)
        .sort(),
    ).toEqual(['lead_create', 'lead_edit']);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.calls('commit', 'edit')).toHaveLength(1);
    expect(owner.f.held()).toBe(0);
  });

  it('seeds only empty raw fields and fresh catalog choices, then preserves incomplete input across SQLite reopen', async () => {
    const owner = await fixture();
    const editor = await owner.coordinator.newEntry(owner.f.environment);
    const catalog = editor.catalog();
    expect(
      (await owner.store.getDraft(LEAD_CREATE_DRAFT_MODULE, editor.draftId))
        ?.data,
    ).toEqual(emptyLeadCreateDraft(catalog));
    catalog.sources[0]!.name = 'Mutated caller copy';
    expect(editor.catalog().sources[0]!.name).not.toBe('Mutated caller copy');
    const raw = {
      ...validCreateRaw(editor.catalog()),
      name: '  ',
      service: '' as const,
      customAnswers: { unsent_question: '  Incomplete raw answer\n保留  ' },
    };
    await save(owner, editor, raw);
    const before = owner.f.savedCaptures();
    await owner.connection.close();
    const reopened = await owner.f.open();
    const directory = await reopened.coordinator.openDrafts(
      owner.f.environment,
    );
    expect(await directory.nextPage()).toMatchObject({
      ids: [editor.draftId],
      done: true,
    });
    const again = await reopened.coordinator.openEditor(
      editor.draftId,
      owner.f.environment,
    );
    expect(again.submission()).toBeNull();
    expect(
      (await reopened.store.getDraft(LEAD_CREATE_DRAFT_MODULE, editor.draftId))
        ?.data,
    ).toEqual(raw);
    expect(owner.f.savedCaptures()).toEqual(before);
    expect(owner.f.calls('commit')).toHaveLength(0);
  });

  it('rejects invalid intake before durable enqueue without poisoning the drain or losing the editable raw capture', async () => {
    const owner = await fixture();
    const editor = await owner.coordinator.newEntry(owner.f.environment);
    const before = owner.f.savedCaptures();
    await expect(editor.submit(owner.f.environment)).rejects.toBeInstanceOf(
      WorkspaceCommandValidationError,
    );
    await expect(owner.store.flush()).resolves.toBeUndefined();
    expect(editor.submission()).toBeNull();
    expect(owner.f.savedCaptures()).toEqual(before);
    expect(owner.f.savedCommands()).toEqual([]);
    await save(owner, editor, validCreateRaw(editor.catalog()));
    expect((await editor.submit(owner.f.environment)).state).toBe('confirmed');
    expect(owner.f.serverCreates()).toBe(1);
  });

  it('commits one exact saved image and immutable original before HTTP and coalesces repeated submit taps', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    const raw = validCreateRaw(editor.catalog());
    const saved = await owner.store.getDraftState(
      LEAD_CREATE_DRAFT_MODULE,
      editor.draftId,
    );
    const reply = owner.f.request.getMockImplementation()!;
    let observedDurable = false;
    owner.f.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/create/commit')) {
        const request = JSON.parse(String(init.body));
        const current = retained(owner, request.original.id);
        expect(current).toMatchObject({
          version: 4,
          entry: { state: 'sending', attempts: 1 },
          submittedDraft: { revision: saved.revision },
        });
        expect(current.entry.body).toBe(request.original.body);
        expect(JSON.parse(current.entry.body)).toEqual(
          prepareRawUniversalLeadCreate(raw, editor.catalog()),
        );
        const row = owner.f
          .savedCaptures()
          .find((value) => value.id === editor.draftId)!;
        expect(row.revision).toBe(saved.revision! + 1);
        expect(JSON.parse(String(row.json))).toEqual(raw);
        observedDurable = true;
      }
      return reply(url, init);
    });
    const first = editor.submit(owner.f.environment);
    const second = editor.submit(owner.f.environment);
    expect(second).toBe(first);
    const result = await first;
    expect(result.state).toBe('confirmed');
    expect(observedDurable).toBe(true);
    expect(result.id).not.toBe(editor.draftId);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.serverCreates()).toBe(1);
    expect((await editor.submit(owner.f.environment)).id).toBe(result.id);
    expect(owner.f.calls('commit')).toHaveLength(1);
  });

  it('queues offline under the existing live admission and sends only the same original after explicit submit', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setOnline(false);
    const queued = await editor.submit(owner.f.environment);
    expect(queued.state).toBe('queued');
    const before = retained(owner, queued.id);
    expect(owner.f.calls('commit')).toHaveLength(0);
    owner.f.setOnline(true);
    await Promise.resolve();
    expect(owner.f.calls('commit')).toHaveLength(0);
    const result = await editor.submit(owner.f.environment);
    expect(result).toMatchObject({ id: queued.id, state: 'confirmed' });
    const request = JSON.parse(String(owner.f.calls('commit')[0]![1].body));
    expect(request.original.body).toBe(before.entry.body);
    expect(retained(owner, queued.id).origin).toEqual(before.origin);
    expect(owner.f.serverCreates()).toBe(1);
  });

  it('keeps an accepted lost response unknown until a read-only receipt confirms it, never resending commit', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setCommitMode('lost-after-commit');
    const attempted = await editor.submit(owner.f.environment);
    expect(attempted.state).toBe('unknown');
    const before = retained(owner, attempted.id);
    owner.f.showReceipts(false);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.nextPage()).toMatchObject({
      ids: [{ draftId: editor.draftId, submissionId: attempted.id }],
      done: true,
    });
    expect(
      await recovery.check(editor.draftId, attempted.id, owner.f.environment),
    ).toMatchObject({ state: 'unknown' });
    owner.f.showReceipts(true);
    const confirmed = await recovery.check(
      editor.draftId,
      attempted.id,
      owner.f.environment,
    );
    expect(confirmed).toMatchObject({
      id: attempted.id,
      draftId: editor.draftId,
      state: 'confirmed',
      leadNumber: 'LEAD-2026-000001',
    });
    const after = retained(owner, attempted.id);
    expect(after.entry.body).toBe(before.entry.body);
    expect(after.origin).toEqual(before.origin);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.calls('receipt')).toHaveLength(2);
    expect(owner.f.serverCreates()).toBe(1);
  });

  it('reopens a saved capture and discovers the retained attempted submission after closing the actual SQLite connection', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setCommitMode('lost-after-commit');
    const attempted = await editor.submit(owner.f.environment);
    const before = retained(owner, attempted.id);
    await owner.connection.close();
    const reopened = await owner.f.open();
    const directory = await reopened.coordinator.openDrafts(
      owner.f.environment,
    );
    expect((await directory.nextPage()).ids).toEqual([editor.draftId]);
    const next = await reopened.coordinator.openEditor(
      editor.draftId,
      owner.f.environment,
    );
    expect(next.submission()).toMatchObject({
      id: attempted.id,
      state: 'unknown',
    });
    expect((await next.submit(owner.f.environment)).state).toBe('unknown');
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(retained(owner, attempted.id)).toEqual(before);
    const recovery = await reopened.coordinator.openRecovery(
      owner.f.environment,
    );
    expect((await recovery.nextPage()).ids).toEqual([
      { draftId: editor.draftId, submissionId: attempted.id },
    ]);
    expect(
      (await recovery.check(editor.draftId, attempted.id, owner.f.environment))
        .state,
    ).toBe('confirmed');
    expect(owner.f.calls('commit')).toHaveLength(1);
  });

  it('rejects a selected draft A / submission B pair before receipt HTTP even while both capture slots remain authorized', async () => {
    const owner = await fixture();
    owner.f.setCommitMode('unknown');
    const a = await capture(owner);
    const first = await a.submit(owner.f.environment);
    const b = await capture(owner);
    const second = await b.submit(owner.f.environment);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    // Both command slots and both newly admitted exact recovery slots are live.
    await recovery.check(a.draftId, first.id, owner.f.environment);
    await recovery.check(b.draftId, second.id, owner.f.environment);
    const before = owner.f.savedCommands();
    const requests = owner.f.calls('receipt').length;
    await expect(
      recovery.check(a.draftId, second.id, owner.f.environment),
    ).rejects.toThrow();
    expect(owner.f.calls('receipt')).toHaveLength(requests);
    expect(owner.f.savedCommands()).toEqual(before);
    expect(owner.f.calls('commit')).toHaveLength(2);
    expect(owner.f.serverCreates()).toBe(0);
  });

  it('preserves the same submission and raw revision after real SQL rollback, then retries that enqueue explicitly', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setOnline(false);
    const before = owner.f.savedCaptures();
    let failed = false;
    owner.f.afterRun((sql, params) => {
      if (
        !failed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        failed = true;
        throw new Error('Synthetic command insert failure');
      }
    });
    await expect(editor.submit(owner.f.environment)).rejects.toThrow(
      /insert failure/,
    );
    expect(failed).toBe(true);
    const prepared = editor.submission();
    expect(prepared?.state).toBe('prepared');
    expect(owner.f.savedCommands()).toEqual([]);
    expect(owner.f.savedCaptures()).toEqual(before);
    await expect(owner.store.flush()).rejects.toThrow();
    owner.f.afterRun(undefined);
    const accepted = await editor.submit(owner.f.environment);
    expect(accepted).toMatchObject({ id: prepared!.id, state: 'queued' });
    expect(retained(owner, accepted.id)).toMatchObject({
      submittedDraft: { revision: before[0]!.revision },
    });
    await expect(owner.store.flush()).resolves.toBeUndefined();
    expect(owner.f.calls('commit')).toHaveLength(0);
  });

  it('retains historical attempted originals across enrollment rotation while denying old queued dispatch and raw-draft reopening', async () => {
    const owner = await fixture();
    const attemptedEditor = await capture(owner);
    owner.f.setCommitMode('lost-after-commit');
    const attempted = await attemptedEditor.submit(owner.f.environment);
    owner.f.setOnline(false);
    const queuedEditor = await owner.coordinator.newEntry({
      ...owner.f.environment,
      online: () => true,
    });
    await save(owner, queuedEditor, validCreateRaw(queuedEditor.catalog()));
    const queued = await queuedEditor.submit(owner.f.environment);
    const originals = owner.f.savedCommands();
    owner.f.setOnline(true);
    await owner.connection.close();
    owner.f.changeEnrollment('88888888-8888-4888-8888-888888888888');
    const next = await owner.f.open();
    const directory = await next.coordinator.openDrafts(owner.f.environment);
    expect((await directory.nextPage()).ids).toEqual([]);
    await expect(
      next.coordinator.openEditor(queuedEditor.draftId, owner.f.environment),
    ).rejects.toThrow();
    const recovery = await next.coordinator.openRecovery(owner.f.environment);
    expect((await recovery.nextPage()).ids).toEqual([
      { draftId: attemptedEditor.draftId, submissionId: attempted.id },
    ]);
    expect(
      (
        await recovery.check(
          attemptedEditor.draftId,
          attempted.id,
          owner.f.environment,
        )
      ).state,
    ).toBe('confirmed');
    await expect(
      recovery.check(queuedEditor.draftId, queued.id, owner.f.environment),
    ).rejects.toThrow();
    expect(retained(owner, attempted.id).origin).toEqual(
      originals.find((row) => row.entry.id === attempted.id)!.origin,
    );
    expect(retained(owner, queued.id)).toEqual(
      originals.find((row) => row.entry.id === queued.id),
    );
    expect(owner.f.calls('commit')).toHaveLength(1);
  });

  it("retries its failed enqueue without clearing another capture editor's failed raw-input barrier", async () => {
    const owner = await fixture();
    const a = await capture(owner);
    const b = await capture(owner);
    const state = await owner.store.getDraftState(
      LEAD_CREATE_DRAFT_MODULE,
      b.draftId,
    );
    const input = owner.store.createDraftEditor(
      LEAD_CREATE_DRAFT_MODULE,
      b.draftId,
      state.revision,
    );
    owner.f.setOnline(false);
    let commandFailed = false;
    owner.f.afterRun((sql, params) => {
      if (
        !commandFailed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        commandFailed = true;
        throw new Error('Synthetic immutable command failure');
      }
    });
    await expect(a.submit(owner.f.environment)).rejects.toThrow(
      /command failure/,
    );
    const prepared = a.submission()!;
    let rawFailed = false;
    owner.f.afterRun((sql, params) => {
      if (
        !rawFailed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes(LEAD_CREATE_DRAFT_MODULE) &&
        params.includes(b.draftId)
      ) {
        rawFailed = true;
        throw new Error('Synthetic different editor failure');
      }
    });
    await expect(
      input.save({
        ...validCreateRaw(b.catalog()),
        notes: '  Unsaved second capture  ',
      }),
    ).rejects.toThrow(/different editor/);
    owner.f.afterRun(undefined);
    // The same enqueue can become durable, but its subsequent shared flush must
    // still refuse to acknowledge B's failed user input.
    await expect(a.submit(owner.f.environment)).rejects.toThrow();
    expect(retained(owner, prepared.id).entry.state).toBe('queued');
    await expect(owner.store.flush()).rejects.toThrow();
    expect(owner.f.calls('commit')).toHaveLength(0);
    await input.discard();
    input.close();
    await expect(owner.store.flush()).resolves.toBeUndefined();
    expect((await a.submit(owner.f.environment)).id).toBe(prepared.id);
  });

  it('rolls back the raw pointer and command together if the exact command grant expires during SQLite insertion', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    const before = owner.f.savedCaptures();
    const reached = deferred<void>(),
      release = deferred<void>();
    owner.f.releaseOnCleanup(() => release.resolve());
    owner.f.afterRun(async (sql, params) => {
      if (
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        reached.resolve();
        await release.promise;
      }
    });
    const pending = editor.submit(owner.f.environment);
    const rejected = expect(pending).rejects.toThrow();
    await reached.promise;
    owner.f.advance(300001);
    release.resolve();
    await rejected;
    expect(owner.f.savedCommands()).toEqual([]);
    expect(owner.f.savedCaptures()).toEqual(before);
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(() => owner.parent.assertInstalled(owner.store)).not.toThrow();
    await expect(owner.store.flush()).rejects.toThrow();
  });

  it('does not start HTTP if the captured create grant expires while the access token is pending', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    const reached = deferred<void>(),
      release = deferred<string>();
    owner.f.releaseOnCleanup(() => release.resolve('fixture.access.token'));
    owner.f.tokens.getAccessToken.mockImplementationOnce(async () => {
      reached.resolve();
      return release.promise;
    });
    const pending = editor.submit(owner.f.environment);
    const rejected = expect(pending).rejects.toThrow();
    await reached.promise;
    const before = owner.f.savedCommands()[0]!;
    expect(before.entry.state).toBe('sending');
    owner.f.advance(300001);
    release.resolve('fixture.access.token');
    await rejected;
    const after = owner.f.savedCommands()[0]!;
    expect(after.entry.body).toBe(before.entry.body);
    expect(after.entry.receipt).toBeNull();
    expect(['sending', 'unknown']).toContain(after.entry.state);
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(owner.f.serverCreates()).toBe(0);
  });

  it.each(['background', 'account', 'expiry'] as const)(
    'hides a late accepted HTTP body after %s retirement and preserves the attempted original',
    async (reason) => {
      const owner = await fixture();
      const editor = await capture(owner);
      const reached = deferred<void>(),
        release = deferred<void>();
      owner.f.releaseOnCleanup(() => release.resolve());
      const reply = owner.f.request.getMockImplementation()!;
      let cancelled = false;
      owner.f.request.mockImplementation(async (url, init) => {
        const response = await reply(url, init);
        if (!new URL(url).pathname.endsWith('/create/commit')) return response;
        const bytes = new Uint8Array(await response.arrayBuffer());
        return new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              reached.resolve();
              await release.promise;
              if (!cancelled) {
                controller.enqueue(bytes);
                controller.close();
              }
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      });
      const pending = editor.submit(owner.f.environment);
      const rejected = expect(pending).rejects.toThrow();
      await reached.promise;
      const before = owner.f.savedCommands()[0]!;
      expect(owner.f.serverCreates()).toBe(1);
      if (reason === 'background') {
        owner.f.transition(false);
        owner.f.transition(true);
      } else if (reason === 'account')
        owner.f.epoch.set(ids.user, '88888888-8888-4888-8888-888888888888');
      else owner.f.advance(300001);
      release.resolve();
      await rejected;
      const after = owner.f.savedCommands()[0]!;
      expect(after.entry.body).toBe(before.entry.body);
      expect(after.origin).toEqual(before.origin);
      expect(after.entry.receipt).toBeNull();
      expect(['sending', 'unknown']).toContain(after.entry.state);
      expect(owner.f.calls('commit')).toHaveLength(1);
      expect(owner.f.held()).toBe(0);
    },
  );

  it('rejects a stale direct submit result when the final update-hold release retires its exact grant, retaining the durable receipt', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.afterRelease(() =>
      owner.admissions
        .find(
          (entry) =>
            entry.draftId === editor.draftId && entry.purpose === 'command',
        )!
        .admission.close(),
    );
    await expect(editor.submit(owner.f.environment)).rejects.toThrow();
    expect(owner.f.savedCommands()[0]!.entry.state).toBe('confirmed');
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.held()).toBe(0);
    expect(() => editor.submission()).toThrow();
    expect(() => owner.parent.assertInstalled(owner.store)).not.toThrow();
  });

  it('does not expose a new editor when a synchronous final listener replaces the account', async () => {
    const owner = await fixture();
    const stop = owner.coordinator.subscribe(() => {
      if (!owner.coordinator.isBusy())
        owner.f.epoch.set(ids.user, '88888888-8888-4888-8888-888888888888');
    });
    await expect(
      owner.coordinator.newEntry(owner.f.environment),
    ).rejects.toThrow();
    stop();
    expect(owner.f.held()).toBe(0);
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(() => owner.coordinator.currentEditor()).toThrow();
  });

  it('never rebuilds the accepted body from later raw edits and creates a new identity only for an explicit new capture', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setOnline(false);
    const first = await editor.submit(owner.f.environment);
    const before = retained(owner, first.id);
    const changed = {
      ...validCreateRaw(editor.catalog()),
      notes: '  Newer unsent raw input  ',
    };
    await save(owner, editor, changed);
    owner.f.setOnline(true);
    expect((await editor.submit(owner.f.environment)).state).toBe('confirmed');
    const request = JSON.parse(String(owner.f.calls('commit')[0]![1].body));
    expect(request.original.body).toBe(before.entry.body);
    expect(
      (await owner.store.getDraft(LEAD_CREATE_DRAFT_MODULE, editor.draftId))
        ?.data,
    ).toEqual(changed);
    const next = await capture(owner);
    const second = await next.submit(owner.f.environment);
    expect(next.draftId).not.toBe(editor.draftId);
    expect(second.id).not.toBe(first.id);
    expect(owner.f.serverCreates()).toBe(2);
    expect(retained(owner, first.id).entry.body).toBe(before.entry.body);
  });

  it('serializes actual create/edit HTTP through the same worker and never drains another queued family implicitly', async () => {
    const owner = await fixture();
    const create = await capture(owner);
    const edit = await owner
      .openEdit()
      .openEditor(existingLeadId, owner.f.environment);
    const changed = {
      ...owner.f.lead.fields,
      location: '  Independent existing lead edit  ',
    };
    const state = await owner.store.getDraftState('leads', existingLeadId);
    await owner.store.saveDraft(
      'leads',
      existingLeadId,
      changed,
      state.revision,
    );
    const reached = deferred<void>(),
      release = deferred<void>();
    owner.f.releaseOnCleanup(() => release.resolve());
    const reply = owner.f.request.getMockImplementation()!;
    owner.f.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/create/commit')) {
        reached.resolve();
        await release.promise;
      }
      return reply(url, init);
    });
    const creating = create.submit(owner.f.environment);
    await reached.promise;
    await expect(edit.submit(changed, owner.f.environment)).rejects.toThrow();
    expect(owner.f.calls('commit', 'edit')).toHaveLength(0);
    expect(
      owner.f
        .savedCommands()
        .find((value) => value.entry.operation === 'lead_edit')?.entry.state,
    ).toBe('queued');
    release.resolve();
    expect((await creating).state).toBe('confirmed');
    expect(owner.f.calls('commit', 'edit')).toHaveLength(0);
    expect((await edit.submit(changed, owner.f.environment)).state).toBe(
      'confirmed',
    );
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.calls('commit', 'edit')).toHaveLength(1);
    expect(owner.f.held()).toBe(0);
  });

  it('hides cached receipt details when only the exact recovery child retires while the metadata directory remains live', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    owner.f.setCommitMode('lost-after-commit');
    const attempted = await editor.submit(owner.f.environment);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(recovery.currentResult(editor.draftId, attempted.id)).toBeNull();
    const observed = await recovery.check(
      editor.draftId,
      attempted.id,
      owner.f.environment,
    );
    expect(recovery.currentResult(editor.draftId, attempted.id)).toBe(observed);
    expect(observed.leadNumber).toBe('LEAD-2026-000001');
    const child = owner.admissions.findLast(
      (entry) =>
        entry.draftId === editor.draftId &&
        entry.purpose === 'receipt-recovery',
    )!.admission;
    child.close();
    expect(() => recovery.assertCurrent()).not.toThrow();
    expect(() =>
      recovery.currentResult(editor.draftId, attempted.id),
    ).toThrow();
    expect((await recovery.nextPage()).ids).toEqual([
      { draftId: editor.draftId, submissionId: attempted.id },
    ]);
    expect(() => recovery.currentResult(ids.draft, attempted.id)).toThrow();
    expect(
      (await recovery.check(editor.draftId, attempted.id, owner.f.environment))
        .state,
    ).toBe('confirmed');
    expect(
      recovery.currentResult(editor.draftId, attempted.id)?.leadNumber,
    ).toBe('LEAD-2026-000001');
    // A fresh grant can reveal a retained confirmation; no second read or commit
    // is inferred merely because the metadata directory itself remained live.
    expect(owner.f.calls('receipt')).toHaveLength(1);
    expect(owner.f.calls('commit')).toHaveLength(1);
  });

  it('maps raw custom-answer strings only at enqueue while both inactive and active service subforms remain unchanged on disk', async () => {
    const owner = await fixture();
    const catalog = validCreateRaw();
    const initial = await owner.coordinator.newEntry(owner.f.environment);
    const choices = initial.catalog();
    choices.requirementFields = [
      {
        id: ids.field,
        version: 1,
        name: 'Rooms',
        key: 'rooms',
        active: true,
        sortOrder: 0,
        required: true,
        industryId: ids.construction,
        fieldType: 'number',
        options: [],
        service: 'construction',
      },
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        version: 1,
        name: 'Reviewed',
        key: 'reviewed',
        active: true,
        sortOrder: 1,
        required: true,
        industryId: null,
        fieldType: 'boolean',
        options: [],
        service: null,
      },
    ];
    owner.f.changeCatalog(choices);
    const editor = await owner.coordinator.newEntry(owner.f.environment);
    const raw = {
      ...catalog,
      customAnswers: {
        rooms: '  003  ',
        reviewed: 'yes',
        unused: '  Retained but not mapped  ',
      },
    };
    await save(owner, editor, raw);
    owner.f.setOnline(false);
    const queued = await editor.submit(owner.f.environment);
    const command = retained(owner, queued.id);
    expect(JSON.parse(command.entry.body).requirements).toMatchObject({
      rooms: 3,
      reviewed: true,
    });
    expect(JSON.parse(command.entry.body).requirements.unused).toBeUndefined();
    expect(JSON.parse(command.entry.body).requirements.style).toBeUndefined();
    expect(
      (await owner.store.getDraft(LEAD_CREATE_DRAFT_MODULE, editor.draftId))
        ?.data,
    ).toEqual(raw);
    expect(owner.f.calls('commit')).toHaveLength(0);
  });
});

describe('opt-in automatic delivery through the retained lead-create command', () => {
  it('sends the exact offline original once when connected without a second tap', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    const scheduler = foregroundSubmissions(owner.store);
    owner.f.setOnline(false);
    const queued = await editor.submit(owner.f.environment);
    const before = retained(owner, queued.id);
    owner.f.setOnline(true);
    await scheduler.settle();
    expect(owner.f.calls('commit')).toHaveLength(0);
    scheduler.configure(true);
    await scheduler.settle();
    expect(editor.submission()).toMatchObject({
      id: queued.id,
      state: 'confirmed',
    });
    expect(owner.f.calls('commit')).toHaveLength(1);
    const request = JSON.parse(String(owner.f.calls('commit')[0]![1].body));
    expect(request.original.body).toBe(before.entry.body);
    expect(owner.f.serverCreates()).toBe(1);
    scheduler.configure(false);
    scheduler.configure(true);
    await scheduler.settle();
    expect(owner.f.calls('commit')).toHaveLength(1);
    scheduler.close();
  });

  it('does not replay an automatically sent original with a lost response', async () => {
    const owner = await fixture();
    const editor = await capture(owner);
    const scheduler = foregroundSubmissions(owner.store);
    owner.f.setOnline(false);
    const queued = await editor.submit(owner.f.environment);
    owner.f.setCommitMode('lost-after-commit');
    owner.f.setOnline(true);
    scheduler.configure(true);
    await scheduler.settle();
    expect(editor.submission()).toMatchObject({
      id: queued.id,
      state: 'unknown',
    });
    scheduler.configure(false);
    scheduler.configure(true);
    await scheduler.settle();
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.serverCreates()).toBe(1);
    scheduler.close();
  });
});

it('registers a retained queued lead creation after fresh admission and database reopen', async () => {
  const owner = await fixture();
  const editor = await capture(owner);
  owner.f.setOnline(false);
  const queued = await editor.submit(owner.f.environment);
  const original = retained(owner, queued.id);
  await owner.connection.close();
  owner.f.setOnline(true);
  const reopened = await owner.f.open();
  const next = await reopened.coordinator.openEditor(
    editor.draftId,
    owner.f.environment,
  );
  const scheduler = foregroundSubmissions(reopened.store);
  expect(next.submission()).toEqual(queued);
  expect(owner.f.calls('commit')).toHaveLength(0);
  scheduler.configure(true);
  await scheduler.settle();
  expect(next.submission()).toMatchObject({
    id: queued.id,
    state: 'confirmed',
  });
  expect(owner.f.calls('commit')).toHaveLength(1);
  expect(retained(owner, queued.id).entry.body).toBe(original.entry.body);
  expect(retained(owner, queued.id).origin).toEqual(original.origin);
  scheduler.close();
});

it('registers a saved lead even if connectivity returns before the local submit finishes', async () => {
  const owner = await fixture();
  const editor = await capture(owner);
  let interrupt = true;
  const environment = {
    ...owner.f.environment,
    holdTransaction() {
      const release = owner.f.environment.holdTransaction();
      if (!interrupt) return release;
      interrupt = false;
      owner.f.setOnline(false);
      return () => {
        release();
        owner.f.setOnline(true);
      };
    },
  };
  const queued = await editor.submit(environment);
  expect(queued.state).toBe('queued');
  expect(owner.f.calls('commit')).toHaveLength(0);
  const original = retained(owner, queued.id);
  const scheduler = foregroundSubmissions(owner.store);
  scheduler.configure(true);
  await scheduler.settle();
  expect(editor.submission()).toMatchObject({
    id: queued.id,
    state: 'confirmed',
  });
  expect(owner.f.calls('commit')).toHaveLength(1);
  expect(retained(owner, queued.id).entry.body).toBe(original.entry.body);
  scheduler.close();
});
