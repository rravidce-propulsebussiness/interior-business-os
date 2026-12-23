import { z } from 'zod';
import { projectStageLifecycleTargetSchema } from './project-stage-lifecycle-model';
import {
  PROJECT_STAGE_LIFECYCLE_ACTIONS,
  PROJECT_STAGE_LIFECYCLE_MAX_VERSION,
  PROJECT_STAGE_LIFECYCLE_STATUSES,
  type ProjectStageLifecycleAction,
  type ProjectStageLifecycleStatus,
} from './project-stage-lifecycle-types';

export function projectStageLifecycleResultStatus(
  action: ProjectStageLifecycleAction,
): ProjectStageLifecycleStatus {
  if (action === 'pause') return 'on_hold';
  if (action === 'submit_for_qc') return 'ready_for_qc';
  if (action === 'mark_complete') return 'completed';
  return 'in_progress';
}

export const projectStageLifecycleCommandSchema = z
  .object({
    operation: z.literal('stage_execution'),
    projectId: z.uuid(),
    target: projectStageLifecycleTargetSchema.extend({
      version: z.number().int().min(0).max(PROJECT_STAGE_LIFECYCLE_MAX_VERSION),
    }),
    values: z
      .object({ action: z.enum(PROJECT_STAGE_LIFECYCLE_ACTIONS) })
      .strict(),
  })
  .strict()
  .refine(({ target, values }) => {
    const expected: Record<
      ProjectStageLifecycleAction,
      ProjectStageLifecycleStatus
    > = {
      start: 'not_started',
      pause: 'in_progress',
      resume: 'on_hold',
      submit_for_qc: 'in_progress',
      reopen: 'ready_for_qc',
      mark_complete: 'in_progress',
    };
    return target.status === expected[values.action];
  });

/** The RPC returns its durable receipt, including the complete original scope. */
export const projectStageLifecycleDatabaseReceiptSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    stage_id: z.uuid(),
    action: z.enum(PROJECT_STAGE_LIFECYCLE_ACTIONS),
    context: projectStageLifecycleTargetSchema.shape.context,
    version: z
      .number()
      .int()
      .min(1)
      .max(PROJECT_STAGE_LIFECYCLE_MAX_VERSION + 1),
    status: z.enum(PROJECT_STAGE_LIFECYCLE_STATUSES),
    submission_id: z.uuid(),
  })
  .strict();
