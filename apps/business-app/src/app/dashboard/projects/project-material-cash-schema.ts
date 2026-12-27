import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  projectMaterialTransitionTargetSchema,
  projectMaterialTransitionDecimal,
} from './project-material-transition-schema';
import {
  PROJECT_MATERIAL_CASH_FIELDS,
  PROJECT_MATERIAL_CASH_MAX_VERSION,
  type ProjectMaterialCashForm,
  type ProjectMaterialCashTarget,
  type ProjectMaterialCashPolicy,
  type ProjectMaterialCashCommand,
  type ProjectMaterialCashResult,
  type ProjectMaterialCashReceipt,
} from './project-material-cash-types';
const uuid = z.uuid();
const date = z.iso.date().refine((v) => !v.startsWith('0000'));
const validText = (value: string) =>
  Array.from(value).every((c) => {
    const p = c.codePointAt(0)!;
    return p !== 0 && !(p >= 0xd800 && p <= 0xdfff);
  });
export const projectMaterialCashAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export const projectMaterialCashTargetSchema =
  projectMaterialTransitionTargetSchema.refine(
    (t) =>
      ['ordered', 'received'].includes(t.status) &&
      ['outside', 'marketplace'].includes(t.source) &&
      Array.from(t.reference.replace(/^ +| +$/g, '')).length >= 3 &&
      (t.source !== 'marketplace' ||
        (t.marketplaceOrderId !== null && t.marketplaceStatus === 'accepted')),
  );
export const projectMaterialCashFormSchema = z
  .object({
    supplier: retainedRawString(16000),
    amount: retainedRawString(128),
    paid_date: retainedRawString(128),
    reference: retainedRawString(16000),
    note: retainedRawString(16000),
  })
  .strict();
export function newProjectMaterialCashForm(): ProjectMaterialCashForm {
  return { supplier: '', amount: '', paid_date: '', reference: '', note: '' };
}
export const projectMaterialCashSourceSchema =
  projectMaterialTransitionTargetSchema
    .extend({
      submit: z.boolean(),
      blockers: z.array(z.string().max(1000)).max(100),
      currentValues: projectMaterialCashFormSchema,
    })
    .strict()
    .refine(
      (s) =>
        projectMaterialCashTargetSchema.safeParse(
          Object.fromEntries(
            Object.entries(s).filter(
              ([k]) => !['submit', 'blockers', 'currentValues'].includes(k),
            ),
          ),
        ).success &&
        PROJECT_MATERIAL_CASH_FIELDS.every((k) => s.currentValues[k] === '') &&
        (s.version <= PROJECT_MATERIAL_CASH_MAX_VERSION || !s.submit),
    );
export const projectMaterialCashPolicySchema = z
  .object({ today: date, maxDate: date })
  .strict()
  .refine((p) => p.today === p.maxDate);
export function projectMaterialCashStaticValid(
  values: ProjectMaterialCashForm,
) {
  return (
    PROJECT_MATERIAL_CASH_FIELDS.every((k) => validText(values[k])) &&
    new TextEncoder().encode(JSON.stringify(values)).byteLength + 9 <= 131072 &&
    projectMaterialTransitionDecimal(values.amount, 2, false) !== null &&
    date.safeParse(values.paid_date).success &&
    Array.from(values.supplier.trim()).length >= 2 &&
    Array.from(values.supplier.trim()).length <= 200 &&
    Array.from(values.reference.trim()).length <= 200 &&
    Array.from(values.note.trim()).length >= 3 &&
    Array.from(values.note.trim()).length <= 1500
  );
}
export const projectMaterialCashOriginalSchema = z
  .object({
    operation: z.literal('material_homeowner_cash'),
    projectId: uuid,
    target: projectMaterialCashTargetSchema,
    values: projectMaterialCashFormSchema,
  })
  .strict()
  .refine(
    (c) =>
      c.target.version <= PROJECT_MATERIAL_CASH_MAX_VERSION &&
      PROJECT_MATERIAL_CASH_FIELDS.every((k) => validText(c.values[k])) &&
      new TextEncoder().encode(JSON.stringify(c.values)).byteLength + 9 <=
        131072,
  );
