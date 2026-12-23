import type {
  ProjectStageQcEvidence,
  ProjectStageQcPhoto,
  ProjectStageQcUpload,
} from './project-stage-qc-types';

/** The legacy activity checklist and work-item command are different writers. */
export const PROJECT_STAGE_FIELD_KINDS = ['work', 'activity', 'check'] as const;
export const PROJECT_STAGE_FIELD_ACTIONS = [
  'start',
  'pause',
  'resume',
  'measure',
  'complete',
  'reopen',
  'assign',
  'skip',
  'add_optional',
  'done',
  'failed',
] as const;
export const PROJECT_STAGE_FIELD_STATUSES = [
  'pending',
  'in_progress',
  'on_hold',
  'completed',
  'skipped',
  'passed',
  'failed',
  'recheck',
] as const;
/** Reserve revisions for media registration, links and canonical row writes. */
export const PROJECT_STAGE_FIELD_MAX_VERSION = 2147483600;
export const PROJECT_STAGE_FIELD_MAX_SOURCES = 2000;
export const PROJECT_STAGE_FIELD_MAX_PHOTOS = 1500;
export const PROJECT_STAGE_FIELD_MEASUREMENT_UNITS = [
  'mm',
  'cm',
  'm',
  'feet',
  'inch',
  'sqm',
  'sqft',
  'cum',
  'cft',
  'kg',
  'tonnes',
  'nos',
  'bags',
  'litres',
  'deg',
  'mpa',
  'percent',
  'hours',
] as const;
export type ProjectStageFieldKind = (typeof PROJECT_STAGE_FIELD_KINDS)[number];
export type ProjectStageFieldAction =
  (typeof PROJECT_STAGE_FIELD_ACTIONS)[number];
export type ProjectStageFieldStatus =
  (typeof PROJECT_STAGE_FIELD_STATUSES)[number];
export type ProjectStageFieldPhoto = ProjectStageQcPhoto;
export type ProjectStageFieldUpload = ProjectStageQcUpload;
export type ProjectStageFieldEvidence = ProjectStageQcEvidence;
export type ProjectStageFieldMeasurement = {
  label: string;
  value: string;
  unit: string;
};
export type ProjectStageFieldAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
  upload: boolean;
};
export type ProjectStageFieldTarget = {
  stageId: string;
  stageTitle: string;
  kind: ProjectStageFieldKind;
  index: number;
  title: string;
  context: string;
  version: number;
  stageStatus:
    | 'not_started'
    | 'in_progress'
    | 'on_hold'
    | 'ready_for_qc'
    | 'completed'
    | 'certified';
  status: ProjectStageFieldStatus;
  recordId: string | null;
  actorId: string | null;
  assigneeId: string | null;
  photo: ProjectStageFieldPhoto | null;
};
/** Raw, including invalid partial text. Sending validates the selected action. */
export type ProjectStageFieldForm = {
  action: ProjectStageFieldAction | '';
  note: string;
  measurements: ProjectStageFieldMeasurement[];
  userId: string;
  crew: string;
  reason: string;
  changeOrderId: string;
  title: string;
  photo: ProjectStageFieldEvidence | null;
};
export type ProjectStageFieldSource = ProjectStageFieldTarget & {
  actions: ProjectStageFieldAction[];
  blockers: string[];
  currentValues: ProjectStageFieldForm;
};
export type ProjectStageFieldCommand = {
  operation: 'stage_field';
  projectId: string;
  target: ProjectStageFieldTarget;
  values: ProjectStageFieldForm & { action: ProjectStageFieldAction };
};
export type ProjectStageFieldReceipt = {
  ok: true;
  operation: 'stage_field';
  projectId: string;
  stageId: string;
  kind: ProjectStageFieldKind;
  index: number;
  submissionId: string;
  target: ProjectStageFieldTarget;
  values: ProjectStageFieldCommand['values'];
  recordId: string | null;
  resultIndex: number;
  status: ProjectStageFieldStatus;
  photoId: string | null;
};
