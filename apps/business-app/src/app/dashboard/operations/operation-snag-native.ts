import { z } from 'zod';
import { newOperationSnagForm } from './operation-snag-form';
import {
  operationSnagActionSchema,
  operationSnagBytes,
  operationSnagChoiceIndexSchema,
  operationSnagHashSchema,
  operationSnagIdentitySchema,
  operationSnagKey as canonicalSnagKey,
  operationSnagReceiptMatches,
  operationSnagReceiptSchema,
  operationSnagReviewBelongs,
  operationSnagReviewSchema,
  operationSnagSourceSchema,
  operationSnagSubmission,
  operationSnagTargetBelongs as canonicalSnagTargetBelongs,
  operationSnagTargetSchema,
  operationSnagUuidSchema,
  parseOperationSnagRaw,
  reviewOperationSnag,
  sameOperationSnagForm,
  sameOperationSnagReview,
  sameOperationSnagSource,
  sameOperationSnagTarget,
} from './operation-snag-model';
import {
  OPERATION_SNAG_MAX_RETAINED_BYTES,
  type OperationSnagContext,
  type OperationSnagForm,
  type OperationSnagIdentity,
  type OperationSnagReview,
} from './operation-snag-types';

export { operationSnagHashSchema, operationSnagIdentitySchema };
export type { OperationSnagIdentity } from './operation-snag-types';
export const operationSnagCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationSnagIdentityFields = {
  operation: operationSnagActionSchema,
  projectId: operationSnagUuidSchema,
  mode: z.enum(['creation', 'record']),
  recordId: operationSnagUuidSchema,
};
export function operationSnagIdentityFrom(value: {
  operation: unknown;
  projectId: unknown;
  mode: unknown;
  recordId: unknown;
}): OperationSnagIdentity {
  return operationSnagIdentitySchema.parse({
    operation: value.operation,
    projectId: value.projectId,
    mode: value.mode,
    recordId: value.recordId,
  });
}
export function operationSnagKey(identity: OperationSnagIdentity) {
  return canonicalSnagKey(operationSnagIdentityFrom(identity));
}
export function operationSnagTargetBelongs(
  identity: OperationSnagIdentity,
  target: Parameters<typeof canonicalSnagTargetBelongs>[1],
) {
  return canonicalSnagTargetBelongs(
    operationSnagIdentityFrom(identity),
    target,
  );
}
export const operationSnagUnavailable =
  'The exact saved snag and its current read access could not be confirmed. Its original inputs remain retained.';

