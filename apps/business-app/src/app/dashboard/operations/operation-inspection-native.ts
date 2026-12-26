import { z } from 'zod';
import { newOperationInspectionForm } from './operation-inspection-form';
import {
  operationInspectionActionSchema,
  operationInspectionBytes,
  operationInspectionChoiceIndexSchema,
  operationInspectionHashSchema,
  operationInspectionIdentitySchema,
  operationInspectionKey as canonicalInspectionKey,
  operationInspectionReceiptMatches,
  operationInspectionReceiptSchema,
  operationInspectionReviewSchema,
  operationInspectionSourceSchema,
  operationInspectionSubmission,
  operationInspectionTargetBelongs as canonicalInspectionTargetBelongs,
  operationInspectionTargetSchema,
  operationInspectionUuidSchema,
  parseOperationInspectionRaw,
  reviewOperationInspection,
  sameOperationInspectionForm,
  sameOperationInspectionReview,
  sameOperationInspectionSource,
  sameOperationInspectionTarget,
} from './operation-inspection-model';
import {
  OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  type OperationInspectionContext,
  type OperationInspectionForm,
  type OperationInspectionIdentity,
  type OperationInspectionReview,
} from './operation-inspection-types';

export { operationInspectionHashSchema, operationInspectionIdentitySchema };
export type { OperationInspectionIdentity } from './operation-inspection-types';
export const operationInspectionCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationInspectionIdentityFields = {
  operation: operationInspectionActionSchema,
  projectId: operationInspectionUuidSchema,
  mode: z.enum(['creation', 'record']),
  recordId: operationInspectionUuidSchema,
};
export function operationInspectionIdentityFrom(value: {
  operation: unknown;
  projectId: unknown;
  mode: unknown;
  recordId: unknown;
}): OperationInspectionIdentity {
  return operationInspectionIdentitySchema.parse({
    operation: value.operation,
    projectId: value.projectId,
    mode: value.mode,
    recordId: value.recordId,
  });
}
export function operationInspectionKey(identity: OperationInspectionIdentity) {
  return canonicalInspectionKey(operationInspectionIdentityFrom(identity));
}
export function operationInspectionTargetBelongs(
  identity: OperationInspectionIdentity,
  target: Parameters<typeof canonicalInspectionTargetBelongs>[1],
) {
  return canonicalInspectionTargetBelongs(
    operationInspectionIdentityFrom(identity),
    target,
  );
}
export const operationInspectionUnavailable =
  'The exact saved inspection and its current read access could not be confirmed. Its original inputs remain retained.';

export function inspectionSubmissionOrNull(
  identity: OperationInspectionIdentity,
  values: OperationInspectionForm | null,
  review: OperationInspectionReview | null,
) {
  try {
    return values
      ? operationInspectionSubmission(
          operationInspectionIdentityFrom(identity),
          values,
          review,
        )
      : null;
  } catch {
    return null;
  }
}

