import 'server-only';
import { z } from 'zod';
import { operationsServices } from './service';
import { canUseOperations } from './access';
import {
  TASK_PROGRESS_STATUSES,
  type TaskProgressCommandData,
} from './task-progress-command-types';

const uuid = z.uuid();
const sourceSchema = z
  .object({
    id: uuid,
    organization_id: uuid,
    project_id: uuid,
    plan_id: uuid,
    version: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1),
    status: z.enum(TASK_PROGRESS_STATUSES),
    title: z.string(),
    completion_percentage: z
      .string()
      .regex(/^\d+(\.\d{1,6})?$/)
      .max(25)
      .refine((value) => Number(value) <= 100),
    can_submit: z.boolean(),
    completion_allowed: z.boolean(),
  })
  .strict()
  .refine(
    (value) =>
      (value.status === 'done') ===
      (Number(value.completion_percentage) === 100),
  );

/** Read one task and two eligibility flags, without disclosing its plan or
 * predecessors or requiring the broader execution.view permission. */
export async function loadTaskProgressCommand(
  sourceId: string,
  projectId?: string,
  page = false,
) {
  if (
    !uuid.safeParse(sourceId).success ||
    (projectId !== undefined && !uuid.safeParse(projectId).success)
  )
    return null;
  const s = await operationsServices('task.view', page);
  const { userId, organizationId } = s.context;
  const read = async () => {
    const parsed = sourceSchema.safeParse(
      await s.operations.taskProgress(sourceId),
    );
    if (!parsed.success) return null;
    const row = parsed.data;
    if (
      row.id !== sourceId ||
      row.organization_id !== organizationId ||
      (projectId !== undefined && row.project_id !== projectId)
    )
      return null;
    return row;
  };
  const first = await read();
  if (!first) return null;
  const current = await read();
  if (!current || JSON.stringify(current) !== JSON.stringify(first))
    return null;
  const fresh =
    await s.authorization.requireOrganizationMembership(organizationId);
  if (
    fresh.userId !== userId ||
    fresh.organizationId !== organizationId ||
    !canUseOperations(fresh, 'task.view')
  )
    return null;
  const submit =
    current.can_submit &&
    !['done', 'cancelled'].includes(current.status) &&
    canUseOperations(fresh, 'task.manage');
  const data: TaskProgressCommandData = {
    access: {
      schemaVersion: 1,
      action: 'task_progress',
      sourceEntity: 'project_tasks',
      sourceId: current.id,
      sourceVersion: current.version,
      sourceStatus: current.status,
      organizationId: current.organization_id,
      projectId: current.project_id,
      permissions: {
        view: true,
        submit,
        complete: submit && current.completion_allowed,
      },
    },
    initial: {
      id: current.id,
      version: current.version,
      status: current.status,
      completion_percentage: current.completion_percentage,
      reason: '',
    },
    choices: {},
  };
  return { userId, organizationId, data };
}
