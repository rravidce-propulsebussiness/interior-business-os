import { z } from 'zod';
import { newOperationStockForm } from './operation-stock-form';
import {
  operationStockActionSchema,
  operationStockBytes,
  operationStockChoiceIndexSchema,
  operationStockHashSchema,
  operationStockIdentitySchema,
  operationStockKey as canonicalStockKey,
  operationStockReceiptMatches,
  operationStockReceiptSchema,
  operationStockReviewSchema,
  operationStockSourceSchema,
  operationStockSubmission,
  operationStockTargetBelongs as canonicalStockTargetBelongs,
  operationStockTargetSchema,
  operationStockUuidSchema,
  parseOperationStockRaw,
  reviewOperationStock,
  sameOperationStockForm,
  sameOperationStockReview,
  sameOperationStockSource,
  sameOperationStockTarget,
} from './operation-stock-model';
import {
  OPERATION_STOCK_MAX_RETAINED_BYTES,
  type OperationStockContext,
  type OperationStockForm,
  type OperationStockIdentity,
  type OperationStockReview,
} from './operation-stock-types';

export { operationStockHashSchema, operationStockIdentitySchema };
export type { OperationStockIdentity } from './operation-stock-types';
export const operationStockCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationStockIdentityFields = {
  operation: operationStockActionSchema,
  projectId: operationStockUuidSchema.nullable(),
  mode: z.literal('creation'),
  recordId: operationStockUuidSchema,
};
export function operationStockIdentityFrom(value: {
  operation: unknown;
  projectId: unknown;
  mode: unknown;
  recordId: unknown;
}): OperationStockIdentity {
  return operationStockIdentitySchema.parse({
    operation: value.operation,
    projectId: value.projectId,
    mode: value.mode,
    recordId: value.recordId,
  });
}
export function operationStockKey(identity: OperationStockIdentity) {
  return canonicalStockKey(operationStockIdentityFrom(identity));
}
export function operationStockTargetBelongs(
  identity: OperationStockIdentity,
  target: Parameters<typeof canonicalStockTargetBelongs>[1],
) {
  return canonicalStockTargetBelongs(
    operationStockIdentityFrom(identity),
    target,
  );
}
export const operationStockUnavailable =
  'The exact saved stock and its current read access could not be confirmed. Its original inputs remain retained.';

export function stockSubmissionOrNull(
  identity: OperationStockIdentity,
  values: OperationStockForm | null,
  review: OperationStockReview | null,
) {
  try {
    return values
      ? operationStockSubmission(
          operationStockIdentityFrom(identity),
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
    ...operationStockIdentityFields,
    supported: z.literal(true),
    token: operationStockHashSchema,
    target: operationStockTargetSchema.nullable(),
    currentTarget: operationStockTargetSchema.nullable(),
    values: z.unknown(),
    currentValues: z.unknown(),
    review: operationStockReviewSchema.nullable(),
    currentReview: operationStockReviewSchema.nullable(),
    source: operationStockSourceSchema.nullable(),
    currentSource: operationStockSourceSchema.nullable(),
    currentChoices: operationStockChoiceIndexSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canReview: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.literal(false),
    canStartFresh: z.literal(false),
    submissionId: operationStockUuidSchema.nullable(),
    receipt: operationStockReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (view) => operationStockBytes(view) <= OPERATION_STOCK_MAX_RETAINED_BYTES,
  );

export type OperationStockView = OperationStockIdentity &
  Omit<
    z.infer<typeof viewSchema>,
    | keyof OperationStockIdentity
    | 'values'
    | 'currentValues'
    | 'receiptRequested'
  > & {
    values: OperationStockForm | null;
    currentValues: OperationStockForm | null;
  };

function reviewBelongs(
  review: OperationStockReview | null,
  identity: OperationStockIdentity,
) {
  return (
    !review ||
    (review.operation === identity.operation &&
      review.projectId === identity.projectId &&
      review.base.operation === identity.operation)
  );
}

/** Exact document witnesses are checked before an acknowledged stock original is shown. */
export async function decodeOperationStockView(
  reply: unknown,
  identity: OperationStockIdentity,
): Promise<OperationStockView> {
  operationStockIdentitySchema.parse(identity);
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success) throw Error(operationStockUnavailable);
  const view = parsed.data,
    pinned = operationStockIdentityFrom(view),
    values =
      view.values === null
        ? null
        : parseOperationStockRaw(pinned.operation, view.values),
    currentValues =
      view.currentValues === null
        ? null
        : parseOperationStockRaw(pinned.operation, view.currentValues);
  if (
    operationStockKey(pinned) !== operationStockKey(identity) ||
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
    throw Error(operationStockUnavailable);
  if (currentValues) {
    const seed = newOperationStockForm(pinned.operation, pinned.projectId);
    if (!sameOperationStockForm(currentValues, seed))
      throw Error(operationStockUnavailable);
  }
  const original = stockSubmissionOrNull(pinned, values, view.review),
    current = stockSubmissionOrNull(
      pinned,
      values ?? currentValues,
      view.currentReview,
    ),
    sameCurrent = sameOperationStockReview(view.review, view.currentReview);
  if (
    !sameOperationStockTarget(view.target, original?.command.target ?? null) ||
    !sameOperationStockSource(view.source, original?.source ?? null) ||
    !sameOperationStockTarget(
      view.currentTarget,
      current?.command.target ?? null,
    ) ||
    !sameOperationStockSource(view.currentSource, current?.source ?? null)
  )
    throw Error(operationStockUnavailable);
  if (view.status === 'draft') {
    if (
      view.submissionId !== null ||
      view.receipt !== null ||
      view.canStartCurrent ||
      (view.canReview &&
        (!view.canSave ||
          !values ||
          !view.currentReview ||
          !view.currentReview.base.canCreate ||
          sameCurrent)) ||
      (view.canSubmit &&
        (!view.canSave ||
          !original ||
          !sameCurrent ||
          view.conflict ||
          (pinned.operation === 'stock_issue_to_site' &&
            values &&
            'received_by' in values &&
            values.received_by === '')))
    )
      throw Error(operationStockUnavailable);
  } else {
    if (
      !values ||
      !original ||
      !view.submissionId ||
      view.canSave ||
      view.canReview ||
      view.canSubmit ||
      (view.status === 'done'
        ? !(await operationStockReceiptMatches(
            view.receipt,
            original.command,
            view.submissionId,
            original.source,
          ))
        : view.receipt !== null)
    )
      throw Error(operationStockUnavailable);
  }
  const { receiptRequested, ...core } = view;
  void receiptRequested;
  return { ...core, ...pinned, values, currentValues };
}

export function sameOperationStockCurrent(
  view: OperationStockView,
  context: OperationStockContext | null,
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
    sameOperationStockReview(
      view.currentReview,
      reviewOperationStock(context, operationStockIdentityFrom(view), values),
    )
  );
}

export function canEditOperationStock(
  view: OperationStockView | null,
  context: OperationStockContext | null,
) {
  return (
    !!view &&
    view.status === 'draft' &&
    view.canSave &&
    sameOperationStockReadScope(view, context)
  );
}

export function canSubmitOperationStock(
  view: OperationStockView | null,
  context: OperationStockContext | null,
  values: OperationStockForm,
) {
  return (
    !!view &&
    canEditOperationStock(view, context) &&
    sameOperationStockCurrent(view, context) &&
    view.canSubmit &&
    sameOperationStockForm(view.values, values) &&
    !!stockSubmissionOrNull(view, values, view.review)
  );
}

/** Raw editing needs the current independent read grant, even when source
 * authoring is incomplete. It never captures or changes a reviewed source. */
export function sameOperationStockReadScope(
  view: OperationStockView,
  context: OperationStockContext | null,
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
    id: operationStockHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationStockTargetSchema.nullable(),
    source: operationStockSourceSchema.nullable(),
    review: operationStockReviewSchema.nullable(),
    values: z.unknown(),
    submissionId: operationStockUuidSchema.nullable(),
    receipt: operationStockReceiptSchema.nullable(),
  })
  .strict();
