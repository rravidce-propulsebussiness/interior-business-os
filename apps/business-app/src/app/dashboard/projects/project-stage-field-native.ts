import { z } from 'zod';
import {
  projectStageFieldFormSchema,
  projectStageFieldTargetSchema,
  projectStageFieldReceiptSchema,
  projectStageFieldKindSchema,
  projectStageFieldUsesPhoto,
  projectStageFieldActionsForKind,
} from './project-stage-field-schema';
import {
  projectStageQcPhotoSchema,
  projectStageQcUploadSchema,
} from './project-stage-qc-schema';
import {
  PROJECT_STAGE_FIELD_ACTIONS,
  PROJECT_STAGE_FIELD_MAX_PHOTOS,
  type ProjectStageFieldEvidence,
} from './project-stage-field-types';
import {
  projectStageFieldCommand,
  projectStageFieldOriginal,
  sameProjectStageFieldEvidence,
  sameProjectStageFieldForm,
  sameProjectStageFieldPhoto,
  sameProjectStageFieldTarget,
  type ProjectStageFieldView,
} from './project-stage-field-model';

export const projectStageFieldHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const projectStageFieldCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const projectStageFieldIdentitySchema = z
  .object({
    projectId: z.uuid(),
    stageId: z.uuid(),
    kind: projectStageFieldKindSchema,
    index: z.number().int().min(0).max(1199),
  })
  .strict();
export type ProjectStageFieldIdentity = z.infer<
  typeof projectStageFieldIdentitySchema
>;
export const projectStageFieldAttachmentSchema = z
  .object({
    key: z.uuid(),
    name: z
      .string()
      .min(1)
      .max(1024)
      .refine((value) =>
        Array.from(value).every((c) => {
          const code = c.codePointAt(0)!;
          return code !== 0 && !(code >= 0xd800 && code <= 0xdfff);
        }),
      ),
    photo: projectStageQcUploadSchema,
    bytes: z.number().int().min(0).max(8388608),
    complete: z.boolean(),
  })
  .strict()
  .refine(
    (value) =>
      value.bytes <= value.photo.byteSize &&
      (!value.complete || value.bytes === value.photo.byteSize) &&
      (value.bytes === value.photo.byteSize ||
        value.bytes % (192 * 1024) === 0),
  );
