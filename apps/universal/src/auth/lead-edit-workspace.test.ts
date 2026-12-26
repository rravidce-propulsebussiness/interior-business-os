import { foregroundSubmissions } from '../data/foreground-submissions';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openLeadEditWorkspace,
  type LeadEditEnvironment,
} from '../data/lead-edit-workspace';
import {
  createLeadEditWorkspaceFixture,
  deferred,
  ids,
  otherLeadId,
} from '../data/lead-edit-workspace.test-support';

const fixtures: ReturnType<typeof createLeadEditWorkspaceFixture>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function fixture() {
  const f = createLeadEditWorkspaceFixture();
  fixtures.push(f);
  const opened = await f.open();
  const editor = await opened.coordinator.openEditor(ids.record, f.environment);
  return { f, ...opened, editor };
}
function fields(
  f: ReturnType<typeof createLeadEditWorkspaceFixture>,
  leadId: string = ids.record,
) {
  return { ...f.leads.get(leadId)!.fields };
}
async function draft(
  owner: Awaited<ReturnType<typeof fixture>>,
  values: ReturnType<typeof fields>,
  leadId: string = ids.record,
) {
  const saved = await owner.store.getDraftState('leads', leadId);
  return owner.store.saveDraft('leads', leadId, values, saved.revision);
}
function rawLead(owner: Awaited<ReturnType<typeof fixture>>) {
  return owner.connection.raw
    .prepare(
      "SELECT revision,deleted,json,authorization_json FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='leads' AND id=?",
    )
    .get(ids.record) as {
    revision: number;
    deleted: number;
    json: string;
    authorization_json: string;
  };
}

