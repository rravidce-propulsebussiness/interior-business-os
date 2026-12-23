import { createHash } from 'node:crypto';
import type {
  ProjectStageQcCommand,
  ProjectStageQcPhoto,
  ProjectStageQcTarget,
  ProjectStageQcUpload,
} from '../app/dashboard/projects/project-stage-qc-types';
export const qcOrg = '11111111-1111-4111-8111-111111111111';
export const qcProject = '22222222-2222-4222-8222-222222222222';
export const qcSubmission = '33333333-3333-4333-8333-333333333333';
export const qcOther = '44444444-4444-4444-8444-444444444444';
export const qcActor = '55555555-5555-4555-8555-555555555555';
export const qcBytes = Buffer.from('89504e470d0a1a0a', 'hex');
export const qcPhoto: ProjectStageQcPhoto = {
  mediaId: '66666666-6666-4666-8666-666666666666',
  generation: '77777777-7777-4777-8777-777777777777',
  version: 3,
  filename: 'Site evidence.png',
  mime: 'image/png',
  byteSize: qcBytes.length,
  sha256: createHash('sha256').update(qcBytes).digest('hex'),
};
export const qcUpload: ProjectStageQcUpload = {
  kind: 'upload',
  filename: qcPhoto.filename,
  mime: qcPhoto.mime,
  byteSize: qcPhoto.byteSize,
  sha256: qcPhoto.sha256,
};
export const qcTarget: ProjectStageQcTarget = {
  stageId: '88888888-8888-4888-8888-888888888888',
  stageTitle: 'Foundation',
  index: 0,
  title: 'Reinforcement alignment',
  fieldCheckId: '99999999-9999-4999-8999-999999999999',
  fieldStatus: 'passed',
  fieldActor: qcOther,
  context: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:' + 'b'.repeat(32),
  version: 12,
  status: 'ready_for_qc',
};
export const qcCommand = (upload = false): ProjectStageQcCommand => ({
  operation: 'stage_qc',
  projectId: qcProject,
  target: { ...qcTarget },
  values: {
    decision: 'passed',
    notes: '',
    onsite: true,
    photo: upload ? { ...qcUpload } : { kind: 'existing', ...qcPhoto },
  },
});
export const qcDatabaseReceipt = (command = qcCommand()) => ({
  organization_id: qcOrg,
  project_id: qcProject,
  stage_id: qcTarget.stageId,
  index: qcTarget.index,
  submission_id: qcSubmission,
  review_id: qcOther,
  photo_id:
    command.values.photo.kind === 'existing' ? qcPhoto.mediaId : qcOther,
  target: { ...command.target },
  values: { ...command.values },
  rework_required: command.values.decision === 'failed',
});
export const qcFile = () =>
  new File([qcBytes], qcUpload.filename, { type: qcUpload.mime });
