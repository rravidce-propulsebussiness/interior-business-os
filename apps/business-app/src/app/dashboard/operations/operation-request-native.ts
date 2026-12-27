import { z } from 'zod';
import {
  newOperationRequestForm,
  operationRequestOriginalSchema,
  operationRequestReceiptMatches,
  operationRequestReceiptSchema,
  operationRequestSourceSchema,
  operationRequestTargetSchema,
} from './operation-request-schema';
import {
  operationRequestActionSchema,
  operationRequestChoicesSchema,
  operationRequestCommand,
  sameOperationRequestChoices,
  sameOperationRequestForm,
  sameOperationRequestSource,
  sameOperationRequestTarget,
  type OperationRequestSelection,
} from './operation-request-model';
import type {
  OperationRequestForm,
  OperationRequestTarget,
} from './operation-request-types';

export const operationRequestHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const operationRequestCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationRequestIdentitySchema = z
  .object({
    operation: operationRequestActionSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
  })
  .strict();
export type OperationRequestIdentity = z.infer<
  typeof operationRequestIdentitySchema
>;
export function operationRequestKey(
  identity: OperationRequestIdentity,
): string {
  return [identity.operation, identity.projectId, identity.recordId].join(':');
}
export function operationRequestTargetBelongs(
  identity: OperationRequestIdentity,
  target: OperationRequestTarget,
): boolean {
  return identity.operation === 'request_create'
    ? target.requestId === null && target.version === 0
    : target.requestId === identity.recordId;
}
const valuesSchema = z.unknown();
const viewSchema = operationRequestIdentitySchema
  .extend({
    supported: z.literal(true),
    token: operationRequestHashSchema,
    target: operationRequestTargetSchema,
    currentTarget: operationRequestTargetSchema.nullable(),
    values: valuesSchema,
    currentValues: valuesSchema,
    source: operationRequestSourceSchema,
    currentSource: operationRequestSourceSchema.nullable(),
    choices: operationRequestChoicesSchema,
    currentChoices: operationRequestChoicesSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: operationRequestReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export type OperationRequestView = Omit<
  z.infer<typeof viewSchema>,
  'values' | 'currentValues' | 'receiptRequested'
> & {
  values: OperationRequestForm | null;
  currentValues: OperationRequestForm;
};
export const operationRequestUnavailable =
  'The exact saved request and its complete reviewed source could not be confirmed. Its original inputs remain retained.';
export function operationRequestChoicesBelong(
  projectId: string,
  choices: z.infer<typeof operationRequestChoicesSchema>,
): boolean {
  const { stores, sites, materials } = choices;
  return (
    new Set([...stores, ...sites].map((s) => s.id)).size ===
      stores.length + sites.length &&
    new Set(materials.map((m) => m.id)).size === materials.length &&
    new Set(materials.map((m) => m.conversionId)).size === materials.length &&
    stores.every((s) => s.projectId === null && s.kind !== 'project_site') &&
    sites.every((s) => s.projectId === projectId && s.kind === 'project_site')
  );
}
export function decodeOperationRequestView(
  reply: unknown,
  identity: OperationRequestIdentity,
): OperationRequestView {
  operationRequestIdentitySchema.parse(identity);
  const p = viewSchema.safeParse(reply);
  if (!p.success) throw Error(operationRequestUnavailable);
  const v = p.data;
  const raw =
    v.values === null
      ? null
      : operationRequestOriginalSchema.safeParse({
          operation: v.operation,
          projectId: v.projectId,
          target: v.target,
          values: v.values,
        });
  const seed = newOperationRequestForm(
    v.operation,
    v.currentSource ?? undefined,
  );
  if (
    operationRequestKey(v) !== operationRequestKey(identity) ||
    !operationRequestTargetBelongs(identity, v.target) ||
    !sameOperationRequestTarget(v.target, v.source.target) ||
    !operationRequestChoicesBelong(v.projectId, v.choices) ||
    !operationRequestChoicesBelong(v.projectId, v.currentChoices) ||
    (raw !== null && !raw.success) ||
    !sameOperationRequestForm(v.currentValues as OperationRequestForm, seed) ||
    Boolean(v.currentTarget) !== Boolean(v.currentSource) ||
    (v.currentSource &&
      (!v.currentTarget ||
        !operationRequestTargetBelongs(identity, v.currentTarget) ||
        !sameOperationRequestTarget(
          v.currentSource.target,
          v.currentTarget,
        ))) ||
    (!v.currentSource &&
      (v.values === null ||
        v.currentChoices.stores.length ||
        v.currentChoices.sites.length ||
        v.currentChoices.materials.length)) ||
    ((v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh) &&
      !v.currentSource?.actions.includes(v.operation)) ||
    (v.operation === 'request_create' && v.canStartCurrent)
  )
    throw Error(operationRequestUnavailable);
  const values = raw?.success ? raw.data.values : null;
  const sameCurrent =
    sameOperationRequestSource(v.source, v.currentSource) &&
    sameOperationRequestChoices(v.choices, v.currentChoices);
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
          !operationRequestCommand(
            v.operation,
            v.projectId,
            v.target,
            values,
            v.currentSource,
            v.currentChoices,
          ))) ||
      (v.canStartFresh && (!values || !v.currentSource || sameCurrent))
    )
      throw Error(operationRequestUnavailable);
  } else {
    const original =
      values &&
      operationRequestCommand(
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
        ? !operationRequestReceiptMatches(v.receipt, original, v.submissionId)
        : v.receipt !== null || v.canStartCurrent) ||
      (v.canStartCurrent && (!v.currentSource || sameCurrent))
    )
      throw Error(operationRequestUnavailable);
  }
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return { ...core, values, currentValues: seed };
}
export function sameOperationRequestCurrent(
  view: OperationRequestView,
  selection: OperationRequestSelection,
): boolean {
  return (
    view.operation === selection.operation &&
    view.projectId === selection.projectId &&
    (view.operation === 'request_create'
      ? selection.requestId === null
      : view.recordId === selection.requestId) &&
    sameOperationRequestSource(view.currentSource, selection.source) &&
    sameOperationRequestChoices(view.currentChoices, selection.choices)
  );
}
export function canEditOperationRequest(
  view: OperationRequestView | null,
  selection: OperationRequestSelection | null,
): boolean {
  return (
    !!view &&
    !!selection?.submit &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    sameOperationRequestCurrent(view, selection) &&
    sameOperationRequestSource(view.source, selection.source) &&
    sameOperationRequestChoices(view.choices, selection.choices)
  );
}
export function canSubmitOperationRequest(
  view: OperationRequestView | null,
  selection: OperationRequestSelection | null,
  form: OperationRequestForm,
): boolean {
  return (
    canEditOperationRequest(view, selection) &&
    !!view?.canSubmit &&
    !!selection &&
    sameOperationRequestForm(view.values, form) &&
    !!operationRequestCommand(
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
    id: operationRequestHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationRequestTargetSchema,
    values: valuesSchema,
    submissionId: z.uuid().nullable(),
    receipt: operationRequestReceiptSchema.nullable(),
  })
  .strict();
const historySchema = operationRequestIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationRequestCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationRequestHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationRequestForm;
  })[];
  nextCursor: string | null;
};
export function decodeOperationRequestHistory(
  reply: unknown,
  identity: OperationRequestIdentity,
): OperationRequestHistory {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    operationRequestKey(p.data) !== operationRequestKey(identity) ||
    new Set(p.data.history.items.map((i) => i.id)).size !==
      p.data.history.items.length
  )
    throw Error(operationRequestUnavailable);
  const items = p.data.history.items.map((item) => {
    const raw = operationRequestOriginalSchema.parse({
      operation: identity.operation,
      projectId: identity.projectId,
      target: item.target,
      values: item.values,
    });
    if (!operationRequestTargetBelongs(identity, item.target))
      throw Error(operationRequestUnavailable);
    if (item.status === 'draft') {
      if (item.submissionId !== null || item.receipt !== null)
        throw Error(operationRequestUnavailable);
    } else {
      const command = operationRequestCommand(
        identity.operation,
        identity.projectId,
        item.target,
        raw.values,
      );
      if (
        !item.submissionId ||
        !command ||
        (item.status === 'done'
          ? !operationRequestReceiptMatches(
              item.receipt,
              command,
              item.submissionId,
            )
          : item.receipt !== null)
      )
        throw Error(operationRequestUnavailable);
    }
    return { ...item, values: raw.values };
  });
  return { items, nextCursor: p.data.history.nextCursor };
}
export const operationRequestSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            operationRequestIdentitySchema
              .extend({ title: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        nextCursor: operationRequestCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationRequestSaved = z.infer<
  typeof operationRequestSavedSchema
>['saved'];