const seed = projectStageFieldFormSchema.refine(
  (value) => value.action === '' && value.photo === null,
);
const viewSchema = projectStageFieldIdentitySchema
  .extend({
    supported: z.literal(true),
    target: projectStageFieldTargetSchema,
    currentTarget: projectStageFieldTargetSchema.nullable(),
    token: projectStageFieldHashSchema,
    values: projectStageFieldFormSchema.nullable(),
    currentValues: seed,
    actions: z.array(z.enum(PROJECT_STAGE_FIELD_ACTIONS)).max(9),
    photos: z
      .array(projectStageQcPhotoSchema)
      .max(PROJECT_STAGE_FIELD_MAX_PHOTOS),
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canUpload: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: projectStageFieldReceiptSchema.nullable(),
    attachment: projectStageFieldAttachmentSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export const projectStageFieldCopySchema = z
  .object({
    id: projectStageFieldHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: projectStageFieldTargetSchema,
    values: projectStageFieldFormSchema,
    attachment: projectStageFieldAttachmentSchema.nullable(),
  })
  .strict()
  .refine((copy) =>
    validProjectStageFieldAttachment(
      copy.values.photo,
      copy.attachment,
      copy.status !== 'draft' &&
        projectStageFieldUsesPhoto(copy.target, copy.values.action),
    ),
  );
export const projectStageFieldHistorySchema = projectStageFieldIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(projectStageFieldCopySchema).max(4),
        next: projectStageFieldCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectStageFieldSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            projectStageFieldIdentitySchema
              .extend({
                stageTitle: projectStageFieldTargetSchema.shape.stageTitle,
                title: projectStageFieldTargetSchema.shape.title,
              })
              .strict(),
          )
          .max(4),
        next: projectStageFieldCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectStageFieldUnavailable =
  'The original field source, evidence or native capability could not be confirmed. The saved work and photograph remain retained.';

export function validProjectStageFieldAttachment(
  photo: ProjectStageFieldEvidence | null,
  attachment: z.infer<typeof projectStageFieldAttachmentSchema> | null,
  submitted = false,
): boolean {
  return photo?.kind === 'upload'
    ? !!attachment &&
        sameProjectStageFieldEvidence(photo, attachment.photo) &&
        (!submitted || attachment.complete)
    : attachment === null;
}
export function decodeProjectStageFieldView(
  value: unknown,
  identity: ProjectStageFieldIdentity,
): ProjectStageFieldView {
  const parsed = viewSchema.safeParse(value);
  if (!parsed.success) throw Error(projectStageFieldUnavailable);
  const view = parsed.data;
  if (
    view.projectId !== identity.projectId ||
    view.stageId !== identity.stageId ||
    view.kind !== identity.kind ||
    view.index !== identity.index ||
    view.target.stageId !== identity.stageId ||
    view.target.kind !== identity.kind ||
    view.target.index !== identity.index ||
    (view.currentTarget &&
      (view.currentTarget.stageId !== identity.stageId ||
        view.currentTarget.kind !== identity.kind ||
        view.currentTarget.index !== identity.index)) ||
    new Set(view.actions).size !== view.actions.length ||
    view.actions.some(
      (action) =>
        !projectStageFieldActionsForKind(view.target.kind).includes(action),
    ) ||
    new Set(view.photos.map((photo) => photo.mediaId)).size !==
      view.photos.length ||
    !validProjectStageFieldAttachment(
      view.values?.photo ?? null,
      view.attachment,
      view.status !== 'draft' &&
        projectStageFieldUsesPhoto(view.target, view.values?.action ?? ''),
    )
  )
    throw Error(projectStageFieldUnavailable);
  if (
    !view.currentTarget &&
    (view.canSave ||
      view.canSubmit ||
      view.canUpload ||
      view.canStartCurrent ||
      view.canStartFresh ||
      view.actions.length ||
      view.photos.length ||
      !view.values)
  )
    throw Error(projectStageFieldUnavailable);
  const command = view.values
    ? (view.status === 'draft'
        ? projectStageFieldCommand
        : projectStageFieldOriginal)(view.projectId, view.target, view.values)
    : null;
  if (view.status === 'draft') {
    if (
      view.submissionId ||
      view.receipt ||
      view.canStartCurrent ||
      (view.canSave &&
        (view.conflict ||
          !view.currentTarget ||
          !sameProjectStageFieldTarget(view.target, view.currentTarget))) ||
      (view.canUpload && !view.canSave)
    )
      throw Error(projectStageFieldUnavailable);
    if (view.canSubmit) {
      if (
        !view.canSave ||
        !command ||
        !view.actions.includes(command.values.action)
      )
        throw Error(projectStageFieldUnavailable);
      if (projectStageFieldUsesPhoto(command.target, command.values.action)) {
        const photo = command.values.photo;
        if (
          photo?.kind === 'existing'
            ? !view.photos.some((p) => sameProjectStageFieldPhoto(p, photo))
            : photo?.kind === 'upload'
              ? !view.canUpload || !view.attachment?.complete
              : command.target.kind === 'work' &&
                command.values.action === 'complete' &&
                (!command.target.photo ||
                  !view.photos.some((p) =>
                    sameProjectStageFieldPhoto(p, command.target.photo!),
                  ))
        )
          throw Error(projectStageFieldUnavailable);
      }
    }
  } else if (
    !command ||
    !view.submissionId ||
    view.canSave ||
    view.canSubmit ||
    view.canUpload ||
    view.canStartFresh ||
    (view.status !== 'done' && (view.receipt || view.canStartCurrent))
  )
    throw Error(projectStageFieldUnavailable);
  if (view.status === 'done') {
    const receipt = view.receipt;
    if (
      !receipt ||
      !command ||
      receipt.projectId !== identity.projectId ||
      receipt.stageId !== identity.stageId ||
      receipt.kind !== identity.kind ||
      receipt.index !== identity.index ||
      receipt.submissionId !== view.submissionId ||
      !sameProjectStageFieldTarget(receipt.target, view.target) ||
      !sameProjectStageFieldForm(receipt.values, command.values) ||
      (view.canStartCurrent &&
        (!view.currentTarget ||
          (view.currentTarget.context === view.target.context &&
            view.currentTarget.version <= view.target.version)))
    )
      throw Error(projectStageFieldUnavailable);
  }
  return view;
}