const viewSchema = z
  .object({
    ...operationInspectionIdentityFields,
    supported: z.literal(true),
    token: operationInspectionHashSchema,
    target: operationInspectionTargetSchema.nullable(),
    currentTarget: operationInspectionTargetSchema.nullable(),
    values: z.unknown(),
    currentValues: z.unknown(),
    review: operationInspectionReviewSchema.nullable(),
    currentReview: operationInspectionReviewSchema.nullable(),
    source: operationInspectionSourceSchema.nullable(),
    currentSource: operationInspectionSourceSchema.nullable(),
    currentChoices: operationInspectionChoiceIndexSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canReview: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.literal(false),
    submissionId: operationInspectionUuidSchema.nullable(),
    receipt: operationInspectionReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (view) =>
      operationInspectionBytes(view) <= OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  );

export type OperationInspectionView = OperationInspectionIdentity &
  Omit<
    z.infer<typeof viewSchema>,
    | keyof OperationInspectionIdentity
    | 'values'
    | 'currentValues'
    | 'receiptRequested'
  > & {
    values: OperationInspectionForm | null;
    currentValues: OperationInspectionForm | null;
  };

function reviewBelongs(
  review: OperationInspectionReview | null,
  identity: OperationInspectionIdentity,
) {
  return (
    !review ||
    (review.operation === identity.operation &&
      review.projectId === identity.projectId &&
      (review.operation === 'inspection_create' ||
        operationInspectionTargetBelongs(identity, review.target)))
  );
}

/** Approval witnesses are checked before a done original becomes observable. */
export async function decodeOperationInspectionView(
  reply: unknown,
  identity: OperationInspectionIdentity,
): Promise<OperationInspectionView> {
  operationInspectionIdentitySchema.parse(identity);
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success) throw Error(operationInspectionUnavailable);
  const view = parsed.data,
    pinned = operationInspectionIdentityFrom(view),
    values =
      view.values === null
        ? null
        : parseOperationInspectionRaw(pinned.operation, view.values),
    currentValues =
      view.currentValues === null
        ? null
        : parseOperationInspectionRaw(pinned.operation, view.currentValues);
  if (
    operationInspectionKey(pinned) !== operationInspectionKey(identity) ||
    (view.values !== null && !values) ||
    (view.currentValues !== null && !currentValues) ||
    !reviewBelongs(view.review, pinned) ||
    !reviewBelongs(view.currentReview, pinned) ||
    (view.review &&
      view.currentReview &&
      (view.review.organizationId !== view.currentReview.organizationId ||
        view.review.actorId !== view.currentReview.actorId)) ||
    (values === null && view.review !== null)
  )
    throw Error(operationInspectionUnavailable);
  if (currentValues) {
    const seed =
      pinned.operation === 'inspection_create'
        ? newOperationInspectionForm(pinned.operation, pinned.projectId)
        : view.currentReview &&
            view.currentReview.operation !== 'inspection_create'
          ? newOperationInspectionForm(
              pinned.operation,
              pinned.projectId,
              view.currentReview.record,
            )
          : null;
    if (!sameOperationInspectionForm(currentValues, seed))
      throw Error(operationInspectionUnavailable);
  }
  const original = inspectionSubmissionOrNull(pinned, values, view.review),
    current = inspectionSubmissionOrNull(
      pinned,
      values ?? currentValues,
      view.currentReview,
    ),
    sameCurrent = sameOperationInspectionReview(
      view.review,
      view.currentReview,
    ),
    currentWritable =
      !!currentValues &&
      !!view.currentReview &&
      (view.currentReview.operation !== 'inspection_create' ||
        view.currentReview.base.canCreate);
  if (
    !sameOperationInspectionTarget(
      view.target,
      original?.command.target ?? null,
    ) ||
    !sameOperationInspectionSource(view.source, original?.source ?? null) ||
    !sameOperationInspectionTarget(
      view.currentTarget,
      current?.command.target ?? null,
    ) ||
    !sameOperationInspectionSource(view.currentSource, current?.source ?? null)
  )
    throw Error(operationInspectionUnavailable);
  if (view.status === 'draft') {
    if (
      view.submissionId !== null ||
      view.receipt !== null ||
      view.canStartCurrent ||
      (view.canReview &&
        (!view.canSave || !values || !view.currentReview || sameCurrent)) ||
      (view.canSubmit &&
        (!view.canSave || !original || !sameCurrent || view.conflict))
    )
      throw Error(operationInspectionUnavailable);
  } else {
    if (
      !values ||
      !original ||
      !view.submissionId ||
      view.canSave ||
      view.canReview ||
      view.canSubmit ||
      (view.status === 'done'
        ? !(await operationInspectionReceiptMatches(
            view.receipt,
            original.command,
            view.submissionId,
            original.source,
          ))
        : view.receipt !== null || view.canStartCurrent) ||
      (view.canStartCurrent &&
        (pinned.mode !== 'record' || !currentWritable || sameCurrent))
    )
      throw Error(operationInspectionUnavailable);
  }
  const { receiptRequested, ...core } = view;
  void receiptRequested;
  return { ...core, ...pinned, values, currentValues };
}

export function sameOperationInspectionCurrent(
  view: OperationInspectionView,
  context: OperationInspectionContext | null,
) {
  if (
    !context ||
    !context.access.view ||
    !context.access.complete ||
    context.projectId !== view.projectId
  )
    return false;
  const values = view.values ?? view.currentValues;
  return (
    !!values &&
    sameOperationInspectionReview(
      view.currentReview,
      reviewOperationInspection(
        context,
        operationInspectionIdentityFrom(view),
        values,
      ),
    )
  );
}

