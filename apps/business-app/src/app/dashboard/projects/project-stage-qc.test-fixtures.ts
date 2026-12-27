import {
  qcBytes,
  qcCommand,
  qcOrg,
  qcOther,
  qcPhoto,
  qcProject,
  qcSubmission,
  qcTarget,
  qcUpload,
} from '../../../lib/mobile-project-qc-fixtures';
import type { ProjectStageQcView } from './project-stage-qc-model';
import type {
  ProjectStageQcForm,
  ProjectStageQcReceipt,
} from './project-stage-qc-types';
export {
  qcBytes as bytes,
  qcOrg as organizationId,
  qcOther as other,
  qcPhoto as photo,
  qcProject as projectId,
  qcSubmission as submissionId,
  qcTarget as target,
  qcUpload as upload,
};
export const form = (): ProjectStageQcForm => ({
  ...qcCommand().values,
  notes: '  Exact original remarks  ',
});
export const provider = () => ({
  projectId: qcProject,
  organizationId: qcOrg,
  access: {
    schemaVersion: 1 as const,
    complete: true,
    submit: true,
    upload: true,
  },
  sources: [
    {
      ...qcTarget,
      decisions: ['passed', 'failed'] as Array<'passed' | 'failed'>,
      blockers: [] as string[],
    },
  ],
  photos: [structuredClone(qcPhoto)],
  reason: null,
});
export const nativeView = (): ProjectStageQcView => ({
  supported: true,
  projectId: qcProject,
  stageId: qcTarget.stageId,
  index: qcTarget.index,
  target: structuredClone(qcTarget),
  currentTarget: structuredClone(qcTarget),
  token: 'a'.repeat(64),
  values: form(),
  currentValues: { decision: '', notes: '', onsite: false, photo: null },
  decisions: ['passed', 'failed'],
  photos: [structuredClone(qcPhoto)],
  status: 'draft',
  conflict: false,
  message: '',
  canSave: true,
  canUpload: true,
  canSubmit: true,
  canStartCurrent: false,
  canStartFresh: false,
  submissionId: null,
  receipt: null,
  attachment: null,
});
export const receipt = (): ProjectStageQcReceipt => ({
  ok: true,
  operation: 'stage_qc',
  projectId: qcProject,
  stageId: qcTarget.stageId,
  index: qcTarget.index,
  submissionId: qcSubmission,
  reviewId: qcOther,
  photoId: qcPhoto.mediaId,
  target: structuredClone(qcTarget),
  values: { ...qcCommand().values, notes: 'Exact original remarks' },
  reworkRequired: false,
});
export const doneView = (): ProjectStageQcView => ({
  ...nativeView(),
  status: 'done',
  currentTarget: null,
  decisions: [],
  photos: [],
  canSave: false,
  canUpload: false,
  canSubmit: false,
  conflict: true,
  submissionId: qcSubmission,
  receipt: receipt(),
});
