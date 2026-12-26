import { z } from 'zod';
import {
  newOperationWorkOrderForm,
  operationWorkOrderOriginalSchema,
  operationWorkOrderReceiptMatches,
  operationWorkOrderReceiptSchema,
  operationWorkOrderSourceSchema,
  operationWorkOrderTargetSchema,
} from './operation-work-order-schema';
import {
  operationWorkOrderActionSchema,
  operationWorkOrderChoicesSchema,
  operationWorkOrderCommand,
  sameOperationWorkOrderChoices,
  sameOperationWorkOrderForm,
  sameOperationWorkOrderSource,
  sameOperationWorkOrderTarget,
  type OperationWorkOrderSelection,
} from './operation-work-order-model';
import type {
  OperationWorkOrderForm,
  OperationWorkOrderTarget,
} from './operation-work-order-types';

export const operationWorkOrderHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const operationWorkOrderCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationWorkOrderIdentitySchema = z
  .object({
    operation: operationWorkOrderActionSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
  })
  .strict();
export type OperationWorkOrderIdentity = z.infer<
  typeof operationWorkOrderIdentitySchema
>;
export function operationWorkOrderKey(
  identity: OperationWorkOrderIdentity,
): string {
  return [identity.operation, identity.projectId, identity.recordId].join(':');
}
export function operationWorkOrderTargetBelongs(
  identity: OperationWorkOrderIdentity,
  target: OperationWorkOrderTarget,
): boolean {
  return identity.operation === 'work_order_create'
    ? target.targetId === null && target.version === 0
    : target.targetId === identity.recordId;
}
const valuesSchema = z.unknown();
const viewSchema = operationWorkOrderIdentitySchema
  .extend({
    supported: z.literal(true),
    token: operationWorkOrderHashSchema,
    target: operationWorkOrderTargetSchema,
    currentTarget: operationWorkOrderTargetSchema.nullable(),
    values: valuesSchema,
    currentValues: valuesSchema,
    source: operationWorkOrderSourceSchema,
    currentSource: operationWorkOrderSourceSchema.nullable(),
    choices: operationWorkOrderChoicesSchema,
    currentChoices: operationWorkOrderChoicesSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: operationWorkOrderReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export type OperationWorkOrderView = Omit<
  z.infer<typeof viewSchema>,
  'values' | 'currentValues' | 'receiptRequested'
> & {
  values: OperationWorkOrderForm | null;
  currentValues: OperationWorkOrderForm;
};
export const operationWorkOrderUnavailable =
  'The exact saved work order and its complete reviewed source could not be confirmed. Its original inputs remain retained.';
export function operationWorkOrderChoicesBelong(
  _projectId: string,
  choices: z.infer<typeof operationWorkOrderChoicesSchema>,
): boolean {
  return operationWorkOrderChoicesSchema.safeParse(choices).success;
}
export function decodeOperationWorkOrderView(
  reply: unknown,
  identity: OperationWorkOrderIdentity,
): OperationWorkOrderView {
  operationWorkOrderIdentitySchema.parse(identity);
  const p = viewSchema.safeParse(reply);
  if (!p.success) throw Error(operationWorkOrderUnavailable);
  const v = p.data;
  const raw =
    v.values === null
      ? null
      : operationWorkOrderOriginalSchema.safeParse({
          operation: v.operation,
          projectId: v.projectId,
          target: v.target,
          values: v.values,
        });
  const seed = newOperationWorkOrderForm(
    v.operation,
    v.currentSource ?? undefined,
  );
  if (
    operationWorkOrderKey(v) !== operationWorkOrderKey(identity) ||
    !operationWorkOrderTargetBelongs(identity, v.target) ||
    !sameOperationWorkOrderTarget(v.target, v.source.target) ||
    !operationWorkOrderChoicesBelong(v.projectId, v.choices) ||
    !operationWorkOrderChoicesBelong(v.projectId, v.currentChoices) ||
    (raw !== null && !raw.success) ||
    !sameOperationWorkOrderForm(
      v.currentValues as OperationWorkOrderForm,
      seed,
    ) ||
    Boolean(v.currentTarget) !== Boolean(v.currentSource) ||
    (v.currentSource &&
      (!v.currentTarget ||
        !operationWorkOrderTargetBelongs(identity, v.currentTarget) ||
        !sameOperationWorkOrderTarget(
          v.currentSource.target,
          v.currentTarget,
        ))) ||
    (!v.currentSource &&
      (v.values === null ||
        v.currentChoices.plans.length ||
        v.currentChoices.vendors.length ||
        v.currentChoices.areas.length)) ||
    ((v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh) &&
      !v.currentSource?.actions.includes(v.operation)) ||
    (v.operation === 'work_order_create' && v.canStartCurrent)
  )
    throw Error(operationWorkOrderUnavailable);
  const values = raw?.success ? raw.data.values : null;
  const sameCurrent =
    sameOperationWorkOrderSource(v.source, v.currentSource) &&
    sameOperationWorkOrderChoices(v.choices, v.currentChoices);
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
          !operationWorkOrderCommand(
            v.operation,
            v.projectId,
            v.target,
            values,
            v.currentSource,
            v.currentChoices,
          ))) ||
      (v.canStartFresh && (!values || !v.currentSource || sameCurrent))
    )
      throw Error(operationWorkOrderUnavailable);
  } else {
    const original =
      values &&
      operationWorkOrderCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.choices,
      );
    if (
      !values ||
      !v.submissionId ||
      !original ||
      v.canSave ||
      v.canSubmit ||
      v.canStartFresh ||
      (v.status === 'done'
        ? !operationWorkOrderReceiptMatches(
            v.receipt,
            original,
            v.submissionId,
            v.source,
          )
        : v.receipt !== null || v.canStartCurrent) ||
      (v.canStartCurrent && (!v.currentSource || sameCurrent))
    )
      throw Error(operationWorkOrderUnavailable);
  }
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return { ...core, values, currentValues: seed };
}
export function sameOperationWorkOrderCurrent(
  view: OperationWorkOrderView,
  selection: OperationWorkOrderSelection,
): boolean {
  return (
    view.operation === selection.operation &&
    view.projectId === selection.projectId &&
    (view.operation === 'work_order_create'
      ? selection.targetId === null
      : view.recordId === selection.targetId) &&
    sameOperationWorkOrderSource(view.currentSource, selection.source) &&
    sameOperationWorkOrderChoices(view.currentChoices, selection.choices)
  );
}
export function canEditOperationWorkOrder(
  view: OperationWorkOrderView | null,
  selection: OperationWorkOrderSelection | null,
): boolean {
  return (
    !!view &&
    !!selection?.submit &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    sameOperationWorkOrderCurrent(view, selection) &&
    sameOperationWorkOrderSource(view.source, selection.source) &&
    sameOperationWorkOrderChoices(view.choices, selection.choices)
  );
}
export function canSubmitOperationWorkOrder(
  view: OperationWorkOrderView | null,
  selection: OperationWorkOrderSelection | null,
  form: OperationWorkOrderForm,
): boolean {
  return (
    canEditOperationWorkOrder(view, selection) &&
    !!view?.canSubmit &&
    !!selection &&
    sameOperationWorkOrderForm(view.values, form) &&
    !!operationWorkOrderCommand(
      view.operation,
      view.projectId,
      view.target,
      form,
      selection.source,
      selection.choices,
    )
  );
}
const historyItemSchema = z
  .object({
    id: operationWorkOrderHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationWorkOrderTargetSchema,
    values: valuesSchema,
    submissionId: z.uuid().nullable(),
    receipt: operationWorkOrderReceiptSchema.nullable(),
  })
  .strict();