describe('confirmed drafts and explicit subsequent updates through the same engine', () => {
  it('opens a new baseline and submits a distinct next intent while retaining both exact originals', async () => {
    const owner = await fixture();
    const { f, store, coordinator, editor } = owner;
    const firstFields = { ...fields(f), notes: '  First exact raw input\n' };
    const firstDraft = await draft(owner, firstFields);
    const first = await editor.submit(firstFields, f.environment);
    expect(first.state).toBe('confirmed');
    const retained = f.savedCommands()[0]!;
    expect(retained).toMatchObject({
      version: 2,
      submittedDraft: { revision: firstDraft.revision },
    });
    expect(rawLead(owner)).toMatchObject({
      deleted: 1,
      revision: firstDraft.revision + 1,
    });
    const next = await coordinator.openEditor(ids.record, f.environment, true);
    expect(next.submission()).toBeNull();
    expect(await store.getDraftState('leads', ids.record)).toMatchObject({
      revision: firstDraft.revision + 2,
      draft: { data: firstFields },
    });
    expect(f.savedCommands()).toEqual([retained]);
    expect(f.calls('commit')).toHaveLength(1);
    const secondFields = {
      ...firstFields,
      name: '  A deliberate second update  ',
    };
    const secondDraft = await draft(owner, secondFields);
    const second = await next.submit(secondFields, f.environment);
    expect(second.state).toBe('confirmed');
    expect(second.id).not.toBe(first.id);
    expect(f.calls('commit')).toHaveLength(2);
    const commands = f.savedCommands();
    expect(commands.find((value) => value.entry.id === first.id)).toEqual(
      retained,
    );
    const secondOriginal = commands.find(
      (value) => value.entry.id === second.id,
    )!;
    expect(JSON.parse(secondOriginal.entry.body)).toEqual({
      leadId: ids.record,
      baseVersion: 8,
      fields: secondFields,
    });
    expect(secondOriginal).toMatchObject({
      version: 2,
      submittedDraft: { revision: secondDraft.revision },
    });
    expect(rawLead(owner).revision).toBe(secondDraft.revision + 1);
  });

  it('consumes a completed marker after real database reopen using a fresh baseline', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    const first = await editor.submit(fields(f), f.environment);
    expect(first.state).toBe('confirmed');
    const retained = f.savedCommands();
    const before = rawLead(owner);
    await owner.connection.close();
    // This fixture deliberately has a static snapshot head. Advance only its
    // synthetic complete head to accompany the already committed changed row.
    const reply = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) => {
      const response = await reply(url, init);
      if (!new URL(url).pathname.endsWith('/v2/snapshot')) return response;
      const value = await response.json();
      value.snapshot.cursor.revision = String(
        BigInt(value.snapshot.cursor.revision) + 1n,
      );
      return Response.json(value);
    });
    const reopened = await f.open();
    const next = await reopened.coordinator.openEditor(
      ids.record,
      f.environment,
    );
    expect(next.submission()).toBeNull();
    expect(
      await reopened.store.getDraftState('leads', ids.record),
    ).toMatchObject({
      revision: before.revision + 1,
      draft: { data: fields(f) },
    });
    expect(f.savedCommands()).toEqual(retained);
    expect(f.calls('commit')).toHaveLength(1);
  });

  it('allows another update after exact unknown-outcome receipt recovery without resending the first', async () => {
    const owner = await fixture();
    const { f, editor, coordinator, store } = owner;
    f.setCommitMode('lost-after-commit');
    const first = await editor.submit(fields(f), f.environment);
    expect(first.state).toBe('unknown');
    expect(rawLead(owner).deleted).toBe(0);
    const recovery = await coordinator.openRecovery(ids.record, f.environment);
    expect(await recovery.check(first.id, f.environment)).toEqual({
      id: first.id,
      state: 'confirmed',
    });
    expect(rawLead(owner).deleted).toBe(1);
    const next = await coordinator.openEditor(ids.record, f.environment, true);
    expect(next.submission()).toBeNull();
    expect((await store.getDraft('leads', ids.record))?.data).toEqual(
      fields(f),
    );
    expect(f.calls('commit')).toHaveLength(1);
    expect(f.calls('receipt')).toHaveLength(1);
  });

  it('preserves newer saved raw input while the earlier immutable request is in flight', async () => {
    const owner = await fixture();
    const { f, editor, coordinator } = owner;
    const submitted = fields(f);
    const reached = deferred<void>();
    const release = deferred<void>();
    f.releaseOnCleanup(() => release.resolve());
    const reply = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/edit/commit')) {
        reached.resolve();
        await release.promise;
      }
      return reply(url, init);
    });
    const pending = editor.submit(submitted, f.environment);
    await reached.promise;
    const newer = {
      ...submitted,
      notes: '  Later raw input still belongs to this draft  ',
    };
    await draft(owner, newer);
    const before = rawLead(owner);
    release.resolve();
    expect((await pending).state).toBe('confirmed');
    expect(rawLead(owner)).toEqual(before);
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow();
    expect(rawLead(owner)).toEqual(before);
    expect(f.savedCommands()[0]!.entry.state).toBe('confirmed');
    expect(f.calls('commit')).toHaveLength(1);
  });

  it('records the receipt without clearing a failed newer raw-input barrier', async () => {
    const owner = await fixture();
    const { f, editor, store, coordinator } = owner;
    const submitted = fields(f);
    const state = await store.getDraftState('leads', ids.record);
    const input = store.createDraftEditor('leads', ids.record, state.revision);
    const reached = deferred<void>();
    const release = deferred<void>();
    f.releaseOnCleanup(() => release.resolve());
    const reply = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/edit/commit')) {
        reached.resolve();
        await release.promise;
      }
      return reply(url, init);
    });
    const pending = editor.submit(submitted, f.environment);
    await reached.promise;
    let failed = false;
    f.afterRun((sql, params) => {
      if (
        !failed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('leads')
      ) {
        failed = true;
        throw new Error('Synthetic later raw-input storage failure');
      }
    });
    await expect(
      input.save({ ...submitted, notes: '  Failed newer input  ' }),
    ).rejects.toThrow(/storage failure/);
    const before = rawLead(owner);
    release.resolve();
    expect((await pending).state).toBe('confirmed');
    expect(rawLead(owner)).toEqual(before);
    await expect(store.flush()).rejects.toThrow();
    const requests = f.calls('admission').length;
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow();
    expect(f.calls('admission')).toHaveLength(requests);
    expect(f.savedCommands()[0]!.entry.state).toBe('confirmed');
    await input.discard();
  });

  it.each(['enrollment', 'branch', 'later-base'] as const)(
    'keeps the completion marker when fresh authority changes %s',
    async (change) => {
      const owner = await fixture();
      const { f, editor, coordinator } = owner;
      expect((await editor.submit(fields(f), f.environment)).state).toBe(
        'confirmed',
      );
      const before = rawLead(owner);
      const commands = f.savedCommands();
      if (change === 'enrollment') f.changeEnrollment(ids.request);
      if (change === 'branch') f.leads.get(ids.record)!.branchId = ids.other;
      if (change === 'later-base') f.leads.get(ids.record)!.version++;
      await expect(
        coordinator.openEditor(ids.record, f.environment, true),
      ).rejects.toThrow();
      expect(rawLead(owner)).toEqual(before);
      expect(f.savedCommands()).toEqual(commands);
      expect(f.calls('commit')).toHaveLength(1);
    },
  );

  it('retries only the fresh-baseline seed after its command grant expires inside the SQL commit', async () => {
    const owner = await fixture();
    const { f, editor, coordinator } = owner;
    expect((await editor.submit(fields(f), f.environment)).state).toBe(
      'confirmed',
    );
    const before = rawLead(owner);
    const commands = f.savedCommands();
    let expired = false;
    f.afterRun((sql, params) => {
      if (
        !expired &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('leads')
      ) {
        expired = true;
        f.advance(300001);
      }
    });
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow();
    expect(expired).toBe(true);
    expect(rawLead(owner)).toEqual(before);
    expect(f.savedCommands()).toEqual(commands);
    expect(f.calls('commit')).toHaveLength(1);
    const next = await coordinator.openEditor(ids.record, f.environment, true);
    expect(next.submission()).toBeNull();
    expect(rawLead(owner)).toMatchObject({
      deleted: 0,
      revision: before.revision + 1,
    });
    expect(f.savedCommands()).toEqual(commands);
    expect(f.calls('commit')).toHaveLength(1);
  });

  it('retries a transient system seed failure on the next explicit fresh admission without another command', async () => {
    const owner = await fixture();
    const { f, editor, coordinator, store } = owner;
    expect((await editor.submit(fields(f), f.environment)).state).toBe(
      'confirmed',
    );
    const before = rawLead(owner);
    const commands = f.savedCommands();
    let failed = false;
    f.afterRun((sql, params) => {
      if (
        !failed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('leads')
      ) {
        failed = true;
        throw new Error('Synthetic derived baseline storage failure');
      }
    });
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow(/derived baseline/);
    expect(rawLead(owner)).toEqual(before);
    await expect(store.flush()).resolves.toBeUndefined();
    const admissions = f.calls('admission').length;
    const next = await coordinator.openEditor(ids.record, f.environment, true);
    expect(next.submission()).toBeNull();
    expect(f.calls('admission')).toHaveLength(admissions + 1);
    expect(rawLead(owner)).toMatchObject({
      deleted: 0,
      revision: before.revision + 1,
    });
    expect(f.savedCommands()).toEqual(commands);
    expect(f.calls('commit')).toHaveLength(1);
  });

  it('does not clear a genuine concurrent failed input while retiring its own derived seed failure', async () => {
    const owner = await fixture();
    const { f, editor, coordinator, store } = owner;
    await coordinator.openEditor(otherLeadId, f.environment);
    const other = await store.getDraftState('leads', otherLeadId);
    const input = store.createDraftEditor('leads', otherLeadId, other.revision);
    expect((await editor.submit(fields(f), f.environment)).state).toBe(
      'confirmed',
    );
    const before = rawLead(owner);
    const commands = f.savedCommands();
    let expired = false;
    f.afterRun(async (sql, params) => {
      if (
        !expired &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('leads') &&
        params.includes(ids.record)
      ) {
        expired = true;
        f.advance(300001);
        await expect(
          input.save({
            ...fields(f, otherLeadId),
            notes: '  Unsubmitted raw input from another editor  ',
          }),
        ).rejects.toThrow();
      }
    });
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow();
    expect(expired).toBe(true);
    expect(rawLead(owner)).toEqual(before);
    await expect(store.flush()).rejects.toThrow(/previous local write failed/);
    const admissions = f.calls('admission').length;
    await expect(
      coordinator.openEditor(ids.record, f.environment, true),
    ).rejects.toThrow(/previous local write failed/);
    expect(f.calls('admission')).toHaveLength(admissions);
    await input.discard();
    await expect(store.flush()).resolves.toBeUndefined();
    const next = await coordinator.openEditor(ids.record, f.environment, true);
    expect(next.submission()).toBeNull();
    expect(rawLead(owner)).toMatchObject({
      deleted: 0,
      revision: before.revision + 1,
    });
    expect(f.savedCommands()).toEqual(commands);
    expect(f.calls('commit')).toHaveLength(1);
  });
});

