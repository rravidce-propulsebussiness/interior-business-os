import { z } from 'zod';
import {
  operationStructureOriginalSchema,
  operationStructureTargetSchema,
} from './operation-structure-command';
import { newOperationStructureForm } from './operation-structure-form';
import {
  operationStructureChoicesSchema,
  operationStructureCommand,
  operationStructureIdentitySchema,
  operationStructureKey,
  operationStructureOriginalSource,
  operationStructureOriginalSourceBelongs,
  operationStructureOriginalSourceSchema,
  operationStructureReceiptMatches,
  operationStructureReceiptSchema,
  operationStructureSourceSchema,
  operationStructureTargetBelongs,
  sameOperationStructureChoices,
  sameOperationStructureForm,
  sameOperationStructureOriginalSource,
  sameOperationStructureSource,
  sameOperationStructureTarget,
  type OperationStructureSelection,
} from './operation-structure-model';
import type {
  OperationStructureChoices,
  OperationStructureForm,
  OperationStructureIdentity,
  OperationStructureSource,
} from './operation-structure-types';
export {
  operationStructureIdentitySchema,
  operationStructureKey,
  operationStructureTargetBelongs,
} from './operation-structure-model';
export type { OperationStructureIdentity } from './operation-structure-types';

export const operationStructureHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const operationStructureCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
const viewSchema = operationStructureIdentitySchema
  .safeExtend({
    supported: z.literal(true),
    token: operationStructureHashSchema,
    target: operationStructureTargetSchema,
    currentTarget: operationStructureTargetSchema.nullable(),
    values: z.unknown(),
    currentValues: z.unknown(),
    source: operationStructureOriginalSourceSchema,
    currentSource: operationStructureSourceSchema.nullable(),
    currentChoices: operationStructureChoicesSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: operationStructureReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export type OperationStructureView = Omit<
  z.infer<typeof viewSchema>,
  | 'values'
  | 'currentValues'
  | 'receiptRequested'
  | 'currentSource'
  | 'currentChoices'
> & {
  values: OperationStructureForm | null;
  currentValues: OperationStructureForm | null;
  currentSource: OperationStructureSource | null;
  currentChoices: OperationStructureChoices;
};
export const operationStructureUnavailable =
  'The exact saved structure change and its current read access could not be confirmed. Its original inputs remain retained.';
export function decodeOperationStructureView(
  reply: unknown,
  identity: OperationStructureIdentity,
): OperationStructureView {
  operationStructureIdentitySchema.parse(identity);
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success) throw Error(operationStructureUnavailable);
  const view = parsed.data;
  const raw =
    view.values === null
      ? null
      : operationStructureOriginalSchema.safeParse({
          operation: view.operation,
          projectId: view.projectId,
          target: view.target,
          values: view.values,
        });
  const seed = view.currentSource
    ? newOperationStructureForm(
        view.operation,
        view.projectId,
        view.planId,
        view.currentSource,
      )
    : null;
  if (
    operationStructureKey(view) !== operationStructureKey(identity) ||
    !operationStructureTargetBelongs(identity, view.target) ||
    !operationStructureOriginalSourceBelongs(
      view.source,
      view.target,
      view.projectId,
      view.operation,
    ) ||
    (raw !== null && !raw.success) ||
    !sameOperationStructureForm(
      view.currentValues as OperationStructureForm | null,
      seed,
    ) ||
    Boolean(view.currentTarget) !== Boolean(view.currentSource) ||
    (view.currentSource &&
      (!view.currentTarget ||
        !operationStructureTargetBelongs(identity, view.currentTarget) ||
        !sameOperationStructureTarget(
          view.currentSource.target,
          view.currentTarget,
        ) ||
        !operationStructureOriginalSourceBelongs(
          operationStructureOriginalSource(view.currentSource),
          view.currentTarget,
          view.projectId,
          view.operation,
        ) ||
        (view.source.record &&
          view.currentSource.record &&
          view.source.record.organization_id !==
            view.currentSource.record.organization_id))) ||
    (!view.currentSource &&
      (view.values === null ||
        Object.values(view.currentChoices).some((items) => items !== null))) ||
    ((view.canSave ||
      view.canSubmit ||
      view.canStartCurrent ||
      view.canStartFresh) &&
      !view.currentSource?.actions.includes(view.operation)) ||
    (view.mode === 'creation' && view.canStartCurrent)
  )
    throw Error(operationStructureUnavailable);
  const values = raw?.success ? raw.data.values : null;
  const sameCurrent =
    !!view.currentSource &&
    sameOperationStructureTarget(view.target, view.currentSource.target) &&
    sameOperationStructureOriginalSource(
      view.source,
      operationStructureOriginalSource(view.currentSource),
    );
  if (view.status === 'draft') {
    if (
      view.submissionId !== null ||
      view.receipt !== null ||
      view.canStartCurrent ||
      ((view.conflict || !sameCurrent) && (view.canSave || view.canSubmit)) ||
      (view.canSubmit &&
        (!view.canSave ||
          !values ||
          !view.currentSource ||
          !operationStructureCommand(
            view.operation,
            view.projectId,
            view.target,
            values,
            view.currentSource,
            view.currentChoices,
          ))) ||
      (view.canStartFresh &&
        (!values || !view.currentSource || (!view.conflict && sameCurrent)))
    )
      throw Error(operationStructureUnavailable);
  } else {
    const original =
      values &&
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        values,
      );
    if (
      !values ||
      !view.submissionId ||
      !original ||
      view.canSave ||
      view.canSubmit ||
      view.canStartFresh ||
      (view.status === 'done'
        ? !operationStructureReceiptMatches(
            view.receipt,
            original,
            view.submissionId,
            view.source,
          )
        : view.receipt !== null || view.canStartCurrent) ||
      (view.canStartCurrent && (!view.currentSource || sameCurrent))
    )
      throw Error(operationStructureUnavailable);
  }
  const { receiptRequested, ...core } = view;
  void receiptRequested;
  return { ...core, values, currentValues: seed };
}
export function sameOperationStructureCurrent(
  view: OperationStructureView,
  selection: OperationStructureSelection,
) {
  return (
    operationStructureKey(view) === operationStructureKey(selection) &&
    sameOperationStructureSource(view.currentSource, selection.source) &&
    sameOperationStructureChoices(view.currentChoices, selection.choices)
  );
}
export function canEditOperationStructure(
  view: OperationStructureView | null,
  selection: OperationStructureSelection | null,
) {
  return (
    !!view &&
    !!selection?.submit &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    sameOperationStructureCurrent(view, selection) &&
    sameOperationStructureTarget(view.target, selection.source.target) &&
    sameOperationStructureOriginalSource(
      view.source,
      operationStructureOriginalSource(selection.source),
    )
  );
}
export function canSubmitOperationStructure(
  view: OperationStructureView | null,
  selection: OperationStructureSelection | null,
  values: OperationStructureForm,
) {
  return (
    canEditOperationStructure(view, selection) &&
    !!view?.canSubmit &&
    !!selection &&
    sameOperationStructureForm(view.values, values) &&
    !!operationStructureCommand(
      view.operation,
      view.projectId,
      view.target,
      values,
      selection.source,
      selection.choices,
    )
  );
}
const historyItemSchema = z
  .object({
    id: operationStructureHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationStructureTargetSchema,
    source: operationStructureOriginalSourceSchema,
    values: z.unknown(),
    submissionId: z.uuid().nullable(),
    receipt: operationStructureReceiptSchema.nullable(),
  })
  .strict();
