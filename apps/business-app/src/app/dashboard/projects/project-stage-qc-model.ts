import { z } from 'zod';
import {
  canonicalProjectStageQcNotes,
  projectStageQcCommandSchema,
  projectStageQcPhotoSchema,
  projectStageQcSourceSchema,
} from './project-stage-qc-schema';
import {
  PROJECT_STAGE_QC_MAX_PHOTOS,
  PROJECT_STAGE_QC_MAX_SOURCES,
  type ProjectStageQcAccess,
  type ProjectStageQcCommand,
  type ProjectStageQcEvidence,
  type ProjectStageQcForm,
  type ProjectStageQcPhoto,
  type ProjectStageQcSource,
  type ProjectStageQcTarget,
  type ProjectStageQcReceipt,
  type ProjectStageQcUpload,
} from './project-stage-qc-types';

const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
    upload: z.boolean(),
  })
  .strict()
  .refine((value) => !value.upload || value.submit);
const key = (stageId: string, index: number) => stageId + ':' + index;
export type ProjectStageQcIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectStageQcAccess | null;
  sources: ReadonlyMap<string, ProjectStageQcSource>;
  photos: readonly ProjectStageQcPhoto[];
  photoScope: string;
  message: string;
};
export type ProjectStageQcSelection = {
  projectId: string;
  stageId: string;
  index: number;
  target: ProjectStageQcTarget;
  decisions: ProjectStageQcSource['decisions'];
  blockers: string[];
  photos: readonly ProjectStageQcPhoto[];
  submit: boolean;
  upload: boolean;
  scope: string;
  photoScope: string;
};
export type ProjectStageQcAttachment = {
  key: string;
  name: string;
  photo: ProjectStageQcUpload;
  bytes: number;
  complete: boolean;
};
export type ProjectStageQcView = {
  supported: true;
  projectId: string;
  stageId: string;
  index: number;
  target: ProjectStageQcTarget;
  currentTarget: ProjectStageQcTarget | null;
  token: string;
  values: ProjectStageQcForm | null;
  currentValues: { decision: ''; notes: ''; onsite: false; photo: null };
  decisions: ProjectStageQcSource['decisions'];
  photos: ProjectStageQcPhoto[];
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canUpload: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectStageQcReceipt | null;
  attachment: ProjectStageQcAttachment | null;
};

export function projectStageQcIndex({
  projectId,
  organizationId,
  access,
  sources,
  photos,
  reason,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectStageQcAccess | undefined;
  sources?: readonly ProjectStageQcSource[] | undefined;
  photos?: readonly ProjectStageQcPhoto[] | undefined;
  reason?: string | null | undefined;
}): ProjectStageQcIndex {
  const unavailable = (message: string): ProjectStageQcIndex => ({
    projectId,
    organizationId,
    access: null,
    sources: new Map(),
    photos: [],
    photoScope: '',
    message,
  });
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return unavailable(
      'Reopen this exact project before reviewing on-site QC.',
    );
  const grant = accessSchema.safeParse(access);
  const items = z
    .array(projectStageQcSourceSchema)
    .max(PROJECT_STAGE_QC_MAX_SOURCES)
    .safeParse(sources);
  const evidence = z
    .array(projectStageQcPhotoSchema)
    .max(PROJECT_STAGE_QC_MAX_PHOTOS)
    .safeParse(photos);
  if (
    !grant.success ||
    !grant.data.complete ||
    !items.success ||
    !evidence.success ||
    new Set(items.data.map((source) => key(source.stageId, source.index)))
      .size !== items.data.length ||
    new Set(evidence.data.map((photo) => photo.mediaId)).size !==
      evidence.data.length ||
    (!grant.data.submit && (items.data.length || evidence.data.length)) ||
    (reason !== null && reason !== undefined)
  )
    return unavailable(
      typeof reason === 'string' && reason.length > 0 && reason.length <= 1000
        ? reason
        : 'Sync the complete current QC source and photo inventory before recording an inspection.',
    );
  const stages = new Map<string, string>();
  for (const source of items.data) {
    const stage = JSON.stringify([
      source.stageTitle,
      source.context,
      source.version,
      source.status,
    ]);
    const prior = stages.get(source.stageId);
    if (prior !== undefined && prior !== stage)
      return unavailable(
        'The stage inspection sources disagree. Sync and review the current project.',
      );
    stages.set(source.stageId, stage);
  }
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(
      items.data.map((source) => [key(source.stageId, source.index), source]),
    ),
    photos: evidence.data,
    photoScope: JSON.stringify(evidence.data),
    message: '',
  };
}