const historySchema = operationWorkOrderIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationWorkOrderCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationWorkOrderHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationWorkOrderForm;
  })[];
  nextCursor: string | null;
};
export function decodeOperationWorkOrderHistory(
  reply: unknown,
  identity: OperationWorkOrderIdentity,
): OperationWorkOrderHistory {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    operationWorkOrderKey(p.data) !== operationWorkOrderKey(identity) ||
    new Set(p.data.history.items.map((i) => i.id)).size !==
      p.data.history.items.length
  )
    throw Error(operationWorkOrderUnavailable);
  const items = p.data.history.items.map((item) => {
    const raw = operationWorkOrderOriginalSchema.parse({
      operation: identity.operation,
      projectId: identity.projectId,
      target: item.target,
      values: item.values,
    });
    if (!operationWorkOrderTargetBelongs(identity, item.target))
      throw Error(operationWorkOrderUnavailable);
    if (item.status === 'draft') {
      if (item.submissionId !== null || item.receipt !== null)
        throw Error(operationWorkOrderUnavailable);
    } else {
      const command = operationWorkOrderCommand(
        identity.operation,
        identity.projectId,
        item.target,
        raw.values,
      );
      if (
        !item.submissionId ||
        !command ||
        (item.status === 'done'
          ? !operationWorkOrderReceiptMatches(
              item.receipt,
              command,
              item.submissionId,
            )
          : item.receipt !== null)
      )
        throw Error(operationWorkOrderUnavailable);
    }
    return { ...item, values: raw.values };
  });
  return { items, nextCursor: p.data.history.nextCursor };
}
export const operationWorkOrderSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            operationWorkOrderIdentitySchema
              .extend({ title: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        nextCursor: operationWorkOrderCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationWorkOrderSaved = z.infer<
  typeof operationWorkOrderSavedSchema
>['saved'];
