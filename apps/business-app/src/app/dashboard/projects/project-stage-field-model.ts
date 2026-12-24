import { z } from 'zod';
import {
  projectStageFieldCommandSchema,
  projectStageFieldOriginalSchema,
  projectStageFieldSourceSchema,
  projectStageFieldUsesPhoto,
} from './project-stage-field-schema';
import { projectStageQcPhotoSchema } from './project-stage-qc-schema';
import {
  PROJECT_STAGE_FIELD_MAX_PHOTOS,
  PROJECT_STAGE_FIELD_MAX_SOURCES,
  type ProjectStageFieldAccess,
  type ProjectStageFieldCommand,
  type ProjectStageFieldEvidence,
  type ProjectStageFieldForm,
  type ProjectStageFieldPhoto,
  type ProjectStageFieldSource,
  type ProjectStageFieldTarget,
  type ProjectStageFieldReceipt,
  type ProjectStageFieldUpload,
  type ProjectStageFieldKind,
} from './project-stage-field-types';

const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
    upload: z.boolean(),
  })
  .strict()
  .refine((value) => !value.upload || value.submit);
const key = (stageId: string, kind: ProjectStageFieldKind, index: number) =>
  stageId + ':' + kind + ':' + index;
export type ProjectStageFieldIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectStageFieldAccess | null;
  sources: ReadonlyMap<string, ProjectStageFieldSource>;
  photos: readonly ProjectStageFieldPhoto[];
  photoScope: string;
  message: string;
};
export type ProjectStageFieldSelection = {
  projectId: string;
  stageId: string;
  kind: ProjectStageFieldKind;
  index: number;
  target: ProjectStageFieldTarget;
  actions: ProjectStageFieldSource['actions'];
  blockers: string[];
  currentValues: ProjectStageFieldForm;
  photos: readonly ProjectStageFieldPhoto[];
  submit: boolean;
  upload: boolean;
  scope: string;
  photoScope: string;
};
export type ProjectStageFieldAttachment = {
  key: string;
  name: string;
  photo: ProjectStageFieldUpload;
  bytes: number;
  complete: boolean;
};
export type ProjectStageFieldView = {
  supported: true;
  projectId: string;
  stageId: string;
  kind: ProjectStageFieldKind;
  index: number;
  target: ProjectStageFieldTarget;
  currentTarget: ProjectStageFieldTarget | null;
  token: string;
  values: ProjectStageFieldForm | null;
  currentValues: ProjectStageFieldForm;
  actions: ProjectStageFieldSource['actions'];
  photos: ProjectStageFieldPhoto[];
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canUpload: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectStageFieldReceipt | null;
  attachment: ProjectStageFieldAttachment | null;
};

export function projectStageFieldIndex({
  projectId,
  organizationId,
  access,
  sources,
  photos,
  reason,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectStageFieldAccess | undefined;
  sources?: readonly ProjectStageFieldSource[] | undefined;
  photos?: readonly ProjectStageFieldPhoto[] | undefined;
  reason?: string | null | undefined;
}): ProjectStageFieldIndex {
  const unavailable = (message: string): ProjectStageFieldIndex => ({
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
      'Reopen this exact project before reviewing field work.',
    );
  const grant = accessSchema.safeParse(access);
  const items = z
    .array(projectStageFieldSourceSchema)
    .max(PROJECT_STAGE_FIELD_MAX_SOURCES)
    .safeParse(sources);
  const evidence = z
    .array(projectStageQcPhotoSchema)
    .max(PROJECT_STAGE_FIELD_MAX_PHOTOS)
    .safeParse(photos);
  if (
    !grant.success ||
    !grant.data.complete ||
    !items.success ||
    !evidence.success ||
    new Set(
      items.data.map((source) =>
        key(source.stageId, source.kind, source.index),
      ),
    ).size !== items.data.length ||
    new Set(evidence.data.map((photo) => photo.mediaId)).size !==
      evidence.data.length ||
    (!grant.data.submit && (items.data.length || evidence.data.length)) ||
    items.data.some(
      (source) =>
        source.photo &&
        !evidence.data.some((photo) =>
          sameProjectStageFieldPhoto(photo, source.photo!),
        ),
    ) ||
    (reason !== null && reason !== undefined)
  )
    return unavailable(
      typeof reason === 'string' && reason.length > 0 && reason.length <= 1000
        ? reason
        : 'Sync the complete current field source and photo inventory before recording field work.',
    );
  const stages = new Map<string, string>();
  for (const source of items.data) {
    const stage = JSON.stringify([
      source.stageTitle,
      source.context,
      source.version,
      source.stageStatus,
    ]);
    const prior = stages.get(source.stageId);
    if (prior !== undefined && prior !== stage)
      return unavailable(
        'The stage field sources disagree. Sync and review the current project.',
      );
    stages.set(source.stageId, stage);
  }
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(
      items.data.map((source) => [
        key(source.stageId, source.kind, source.index),
        source,
      ]),
    ),
    photos: evidence.data,
    photoScope: JSON.stringify(evidence.data),
    message: '',
  };
}

export function selectProjectStageField(
  inventory: ProjectStageFieldIndex | null,
  projectId: string,
  stageId: string,
  kind: ProjectStageFieldKind,
  index: number,
): ProjectStageFieldSelection | null {
  if (!inventory?.access?.complete || inventory.projectId !== projectId)
    return null;
  const source = inventory.sources.get(key(stageId, kind, index));
  if (!source) return null;
  const { actions, blockers, currentValues, ...target } = source;
  return {
    projectId,
    stageId,
    kind,
    index,
    target,
    actions,
    blockers,
    currentValues,
    photos: inventory.photos,
    submit: inventory.access.submit,
    upload: inventory.access.upload,
    scope: JSON.stringify([
      inventory.organizationId,
      projectId,
      target,
      actions,
      currentValues,
      inventory.access,
    ]),
    photoScope: inventory.photoScope,
  };
}

