import { afterEach, describe, expect, it } from 'vitest';
import {
  createProjectSiteReportWorkspaceFixture,
  reportFields,
  ids,
} from '../data/project-site-report-workspace.test-support';
import { gateFields } from '../data/project-gate-workspace.test-support';
import { deferred } from './project-gate-fixture.test-support';
import { foregroundSubmissions } from '../data/foreground-submissions';
import { newProjectDailyReportForm } from '@business-os/core/project-daily-report';

const fixtures: ReturnType<typeof createProjectSiteReportWorkspaceFixture>[] =
  [];
afterEach(async () => {
  for (const f of fixtures.splice(0).reverse()) await f.close();
});
async function opened() {
  const f = createProjectSiteReportWorkspaceFixture();
  fixtures.push(f);
  const owner = await f.open();
  const editor = await owner.coordinator.newEntry(f.environment);
  return { f, ...owner, editor };
}
async function save(
  owner: Awaited<ReturnType<typeof opened>>,
  values = { ...reportFields },
) {
  const before = await owner.store.getDraftState(
    'project-site-report-drafts',
    owner.editor.draftId,
  );
  return owner.store.saveDraft(
    'project-site-report-drafts',
    owner.editor.draftId,
    values,
    before.revision,
  );
}
function rawDraft(owner: Awaited<ReturnType<typeof opened>>) {
  return owner.connection.raw
    .prepare(
      "SELECT revision,json,authorization_json,deleted FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='project-site-report-drafts' AND id=?",
    )
    .get(owner.editor.draftId) as {
    revision: number;
    json: string;
    authorization_json: string;
    deleted: number;
  };
}