export function snagSubmissionOrNull(
  identity: OperationSnagIdentity,
  values: OperationSnagForm | null,
  review: OperationSnagReview | null,
) {
  try {
    return values
      ? operationSnagSubmission(
          operationSnagIdentityFrom(identity),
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
    ...operationSnagIdentityFields,
    supported: z.literal(true),
    token: operationSnagHashSchema,
    target: operationSnagTargetSchema.nullable(),
    currentTarget: operationSnagTargetSchema.nullable(),
    values: z.unknown(),
    currentValues: z.unknown(),
    review: operationSnagReviewSchema.nullable(),
    currentReview: operationSnagReviewSchema.nullable(),
    source: operationSnagSourceSchema.nullable(),
    currentSource: operationSnagSourceSchema.nullable(),
    currentChoices: operationSnagChoiceIndexSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canReview: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.literal(false),
    submissionId: operationSnagUuidSchema.nullable(),
    receipt: operationSnagReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (view) => operationSnagBytes(view) <= OPERATION_SNAG_MAX_RETAINED_BYTES,
  );

export type OperationSnagView = OperationSnagIdentity &
  Omit<
    z.infer<typeof viewSchema>,
    | keyof OperationSnagIdentity
    | 'values'
    | 'currentValues'
    | 'receiptRequested'
  > & {
    values: OperationSnagForm | null;
    currentValues: OperationSnagForm | null;
  };

function reviewBelongs(
  review: OperationSnagReview | null,
  identity: OperationSnagIdentity,
) {
  return !review || operationSnagReviewBelongs(identity, review);
}

/** The private creation classification witness is verified before confirmation. */
export async function decodeOperationSnagView(
  reply: unknown,
  identity: OperationSnagIdentity,
): Promise<OperationSnagView> {
  operationSnagIdentitySchema.parse(identity);
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success) throw Error(operationSnagUnavailable);
  const view = parsed.data,
    pinned = operationSnagIdentityFrom(view),
    values =
      view.values === null
        ? null
        : parseOperationSnagRaw(pinned.operation, view.values),
    currentValues =
      view.currentValues === null
        ? null
        : parseOperationSnagRaw(pinned.operation, view.currentValues);
  if (
    operationSnagKey(pinned) !== operationSnagKey(identity) ||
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
    throw Error(operationSnagUnavailable);
  if (currentValues) {
    const seed =
      pinned.operation === 'snag_create'
        ? newOperationSnagForm(pinned.operation, pinned.projectId)
        : view.currentReview && view.currentReview.operation !== 'snag_create'
          ? newOperationSnagForm(
              pinned.operation,
              pinned.projectId,
              view.currentReview.record,
            )
          : null;
    // A current readable row may have no action authority. Its raw seed still
    // permits explicit restart; the native token binds that independently read row.
    if (seed !== null && !sameOperationSnagForm(currentValues, seed))
      throw Error(operationSnagUnavailable);
  }
  const original = snagSubmissionOrNull(pinned, values, view.review),
    current = snagSubmissionOrNull(
      pinned,
      values ?? currentValues,
      view.currentReview,
    ),
    sameCurrent = sameOperationSnagReview(view.review, view.currentReview);
  if (
    !sameOperationSnagTarget(view.target, original?.command.target ?? null) ||
    !sameOperationSnagSource(view.source, original?.source ?? null) ||
    !sameOperationSnagTarget(
      view.currentTarget,
      current?.command.target ?? null,
    ) ||
    !sameOperationSnagSource(view.currentSource, current?.source ?? null)
  )
    throw Error(operationSnagUnavailable);
  if (view.status === 'draft') {
    if (
      view.submissionId !== null ||
      view.receipt !== null ||
      (view.canStartCurrent &&
        (pinned.mode !== 'record' ||
          values !== null ||
          !currentValues ||
          view.canSave ||
          view.canReview ||
          view.canSubmit)) ||
      (view.canReview &&
        (!view.canSave || !values || !view.currentReview || sameCurrent)) ||
      (view.canSubmit &&
        (!view.canSave || !original || !sameCurrent || view.conflict))
    )
      throw Error(operationSnagUnavailable);
  } else {
    if (
      !values ||
      !original ||
      !view.submissionId ||
      view.canSave ||
      view.canReview ||
      view.canSubmit ||
      (view.status === 'done'
        ? !(await operationSnagReceiptMatches(
            view.receipt,
            original.command,
            view.submissionId,
            original.source,
          ))
        : view.receipt !== null || view.canStartCurrent) ||
      (view.canStartCurrent &&
        (pinned.mode !== 'record' || !currentValues || sameCurrent))
    )
      throw Error(operationSnagUnavailable);
  }
  const { receiptRequested, ...core } = view;
  void receiptRequested;
  return { ...core, ...pinned, values, currentValues };
}

export function sameOperationSnagCurrent(
  view: OperationSnagView,
  context: OperationSnagContext | null,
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
    sameOperationSnagReview(
      view.currentReview,
      reviewOperationSnag(context, operationSnagIdentityFrom(view), values),
    )
  );
}

export function canEditOperationSnag(
  view: OperationSnagView | null,
  context: OperationSnagContext | null,
) {
  return (
    !!view &&
    view.status === 'draft' &&
    view.canSave &&
    sameOperationSnagReadScope(view, context)
  );
}

export function canSubmitOperationSnag(
  view: OperationSnagView | null,
  context: OperationSnagContext | null,
  values: OperationSnagForm,
) {
  return (
    !!view &&
    canEditOperationSnag(view, context) &&
    sameOperationSnagCurrent(view, context) &&
    view.canSubmit &&
    sameOperationSnagForm(view.values, values) &&
    !!snagSubmissionOrNull(view, values, view.review)
  );
}

/** Raw editing needs the current independent read grant, even when source
 * authoring is incomplete. It never captures or changes a reviewed source. */
export function sameOperationSnagReadScope(
  view: OperationSnagView,
  context: OperationSnagContext | null,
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
    id: operationSnagHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationSnagTargetSchema.nullable(),
    source: operationSnagSourceSchema.nullable(),
    review: operationSnagReviewSchema.nullable(),
    values: z.unknown(),
    submissionId: operationSnagUuidSchema.nullable(),
    receipt: operationSnagReceiptSchema.nullable(),
  })
  .strict();
const historySchema = z
  .object({
    ...operationSnagIdentityFields,
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationSnagCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) => operationSnagBytes(reply) <= OPERATION_SNAG_MAX_RETAINED_BYTES,
  );

export type OperationSnagHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationSnagForm;
  })[];
  nextCursor: string | null;
};
export async function decodeOperationSnagHistory(
  reply: unknown,
  identity: OperationSnagIdentity,
): Promise<OperationSnagHistory> {
  operationSnagIdentitySchema.parse(identity);
  const parsed = historySchema.safeParse(reply);
  if (
    !parsed.success ||
    operationSnagKey(operationSnagIdentityFrom(parsed.data)) !==
      operationSnagKey(identity)
  )
    throw Error(operationSnagUnavailable);
  const items: OperationSnagHistory['items'] = [];
  for (const item of parsed.data.history.items) {
    const values = parseOperationSnagRaw(identity.operation, item.values),
      original = snagSubmissionOrNull(identity, values, item.review);
    if (
      !values ||
      !reviewBelongs(item.review, identity) ||
      !sameOperationSnagTarget(item.target, original?.command.target ?? null) ||
      !sameOperationSnagSource(item.source, original?.source ?? null) ||
      (item.status === 'done'
        ? !original ||
          !item.submissionId ||
          !(await operationSnagReceiptMatches(
            item.receipt,
            original.command,
            item.submissionId,
            original.source,
          ))
        : item.receipt !== null ||
          (item.status === 'draft' && item.submissionId !== null)) ||
      (item.status === 'cancelled' && (!original || !item.submissionId))
    )
      throw Error(operationSnagUnavailable);
    items.push({ ...item, values });
  }
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw Error(operationSnagUnavailable);
  return { items, nextCursor: parsed.data.history.nextCursor };
}

export const operationSnagSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                ...operationSnagIdentityFields,
                title: z.string().min(1).max(2000),
              })
              .strict()
              .refine((value) => {
                try {
                  operationSnagIdentityFrom(value);
                  return true;
                } catch {
                  return false;
                }
              }),
          )
          .max(4),
        nextCursor: operationSnagCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) =>
      new Set(
        reply.saved.items.map((item) =>
          operationSnagKey(operationSnagIdentityFrom(item)),
        ),
      ).size === reply.saved.items.length,
  );
export type OperationSnagSaved = {
  items: (OperationSnagIdentity & { title: string })[];
  nextCursor: string | null;
};
