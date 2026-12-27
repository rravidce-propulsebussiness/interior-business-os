import type { OperationHandoverRawForm } from './operation-handover-model';
import { z } from 'zod';
import {
  newOperationHandoverForm,
  operationHandoverOriginalSchema,
  operationHandoverReceiptMatches,
  operationHandoverReceiptSchema,
  operationHandoverSourceSchema,
  operationHandoverTargetSchema,
} from './operation-handover-schema';
import {
  operationHandoverActionSchema,
  operationHandoverTemplatesSchema,
  operationHandoverCommand,
  sameOperationHandoverTemplates,
  sameOperationHandoverForm,
  sameOperationHandoverSource,
  sameOperationHandoverTarget,
  type OperationHandoverSelection,
} from './operation-handover-model';
import type { OperationHandoverTarget } from './operation-handover-types';

export const operationHandoverHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const operationHandoverCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationHandoverIdentitySchema = z
  .object({
    operation: operationHandoverActionSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
  })
  .strict();
export type OperationHandoverIdentity = z.infer<
  typeof operationHandoverIdentitySchema
>;
export function operationHandoverKey(
  identity: OperationHandoverIdentity,
): string {
  return [identity.operation, identity.projectId, identity.recordId].join(':');
}
export function operationHandoverTargetBelongs(
  identity: OperationHandoverIdentity,
  target: OperationHandoverTarget,
): boolean {
  return identity.operation === 'handover_create'
    ? target.handoverId === null &&
        target.version === 0 &&
        target.planId === identity.recordId
    : target.handoverId === identity.recordId;
}
const valuesSchema = z.unknown();
const viewSchema = operationHandoverIdentitySchema
  .extend({
    supported: z.literal(true),
    token: operationHandoverHashSchema,
    target: operationHandoverTargetSchema,
    currentTarget: operationHandoverTargetSchema.nullable(),
    values: valuesSchema,
    currentValues: valuesSchema,
    source: operationHandoverSourceSchema,
    currentSource: operationHandoverSourceSchema.nullable(),
    templates: operationHandoverTemplatesSchema,
    currentTemplates: operationHandoverTemplatesSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: operationHandoverReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export type OperationHandoverView = Omit<
  z.infer<typeof viewSchema>,
  'values' | 'currentValues' | 'receiptRequested'
> & {
  values: OperationHandoverRawForm | null;
  currentValues: OperationHandoverRawForm;
};
export const operationHandoverUnavailable =
  'The exact saved handover and its complete reviewed source could not be confirmed. Its original inputs remain retained.';
export function decodeOperationHandoverView(
  reply: unknown,
  identity: OperationHandoverIdentity,
): OperationHandoverView {
  operationHandoverIdentitySchema.parse(identity);
  const p = viewSchema.safeParse(reply);
  if (!p.success) throw Error(operationHandoverUnavailable);
  const v = p.data;
  const raw =
    v.values === null
      ? null
      : operationHandoverOriginalSchema.safeParse({
          operation: v.operation,
          projectId: v.projectId,
          target: v.target,
          values: v.values,
        });
  const seed = newOperationHandoverForm(
    v.operation,
    v.currentSource ?? undefined,
  );
  if (
    operationHandoverKey(v) !== operationHandoverKey(identity) ||
    !operationHandoverTargetBelongs(identity, v.target) ||
    !sameOperationHandoverTarget(v.target, v.source.target) ||
    (v.operation !== 'handover_create' &&
      (v.templates.length > 0 || v.currentTemplates.length > 0)) ||
    (raw !== null && !raw.success) ||
    !sameOperationHandoverForm(
      v.currentValues as OperationHandoverRawForm,
      seed,
    ) ||
    Boolean(v.currentTarget) !== Boolean(v.currentSource) ||
    (v.currentSource &&
      (!v.currentTarget ||
        !operationHandoverTargetBelongs(identity, v.currentTarget) ||
        !sameOperationHandoverTarget(
          v.currentSource.target,
          v.currentTarget,
        ))) ||
    (!v.currentSource && (v.values === null || v.currentTemplates.length)) ||
    ((v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh) &&
      !v.currentSource?.actions.includes(v.operation)) ||
    (v.operation === 'handover_create' && v.canStartCurrent)
  )
    throw Error(operationHandoverUnavailable);
  const values = raw?.success ? raw.data.values : null;
  const sameCurrent =
    sameOperationHandoverSource(v.source, v.currentSource) &&
    sameOperationHandoverTemplates(v.templates, v.currentTemplates);
  if (v.status === 'draft') {
    if (
      v.submissionId !== null ||
      v.receipt !== null ||
      v.canStartCurrent ||
      ((v.conflict || !sameCurrent) && (v.canSave || v.canSubmit)) ||
      (v.canSubmit &&
        (!v.canSave ||
          !values ||
          !v.currentSource ||
          !operationHandoverCommand(
            v.operation,
            v.projectId,
            v.target,
            values,
            v.currentSource,
            v.currentTemplates,
          ))) ||
      (v.canStartFresh && (!values || !v.currentSource || sameCurrent))
    )
      throw Error(operationHandoverUnavailable);
  } else {
    const original =
      values &&
      operationHandoverCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.templates,
      );
    if (
      !values ||
      !v.submissionId ||
      !original ||
      v.canSave ||
      v.canSubmit ||
      v.canStartFresh ||
      (v.status === 'done'
        ? !operationHandoverReceiptMatches(
            v.receipt,
            original,
            v.submissionId,
          ) ||
          (v.operation !== 'handover_approve' &&
            v.receipt?.result.planStatus !== v.source.planStatus)
        : v.receipt !== null || v.canStartCurrent) ||
      (v.canStartCurrent && (!v.currentSource || sameCurrent))
    )
      throw Error(operationHandoverUnavailable);
  }
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return { ...core, values, currentValues: seed };
}
export function sameOperationHandoverCurrent(
  view: OperationHandoverView,
  selection: OperationHandoverSelection,
): boolean {
  return (
    view.operation === selection.operation &&
    view.projectId === selection.projectId &&
    view.recordId === selection.recordId &&
    sameOperationHandoverSource(view.currentSource, selection.source) &&
    sameOperationHandoverTemplates(view.currentTemplates, selection.templates)
  );
}
export function canEditOperationHandover(
  view: OperationHandoverView | null,
  selection: OperationHandoverSelection | null,
): boolean {
  return (
    !!view &&
    !!selection?.submit &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    sameOperationHandoverCurrent(view, selection) &&
    sameOperationHandoverSource(view.source, selection.source) &&
    sameOperationHandoverTemplates(view.templates, selection.templates)
  );
}
export function canSubmitOperationHandover(
  view: OperationHandoverView | null,
  selection: OperationHandoverSelection | null,
  form: OperationHandoverRawForm,
): boolean {
  return (
    canEditOperationHandover(view, selection) &&
    !!view?.canSubmit &&
    !!selection &&
    sameOperationHandoverForm(view.values, form) &&
    !!operationHandoverCommand(
      view.operation,
      view.projectId,
      view.target,
      form,
      selection.source,
      selection.templates,
    )
  );
}
const historyItemSchema = z
  .object({
    id: operationHandoverHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationHandoverTargetSchema,
    source: operationHandoverSourceSchema,
    templates: operationHandoverTemplatesSchema,
    values: valuesSchema,
    submissionId: z.uuid().nullable(),
    receipt: operationHandoverReceiptSchema.nullable(),
  })
  .strict();
const historySchema = operationHandoverIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationHandoverCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationHandoverHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationHandoverRawForm;
  })[];
  nextCursor: string | null;
};
export function decodeOperationHandoverHistory(
  reply: unknown,
  identity: OperationHandoverIdentity,
): OperationHandoverHistory {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    operationHandoverKey(p.data) !== operationHandoverKey(identity) ||
    new Set(p.data.history.items.map((i) => i.id)).size !==
      p.data.history.items.length
  )
    throw Error(operationHandoverUnavailable);
  const items = p.data.history.items.map((item) => {
    const raw = operationHandoverOriginalSchema.parse({
      operation: identity.operation,
      projectId: identity.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !operationHandoverTargetBelongs(identity, item.target) ||
      !sameOperationHandoverTarget(item.source.target, item.target) ||
      (identity.operation !== 'handover_create' && item.templates.length > 0)
    )
      throw Error(operationHandoverUnavailable);
    if (item.status === 'draft') {
      if (item.submissionId !== null || item.receipt !== null)
        throw Error(operationHandoverUnavailable);
    } else {
      const command = operationHandoverCommand(
        identity.operation,
        identity.projectId,
        item.target,
        raw.values,
        item.source,
        item.templates,
      );
      if (
        !item.submissionId ||
        !command ||
        (item.status === 'done'
          ? !operationHandoverReceiptMatches(
              item.receipt,
              command,
              item.submissionId,
            ) ||
            (identity.operation !== 'handover_approve' &&
              item.receipt?.result.planStatus !== item.source.planStatus)
          : item.receipt !== null)
      )
        throw Error(operationHandoverUnavailable);
    }
    return { ...item, values: raw.values };
  });
  return { items, nextCursor: p.data.history.nextCursor };
}
export const operationHandoverSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            operationHandoverIdentitySchema
              .extend({ title: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        nextCursor: operationHandoverCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationHandoverSaved = z.infer<
  typeof operationHandoverSavedSchema
>['saved'];
