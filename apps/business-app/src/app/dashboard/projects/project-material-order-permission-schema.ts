import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  PROJECT_MATERIAL_ORDER_PERMISSION_ROLES,
  PROJECT_MATERIAL_ORDER_PERMISSION_MAX_VERSION,
  type ProjectMaterialOrderPermissionForm,
  type ProjectMaterialOrderPermissionTarget,
  type ProjectMaterialOrderPermissionMember,
  type ProjectMaterialOrderPermissionCommand,
  type ProjectMaterialOrderPermissionReceipt,
} from './project-material-order-permission-types';
const uuid = z.uuid();
export const projectMaterialOrderPermissionAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export const projectMaterialOrderPermissionTargetSchema = z
  .object({
    context: z
      .string()
      .regex(
        /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}:[a-f0-9]{32}$/,
      ),
    version: z.number().int().min(0).max(2147483647),
  })
  .strict();
function validText(value: string) {
  return Array.from(value).every((c) => {
    const p = c.codePointAt(0)!;
    return p !== 0 && !(p >= 0xd800 && p <= 0xdfff);
  });
}
export const projectMaterialOrderPermissionMemberSchema = z
  .object({
    userId: uuid,
    label: z
      .string()
      .max(400)
      .refine(
        (v) =>
          validText(v) &&
          Array.from(v).length >= 1 &&
          Array.from(v).length <= 200,
      ),
    role: z.enum(PROJECT_MATERIAL_ORDER_PERMISSION_ROLES),
    canOrder: z.boolean(),
  })
  .strict();
export const projectMaterialOrderPermissionFormSchema = z
  .object({
    user_id: retainedRawString(128),
    allowed: retainedRawString(128),
  })
  .strict();
export function newProjectMaterialOrderPermissionForm(): ProjectMaterialOrderPermissionForm {
  return { user_id: '', allowed: 'true' };
}
export const projectMaterialOrderPermissionSourceSchema =
  projectMaterialOrderPermissionTargetSchema
    .extend({
      submit: z.boolean(),
      blockers: z.array(z.string().max(1000)).max(100),
      currentValues: projectMaterialOrderPermissionFormSchema,
    })
    .strict()
    .refine(
      (s) =>
        s.currentValues.user_id === '' &&
        s.currentValues.allowed === 'true' &&
        (s.version <= PROJECT_MATERIAL_ORDER_PERMISSION_MAX_VERSION ||
          !s.submit),
    );
export function projectMaterialOrderPermissionStaticValid(
  values: ProjectMaterialOrderPermissionForm,
) {
  return (
    uuid.safeParse(values.user_id).success &&
    ['true', 'false'].includes(values.allowed)
  );
}
export const projectMaterialOrderPermissionCommandSchema = z
  .object({
    operation: z.literal('material_order_permission'),
    projectId: uuid,
    target: projectMaterialOrderPermissionTargetSchema,
    values: projectMaterialOrderPermissionFormSchema,
  })
  .strict()
  .refine(
    (c) =>
      c.target.version <= PROJECT_MATERIAL_ORDER_PERMISSION_MAX_VERSION &&
      projectMaterialOrderPermissionStaticValid(c.values),
  );
export function validateProjectMaterialOrderPermissionSubmission(
  projectId: string,
  target: ProjectMaterialOrderPermissionTarget,
  values: ProjectMaterialOrderPermissionForm,
  members?: readonly ProjectMaterialOrderPermissionMember[],
): ProjectMaterialOrderPermissionCommand {
  const command = projectMaterialOrderPermissionCommandSchema.parse({
    operation: 'material_order_permission',
    projectId,
    target,
    values,
  });
  if (
    members &&
    !members.some(
      (m) => m.userId.toLowerCase() === values.user_id.toLowerCase(),
    )
  )
    throw Error('Choose an employee from the current eligible project team.');
  return command;
}
export const projectMaterialOrderPermissionReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('material_order_permission'),
    projectId: uuid,
    submissionId: uuid,
    target: projectMaterialOrderPermissionTargetSchema,
    values: projectMaterialOrderPermissionFormSchema,
    result: z.object({ userId: uuid, allowed: z.boolean() }).strict(),
  })
  .strict()
  .refine(
    (r) =>
      projectMaterialOrderPermissionCommandSchema.safeParse(rWithoutReceipt(r))
        .success &&
      r.result.userId === r.values.user_id &&
      r.result.allowed === (r.values.allowed === 'true'),
  );
function rWithoutReceipt(r: ProjectMaterialOrderPermissionReceipt) {
  return {
    operation: r.operation,
    projectId: r.projectId,
    target: r.target,
    values: r.values,
  };
}
export function projectMaterialOrderPermissionReceiptMatches(
  receipt: unknown,
  command: ProjectMaterialOrderPermissionCommand,
  submissionId: string,
): receipt is ProjectMaterialOrderPermissionReceipt {
  const r = projectMaterialOrderPermissionReceiptSchema.safeParse(receipt);
  return (
    r.success &&
    r.data.submissionId === submissionId &&
    r.data.projectId === command.projectId &&
    r.data.target.context === command.target.context &&
    r.data.target.version === command.target.version &&
    r.data.values.user_id === command.values.user_id &&
    r.data.values.allowed === command.values.allowed
  );
}

export const projectMaterialOrderPermissionDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    target: projectMaterialOrderPermissionTargetSchema,
    values: projectMaterialOrderPermissionFormSchema,
    result: z.object({ userId: uuid, allowed: z.boolean() }).strict(),
  })
  .strict()
  .refine(
    (r) =>
      projectMaterialOrderPermissionReceiptSchema.safeParse({
        ok: true,
        operation: 'material_order_permission',
        projectId: r.project_id,
        submissionId: r.submission_id,
        target: r.target,
        values: r.values,
        result: r.result,
      }).success,
  );
