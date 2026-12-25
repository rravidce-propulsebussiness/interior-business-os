import { z } from 'zod';
import {
  TASK_NOTE_STATUSES,
  type SiteNoteCommandAccess,
} from './site-note-command-types';

const rawForm = z.object({ note: z.string().max(10000) }).strict();
export type SiteNoteDraftForm = { note: string };

/** Blank and unfinished text are drafts, not submitted task updates. */
export function decodeSiteNoteDraft(value: unknown): SiteNoteDraftForm {
  const parsed = rawForm.safeParse(value);
  if (!parsed.success)
    throw Error('The saved site note needs review before it can be opened.');
  return parsed.data;
}

export function siteNoteDraftForm(
  value: Record<string, unknown>,
): SiteNoteDraftForm {
  return { note: String(value.note ?? '') };
}

export function siteNoteDraftScope(
  access: SiteNoteCommandAccess | undefined,
  initial: Record<string, unknown>,
): string | null {
  if (
    !access ||
    access.schemaVersion !== 1 ||
    access.action !== 'site_note' ||
    access.sourceEntity !== 'project_tasks' ||
    ![access.sourceId, access.projectId, access.organizationId].every(
      (id) => z.uuid().safeParse(id).success,
    ) ||
    !Number.isSafeInteger(access.sourceVersion) ||
    access.sourceVersion < 1 ||
    access.sourceVersion >= Number.MAX_SAFE_INTEGER ||
    !TASK_NOTE_STATUSES.includes(access.sourceStatus) ||
    initial.id !== access.sourceId ||
    initial.version !== access.sourceVersion ||
    initial.note !== '' ||
    access.permissions?.view !== true ||
    typeof access.permissions.submit !== 'boolean'
  )
    return null;
  // Done/cancelled tasks may accept notes. The independently loaded current
  // form grant also checks the parent plan; task status is not a submit gate.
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