export function canEditOperationInspection(
  view: OperationInspectionView | null,
  context: OperationInspectionContext | null,
) {
  return (
    !!view &&
    view.status === 'draft' &&
    view.canSave &&
    sameOperationInspectionReadScope(view, context)
  );
}

export function canSubmitOperationInspection(
  view: OperationInspectionView | null,
  context: OperationInspectionContext | null,
  values: OperationInspectionForm,
) {
  return (
    !!view &&
    canEditOperationInspection(view, context) &&
    sameOperationInspectionCurrent(view, context) &&
    view.canSubmit &&
    sameOperationInspectionForm(view.values, values) &&
    !!inspectionSubmissionOrNull(view, values, view.review)
  );
}

/** Raw editing needs the current independent read grant, even when source
 * authoring is incomplete. It never captures or changes a reviewed source. */
export function sameOperationInspectionReadScope(
  view: OperationInspectionView,
  context: OperationInspectionContext | null,
) {
  const source = view.review ?? view.currentReview;
  return (
    !!context?.access.view &&
    context.projectId === view.projectId &&
    (!source ||
      (source.organizationId === context.organizationId &&
        source.actorId === context.actorId))
  );
}

const historyItemSchema = z
  .object({
    id: operationInspectionHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationInspectionTargetSchema.nullable(),
    source: operationInspectionSourceSchema.nullable(),
    review: operationInspectionReviewSchema.nullable(),
    values: z.unknown(),
    submissionId: operationInspectionUuidSchema.nullable(),
    receipt: operationInspectionReceiptSchema.nullable(),
  })
  .strict();
const historySchema = z
  .object({
    ...operationInspectionIdentityFields,
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationInspectionCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) =>
      operationInspectionBytes(reply) <=
      OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  );

export type OperationInspectionHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationInspectionForm;
  })[];
  nextCursor: string | null;
};
export async function decodeOperationInspectionHistory(
  reply: unknown,
  identity: OperationInspectionIdentity,
): Promise<OperationInspectionHistory> {
  operationInspectionIdentitySchema.parse(identity);
  const parsed = historySchema.safeParse(reply);
  if (
    !parsed.success ||
    operationInspectionKey(operationInspectionIdentityFrom(parsed.data)) !==
      operationInspectionKey(identity)
  )
    throw Error(operationInspectionUnavailable);
  const items: OperationInspectionHistory['items'] = [];
  for (const item of parsed.data.history.items) {
    const values = parseOperationInspectionRaw(identity.operation, item.values),
      original = inspectionSubmissionOrNull(identity, values, item.review);
    if (
      !values ||
      !reviewBelongs(item.review, identity) ||
      !sameOperationInspectionTarget(
        item.target,
        original?.command.target ?? null,
      ) ||
      !sameOperationInspectionSource(item.source, original?.source ?? null) ||
      (item.status === 'done'
        ? !original ||
          !item.submissionId ||
          !(await operationInspectionReceiptMatches(
            item.receipt,
            original.command,
            item.submissionId,
            original.source,
          ))
        : item.receipt !== null ||
          (item.status === 'draft' && item.submissionId !== null)) ||
      (item.status === 'cancelled' && (!original || !item.submissionId))
    )
      throw Error(operationInspectionUnavailable);
    items.push({ ...item, values });
  }
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw Error(operationInspectionUnavailable);
  return { items, nextCursor: parsed.data.history.nextCursor };
}

export const operationInspectionSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                ...operationInspectionIdentityFields,
                title: z.string().min(1).max(2000),
              })
              .strict()
              .refine((value) => {
                try {
                  operationInspectionIdentityFrom(value);
                  return true;
                } catch {
                  return false;
                }
              }),
          )
          .max(4),
        nextCursor: operationInspectionCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) =>
      new Set(
        reply.saved.items.map((item) =>
          operationInspectionKey(operationInspectionIdentityFrom(item)),
        ),
      ).size === reply.saved.items.length,
  );
export type OperationInspectionSaved = {
  items: (OperationInspectionIdentity & { title: string })[];
  nextCursor: string | null;
};
