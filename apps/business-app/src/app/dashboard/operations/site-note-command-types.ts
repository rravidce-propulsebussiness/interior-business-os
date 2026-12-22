export const TASK_NOTE_STATUSES = [
  'todo',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
] as const;

export type TaskNoteStatus = (typeof TASK_NOTE_STATUSES)[number];

/** A task note has its own form grant. Task completion does not prevent a
 * note; current parent-plan eligibility is part of the submit permission. */
export type SiteNoteCommandAccess = {
  schemaVersion: 1;
  action: 'site_note';
  sourceEntity: 'project_tasks';
  sourceId: string;
  sourceVersion: number;
  sourceStatus: TaskNoteStatus;
  organizationId: string;
  projectId: string;
  permissions: { view: boolean; submit: boolean };
};

export type SiteNoteCommandInitial = {
  id: string;
  version: number;
  note: string;
};

export type SiteNoteCommandData = {
  access: SiteNoteCommandAccess;
  initial: SiteNoteCommandInitial;
  choices: Record<string, { id: string; label: string }[]>;
};
