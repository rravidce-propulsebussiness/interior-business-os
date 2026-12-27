import { z } from 'zod';
import {
  projectMaterialOrderPermissionTargetSchema,
  projectMaterialOrderPermissionFormSchema,
  projectMaterialOrderPermissionMemberSchema,
  projectMaterialOrderPermissionReceiptSchema,
} from './project-material-order-permission-schema';
import {
  projectMaterialCashTargetSchema,
  projectMaterialCashFormSchema,
  projectMaterialCashPolicySchema,
  projectMaterialCashReceiptSchema,
} from './project-material-cash-schema';
import {
  newProjectProcurementForm,
  parseProjectProcurementTarget,
  parseProjectProcurementForm,
  projectProcurementCommand,
  projectProcurementOriginal,
  projectProcurementReceiptMatches,
  sameProjectProcurementTarget,
  sameProjectProcurementForm,
  projectProcurementKey,
  type ProjectProcurementIdentity,
  type ProjectProcurementView,
} from './project-procurement-model';
export const projectProcurementHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const projectProcurementOperationSchema = z.enum([
  'material_order_permission',
  'material_homeowner_cash',
]);
export const projectProcurementIdentitySchema = z
  .object({
    operation: projectProcurementOperationSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
  })
  .strict()
  .refine(
    (i) =>
      i.operation !== 'material_order_permission' || i.recordId === i.projectId,
  );
export const projectProcurementTargetSchema = z.union([
  projectMaterialOrderPermissionTargetSchema,
  projectMaterialCashTargetSchema,
]);
export const projectProcurementFormSchema = z.union([
  projectMaterialOrderPermissionFormSchema,
  projectMaterialCashFormSchema,
]);
export const projectProcurementReceiptSchema = z.union([
  projectMaterialOrderPermissionReceiptSchema,
  projectMaterialCashReceiptSchema,
]);
export const projectProcurementCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
const viewSchema = z
  .object({
    supported: z.literal(true),
    operation: projectProcurementOperationSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
    token: projectProcurementHashSchema,
    target: projectProcurementTargetSchema,
    currentTarget: projectProcurementTargetSchema.nullable(),
    values: projectProcurementFormSchema.nullable(),
    currentValues: projectProcurementFormSchema,
    members: z.array(projectMaterialOrderPermissionMemberSchema).max(250),
    policy: projectMaterialCashPolicySchema.nullable(),
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: projectProcurementReceiptSchema.nullable(),
    receiptRequested: z.boolean().optional(),
  })
  .strict();
export function projectProcurementTargetBelongs(
  identity: ProjectProcurementIdentity,
  target: unknown,
): boolean {
  try {
    const parsed = parseProjectProcurementTarget(identity.operation, target);
    return identity.operation === 'material_order_permission'
      ? identity.recordId === identity.projectId
      : 'materialId' in parsed && parsed.materialId === identity.recordId;
  } catch {
    return false;
  }
}
const unavailable =
  'The exact saved procurement command could not be confirmed. Its original values remain retained.';
export function decodeProjectProcurementView(
  reply: unknown,
  identity: ProjectProcurementIdentity,
): ProjectProcurementView {
  projectProcurementIdentitySchema.parse(identity);
  const p = viewSchema.safeParse(reply);
  if (!p.success) throw Error(unavailable);
  const v = p.data;
  if (
    projectProcurementKey(v) !== projectProcurementKey(identity) ||
    !projectProcurementTargetBelongs(identity, v.target) ||
    (v.currentTarget &&
      !projectProcurementTargetBelongs(identity, v.currentTarget)) ||
    !sameProjectProcurementForm(
      v.operation,
      v.currentValues,
      newProjectProcurementForm(v.operation),
    ) ||
    new Set(v.members.map((m) => m.userId)).size !== v.members.length ||
    (v.operation === 'material_order_permission'
      ? v.policy !== null
      : v.members.length !== 0) ||
    (!v.currentTarget &&
      (!v.values ||
        v.canSave ||
        v.canSubmit ||
        v.canStartCurrent ||
        v.canStartFresh)) ||
    (v.operation === 'material_homeowner_cash' &&
      !v.policy &&
      (v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh))
  )
    throw Error(unavailable);
  if (v.values) parseProjectProcurementForm(v.operation, v.values);
  if (v.status === 'draft') {
    if (
      v.submissionId !== null ||
      v.receipt !== null ||
      v.canStartCurrent ||
      ((v.conflict ||
        !v.currentTarget ||
        !sameProjectProcurementTarget(
          v.operation,
          v.target,
          v.currentTarget,
        )) &&
        (v.canSave || v.canSubmit)) ||
      (v.canSubmit &&
        (!v.canSave ||
          !v.values ||
          !projectProcurementCommand(identity, v.target, v.values, v)))
    )
      throw Error(unavailable);
  } else if (
    !v.values ||
    !v.submissionId ||
    v.canSave ||
    v.canSubmit ||
    v.canStartFresh ||
    !projectProcurementOriginal(identity, v.target, v.values) ||
    (v.status === 'done'
      ? !projectProcurementReceiptMatches(
          v.receipt,
          identity,
          v.target,
          v.values,
          v.submissionId,
        )
      : v.receipt !== null || v.canStartCurrent)
  )
    throw Error(unavailable);
  if (
    v.canStartFresh &&
    (!v.values ||
      !v.currentTarget ||
      sameProjectProcurementTarget(v.operation, v.target, v.currentTarget))
  )
    throw Error(unavailable);
  if (
    v.canStartCurrent &&
    (!v.currentTarget ||
      (v.currentTarget.context === v.target.context &&
        v.currentTarget.version <= v.target.version))
  )
    throw Error(unavailable);
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return core;
}
const historyItem = z
  .object({
    id: projectProcurementHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: projectProcurementTargetSchema,
    values: projectProcurementFormSchema,
    submissionId: z.uuid().nullable(),
    receipt: projectProcurementReceiptSchema.nullable(),
  })
  .strict();
export const projectProcurementHistorySchema = z
  .object({
    supported: z.literal(true),
    operation: projectProcurementOperationSchema,
    projectId: z.uuid(),
    recordId: z.uuid(),
    history: z
      .object({
        items: z.array(historyItem).max(4),
        nextCursor: projectProcurementCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectProcurementSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                operation: projectProcurementOperationSchema,
                projectId: z.uuid(),
                recordId: z.uuid(),
                title: z.string().min(1).max(2000),
              })
              .strict(),
          )
          .max(4),
        nextCursor: projectProcurementCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
