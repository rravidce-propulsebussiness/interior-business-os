import type { OperationPlanRawForm } from './operation-plan-model';
import { z } from 'zod';
import {
  newOperationPlanForm,
  operationPlanOriginalSchema,
  operationPlanReceiptMatches,
  operationPlanReceiptSchema,
  operationPlanSourceSchema,
  operationPlanTargetSchema,
} from './operation-plan-schema';
import {
  operationPlanActionSchema,
  operationPlanManagersSchema,
  operationPlanCommand,
  operationPlanReceiptSourceMatches,
  sameOperationPlanManagers,
  sameOperationPlanForm,
  sameOperationPlanSource,
  sameOperationPlanTarget,
  type OperationPlanSelection,
} from './operation-plan-model';
import type { OperationPlanTarget } from './operation-plan-types';

export const operationPlanHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const operationPlanCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const operationPlanIdentitySchema = z
  .object({
    operation: operationPlanActionSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
  })
  .strict();
export type OperationPlanIdentity = z.infer<typeof operationPlanIdentitySchema>;
export function operationPlanKey(identity: OperationPlanIdentity): string {
  return [identity.operation, identity.projectId, identity.recordId].join(':');
}
export function operationPlanTargetBelongs(
  identity: OperationPlanIdentity,
  target: OperationPlanTarget,
): boolean {
  if (
    !operationPlanIdentitySchema.safeParse({
      operation: identity.operation,
      projectId: identity.projectId,
      recordId: identity.recordId,
    }).success ||
    !operationPlanTargetSchema.safeParse(target).success
  )
    return false;
  return identity.operation === 'plan_create'
    ? target.planId === null &&
        target.revisionId === null &&
        target.planVersion === 0 &&
        target.revisionVersion === 0 &&
        target.contractId === identity.recordId
    : identity.operation === 'plan_revise' ||
        identity.operation === 'plan_status'
      ? target.planId === identity.recordId &&
        target.revisionId === null &&
        target.revisionVersion === 0
      : target.revisionId === identity.recordId && target.planId !== null;
}
const valuesSchema = z.unknown();
const viewSchema = operationPlanIdentitySchema
  .extend({
    supported: z.literal(true),
    token: operationPlanHashSchema,
    target: operationPlanTargetSchema,
    currentTarget: operationPlanTargetSchema.nullable(),
    values: valuesSchema,
    currentValues: valuesSchema,
    source: operationPlanSourceSchema,
    currentSource: operationPlanSourceSchema.nullable(),
    managers: operationPlanManagersSchema,
    currentManagers: operationPlanManagersSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: operationPlanReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
export type OperationPlanView = Omit<
  z.infer<typeof viewSchema>,
  'values' | 'currentValues' | 'receiptRequested'
> & {
  values: OperationPlanRawForm | null;
  currentValues: OperationPlanRawForm;
};
export const operationPlanUnavailable =
  'The exact saved execution plan and its complete reviewed source could not be confirmed. Its original inputs remain retained.';
export function decodeOperationPlanView(
  reply: unknown,
  identity: OperationPlanIdentity,
): OperationPlanView {
  operationPlanIdentitySchema.parse(identity);
  const p = viewSchema.safeParse(reply);
  if (!p.success) throw Error(operationPlanUnavailable);
  const v = p.data;
  const raw =
    v.values === null
      ? null
      : operationPlanOriginalSchema.safeParse({
          operation: v.operation,
          projectId: v.projectId,
          target: v.target,
          values: v.values,
        });
  const seed = newOperationPlanForm(v.operation, v.currentSource ?? undefined);
  if (
    operationPlanKey(v) !== operationPlanKey(identity) ||
    !operationPlanTargetBelongs(identity, v.target) ||
    (v.source.plan !== null &&
      v.source.plan.project_id !== identity.projectId) ||
    (v.currentSource?.plan !== null &&
      v.currentSource?.plan !== undefined &&
      v.currentSource.plan.project_id !== identity.projectId) ||
    !sameOperationPlanTarget(v.target, v.source.target) ||
    (v.operation !== 'plan_create' &&
      (v.managers.length > 0 || v.currentManagers.length > 0)) ||
    (raw !== null && !raw.success) ||
    !sameOperationPlanForm(v.currentValues as OperationPlanRawForm, seed) ||
    Boolean(v.currentTarget) !== Boolean(v.currentSource) ||
    (v.currentSource &&
      (!v.currentTarget ||
        !operationPlanTargetBelongs(identity, v.currentTarget) ||
        !sameOperationPlanTarget(v.currentSource.target, v.currentTarget))) ||
    (!v.currentSource && (v.values === null || v.currentManagers.length)) ||
    ((v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh) &&
      !v.currentSource?.actions.includes(v.operation)) ||
    (v.operation === 'plan_create' && v.canStartCurrent)
  )
    throw Error(operationPlanUnavailable);
  const values = raw?.success ? raw.data.values : null;
  const sameCurrent =
    sameOperationPlanSource(v.source, v.currentSource) &&
    sameOperationPlanManagers(v.managers, v.currentManagers);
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
          !operationPlanCommand(
            v.operation,
            v.projectId,
            v.target,
            values,
            v.currentSource,
            v.currentManagers,
          ))) ||
      (v.canStartFresh && (!values || !v.currentSource || sameCurrent))
    )
      throw Error(operationPlanUnavailable);
  } else {
    const original =
      values &&
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.managers,
      );
    if (
      !values ||
      !v.submissionId ||
      !original ||
      v.canSave ||
      v.canSubmit ||
      v.canStartFresh ||
      (v.status === 'done'
        ? !operationPlanReceiptMatches(v.receipt, original, v.submissionId) ||
          !v.receipt ||
          !operationPlanReceiptSourceMatches(v.receipt, v.source)
        : v.receipt !== null || v.canStartCurrent) ||
      (v.canStartCurrent && (!v.currentSource || sameCurrent))
    )
      throw Error(operationPlanUnavailable);
  }
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return { ...core, values, currentValues: seed };
}
export function sameOperationPlanCurrent(
  view: OperationPlanView,
  selection: OperationPlanSelection,
): boolean {
  return (
    view.operation === selection.operation &&
    view.projectId === selection.projectId &&
    view.recordId === selection.recordId &&
    sameOperationPlanSource(view.currentSource, selection.source) &&
    sameOperationPlanManagers(view.currentManagers, selection.managers)
  );
}
export function canEditOperationPlan(
  view: OperationPlanView | null,
  selection: OperationPlanSelection | null,
): boolean {
  return (
    !!view &&
    !!selection?.submit &&
    view.status === 'draft' &&
    view.canSave &&
    !view.conflict &&
    sameOperationPlanCurrent(view, selection) &&
    sameOperationPlanSource(view.source, selection.source) &&
    sameOperationPlanManagers(view.managers, selection.managers)
  );
}
export function canSubmitOperationPlan(
  view: OperationPlanView | null,
  selection: OperationPlanSelection | null,
  form: OperationPlanRawForm,
): boolean {
  return (
    canEditOperationPlan(view, selection) &&
    !!view?.canSubmit &&
    !!selection &&
    sameOperationPlanForm(view.values, form) &&
    !!operationPlanCommand(
      view.operation,
      view.projectId,
      view.target,
      form,
      selection.source,
      selection.managers,
    )
  );
}
const historyItemSchema = z
  .object({
    id: operationPlanHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: operationPlanTargetSchema,
    source: operationPlanSourceSchema,
    managers: operationPlanManagersSchema,
    values: valuesSchema,
    submissionId: z.uuid().nullable(),
    receipt: operationPlanReceiptSchema.nullable(),
  })
  .strict();