export const projectMaterialCashCommandSchema =
  projectMaterialCashOriginalSchema.refine((c) =>
    projectMaterialCashStaticValid(c.values),
  );
export function validateProjectMaterialCashSubmission(
  projectId: string,
  target: ProjectMaterialCashTarget,
  values: ProjectMaterialCashForm,
  policy?: ProjectMaterialCashPolicy | null,
): ProjectMaterialCashCommand {
  const command = projectMaterialCashCommandSchema.parse({
    operation: 'material_homeowner_cash',
    projectId,
    target,
    values,
  });
  if (
    policy !== undefined &&
    (!policy ||
      !projectMaterialCashPolicySchema.safeParse(policy).success ||
      values.paid_date > policy.maxDate)
  )
    throw Error('Choose a valid date on or before the current India date.');
  return command;
}
export function projectMaterialCashExpected(
  values: ProjectMaterialCashForm,
): ProjectMaterialCashResult {
  if (!projectMaterialCashStaticValid(values))
    throw Error('Enter a valid cash amount, date, supplier and note.');
  return {
    method: 'cash',
    amount: projectMaterialTransitionDecimal(values.amount, 2, false)!,
    paidDate: values.paid_date,
    supplier: values.supplier.trim(),
    reference: values.reference.trim(),
    note: values.note.trim(),
  };
}
const resultSchema = z
  .object({
    method: z.literal('cash'),
    amount: z.string(),
    paidDate: date,
    supplier: z.string(),
    reference: z.string(),
    note: z.string(),
  })
  .strict();
export const projectMaterialCashReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('material_homeowner_cash'),
    projectId: uuid,
    materialId: uuid,
    submissionId: uuid,
    target: projectMaterialCashTargetSchema,
    values: projectMaterialCashFormSchema,
    result: resultSchema,
  })
  .strict()
  .refine((r) => {
    if (
      !projectMaterialCashOriginalSchema.safeParse({
        operation: r.operation,
        projectId: r.projectId,
        target: r.target,
        values: r.values,
      }).success ||
      r.materialId !== r.target.materialId
    )
      return false;
    if (!projectMaterialCashStaticValid(r.values)) return false;
    const expected = projectMaterialCashExpected(r.values);
    return (Object.keys(expected) as (keyof ProjectMaterialCashResult)[]).every(
      (k) => r.result[k] === expected[k],
    );
  });
export function projectMaterialCashReceiptMatches(
  receipt: unknown,
  command: ProjectMaterialCashCommand,
  submissionId: string,
): receipt is ProjectMaterialCashReceipt {
  const r = projectMaterialCashReceiptSchema.safeParse(receipt);
  if (
    !r.success ||
    r.data.submissionId !== submissionId ||
    r.data.projectId !== command.projectId
  )
    return false;
  return (
    (Object.keys(command.target) as (keyof ProjectMaterialCashTarget)[]).every(
      (k) => r.data.target[k] === command.target[k],
    ) &&
    PROJECT_MATERIAL_CASH_FIELDS.every(
      (k) => r.data.values[k] === command.values[k],
    )
  );
}

export const projectMaterialCashDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    material_id: uuid,
    target: projectMaterialCashTargetSchema,
    values: projectMaterialCashFormSchema,
    result: resultSchema,
  })
  .strict()
  .refine(
    (r) =>
      projectMaterialCashReceiptSchema.safeParse({
        ok: true,
        operation: 'material_homeowner_cash',
        projectId: r.project_id,
        submissionId: r.submission_id,
        materialId: r.material_id,
        target: r.target,
        values: r.values,
        result: r.result,
      }).success,
  );
