import { z } from 'zod';
import {
  milestoneStatuses,
  type MilestoneCommandAccess,
} from './milestone-command-types';

const rawForm = z
  .object({
    status: z.enum(['', ...milestoneStatuses]),
    completion_percentage: z.string().max(26),
    reason: z.string().max(10000),
  })
  .strict();

export type MilestoneDraftForm = {
  status: string;
  completion_percentage: string;
  reason: string;
};

/** Preserve unfinished text. Command validation happens only on explicit Save. */
export function decodeMilestoneDraft(value: unknown): MilestoneDraftForm {
  const parsed = rawForm.safeParse(value);
  if (!parsed.success)
    throw Error(
      'The saved milestone values need review before they can be opened.',
    );
  return parsed.data;
}

export function milestoneDraftForm(
  value: Record<string, unknown>,
): MilestoneDraftForm {
  return {
    status: String(value.status ?? ''),
    completion_percentage: String(value.completion_percentage ?? ''),
    reason: String(value.reason ?? ''),
  };
}

/** A legacy or mismatched snapshot can never become a new local command grant. */
export function milestoneDraftScope(
  access: MilestoneCommandAccess | undefined,
  initial: Record<string, unknown>,
): string | null {
  if (
    !access ||
    access.schemaVersion !== 1 ||
    access.action !== 'milestone_progress' ||
    access.sourceEntity !== 'project_milestones' ||
    ![access.sourceId, access.projectId, access.organizationId].every(
      (id) => z.uuid().safeParse(id).success,
    ) ||
    !Number.isSafeInteger(access.sourceVersion) ||
    access.sourceVersion < 1 ||
    access.sourceVersion >= Number.MAX_SAFE_INTEGER ||
    !milestoneStatuses.includes(access.sourceStatus) ||
    initial.id !== access.sourceId ||
    initial.version !== access.sourceVersion ||
    initial.status !== access.sourceStatus ||
    access.permissions?.view !== true ||
    typeof access.permissions.submit !== 'boolean'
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
  ]);
}