describe('one exact installed lead-edit workspace coordinator', () => {
  it('reuses one coordinator and seeds only the fresh four-field command baseline', async () => {
    const owner = await fixture();
    const { f, coordinator, store, dependencies, editor } = owner;
    expect(openLeadEditWorkspace(dependencies)).toBe(coordinator);
    expect(await coordinator.openEditor(ids.record, f.environment)).toBe(
      editor,
    );
    expect(f.calls('admission')).toHaveLength(1);
    const saved = await store.getDraft('leads', ids.record);
    expect(saved?.data).toEqual(fields(f));
    expect(Object.keys(saved!.data).sort()).toEqual([
      'location',
      'name',
      'notes',
      'phone',
    ]);
    expect(store.hasEverAdmittedEdit).toBe(true);
    expect(store.can('draft:write', 'leads', { id: ids.record })).toBe(true);
    expect(store.can('draft:write', 'leads', { id: otherLeadId })).toBe(false);
    expect(store.can('settings:write', 'workspace')).toBe(false);
    expect(f.calls('commit')).toHaveLength(0);
    expect(f.held()).toBe(0);
  });

  it('retains incomplete local input without turning it into a canonical command', async () => {
    const owner = await fixture();
    const incomplete = {
      ...fields(owner.f),
      name: '',
      phone: '-',
      notes: '  Raw unfinished 🧱\n',
    };
    await draft(owner, incomplete);
    expect((await owner.store.getDraft('leads', ids.record))?.data).toEqual(
      incomplete,
    );
    expect(() =>
      owner.editor.submit(incomplete, owner.f.environment),
    ).toThrow();
    expect(owner.f.savedCommands()).toEqual([]);
    expect(owner.f.calls('commit')).toHaveLength(0);
    await expect(owner.store.flush()).resolves.toBeUndefined();
  });

  it('coalesces duplicate taps and durably claims the exact original before HTTP', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    const values = { ...fields(f), name: '  Submitted once  ' };
    await draft(owner, values);
    const reached = deferred<void>();
    const release = deferred<void>();
    f.releaseOnCleanup(() => release.resolve());
    const reply = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) => {
      if (new URL(url).pathname.endsWith('/edit/commit')) {
        const retained = f.savedCommands();
        expect(retained).toHaveLength(1);
        expect(retained[0]!.entry.state).toBe('sending');
        expect(retained[0]!.entry.attempts).toBe(1);
        expect(JSON.parse(String(init.body)).original.body).toBe(
          retained[0]!.entry.body,
        );
        reached.resolve();
        await release.promise;
      }
      return reply(url, init);
    });
    const first = editor.submit(values, f.environment);
    const second = editor.submit(values, f.environment);
    expect(second).toBe(first);
    await reached.promise;
    expect(f.held()).toBe(1);
    release.resolve();
    const result = await first;
    expect(result.state).toBe('confirmed');
    expect(await second).toEqual(result);
    expect(f.calls('commit')).toHaveLength(1);
    expect(f.savedCommands()[0]!.entry.body).toBe(
      JSON.parse(String(f.calls('commit')[0]![1].body)).original.body,
    );
    expect(f.held()).toBe(0);
  });

  it('queues offline and sends only after the explicit repeated submit uses that same original', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    const values = fields(f);
    f.setOnline(false);
    const queued = await editor.submit(values, f.environment);
    expect(queued.state).toBe('queued');
    expect(f.calls('commit')).toHaveLength(0);
    const retained = f.savedCommands()[0]!;
    f.setOnline(true);
    const confirmed = await editor.submit(values, f.environment);
    expect(confirmed).toEqual({ id: queued.id, state: 'confirmed' });
    expect(f.savedCommands()).toHaveLength(1);
    expect(f.savedCommands()[0]!.origin).toEqual(retained.origin);
    expect(f.savedCommands()[0]!.entry.body).toBe(retained.entry.body);
  });

  it('never dispatches another lead queued by a different open editor', async () => {
    const owner = await fixture();
    const { f, coordinator, editor } = owner;
    const other = await coordinator.openEditor(otherLeadId, f.environment);
    const firstFields = fields(f);
    const otherFields = fields(f, otherLeadId);
    f.setOnline(false);
    const first = await editor.submit(firstFields, f.environment);
    const second = await other.submit(otherFields, f.environment);
    f.setOnline(true);
    expect(await other.submit(otherFields, f.environment)).toEqual({
      id: second.id,
      state: 'confirmed',
    });
    expect(f.calls('commit')).toHaveLength(1);
    expect(
      JSON.parse(
        JSON.parse(String(f.calls('commit')[0]![1].body)).original.body,
      ).leadId,
    ).toBe(otherLeadId);
    expect(
      f.savedCommands().find((value) => value.entry.id === first.id)?.entry
        .state,
    ).toBe('queued');
  });

  it('keeps one immutable original through edits and a real close/reopen', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    const values = { ...fields(f), notes: '  Original queued text\n' };
    await draft(owner, values);
    f.setOnline(false);
    const queued = await editor.submit(values, f.environment);
    const retained = f.savedCommands()[0]!;
    const changed = {
      ...values,
      notes: 'Later editor input must not replace original',
    };
    await draft(owner, changed);
    expect(() => editor.submit(changed, f.environment)).toThrow(
      /original values/,
    );
    await owner.connection.close();
    f.setOnline(true);
    const reopened = await f.open();
    const next = await reopened.coordinator.openEditor(
      ids.record,
      f.environment,
    );
    expect(next.submission()).toEqual(queued);
    expect(() => next.submit(changed, f.environment)).toThrow(
      /original values/,
    );
    expect(await next.submit(values, f.environment)).toEqual({
      id: queued.id,
      state: 'confirmed',
    });
    expect(f.savedCommands()).toHaveLength(1);
    expect(f.savedCommands()[0]!.origin).toEqual(retained.origin);
    expect(f.savedCommands()[0]!.entry.body).toBe(retained.entry.body);
  });

  it('reopens a prior valid JSON encoding and sends its unchanged raw original after comparing the four values', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    const values = fields(f);
    f.setOnline(false);
    const queued = await editor.submit(values, f.environment);
    await owner.connection.close();
    const retainedBody = f.retainPriorQueuedEncoding(queued.id, (text) => {
      const body = JSON.parse(text);
      return (
        '\n' +
        JSON.stringify(
          {
            fields: {
              notes: body.fields.notes,
              location: body.fields.location,
              phone: body.fields.phone,
              name: body.fields.name,
            },
            baseVersion: body.baseVersion,
            leadId: body.leadId,
          },
          null,
          3,
        ).replaceAll('🧱', '\\ud83e\\uddf1') +
        '\n'
      );
    });
    f.setOnline(true);
    const reopened = await f.open();
    const next = await reopened.coordinator.openEditor(
      ids.record,
      f.environment,
    );
    expect(next.submission()).toEqual(queued);
    expect(await next.submit(values, f.environment)).toEqual({
      id: queued.id,
      state: 'confirmed',
    });
    expect(f.calls('commit')).toHaveLength(1);
    expect(
      JSON.parse(String(f.calls('commit')[0]![1].body)).original.body,
    ).toBe(retainedBody);
    expect(f.savedCommands()[0]!.entry.body).toBe(retainedBody);
  });

  it('keeps an unknown command held when receipt is absent, then confirms by lookup without another commit', async () => {
    const owner = await fixture();
    const { f, coordinator, editor } = owner;
    f.setCommitMode('lost-after-commit');
    const result = await editor.submit(fields(f), f.environment);
    expect(result.state).toBe('unknown');
    const retained = f.savedCommands()[0]!;
    f.showReceipts(false);
    const recovery = await coordinator.openRecovery(ids.record, f.environment);
    const page = await recovery.nextPage();
    expect(page.entries).toContainEqual(result);
    expect((await recovery.check(result.id, f.environment)).state).toBe(
      'unknown',
    );
    f.showReceipts(true);
    expect(await recovery.check(result.id, f.environment)).toEqual({
      id: result.id,
      state: 'confirmed',
    });
    expect(f.calls('commit')).toHaveLength(1);
    expect(f.calls('receipt')).toHaveLength(2);
    expect(f.savedCommands()[0]!.origin).toEqual(retained.origin);
    expect(f.savedCommands()[0]!.entry.body).toBe(retained.entry.body);
    expect(f.held()).toBe(0);
  });

  it('retries only the failed local enqueue under its same identity before the shared flush', async () => {
    const owner = await fixture();
    const { f, editor, store } = owner;
    const values = fields(f);
    let failed = false;
    f.setOnline(false);
    f.afterRun((sql, params) => {
      if (
        !failed &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        failed = true;
        throw new Error('Synthetic disk write failure');
      }
    });
    await expect(editor.submit(values, f.environment)).rejects.toThrow(
      /disk write failure/,
    );
    const prepared = editor.submission();
    expect(prepared?.state).toBe('prepared');
    expect(f.savedCommands()).toEqual([]);
    await expect(store.flush()).rejects.toThrow();
    const queued = await editor.submit(values, f.environment);
    expect(queued).toEqual({ id: prepared!.id, state: 'queued' });
    await expect(store.flush()).resolves.toBeUndefined();
    expect(f.savedCommands()).toHaveLength(1);
    expect(f.calls('commit')).toHaveLength(0);
  });

  it('retires an expired admission inside enqueue without committing its row or dispatching HTTP', async () => {
    const owner = await fixture();
    const { f, editor, store } = owner;
    let expired = false;
    f.afterRun((sql, params) => {
      if (
        !expired &&
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('workspace-commands')
      ) {
        expired = true;
        f.advance(300001);
      }
    });
    await expect(editor.submit(fields(f), f.environment)).rejects.toThrow();
    expect(expired).toBe(true);
    expect(f.savedCommands()).toEqual([]);
    expect(f.calls('commit')).toHaveLength(0);
    await expect(store.flush()).rejects.toThrow();
    expect(f.held()).toBe(0);
  });

  it.each(['token', 'response', 'body'])(
    'never confirms or replays a sending original when its edit lease expires during %s',
    async (phase) => {
      const owner = await fixture();
      const { f, editor } = owner;
      const reached = deferred<void>();
      const release = deferred<void>();
      f.releaseOnCleanup(() => release.resolve());
      if (phase === 'token')
        f.tokens.getAccessToken.mockImplementationOnce(async () => {
          reached.resolve();
          await release.promise;
          return 'fixture.access.token';
        });
      else {
        const reply = f.request.getMockImplementation()!;
        f.request.mockImplementation(async (url, init) => {
          const response = await reply(url, init);
          if (!new URL(url).pathname.endsWith('/edit/commit')) return response;
          if (phase === 'response') {
            reached.resolve();
            await release.promise;
          } else {
            Object.defineProperty(response, 'body', { value: null });
            const text = response.text.bind(response);
            response.text = async () => {
              reached.resolve();
              await release.promise;
              return text();
            };
          }
          return response;
        });
      }
      const pending = editor
        .submit(fields(f), f.environment)
        .catch((error: unknown) => error);
      await reached.promise;
      f.advance(300001);
      release.resolve();
      expect(await pending).toBeInstanceOf(Error);
      const retained = f.savedCommands()[0]!;
      expect(['sending', 'unknown']).toContain(retained.entry.state);
      expect(retained.entry.attempts).toBe(1);
      expect(retained.entry.receipt).toBeNull();
      expect(f.calls('commit')).toHaveLength(phase === 'token' ? 0 : 1);
      expect(() => editor.submission()).toThrow();
      expect(f.held()).toBe(0);
    },
  );

  it('retains the attempted original but exposes no completion after parent retirement', async () => {
    const owner = await fixture();
    const { f, editor, parent } = owner;
    const reached = deferred<void>();
    const release = deferred<void>();
    f.releaseOnCleanup(() => release.resolve());
    f.tokens.getAccessToken.mockImplementationOnce(async () => {
      reached.resolve();
      await release.promise;
      return 'fixture.access.token';
    });
    const pending = editor
      .submit(fields(f), f.environment)
      .catch((error: unknown) => error);
    await reached.promise;
    parent.close();
    release.resolve();
    expect(await pending).toBeInstanceOf(Error);
    expect(f.calls('commit')).toHaveLength(0);
    expect(f.savedCommands()[0]!.entry.state).toBe('sending');
    expect(() => editor.assertCurrent()).toThrow();
    expect(f.held()).toBe(0);
  });

  it('preserves old-origin draft and command rows when a new enrollment cannot reopen them', async () => {
    const owner = await fixture();
    const { f, editor } = owner;
    f.setOnline(false);
    await editor.submit(fields(f), f.environment);
    const before = f.savedCommands();
    await owner.connection.close();
    f.changeEnrollment(ids.request);
    f.setOnline(true);
    const reopened = await f.open();
    await expect(
      reopened.coordinator.openEditor(ids.record, f.environment),
    ).rejects.toThrow();
    expect(f.savedCommands()).toEqual(before);
    expect(f.calls('commit')).toHaveLength(0);
    const recovery = await reopened.coordinator.openRecovery(
      ids.record,
      f.environment,
    );
    expect((await recovery.nextPage()).entries).toEqual([]);
  });

  it.each(['submit', 'cancel', 'receipt'])(
    'checks the captured edit guard after the final %s transaction-release callback',
    async (method) => {
      const owner = await fixture();
      const { f, editor, coordinator } = owner;
      const values = fields(f);
      const ending: LeadEditEnvironment = {
        online: f.environment.online,
        holdTransaction() {
          const release = f.environment.holdTransaction();
          return () => {
            release();
            f.advance(300001);
          };
        },
      };
      if (method === 'submit') {
        await expect(editor.submit(values, ending)).rejects.toThrow();
      } else if (method === 'cancel') {
        f.setOnline(false);
        await editor.submit(values, f.environment);
        await expect(editor.cancel(ending)).rejects.toThrow();
      } else {
        f.setCommitMode('lost-after-commit');
        const sent = await editor.submit(values, f.environment);
        const recovery = await coordinator.openRecovery(
          ids.record,
          f.environment,
        );
        await expect(recovery.check(sent.id, ending)).rejects.toThrow();
      }
      expect(f.held()).toBe(0);
    },
  );

  it('hides a durable confirmation if a final busy=false subscriber retires the edit handle', async () => {
    const owner = await fixture();
    const { f, editor, coordinator } = owner;
    let retired = false;
    const stop = coordinator.subscribe(() => {
      if (!retired && !coordinator.isBusy()) {
        retired = true;
        f.advance(300001);
      }
    });
    try {
      await expect(editor.submit(fields(f), f.environment)).rejects.toThrow();
      expect(retired).toBe(true);
      expect(f.savedCommands()[0]!.entry.state).toBe('confirmed');
      expect(() => editor.submission()).toThrow();
    } finally {
      stop();
    }
  });

  it.each(['another-recovery', 'editor-discovery'])(
    'rejects an old recovery continuation after %s takes the bounded inspection cursor',
    async (interference) => {
      const owner = await fixture();
      const { f, editor, coordinator, connection } = owner;
      f.setCommitMode('unknown');
      const sent = await editor.submit(fields(f), f.environment);
      const template = f
        .savedCommands()
        .find((item) => item.entry.id === sent.id)!;
      // Synthetic pre-existing history uses the same real encrypted-row layout
      // and policy path. It creates no network calls or second storage engine.
      for (let index = 1; index <= 140; index++) {
        const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
        const retained = { ...template, entry: { ...template.entry, id } };
        connection.raw
          .prepare(
            `INSERT INTO v3_workspace_rows
          (namespace,user_id,organization_id,kind,module,id,status,revision,updated_at,deleted,json,authorization_json)
          SELECT namespace,user_id,organization_id,kind,module,?,status,revision,updated_at,deleted,?,authorization_json
          FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='workspace-commands' AND id=?`,
          )
          .run(id, JSON.stringify(retained), sent.id);
      }
      const before = f.savedCommands();
      const first = await coordinator.openRecovery(ids.record, f.environment);
      const page = await first.nextPage();
      expect(page.entries).toHaveLength(64);
      expect(page.done).toBe(false);
      if (interference === 'another-recovery') {
        const other = await coordinator.openRecovery(
          otherLeadId,
          f.environment,
        );
        expect((await other.nextPage()).done).toBe(false);
        expect((await other.nextPage()).done).toBe(false);
      } else await coordinator.openEditor(otherLeadId, f.environment);
      await expect(first.nextPage()).rejects.toMatchObject({
        code: 'inspection-changed',
      });
      // The explicit fresh recovery restarts its private inspection. It neither
      // skips history under an old continuation nor resends any attempt.
      const restarted = await coordinator.openRecovery(
        ids.record,
        f.environment,
      );
      expect(await restarted.nextPage()).toEqual(page);
      expect(f.savedCommands()).toEqual(before);
      expect(f.calls('commit')).toHaveLength(1);
      expect(f.calls('receipt')).toHaveLength(0);
      expect(f.held()).toBe(0);
    },
  );
});

