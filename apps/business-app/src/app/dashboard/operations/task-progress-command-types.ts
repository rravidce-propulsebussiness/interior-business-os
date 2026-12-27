import { TASK_NOTE_STATUSES } from './site-note-command-types';

export const TASK_PROGRESS_STATUSES = TASK_NOTE_STATUSES;
export type TaskProgressStatus = (typeof TASK_PROGRESS_STATUSES)[number];

/** Completion eligibility can change when a predecessor changes, without
 * advancing this task. It belongs to the independently renewed form grant. */
export type TaskProgressCommandAccess = {
  schemaVersion: 1;
  action: 'task_progress';
  sourceEntity: 'project_tasks';
  sourceId: string;
  sourceVersion: number;
  sourceStatus: TaskProgressStatus;
  organizationId: string;
  projectId: string;
  permissions: { view: boolean; submit: boolean; complete: boolean };
};

export type TaskProgressCommandInitial = {
  id: string;
  version: number;
  status: TaskProgressStatus;
  completion_percentage: string;
  reason: string;
};

export type TaskProgressCommandData = {
  access: TaskProgressCommandAccess;
  initial: TaskProgressCommandInitial;
  choices: Record<string, { id: string; label: string }[]>;
};