describe('daily reports through the installed project, shared outbox and actual SQLite', () => {
  it('admits eight report fields under a read-only project parent without gate-submit permission', async () => {
    const owner = await opened();
    expect(owner.parent.canSubmit).toBe(false);
    expect(
      (
        await owner.store.getDraft(
          'project-site-report-drafts',
          owner.editor.draftId,
        )
      )?.data,
    ).toEqual(newProjectDailyReportForm(owner.editor.policy));
    expect(owner.store.can('draft:write', 'project-gate-drafts')).toBe(false);
    expect(owner.store.can('record:read', 'leads')).toBe(false);
    expect(owner.f.calls('admission', 'gate')).toHaveLength(1);
    expect(owner.f.calls('admission')).toHaveLength(1);
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(owner.f.held()).toBe(0);
  });

  it('keeps unfinished input, then queues all eight exact strings and one atomic revision binding offline', async () => {
    const owner = await opened();
    const partial = {
      ...reportFields,
      report_date: '',
      worker_count: '+',
      completed_work: '\n',
      tomorrow_plan: '',
    };
    await save(owner, partial);
    expect(() => owner.editor.submit(partial, owner.f.environment)).toThrow(
      /report date/,
    );
    expect(JSON.parse(rawDraft(owner).json)).toEqual(partial);
    expect(owner.f.savedCommands()).toEqual([]);
    const saved = await save(owner);
    owner.f.setOnline(false);
    const result = await owner.editor.submit(reportFields, owner.f.environment);
    expect(result.state).toBe('queued');
    const command = owner.f.savedCommands()[0]!;
    expect(command).toMatchObject({
      version: 5,
      origin: {
        kind: 'project-site-report-v1',
        draftId: owner.editor.draftId,
        reportContext: ids.reportContext,
        enrollmentGeneration: ids.reportEnrollment,
      },
      submittedDraft: { revision: saved.revision },
    });
    expect(JSON.parse(command.entry.body).values).toEqual(reportFields);
    expect(rawDraft(owner).revision).toBe(saved.revision + 1);
    expect(JSON.parse(rawDraft(owner).authorization_json).submission).toEqual({
      id: result.id,
      revision: saved.revision,
    });
    expect(owner.f.calls('commit')).toHaveLength(0);
  });

  it('discovers the same saved report after a real database close and reopen', async () => {
    const owner = await opened();
    await save(owner);
    await owner.connection.close();
    const next = await owner.f.open();
    const directory = await next.coordinator.openDrafts(owner.f.environment);
    expect(await directory.nextPage()).toEqual({
      ids: [owner.editor.draftId],
      done: true,
    });
    expect(next.store.can('draft:read', 'project-site-report-drafts')).toBe(
      false,
    );
    const editor = await next.coordinator.openEditor(
      owner.editor.draftId,
      owner.f.environment,
    );
    expect(editor.submission()).toBeNull();
    expect(
      (await next.store.getDraft('project-site-report-drafts', editor.draftId))
        ?.data,
    ).toEqual(reportFields);
    expect(owner.f.calls('commit')).toHaveLength(0);
  });

  it('restores an immutable queued original after reopen and delivers that same body', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    const queued = await owner.editor.submit(reportFields, owner.f.environment);
    const before = owner.f.savedCommands()[0]!;
    await owner.connection.close();
    owner.f.setOnline(true);
    const next = await owner.f.open();
    const editor = await next.coordinator.openEditor(
      owner.editor.draftId,
      owner.f.environment,
    );
    expect(editor.submission()).toEqual(queued);
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(
      await editor.submit(editor.submissionFields()!, owner.f.environment),
    ).toEqual({ id: queued.id, state: 'confirmed' });
    expect(owner.f.savedCommands()[0]!.entry.body).toBe(before.entry.body);
    expect(owner.f.savedCommands()[0]!.origin).toEqual(before.origin);
  });

  it('coalesces duplicate taps to one durable append and rejects changed original values', async () => {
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
    const first = owner.editor.submit(reportFields, owner.f.environment);
    await reached.promise;
    expect(owner.editor.submit(reportFields, owner.f.environment)).toBe(first);
    release.resolve();
    expect((await first).state).toBe('confirmed');
    expect(() =>
      owner.editor.submit(
        { ...reportFields, worker_count: '8' },
        owner.f.environment,
      ),
    ).toThrow(/original/);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.savedCommands()).toHaveLength(1);
  });

  it('does not replay an uncertain report or infer confirmation from an absent receipt', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('unknown');
    const first = await owner.editor.submit(reportFields, owner.f.environment);
    expect(first.state).toBe('unknown');
    await owner.editor.submit(reportFields, owner.f.environment);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual(first);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual(first);
    expect(owner.f.calls('commit')).toHaveLength(1);
    expect(owner.f.calls('receipt')).toHaveLength(2);
  });

  it('checks a lost successful response without altering its raw form or resending', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(reportFields, owner.f.environment);
    expect(first.state).toBe('unknown');
    const before = rawDraft(owner);
    const recovery = await owner.coordinator.openRecovery(owner.f.environment);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual({
      id: first.id,
      state: 'confirmed',
    });
    expect(rawDraft(owner)).toEqual(before);
    expect(owner.f.calls('commit')).toHaveLength(1);
  });

  it('recovers an old generation/date after submission rights end without granting raw draft access', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(reportFields, owner.f.environment);
    const retained = owner.f.savedCommands()[0]!;
    await owner.connection.close();
    owner.f.advance(12 * 86400000);
    owner.f.setServerDay('2027-01-06');
    owner.f.setReportContext(ids.other);
    owner.f.setReportEnrollment(ids.entry);
    owner.f.setMaySubmit(false);
    owner.f.setSiteStage('handover');
    const next = await owner.f.open();
    const recovery = await next.coordinator.openRecovery(owner.f.environment);
    expect((await recovery.nextPage()).entries).toEqual([first]);
    expect(await recovery.check(first.id, owner.f.environment)).toEqual({
      id: first.id,
      state: 'confirmed',
    });
    expect(next.store.can('draft:read', 'project-site-report-drafts')).toBe(
      false,
    );
    expect(owner.f.savedCommands()[0]!.entry.body).toBe(retained.entry.body);
    expect(owner.f.calls('commit')).toHaveLength(1);
    const sent = JSON.parse(String(owner.f.calls('receipt')[0]![1].body));
    expect(sent.expected.enrollmentGeneration).toBe(ids.entry);
    expect(JSON.parse(sent.original.body).target.context).toBe(
      ids.reportContext,
    );
    expect(JSON.parse(sent.original.body).values.report_date).toBe(
      '2026-12-25',
    );
  });

  it('denies historical recovery after project deletion/recreation while preserving the original', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('lost-after-commit');
    const first = await owner.editor.submit(reportFields, owner.f.environment);
    await owner.connection.close();
    owner.f.setIncarnation(ids.other);
    const next = await owner.f.open();
    const recovery = await next.coordinator.openRecovery(owner.f.environment);
    expect((await recovery.nextPage()).entries).toEqual([]);
    await expect(
      recovery.check(first.id, owner.f.environment),
    ).rejects.toThrow();
    expect(owner.f.calls('receipt')).toHaveLength(0);
    expect(owner.f.savedCommands()[0]!.entry.id).toBe(first.id);
  });

  it.each(['worker_count', 'checks_required', 'report_date'] as const)(
    'rejects a confirmed receipt with a different raw %s',
    async (field) => {
      const owner = await opened();
      await save(owner);
      owner.f.setCommitMode('lost-after-commit');
      const first = await owner.editor.submit(
        reportFields,
        owner.f.environment,
      );
      const reply = owner.f.auth.request.getMockImplementation()!;
      owner.f.auth.request.mockImplementation(async (url, init) => {
        const result = await reply(url, init);
        if (!new URL(url).pathname.endsWith('/receipt')) return result;
        const value = await result.json();
        value.receipt.values[field] =
          field === 'worker_count'
            ? '8'
            : field === 'report_date'
              ? '2026-12-24'
              : 'Different check';
        return Response.json(value);
      });
      const recovery = await owner.coordinator.openRecovery(
        owner.f.environment,
      );
      expect(await recovery.check(first.id, owner.f.environment)).toEqual(
        first,
      );
      expect(owner.f.savedCommands()[0]!.entry.state).toBe('unknown');
      expect(owner.f.calls('commit')).toHaveLength(1);
    },
  );

  it('cancels a never-sent report without recycling its draft into another command', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setOnline(false);
    const first = await owner.editor.submit(reportFields, owner.f.environment);
    expect(await owner.editor.cancel(owner.f.environment)).toEqual({
      id: first.id,
      state: 'cancelled',
    });
    owner.f.setOnline(true);
    expect(
      (await owner.editor.submit(reportFields, owner.f.environment)).state,
    ).toBe('cancelled');
    expect(owner.f.calls('commit')).toHaveLength(0);
    expect(owner.f.savedCommands()).toHaveLength(1);
  });

  it('rejects cancellation after a possibly successful append', async () => {
    const owner = await opened();
    await save(owner);
    owner.f.setCommitMode('unknown');
    await owner.editor.submit(reportFields, owner.f.environment);
    await expect(owner.editor.cancel(owner.f.environment)).rejects.toThrow();
    expect(owner.f.savedCommands()[0]!.entry.state).toBe('unknown');
  });

  it('keeps one prepared original across a failed atomic enqueue and explicit retry', async () => {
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
        throw new Error('Synthetic storage failure');
      }
    });
    await expect(
      owner.editor.submit(reportFields, owner.f.environment),
    ).rejects.toThrow();
    const first = owner.editor.submission();
    expect(first?.state).toBe('prepared');
    expect(owner.f.savedCommands()).toEqual([]);
    expect(owner.f.calls('commit')).toHaveLength(0);
    owner.f.afterRun(undefined);
    expect(
      await owner.editor.submit(reportFields, owner.f.environment),
    ).toEqual({ id: first!.id, state: 'confirmed' });
  });

  it('retains an accepted failed-input barrier instead of requesting replacement access', async () => {
    const owner = await opened();
    const state = await owner.store.getDraftState(
      'project-site-report-drafts',
      owner.editor.draftId,
    );
    const editor = owner.store.createDraftEditor(
      'project-site-report-drafts',
      owner.editor.draftId,
      state.revision,
    );
    owner.f.afterRun((sql, params) => {
      if (
        sql.includes('INSERT INTO v3_workspace_rows') &&
        params.includes('project-site-report-drafts')
      )
        throw new Error('Synthetic disk failure');
    });
    await expect(editor.save(reportFields)).rejects.toThrow();
    const count = owner.f.calls('admission').length;
    await expect(
      owner.coordinator.newEntry(owner.f.environment),
    ).rejects.toThrow();
    await expect(
      owner.coordinator.openDrafts(owner.f.environment),
    ).rejects.toThrow();
    expect(owner.f.calls('admission')).toHaveLength(count);
    expect(owner.coordinator.currentEditor()).toBe(owner.editor);
    owner.f.afterRun(undefined);
    await editor.discard();
    editor.close();
  });

  it('permanently retires report fields on foreground and account ABA changes', async () => {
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

  it('does not expose a completed result after the update-hold release retires the parent', async () => {
    const owner = await opened();
    await save(owner);
    await expect(
      owner.editor.submit(reportFields, {
        online: () => true,
        holdTransaction: () => () => owner.parent.close(),
      }),
    ).rejects.toThrow();
    expect(owner.f.savedCommands()[0]!.entry.state).toBe('confirmed');
    expect(() => owner.editor.submissionFields()).toThrow();
  });

  it('shares the existing registry/worker with gates and recovers only its own family', async () => {
    const f = createProjectSiteReportWorkspaceFixture();
    fixtures.push(f);
    f.setGateMaySubmit(true);
    const owner = await f.open();
    const gate = owner.gate();
    const gateEditor = await gate.newEntry(f.environment);
    let state = await owner.store.getDraftState(
      'project-gate-drafts',
      gateEditor.draftId,
    );
    await owner.store.saveDraft(
      'project-gate-drafts',
      gateEditor.draftId,
      gateFields,
      state.revision,
    );
    expect((await gateEditor.submit(gateFields, f.environment)).state).toBe(
      'confirmed',
    );
    const report = await owner.coordinator.newEntry(f.environment);
    state = await owner.store.getDraftState(
      'project-site-report-drafts',
      report.draftId,
    );
    await owner.store.saveDraft(
      'project-site-report-drafts',
      report.draftId,
      reportFields,
      state.revision,
    );
    f.setCommitMode('lost-after-commit');
    const unknown = await report.submit(reportFields, f.environment);
    const reportRecovery = await owner.coordinator.openRecovery(f.environment);
    const gateRecovery = await gate.openRecovery(f.environment);
    expect((await reportRecovery.nextPage()).entries).toEqual([unknown]);
    expect((await gateRecovery.nextPage()).entries).toEqual([
      gateEditor.submission(),
    ]);
    expect(await reportRecovery.check(unknown.id, f.environment)).toEqual({
      id: unknown.id,
      state: 'confirmed',
    });
    expect(f.savedCommands().map((value) => value.version)).toEqual([3, 5]);
    expect(f.calls('commit', 'gate')).toHaveLength(1);
    expect(f.calls('commit')).toHaveLength(1);
    expect(f.calls('receipt')).toHaveLength(1);
    expect(f.calls('receipt', 'gate')).toHaveLength(0);
  });

  it('sends an eligible queued report after reconnection through the existing scheduler only', async () => {
    const owner = await opened();
    await save(owner);
    const scheduler = foregroundSubmissions(owner.store);
    owner.f.setOnline(false);
    const queued = await owner.editor.submit(reportFields, owner.f.environment);
    const before = owner.f.savedCommands()[0]!;
    owner.f.setOnline(true);
    scheduler.configure(false);
    await scheduler.settle();
    expect(owner.f.calls('commit')).toHaveLength(0);
    scheduler.configure(true);
    await scheduler.settle();
    expect(owner.editor.submission()).toEqual({
      id: queued.id,
      state: 'confirmed',
    });
    expect(owner.f.savedCommands()[0]!.entry.body).toBe(before.entry.body);
    expect(owner.f.calls('commit')).toHaveLength(1);
    scheduler.close();
  });
});