const historySchema = operationPlanIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: operationPlanCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationPlanHistory = {
  items: (Omit<z.infer<typeof historyItemSchema>, 'values'> & {
    values: OperationPlanRawForm;
  })[];
  nextCursor: string | null;
};
export function decodeOperationPlanHistory(
  reply: unknown,
  identity: OperationPlanIdentity,
): OperationPlanHistory {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    operationPlanKey(p.data) !== operationPlanKey(identity) ||
    new Set(p.data.history.items.map((i) => i.id)).size !==
      p.data.history.items.length
  )
    throw Error(operationPlanUnavailable);
  const items = p.data.history.items.map((item) => {
    const raw = operationPlanOriginalSchema.parse({
      operation: identity.operation,
      projectId: identity.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !operationPlanTargetBelongs(identity, item.target) ||
      (item.source.plan !== null &&
        item.source.plan.project_id !== identity.projectId) ||
      !sameOperationPlanTarget(item.source.target, item.target) ||
      (identity.operation !== 'plan_create' && item.managers.length > 0)
    )
      throw Error(operationPlanUnavailable);
    if (item.status === 'draft') {
      if (item.submissionId !== null || item.receipt !== null)
        throw Error(operationPlanUnavailable);
    } else {
      const command = operationPlanCommand(
        identity.operation,
        identity.projectId,
        item.target,
        raw.values,
        item.source,
        item.managers,
      );
      if (
        !item.submissionId ||
        !command ||
        (item.status === 'done'
          ? !operationPlanReceiptMatches(
              item.receipt,
              command,
              item.submissionId,
            ) ||
            !item.receipt ||
            !operationPlanReceiptSourceMatches(item.receipt, item.source)
          : item.receipt !== null)
      )
        throw Error(operationPlanUnavailable);
    }
    return { ...item, values: raw.values };
  });
  return { items, nextCursor: p.data.history.nextCursor };
}
export const operationPlanSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            operationPlanIdentitySchema
              .extend({ title: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        nextCursor: operationPlanCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationPlanSaved = z.infer<
  typeof operationPlanSavedSchema
>['saved'];
