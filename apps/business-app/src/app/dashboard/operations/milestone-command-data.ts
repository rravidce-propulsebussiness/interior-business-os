import 'server-only';
import { z } from 'zod';
import { operationsServices } from './service';
import { canUseOperations } from './access';
import {
  milestoneStatuses,
  type MilestoneCommandData,
} from './milestone-command-types';

const uuid = z.uuid();
const sourceSchema = z.object({
  id: uuid,
  organization_id: uuid,
  project_id: uuid,
  version: z
    .number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER - 1),
  status: z.enum(milestoneStatuses),
  completion_percentage: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,6})?$/)
    .refine((value) => Number(value) <= 100),
});

/** Read the actual operations register through its RLS-aware canonical RPC.
 * Never create a project, milestone, plan revision or other form dependency. */
export async function loadMilestoneCommand(
  sourceId: string,
  projectId?: string,
  page = false,
) {
  if (
    !uuid.safeParse(sourceId).success ||
    (projectId !== undefined && !uuid.safeParse(projectId).success)
  )
    return null;
  const s = await operationsServices('milestone.view', page);
  const { userId, organizationId } = s.context;
  const read = async () => {
    const result = await s.operations.search('project_milestones', {
      id: sourceId,
    });
    if (result.total !== 1 || result.page !== 1 || result.rows.length !== 1)
      return null;
    const parsed = sourceSchema.safeParse(result.rows[0]);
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
  // The initial page context is request-cached. Re-read the exact target and
  // current membership before turning its version into an offline grant.
  const current = await read();
  if (!current || JSON.stringify(current) !== JSON.stringify(first))
    return null;
  const fresh =
    await s.authorization.requireOrganizationMembership(organizationId);
  if (
    fresh.userId !== userId ||
    fresh.organizationId !== organizationId ||
    !canUseOperations(fresh, 'milestone.view')
  )
    return null;
  const data: MilestoneCommandData = {
    access: {
      schemaVersion: 1,
      action: 'milestone_progress',
      sourceEntity: 'project_milestones',
      sourceId: current.id,
      sourceVersion: current.version,
      sourceStatus: current.status,
      organizationId: current.organization_id,
      projectId: current.project_id,
      permissions: {
        view: true,
        submit:
          !['completed', 'cancelled'].includes(current.status) &&
          canUseOperations(fresh, 'milestone.manage'),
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