export function sameProjectStageFieldTarget(
  a: ProjectStageFieldTarget,
  b: ProjectStageFieldTarget,
): boolean {
  return (
    a.stageId === b.stageId &&
    a.kind === b.kind &&
    a.index === b.index &&
    a.stageTitle === b.stageTitle &&
    a.title === b.title &&
    a.context === b.context &&
    a.version === b.version &&
    a.stageStatus === b.stageStatus &&
    a.status === b.status &&
    a.recordId === b.recordId &&
    a.actorId === b.actorId &&
    a.assigneeId === b.assigneeId &&
    (a.photo === null || b.photo === null
      ? a.photo === b.photo
      : sameProjectStageFieldPhoto(a.photo, b.photo))
  );
}
export function sameProjectStageFieldPhoto(
  a: ProjectStageFieldPhoto,
  b: ProjectStageFieldPhoto,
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
export function sameProjectStageFieldEvidence(
  a: ProjectStageFieldEvidence | null,
  b: ProjectStageFieldEvidence | null,
): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'existing' && b.kind === 'existing')
    return sameProjectStageFieldPhoto(a, b);
  return (
    a.filename === b.filename &&
    a.mime === b.mime &&
    a.byteSize === b.byteSize &&
    a.sha256 === b.sha256
  );
}
export function sameProjectStageFieldForm(
  a: ProjectStageFieldForm | null,
  b: ProjectStageFieldForm | null,
): boolean {
  return !a || !b
    ? a === b
    : a.action === b.action &&
        a.note === b.note &&
        a.userId === b.userId &&
        a.crew === b.crew &&
        a.reason === b.reason &&
        a.changeOrderId === b.changeOrderId &&
        a.title === b.title &&
        a.measurements.length === b.measurements.length &&
        a.measurements.every(
          (row, i) =>
            row.label === b.measurements[i]!.label &&
            row.value === b.measurements[i]!.value &&
            row.unit === b.measurements[i]!.unit,
        ) &&
        sameProjectStageFieldEvidence(a.photo, b.photo);
}
export function projectStageFieldCommand(
  projectId: string,
  target: ProjectStageFieldTarget,
  values: ProjectStageFieldForm,
): ProjectStageFieldCommand | null {
  const parsed = projectStageFieldCommandSchema.safeParse({
    operation: 'stage_field',
    projectId,
    target,
    values,
  });
  return parsed.success ? parsed.data : null;
}
export function projectStageFieldOriginal(
  projectId: string,
  target: ProjectStageFieldTarget,
  values: ProjectStageFieldForm,
): ProjectStageFieldCommand | null {
  const parsed = projectStageFieldOriginalSchema.safeParse({
    operation: 'stage_field',
    projectId,
    target,
    values,
  });
  return parsed.success ? parsed.data : null;
}
export function projectStageFieldPhotoKey(
  photo: ProjectStageFieldPhoto,
): string {
  return photo.mediaId + ':' + photo.generation + ':' + photo.version;
}
export function canEditProjectStageField(
  view: ProjectStageFieldView | null,
  selection: ProjectStageFieldSelection | null,
): boolean {
  return Boolean(
    view &&
    selection?.submit &&
    view.canSave &&
    !view.conflict &&
    view.status === 'draft' &&
    view.projectId === selection.projectId &&
    view.stageId === selection.stageId &&
    view.kind === selection.kind &&
    view.index === selection.index &&
    view.currentTarget &&
    sameProjectStageFieldTarget(view.target, selection.target) &&
    sameProjectStageFieldTarget(view.currentTarget, selection.target) &&
    sameProjectStageFieldForm(view.currentValues, selection.currentValues),
  );
}
export function currentProjectStageFieldPhotos(
  view: ProjectStageFieldView | null,
  selection: ProjectStageFieldSelection | null,
): readonly ProjectStageFieldPhoto[] {
  return view && selection
    ? selection.photos.filter((photo) =>
        view.photos.some((native) => sameProjectStageFieldPhoto(photo, native)),
      )
    : [];
}
export function canSubmitProjectStageField(
  view: ProjectStageFieldView | null,
  selection: ProjectStageFieldSelection | null,
  values: ProjectStageFieldForm,
): boolean {
  if (
    !view?.canSubmit ||
    !selection ||
    !canEditProjectStageField(view, selection) ||
    !sameProjectStageFieldForm(values, view.values)
  )
    return false;
  const command = projectStageFieldCommand(
    selection.projectId,
    selection.target,
    values,
  );
  if (
    !command ||
    !selection.actions.includes(command.values.action) ||
    !view.actions.includes(command.values.action)
  )
    return false;
  if (!projectStageFieldUsesPhoto(command.target, command.values.action))
    return true;
  const evidence = command.values.photo;
  if (evidence === null)
    return (
      command.target.kind !== 'work' ||
      command.values.action !== 'complete' ||
      Boolean(
        command.target.photo &&
        currentProjectStageFieldPhotos(view, selection).some((photo) =>
          sameProjectStageFieldPhoto(photo, command.target.photo!),
        ),
      )
    );
  return evidence.kind === 'existing'
    ? currentProjectStageFieldPhotos(view, selection).some((photo) =>
        sameProjectStageFieldPhoto(photo, evidence),
      )
    : selection.upload &&
        view.canUpload &&
        view.attachment?.complete === true &&
        sameProjectStageFieldEvidence(view.attachment.photo, evidence);
}
