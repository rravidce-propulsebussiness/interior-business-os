import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { loadMilestoneCommand } from './milestone-command-data';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Only the explicitly supported record action receives an independent form
 * grant. Its detail repeats the exact scope and permission descriptor so the
 * native runtime can reject stale or mixed record-delta generations. */
export async function loadOperationWorkspace(
  userId: string,
  organizationId: string,
  action: string,
  sourceId: string,
) {
  if (action !== 'milestone_progress' || !uuid.test(sourceId)) return null;
  const context = await activeOrganization();
  if (context?.userId !== userId || context.organizationId !== organizationId)
    return null;
  const result = await loadMilestoneCommand(sourceId);
  if (
    !result ||
    result.userId !== userId ||
    result.organizationId !== organizationId ||
    result.data.access.organizationId !== organizationId ||
    result.data.access.sourceId !== sourceId ||
    result.data.initial.id !== sourceId ||
    result.data.initial.version !== result.data.access.sourceVersion ||
    result.data.initial.status !== result.data.access.sourceStatus
  )
    return null;
  const { access, initial, choices } = result.data;
  return {
    access,
    details: [{ id: sourceId, data: { ...access, initial, choices } }],
  };
}
