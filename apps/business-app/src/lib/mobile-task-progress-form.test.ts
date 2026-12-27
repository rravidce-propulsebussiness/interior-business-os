import { describe, expect, it } from 'vitest';
import {
  decodeTaskProgressDraft,
  taskProgressCancelsAt100,
  taskProgressCompletes,
  taskProgressDraftForm,
  taskProgressDraftScope,
} from '../app/dashboard/operations/task-progress-draft-form';
import type { TaskProgressCommandAccess } from '../app/dashboard/operations/task-progress-command-types';
import { operationDraftCodec } from '../app/dashboard/operations/operation-draft-codecs';

const id = '76000000-0000-4000-8000-000000000001';
const projectId = '77000000-0000-4000-8000-000000000001';
const access: TaskProgressCommandAccess = {
  schemaVersion: 1,
  action: 'task_progress',
  sourceEntity: 'project_tasks',
  sourceId: id,
  sourceVersion: 7,
  sourceStatus: 'in_progress',
  organizationId: '77000000-0000-4000-8000-000000000002',
  projectId,
  permissions: { view: true, submit: true, complete: true },
};
const initial = {
  id,
  version: 7,
  status: 'in_progress',
  completion_percentage: '25.00',
  reason: '',
};

describe('task progress raw values', () => {
  it.each(['', '33.', '033.20', '100.000000'])(
    'preserves unfinished or formatted percentage %j and exact reason',
    (completion_percentage) => {
      const form = {
        status: '',
        completion_percentage,
        reason: '  Original reason\nNext line  ',
      };
      expect(decodeTaskProgressDraft(form)).toEqual(form);
      expect(taskProgressDraftForm({ ...initial, ...form })).toEqual(form);
    },
  );

  it('retains only the three existing editable fields and their task-specific bounds', () => {
    const form = taskProgressDraftForm(initial);
    expect(form).toEqual({
      status: 'in_progress',
      completion_percentage: '25.00',
      reason: '',
    });
    expect(
      decodeTaskProgressDraft({
        ...form,
        completion_percentage: '0'.repeat(25),
        reason: 'x'.repeat(3000),
      }).reason,
    ).toHaveLength(3000);
    for (const change of [
      { id },
      { version: 8 },
      { complete: true },
      { note: 'Other action' },
      { completion_percentage: 25 },
      { completion_percentage: '1'.repeat(26) },
      { reason: 'x'.repeat(3001) },
      { status: 'completed' },
    ])
      expect(() => decodeTaskProgressDraft({ ...form, ...change })).toThrow(
        /needs review/,
      );
  });
});

describe('task progress completion eligibility', () => {
  it.each([
    ['done', '25', true, false],
    ['blocked', '100', true, false],
    ['blocked', '0100.00', true, false],
    ['in_progress', '100.000000', true, false],
    ['blocked', '99.99', false, false],
    ['cancelled', '100.00', false, true],
    ['cancelled', '00100', false, true],
    ['cancelled', '0', false, false],
  ] as const)(
    'checks %s/%s without rewriting the form',
    (status, completion_percentage, completes, invalidCancellation) => {
      const form = { status, completion_percentage, reason: '' };
      const copy = structuredClone(form);
      expect(taskProgressCompletes(form)).toBe(completes);
      expect(taskProgressCancelsAt100(form)).toBe(invalidCancellation);
      expect(form).toEqual(copy);
    },
  );
});

describe('task progress source and capability scope', () => {
  it('pins completion eligibility even when source version and submit permission stay the same', () => {
    const original = taskProgressDraftScope(access, initial);
    const blockedCompletion = {
      ...access,
      permissions: { ...access.permissions, complete: false },
    };
    expect(original).not.toBeNull();
    expect(taskProgressDraftScope(blockedCompletion, initial)).not.toBeNull();
    expect(taskProgressDraftScope(blockedCompletion, initial)).not.toBe(
      original,
    );
    expect(
      taskProgressDraftScope(
        {
          ...access,
          permissions: {
            view: true,
            submit: true,
          } as TaskProgressCommandAccess['permissions'],
        },
        initial,
      ),
    ).toBeNull();
  });

  it.each(['done', 'cancelled'] as const)(
    'keeps %s sources read-only, unlike site notes',
    (sourceStatus) => {
      const finalInitial = {
        ...initial,
        status: sourceStatus,
        completion_percentage: sourceStatus === 'done' ? '100' : '25',
      };
      expect(
        taskProgressDraftScope({ ...access, sourceStatus }, finalInitial),
      ).toBeNull();
      expect(
        taskProgressDraftScope(
          {
            ...access,
            sourceStatus,
            permissions: { view: true, submit: false, complete: false },
          },
          finalInitial,
        ),
      ).not.toBeNull();
    },
  );

  it('rejects malformed source, mismatched initial values and inconsistent capability flags', () => {
    expect(taskProgressDraftScope(undefined, initial)).toBeNull();
    const changes: Partial<TaskProgressCommandAccess>[] = [
      { sourceEntity: 'project_milestones' as 'project_tasks' },
      { action: 'site_note' as 'task_progress' },
      {
        sourceStatus: 'completed' as TaskProgressCommandAccess['sourceStatus'],
      },
      { organizationId: 'wrong-company' },
      { projectId: 'wrong-project' },
      { sourceId: 'wrong-task' },
      { schemaVersion: 2 as 1 },
      { permissions: { view: false, submit: true, complete: true } },
      { permissions: { view: true, submit: false, complete: true } },
    ];
    for (const change of changes)
      expect(
        taskProgressDraftScope({ ...access, ...change }, initial),
      ).toBeNull();
    for (const change of [
      { id: projectId },
      { version: 8 },
      { status: 'todo' },
      { reason: 'Prior event' },
      { completion_percentage: 25 },
      { completion_percentage: '25.' },
      { completion_percentage: '100' },
      { completion_percentage: '101' },
    ])
      expect(
        taskProgressDraftScope(access, { ...initial, ...change }),
      ).toBeNull();
  });

  it('pins safe original identity/version and readable nonfinal access', () => {
    const original = taskProgressDraftScope(access, initial);
    for (const change of [
      { organizationId: projectId },
      { projectId: id },
      { permissions: { view: true, submit: false, complete: false } },
    ])
      expect(
        taskProgressDraftScope({ ...access, ...change }, initial),
      ).not.toBe(original);
    for (const version of [0, 1.5, Number.MAX_SAFE_INTEGER])
      expect(
        taskProgressDraftScope(
          { ...access, sourceVersion: version },
          { ...initial, version },
        ),
      ).toBeNull();
    expect(
      taskProgressDraftScope(
        { ...access, sourceVersion: Number.MAX_SAFE_INTEGER - 1 },
        { ...initial, version: Number.MAX_SAFE_INTEGER - 1 },
      ),
    ).not.toBeNull();
  });

  it('keeps note and task-progress drafts separate despite their shared source entity', () => {
    const progress = operationDraftCodec('task_progress')!;
    const note = operationDraftCodec('site_note')!;
    const noteAccess = {
      ...access,
      action: 'site_note' as const,
      permissions: { view: true, submit: true },
    };
    expect(progress.scope(access, initial)).not.toBeNull();
    expect(progress.scope(noteAccess, initial)).toBeNull();
    expect(note.scope(access, { id, version: 7, note: '' })).toBeNull();
    expect(() => progress.decode({ note: 'Keep independent note' })).toThrow();
    expect(() => note.decode(taskProgressDraftForm(initial))).toThrow();
    expect(progress.startLabel).toBe('Start from current task');
  });
});