it('automatically sends the exact previously submitted lead update on reconnect', async () => {
  const owner = await fixture();
  const { f, editor } = owner;
  const scheduler = foregroundSubmissions(owner.store);
  const values = fields(f);
  f.setOnline(false);
  const queued = await editor.submit(values, f.environment);
  const retained = f.savedCommands()[0]!;
  f.setOnline(true);
  scheduler.configure(true);
  await scheduler.settle();
  expect(editor.submission()).toEqual({ id: queued.id, state: 'confirmed' });
  expect(f.calls('commit')).toHaveLength(1);
  expect(f.savedCommands()[0]!.entry.body).toBe(retained.entry.body);
  expect(f.savedCommands()[0]!.origin).toEqual(retained.origin);
  scheduler.close();
});

it('registers a retained queued lead update after a fresh admission and database reopen', async () => {
  const owner = await fixture();
  const { f, editor } = owner;
  const values = fields(f);
  f.setOnline(false);
  const queued = await editor.submit(values, f.environment);
  const original = f.savedCommands()[0]!;
  await owner.connection.close();
  f.setOnline(true);
  const reopened = await f.open();
  const next = await reopened.coordinator.openEditor(ids.record, f.environment);
  const scheduler = foregroundSubmissions(reopened.store);
  expect(next.submission()).toEqual(queued);
  expect(f.calls('commit')).toHaveLength(0);
  scheduler.configure(true);
  await scheduler.settle();
  expect(next.submission()).toEqual({ id: queued.id, state: 'confirmed' });
  expect(f.calls('commit')).toHaveLength(1);
  expect(f.savedCommands()[0]!.entry.body).toBe(original.entry.body);
  expect(f.savedCommands()[0]!.origin).toEqual(original.origin);
  scheduler.close();
});