const historySchema = z
  .object({
    ...operationStockIdentityFields,
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationStockCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) => operationStockBytes(reply) <= OPERATION_STOCK_MAX_RETAINED_BYTES,
  );

export type OperationStockHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationStockForm;
  })[];
  nextCursor: string | null;
};
export async function decodeOperationStockHistory(
  reply: unknown,
  identity: OperationStockIdentity,
): Promise<OperationStockHistory> {
  operationStockIdentitySchema.parse(identity);
  const parsed = historySchema.safeParse(reply);
  if (
    !parsed.success ||
    operationStockKey(operationStockIdentityFrom(parsed.data)) !==
      operationStockKey(identity)
  )
    throw Error(operationStockUnavailable);
  const items: OperationStockHistory['items'] = [];
  for (const item of parsed.data.history.items) {
    const values = parseOperationStockRaw(identity.operation, item.values),
      original = stockSubmissionOrNull(identity, values, item.review);
    if (
      !values ||
      !reviewBelongs(item.review, identity) ||
      !sameOperationStockTarget(
        item.target,
        original?.command.target ?? null,
      ) ||
      !sameOperationStockSource(item.source, original?.source ?? null) ||
      (item.status === 'done'
        ? !original ||
          !item.submissionId ||
          !(await operationStockReceiptMatches(
            item.receipt,
            original.command,
            item.submissionId,
            original.source,
          ))
        : item.receipt !== null ||
          (item.status === 'draft' && item.submissionId !== null)) ||
      (item.status === 'cancelled' && (!original || !item.submissionId))
    )
      throw Error(operationStockUnavailable);
    items.push({ ...item, values });
  }
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw Error(operationStockUnavailable);
  return { items, nextCursor: parsed.data.history.nextCursor };
}

export const operationStockSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                ...operationStockIdentityFields,
                title: z.string().min(1).max(2000),
                usage: z
                  .object({
                    lotId: operationStockUuidSchema,
                    sourceLocationId: operationStockUuidSchema,
                  })
                  .strict()
                  .nullable(),
              })
              .strict()
              .refine((value) => {
                try {
                  operationStockIdentityFrom(value);
                  return (
                    value.usage === null ||
                    (value.projectId !== null &&
                      [
                        'stock_consumption',
                        'stock_scrap',
                        'stock_damage',
                      ].includes(value.operation))
                  );
                } catch {
                  return false;
                }
              }),
          )
          .max(4),
        nextCursor: operationStockCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) =>
      new Set(
        reply.saved.items.map((item) =>
          operationStockKey(operationStockIdentityFrom(item)),
        ),
      ).size === reply.saved.items.length,
  );
export type OperationStockSaved = {
  items: (OperationStockIdentity & {
    title: string;
    usage: { lotId: string; sourceLocationId: string } | null;
  })[];
  nextCursor: string | null;
};
