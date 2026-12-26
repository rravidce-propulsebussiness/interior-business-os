import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { loadMilestoneCommand } from './milestone-command-data';
import { loadSiteNoteCommand } from './site-note-command-data';
import { loadTaskProgressCommand } from './task-progress-command-data';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Only the explicitly supported record actions receive independent form
 * grant. Its detail repeats the exact scope and permission descriptor so the
 * native runtime can reject stale or mixed record-delta generations. */
export async function loadOperationWorkspace(
  userId: string,
  organizationId: string,
  action: string,
  sourceId: string,
) {
  if (
    !['milestone_progress', 'site_note', 'task_progress'].includes(action) ||
    !uuid.test(sourceId)
  )
    return null;
  const context = await activeOrganization();
  if (context?.userId !== userId || context.organizationId !== organizationId)
    return null;
  const result =
    action === 'milestone_progress'
      ? await loadMilestoneCommand(sourceId)
      : action === 'site_note'
        ? await loadSiteNoteCommand(sourceId)
        : await loadTaskProgressCommand(sourceId);
  if (
    !result ||
    result.userId !== userId ||
    result.organizationId !== organizationId ||
    result.data.access.action !== action ||
    result.data.access.organizationId !== organizationId ||
    result.data.access.sourceId !== sourceId ||
    result.data.initial.id !== sourceId ||
    result.data.initial.version !== result.data.access.sourceVersion ||
    ('status' in result.data.initial &&
      result.data.initial.status !== result.data.access.sourceStatus)
  )
    return null;
  const { access, initial, choices } = result.data;
  return {
    access,
    details: [{ id: sourceId, data: { ...access, initial, choices } }],
  };
}