const historySchema = operationStructureIdentitySchema
  .safeExtend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationStructureCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationStructureHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationStructureForm;
  })[];
  nextCursor: string | null;
};
export function decodeOperationStructureHistory(
  reply: unknown,
  identity: OperationStructureIdentity,
): OperationStructureHistory {
  operationStructureIdentitySchema.parse(identity);
  const parsed = historySchema.safeParse(reply);
  if (
    !parsed.success ||
    operationStructureKey(parsed.data) !== operationStructureKey(identity)
  )
    throw Error(operationStructureUnavailable);
  const items = parsed.data.history.items.map((item) => {
    const raw = operationStructureOriginalSchema.safeParse({
      operation: identity.operation,
      projectId: identity.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !raw.success ||
      !operationStructureTargetBelongs(identity, item.target) ||
      !operationStructureOriginalSourceBelongs(
        item.source,
        item.target,
        identity.projectId,
        identity.operation,
      ) ||
      (item.status === 'done'
        ? !item.submissionId ||
          !operationStructureReceiptMatches(
            item.receipt,
            raw.data,
            item.submissionId,
            item.source,
          )
        : item.receipt !== null ||
          (item.status === 'draft' && item.submissionId !== null)) ||
      (item.submissionId !== null &&
        !operationStructureCommand(
          identity.operation,
          identity.projectId,
          item.target,
          raw.data.values,
        ))
    )
      throw Error(operationStructureUnavailable);
    return { ...item, values: raw.data.values };
  });
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw Error(operationStructureUnavailable);
  return { items, nextCursor: parsed.data.history.nextCursor };
}
export const operationStructureSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            operationStructureIdentitySchema
              .safeExtend({ title: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        nextCursor: operationStructureCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (reply) =>
      new Set(reply.saved.items.map(operationStructureKey)).size ===
      reply.saved.items.length,
  );
export type OperationStructureSaved = z.infer<
  typeof operationStructureSavedSchema
>['saved'];
