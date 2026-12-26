import { z } from 'zod';
import {
  TASK_PROGRESS_STATUSES,
  type TaskProgressCommandAccess,
} from './task-progress-command-types';

const rawForm = z
  .object({
    status: z.enum(['', ...TASK_PROGRESS_STATUSES]),
    completion_percentage: z.string().max(25),
    reason: z.string().max(3000),
  })
  .strict();

export type TaskProgressDraftForm = {
  status: string;
  completion_percentage: string;
  reason: string;
};

export function decodeTaskProgressDraft(value: unknown): TaskProgressDraftForm {
  const parsed = rawForm.safeParse(value);
  if (!parsed.success)
    throw Error(
      'The saved task progress needs review before it can be opened.',
    );
  return parsed.data;
}

export function taskProgressDraftForm(
  value: Record<string, unknown>,
): TaskProgressDraftForm {
  return {
    status: String(value.status ?? ''),
    completion_percentage: String(value.completion_percentage ?? ''),
    reason: String(value.reason ?? ''),
  };
}

/** These are eligibility checks only. The original status and numeric string
 * remain unchanged; the canonical transaction performs normalization. */
export function taskProgressCompletes(form: TaskProgressDraftForm): boolean {
  return (
    form.status === 'done' ||
    (form.status !== 'cancelled' &&
      /^0*100(?:\.0{1,6})?$/.test(form.completion_percentage))
  );
}

export function taskProgressCancelsAt100(form: TaskProgressDraftForm): boolean {
  return (
    form.status === 'cancelled' &&
    /^0*100(?:\.0{1,6})?$/.test(form.completion_percentage)
  );
}

export function taskProgressDraftScope(
  access: TaskProgressCommandAccess | undefined,
  initial: Record<string, unknown>,
): string | null {
  if (
    !access ||
    access.schemaVersion !== 1 ||
    access.action !== 'task_progress' ||
    access.sourceEntity !== 'project_tasks' ||
    ![access.sourceId, access.projectId, access.organizationId].every(
      (id) => z.uuid().safeParse(id).success,
    ) ||
    !Number.isSafeInteger(access.sourceVersion) ||
    access.sourceVersion < 1 ||
    access.sourceVersion >= Number.MAX_SAFE_INTEGER ||
    !TASK_PROGRESS_STATUSES.includes(access.sourceStatus) ||
    initial.id !== access.sourceId ||
    initial.version !== access.sourceVersion ||
    initial.status !== access.sourceStatus ||
    initial.reason !== '' ||
    typeof initial.completion_percentage !== 'string' ||
    initial.completion_percentage.length > 25 ||
    !/^\d+(\.\d{1,6})?$/.test(initial.completion_percentage) ||
    Number(initial.completion_percentage) > 100 ||
    (access.sourceStatus === 'done') !==
      (Number(initial.completion_percentage) === 100) ||
    access.permissions?.view !== true ||
    typeof access.permissions.submit !== 'boolean' ||
    typeof access.permissions.complete !== 'boolean' ||
    (!access.permissions.submit && access.permissions.complete) ||
    (['done', 'cancelled'].includes(access.sourceStatus) &&
      access.permissions.submit)
  )
    return null;
  return JSON.stringify([
    access.organizationId,
    access.projectId,
    access.action,
    access.sourceId,
    access.sourceVersion,
    access.sourceStatus,
    access.permissions.submit,
    access.permissions.complete,
  ]);
}
