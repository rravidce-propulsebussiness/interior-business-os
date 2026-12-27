import { z } from 'zod';
import {
  projectStageQcFormSchema,
  projectStageQcPhotoSchema,
  projectStageQcTargetSchema,
  projectStageQcUploadSchema,
  projectStageQcValuesSchema,
} from './project-stage-qc-schema';
import {
  PROJECT_STAGE_QC_DECISIONS,
  PROJECT_STAGE_QC_MAX_PHOTOS,
  type ProjectStageQcEvidence,
} from './project-stage-qc-types';
import {
  projectStageQcCommand,
  sameProjectStageQcEvidence,
  sameProjectStageQcForm,
  sameProjectStageQcPhoto,
  sameProjectStageQcTarget,
  type ProjectStageQcView,
} from './project-stage-qc-model';

export const projectStageQcHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const projectStageQcCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const projectStageQcIdentitySchema = z
  .object({
    projectId: z.uuid(),
    stageId: z.uuid(),
    index: z.number().int().min(0).max(999),
  })
  .strict();
export type ProjectStageQcIdentity = z.infer<
  typeof projectStageQcIdentitySchema
>;
export const projectStageQcAttachmentSchema = z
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
export const projectStageQcReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('stage_qc'),
    projectId: z.uuid(),
    stageId: z.uuid(),
    index: z.number().int().min(0).max(999),
    submissionId: z.uuid(),
    reviewId: z.uuid(),
    photoId: z.uuid(),
    target: projectStageQcTargetSchema,
    values: projectStageQcValuesSchema,
    reworkRequired: z.boolean(),
  })
  .strict();
const blank = z
  .object({
    decision: z.literal(''),
    notes: z.literal(''),
    onsite: z.literal(false),
    photo: z.null(),
  })
  .strict();
const viewSchema = projectStageQcIdentitySchema
  .extend({
    supported: z.literal(true),
    target: projectStageQcTargetSchema,
    currentTarget: projectStageQcTargetSchema.nullable(),
    token: projectStageQcHashSchema,
    values: projectStageQcFormSchema.nullable(),
    currentValues: blank,
    decisions: z.array(z.enum(PROJECT_STAGE_QC_DECISIONS)).max(2),
    photos: z.array(projectStageQcPhotoSchema).max(PROJECT_STAGE_QC_MAX_PHOTOS),
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canUpload: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: projectStageQcReceiptSchema.nullable(),
    attachment: projectStageQcAttachmentSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export const projectStageQcCopySchema = z
  .object({
    id: projectStageQcHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: projectStageQcTargetSchema,
    values: projectStageQcFormSchema,
    attachment: projectStageQcAttachmentSchema.nullable(),
  })
  .strict()
  .refine((copy) =>
    validProjectStageQcAttachment(
      copy.values.photo,
      copy.attachment,
      copy.status !== 'draft',
    ),
  );
export const projectStageQcHistorySchema = projectStageQcIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(projectStageQcCopySchema).max(4),
        next: projectStageQcCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectStageQcSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            projectStageQcIdentitySchema
              .extend({
                stageTitle: projectStageQcTargetSchema.shape.stageTitle,
                title: projectStageQcTargetSchema.shape.title,
              })
              .strict(),
          )
          .max(4),
        next: projectStageQcCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectStageQcUnavailable =
  'The original QC source, evidence or native capability could not be confirmed. The saved finding and photograph remain retained.';

export function validProjectStageQcAttachment(
  photo: ProjectStageQcEvidence | null,
  attachment: z.infer<typeof projectStageQcAttachmentSchema> | null,
  submitted = false,
): boolean {
  return photo?.kind === 'upload'
    ? !!attachment &&
        sameProjectStageQcEvidence(photo, attachment.photo) &&
        (!submitted || attachment.complete)
    : attachment === null;
}
export function decodeProjectStageQcView(
  value: unknown,
  identity: ProjectStageQcIdentity,
): ProjectStageQcView {
  const parsed = viewSchema.safeParse(value);
  if (!parsed.success) throw Error(projectStageQcUnavailable);
  const view = parsed.data;
  if (
    view.projectId !== identity.projectId ||
    view.stageId !== identity.stageId ||
    view.index !== identity.index ||
    view.target.stageId !== identity.stageId ||
    view.target.index !== identity.index ||
    (view.currentTarget &&
      (view.currentTarget.stageId !== identity.stageId ||
        view.currentTarget.index !== identity.index)) ||
    new Set(view.decisions).size !== view.decisions.length ||
    new Set(view.photos.map((photo) => photo.mediaId)).size !==
      view.photos.length ||
    (view.decisions.includes('passed') &&
      view.currentTarget?.fieldStatus !== 'passed') ||
    !validProjectStageQcAttachment(
      view.values?.photo ?? null,
      view.attachment,
      view.status !== 'draft',
    )
  )
    throw Error(projectStageQcUnavailable);
  if (
    !view.currentTarget &&
    (view.canSave ||
      view.canSubmit ||
      view.canUpload ||
      view.canStartCurrent ||
      view.canStartFresh ||
      view.decisions.length ||
      view.photos.length ||
      !view.values)
  )
    throw Error(projectStageQcUnavailable);
  const command = view.values
    ? projectStageQcCommand(view.projectId, view.target, view.values)
    : null;
  if (view.status === 'draft') {
    if (
      view.submissionId ||
      view.receipt ||
      view.canStartCurrent ||
      (view.canSave &&
        (view.conflict ||
          !view.currentTarget ||
          !sameProjectStageQcTarget(view.target, view.currentTarget))) ||
      (view.canUpload && !view.canSave)
    )
      throw Error(projectStageQcUnavailable);
    if (view.canSubmit) {
      if (
        !view.canSave ||
        !command ||
        !view.decisions.includes(command.values.decision)
      )
        throw Error(projectStageQcUnavailable);
      const photo = command.values.photo;
      if (
        photo.kind === 'existing'
          ? !view.photos.some((current) =>
              sameProjectStageQcPhoto(photo, current),
            )
          : !view.canUpload || !view.attachment?.complete
      )
        throw Error(projectStageQcUnavailable);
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
    throw Error(projectStageQcUnavailable);
  if (view.status === 'done') {
    const receipt = view.receipt;
    if (
      !receipt ||
      !command ||
      receipt.projectId !== identity.projectId ||
      receipt.stageId !== identity.stageId ||
      receipt.index !== identity.index ||
      receipt.submissionId !== view.submissionId ||
      !sameProjectStageQcTarget(receipt.target, view.target) ||
      !sameProjectStageQcForm(receipt.values, command.values) ||
      receipt.reworkRequired !== (command.values.decision === 'failed') ||
      (command.values.photo.kind === 'existing' &&
        receipt.photoId !== command.values.photo.mediaId) ||
      (view.canStartCurrent &&
        (!view.currentTarget ||
          (view.currentTarget.context === view.target.context &&
            view.currentTarget.version <= view.target.version)))
    )
      throw Error(projectStageQcUnavailable);
  }
  return view;
}
