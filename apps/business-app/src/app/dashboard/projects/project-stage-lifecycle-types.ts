/** The current database source, rather than a displayed badge, grants a command. */
export const PROJECT_STAGE_LIFECYCLE_ACTIONS = [
  'start',
  'pause',
  'resume',
  'submit_for_qc',
  'reopen',
  'mark_complete',
] as const;

export const PROJECT_STAGE_LIFECYCLE_STATUSES = [
  'not_started',
  'in_progress',
  'on_hold',
  'ready_for_qc',
  'completed',
  'certified',
] as const;

/** Largest submitted version; an acknowledged source can be one higher. */
export const PROJECT_STAGE_LIFECYCLE_MAX_VERSION = 2147483646;

export type ProjectStageLifecycleAction =
  (typeof PROJECT_STAGE_LIFECYCLE_ACTIONS)[number];
export type ProjectStageLifecycleStatus =
  (typeof PROJECT_STAGE_LIFECYCLE_STATUSES)[number];
export type ProjectStageLifecycleAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
export type ProjectStageLifecycleTarget = {
  stageId: string;
  title: string;
  context: string;
  version: number;
  status: ProjectStageLifecycleStatus;
};
export type ProjectStageLifecycleSource = ProjectStageLifecycleTarget & {
  actions: ProjectStageLifecycleAction[];
  blockers: string[];
};
export type ProjectStageLifecycleForm = {
  action: ProjectStageLifecycleAction | '';
};
export type ProjectStageLifecycleCommand = {
  operation: 'stage_execution';
  projectId: string;
  target: ProjectStageLifecycleTarget;
  values: { action: ProjectStageLifecycleAction };
};
export type ProjectStageLifecycleReceipt = {
  ok: true;
  operation: 'stage_execution';
  projectId: string;
  stageId: string;
  action: ProjectStageLifecycleAction;
  context: string;
  version: number;
  status: ProjectStageLifecycleStatus;
  submissionId: string;
};