export function selectProjectStageQc(
  inventory: ProjectStageQcIndex | null,
  projectId: string,
  stageId: string,
  index: number,
): ProjectStageQcSelection | null {
  if (!inventory?.access?.complete || inventory.projectId !== projectId)
    return null;
  const source = inventory.sources.get(key(stageId, index));
  if (!source) return null;
  const { decisions, blockers, ...target } = source;
  return {
    projectId,
    stageId,
    index,
    target,
    decisions,
    blockers,
    photos: inventory.photos,
    submit: inventory.access.submit,
    upload: inventory.access.upload,
    scope: JSON.stringify([
      inventory.organizationId,
      projectId,
      target,
      decisions,
      inventory.access,
    ]),
    photoScope: inventory.photoScope,
  };
}

export function sameProjectStageQcTarget(
  a: ProjectStageQcTarget,
  b: ProjectStageQcTarget,
): boolean {
  return (
    a.stageId === b.stageId &&
    a.stageTitle === b.stageTitle &&
    a.index === b.index &&
    a.title === b.title &&
    a.fieldCheckId === b.fieldCheckId &&
    a.fieldStatus === b.fieldStatus &&
    a.fieldActor === b.fieldActor &&
    a.context === b.context &&
    a.version === b.version &&
    a.status === b.status
  );
}
export function sameProjectStageQcPhoto(
  a: ProjectStageQcPhoto,
  b: ProjectStageQcPhoto,
): boolean {
  return (
    a.mediaId === b.mediaId &&
    a.generation === b.generation &&
    a.version === b.version &&
    a.filename === b.filename &&
    a.mime === b.mime &&
    a.byteSize === b.byteSize &&
    a.sha256 === b.sha256
  );
}
export function sameProjectStageQcEvidence(
  a: ProjectStageQcEvidence | null,
  b: ProjectStageQcEvidence | null,
): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'existing' && b.kind === 'existing')
    return sameProjectStageQcPhoto(a, b);
  return (
    a.filename === b.filename &&
    a.mime === b.mime &&
    a.byteSize === b.byteSize &&
    a.sha256 === b.sha256
  );
}
export function sameProjectStageQcForm(
  a: ProjectStageQcForm | null,
  b: ProjectStageQcForm | null,
): boolean {
  return !a || !b
    ? a === b
    : a.decision === b.decision &&
        a.notes === b.notes &&
        a.onsite === b.onsite &&
        sameProjectStageQcEvidence(a.photo, b.photo);
}
/** Raw phone notes remain untouched. Canonical command validation derives an
 * ASCII-space-trimmed copy only for the explicit submission. */
export function projectStageQcCommand(
  projectId: string,
  target: ProjectStageQcTarget,
  values: ProjectStageQcForm,
): ProjectStageQcCommand | null {
  const parsed = projectStageQcCommandSchema.safeParse({
    operation: 'stage_qc',
    projectId,
    target,
    values: { ...values, notes: canonicalProjectStageQcNotes(values.notes) },
  });
  return parsed.success ? parsed.data : null;
}
export function projectStageQcPhotoKey(photo: ProjectStageQcPhoto): string {
  return photo.mediaId + ':' + photo.generation + ':' + photo.version;
}
export function canEditProjectStageQc(
  view: ProjectStageQcView | null,
  selection: ProjectStageQcSelection | null,
): boolean {
  return Boolean(
    view &&
    selection?.submit &&
    view.canSave &&
    !view.conflict &&
    view.status === 'draft' &&
    view.projectId === selection.projectId &&
    view.stageId === selection.stageId &&
    view.index === selection.index &&
    view.currentTarget &&
    sameProjectStageQcTarget(view.target, selection.target) &&
    sameProjectStageQcTarget(view.currentTarget, selection.target),
  );
}
export function currentProjectStageQcPhotos(
  view: ProjectStageQcView | null,
  selection: ProjectStageQcSelection | null,
): readonly ProjectStageQcPhoto[] {
  return view && selection
    ? selection.photos.filter((photo) =>
        view.photos.some((native) => sameProjectStageQcPhoto(photo, native)),
      )
    : [];
}
export function canSubmitProjectStageQc(
  view: ProjectStageQcView | null,
  selection: ProjectStageQcSelection | null,
  values: ProjectStageQcForm,
): boolean {
  if (
    !view?.canSubmit ||
    !selection ||
    !canEditProjectStageQc(view, selection) ||
    !sameProjectStageQcForm(values, view.values)
  )
    return false;
  const command = projectStageQcCommand(
    selection.projectId,
    selection.target,
    values,
  );
  if (
    !command ||
    !selection.decisions.includes(command.values.decision) ||
    !view.decisions.includes(command.values.decision)
  )
    return false;
  const evidence = command.values.photo;
  return evidence.kind === 'existing'
    ? currentProjectStageQcPhotos(view, selection).some((photo) =>
        sameProjectStageQcPhoto(photo, evidence),
      )
    : selection.upload &&
        view.canUpload &&
        view.attachment?.complete === true &&
        sameProjectStageQcEvidence(view.attachment.photo, evidence);
}
