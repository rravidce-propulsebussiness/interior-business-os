export const PROJECT_STAGE_QC_DECISIONS = ['passed', 'failed'] as const;
export const PROJECT_STAGE_QC_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
/** Leave room for canonical media registration and failed-check reopening. */
export const PROJECT_STAGE_QC_MAX_VERSION = 2147483640;
export const PROJECT_STAGE_QC_MAX_SOURCES = 2000;
export const PROJECT_STAGE_QC_MAX_PHOTOS = 1500;
export type ProjectStageQcDecision =
  (typeof PROJECT_STAGE_QC_DECISIONS)[number];
export type ProjectStageQcMime = (typeof PROJECT_STAGE_QC_MIMES)[number];
export type ProjectStageQcAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
  upload: boolean;
};
export type ProjectStageQcTarget = {
  stageId: string;
  stageTitle: string;
  index: number;
  title: string;
  fieldCheckId: string;
  fieldStatus: 'pending' | 'passed' | 'failed' | 'recheck';
  fieldActor: string | null;
  context: string;
  version: number;
  status: 'in_progress' | 'ready_for_qc';
};
export type ProjectStageQcSource = ProjectStageQcTarget & {
  decisions: ProjectStageQcDecision[];
  blockers: string[];
};
export type ProjectStageQcPhoto = {
  mediaId: string;
  generation: string;
  version: number;
  filename: string;
  mime: ProjectStageQcMime;
  byteSize: number;
  sha256: string;
};
export type ProjectStageQcUpload = {
  kind: 'upload';
  filename: string;
  mime: ProjectStageQcMime;
  byteSize: number;
  sha256: string;
};
export type ProjectStageQcEvidence =
  ({ kind: 'existing' } & ProjectStageQcPhoto) | ProjectStageQcUpload;
export type ProjectStageQcForm = {
  decision: ProjectStageQcDecision | '';
  notes: string;
  onsite: boolean;
  photo: ProjectStageQcEvidence | null;
};
export type ProjectStageQcCommand = {
  operation: 'stage_qc';
  projectId: string;
  target: ProjectStageQcTarget;
  values: {
    decision: ProjectStageQcDecision;
    notes: string;
    onsite: true;
    photo: ProjectStageQcEvidence;
  };
};
export type ProjectStageQcReceipt = {
  ok: true;
  operation: 'stage_qc';
  projectId: string;
  stageId: string;
  index: number;
  submissionId: string;
  reviewId: string;
  photoId: string;
  target: ProjectStageQcTarget;
  values: ProjectStageQcCommand['values'];
  reworkRequired: boolean;
};
