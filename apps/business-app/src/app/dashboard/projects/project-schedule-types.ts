/** Planning updates retain the canonical composite stage-item identity. */
export const PROJECT_SCHEDULE_KINDS = [
  'work',
  'check',
  'test',
  'qc',
  'material',
] as const;

export const PROJECT_SCHEDULE_MAX_VERSION = 2147483647;

export type ProjectScheduleKind = (typeof PROJECT_SCHEDULE_KINDS)[number];

export type ProjectScheduleAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};

export type ProjectScheduleSource = {
  id: string;
  stageId: string;
  kind: ProjectScheduleKind;
  index: number;
  title: string;
  version: number;
  plannedStart: string | null;
  plannedFinish: string | null;
  note: string;
};

export type ProjectScheduleTarget = {
  projectId: string;
  stageId: string;
  kind: ProjectScheduleKind;
  index: number;
  title: string;
  version: number;
};

export type ProjectScheduleForm = {
  planned_start: string;
  planned_finish: string;
  note: string;
};