it.each(['gate', 'report'] as const)(
  'retains and automatically drains the sibling original while a %s request occupies the shared worker',
  async (firstFamily) => {
    const f = createProjectSiteReportWorkspaceFixture();
    fixtures.push(f);
    f.setGateMaySubmit(true);
    const owner = await f.open();
    const gate = owner.gate();
    const gateEditor = await gate.newEntry(f.environment);
    const reportEditor = await owner.coordinator.newEntry(f.environment);
    for (const [module, editor, fields] of [
      ['project-gate-drafts', gateEditor, gateFields],
      ['project-site-report-drafts', reportEditor, reportFields],
    ] as const) {
      const state = await owner.store.getDraftState(module, editor.draftId);
      await owner.store.saveDraft(
        module,
        editor.draftId,
        fields,
        state.revision,
      );
    }
    const firstEditor = firstFamily === 'gate' ? gateEditor : reportEditor;
    const secondEditor = firstFamily === 'gate' ? reportEditor : gateEditor;
    const firstFields = firstFamily === 'gate' ? gateFields : reportFields;
    const secondFields = firstFamily === 'gate' ? reportFields : gateFields;
    const secondFamily = firstFamily === 'gate' ? 'report' : 'gate';
    const reached = deferred<void>(),
      secondReached = deferred<void>(),
      release = deferred<void>();
    f.releaseOnCleanup(() => release.resolve());
    const reply = f.auth.request.getMockImplementation()!;
    f.auth.request.mockImplementation(async (url, init) => {
      const path = new URL(url).pathname;
      if (
        path.endsWith('/commit') &&
        path.includes(
          firstFamily === 'gate' ? '/project-gate/' : '/project-site-report/',
        )
      ) {
        reached.resolve();
        await release.promise;
      } else if (path.endsWith('/commit')) {
        secondReached.resolve();
      }
      return reply(url, init);
    });
    const scheduler = foregroundSubmissions(owner.store);
    const first = firstEditor.submit(firstFields, f.environment);
    try {
      await reached.promise;
      const queued = await secondEditor.submit(secondFields, f.environment);
      expect(queued.state).toBe('queued');
      const original = f
        .savedCommands()
        .find((value) => value.entry.id === queued.id)!;
      expect(original.entry.attempts).toBe(0);
      scheduler.configure(true);
      await scheduler.settle();
      expect(f.calls('commit', secondFamily)).toHaveLength(0);
      expect(secondEditor.submission()).toEqual(queued);
      release.resolve();
      expect((await first).state).toBe('confirmed');
      await secondReached.promise;
      await scheduler.settle();
      expect(secondEditor.submission()).toEqual({
        id: queued.id,
        state: 'confirmed',
      });
      const completed = f
        .savedCommands()
        .find((value) => value.entry.id === queued.id)!;
      expect(completed.entry.body).toBe(original.entry.body);
      expect(completed.origin).toEqual(original.origin);
      expect(f.calls('commit', 'gate')).toHaveLength(1);
      expect(f.calls('commit', 'report')).toHaveLength(1);
      expect(f.calls('receipt')).toHaveLength(0);
    } finally {
      release.resolve();
      await first.catch(() => undefined);
      scheduler.close();
    }
  },
);
