import 'server-only';
import { z } from 'zod';
import { operationsServices } from './service';
import { canUseOperations } from './access';
import {
  TASK_NOTE_STATUSES,
  type SiteNoteCommandData,
} from './site-note-command-types';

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
    status: z.enum(TASK_NOTE_STATUSES),
    title: z.string(),
    can_submit: z.boolean(),
  })
  .strict();

/** The scoped read returns only task metadata and note eligibility. It does
 * not require execution.view or disclose the parent execution-plan row. */
export async function loadSiteNoteCommand(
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
      await s.operations.taskNote(sourceId),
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
  // Closing a plan need not change its tasks' versions. Recheck the exact
  // eligibility projection and include submit permission in the form grant.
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
  const data: SiteNoteCommandData = {
    access: {
      schemaVersion: 1,
      action: 'site_note',
      sourceEntity: 'project_tasks',
      sourceId: current.id,
      sourceVersion: current.version,
      sourceStatus: current.status,
      organizationId: current.organization_id,
      projectId: current.project_id,
      permissions: {
        view: true,
        submit: current.can_submit && canUseOperations(fresh, 'task.manage'),
      },
    },
    initial: { id: current.id, version: current.version, note: '' },
    choices: {},
  };
  return { userId, organizationId, data };
}
