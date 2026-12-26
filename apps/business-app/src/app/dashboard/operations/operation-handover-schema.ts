import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  OPERATION_HANDOVER_ACTIONS,
  OPERATION_HANDOVER_PLAN_STATUSES,
  OPERATION_HANDOVER_RESULTS,
  OPERATION_HANDOVER_MAX_ITEMS,
  OPERATION_HANDOVER_MAX_VERSION,
  OPERATION_HANDOVER_MAX_BYTES,
  OPERATION_HANDOVER_DATE_POLICY,
  type OperationHandoverAction,
  type OperationHandoverCommand,
  type OperationHandoverCreateForm,
  type OperationHandoverForm,
  type OperationHandoverSource,
  type OperationHandoverTemplate,
  type OperationHandoverReceipt,
} from './operation-handover-types';
const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const short = retainedRawString(128);
const note = retainedRawString(16000);
const unique = <T>(rows: readonly T[], key: (v: T) => string) =>
  new Set(rows.map(key)).size === rows.length;
const trimSpaces = (v: string) => v.replace(/^ +| +$/g, '');
const scalar = (v: string) =>
  Array.from(v).every((c) => {
    const n = c.codePointAt(0)!;
    return n !== 0 && !(n >= 0xd800 && n <= 0xdfff);
  });
export function operationHandoverDateValid(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
  );
}
const dateOrBlank = z
  .string()
  .refine((v) => v === '' || operationHandoverDateValid(v));
export const operationHandoverTargetSchema = z
  .object({
    handoverId: uuid.nullable(),
    planId: uuid,
    planVersion: z.number().int().positive().max(2147483647),
    version: z.number().int().min(0).max(2147483647),
    context: z
      .string()
      .regex(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
      ),
  })
  .strict()
  .refine((t) => (t.handoverId === null ? t.version === 0 : t.version > 0));
export const operationHandoverCreateFormSchema = z
  .object({ plan_id: short, template_id: short })
  .strict();
export const operationHandoverFormSchema = z
  .object({
    results: z
      .array(
        z
          .object({
            key: retainedRawString(200),
            result: short,
            note: retainedRawString(6000),
          })
          .strict(),
      )
      .max(OPERATION_HANDOVER_MAX_ITEMS),
    customer_notes: note,
    internal_notes: note,
    acknowledgement: note,
    commercial_review: note,
    materials_review: note,
    handover_date: short,
    warranty_start: short,
    warranty_end: short,
  })
  .strict();
const common = { projectId: uuid, target: operationHandoverTargetSchema };
/** Durable local drafts and original receipt lookups preserve unfinished raw text. */
export const operationHandoverOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        ...common,
        operation: z.literal('handover_create'),
        values: operationHandoverCreateFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('handover_save'),
        values: operationHandoverFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('handover_approve'),
        values: operationHandoverFormSchema,
      })
      .strict(),
  ])
  .refine(
    (c) =>
      (c.operation === 'handover_create') === (c.target.handoverId === null),
  );
export function operationHandoverStaticValid(c: OperationHandoverCommand) {
  if (
    c.target.version > OPERATION_HANDOVER_MAX_VERSION ||
    new TextEncoder().encode(JSON.stringify(c)).length >
      OPERATION_HANDOVER_MAX_BYTES
  )
    return false;
  if (c.operation === 'handover_create')
    return (
      z.uuid().safeParse(c.values.plan_id).success &&
      c.values.plan_id.toLowerCase() === c.target.planId &&
      z.uuid().safeParse(c.values.template_id).success
    );
  const v = c.values;
  if (
    !v.results.length ||
    !unique(v.results, (r) => r.key) ||
    v.results.some(
      (r) =>
        !scalar(r.key) ||
        r.key.length < 1 ||
        !OPERATION_HANDOVER_RESULTS.some((result) => result === r.result) ||
        !scalar(r.note) ||
        Array.from(r.note).length > 3000,
    )
  )
    return false;
  if (
    [
      v.customer_notes,
      v.internal_notes,
      v.acknowledgement,
      v.commercial_review,
      v.materials_review,
    ].some((s) => !scalar(s) || Array.from(s).length > 10000)
  )
    return false;
  if (
    [v.handover_date, v.warranty_start, v.warranty_end].some(
      (s) => s !== '' && !operationHandoverDateValid(s),
    ) ||
    (v.warranty_start && v.warranty_end && v.warranty_start > v.warranty_end)
  )
    return false;
  return (
    c.operation !== 'handover_approve' ||
    (c.target.planVersion <= OPERATION_HANDOVER_MAX_VERSION &&
      !v.results.some((r) => r.result === 'fail') &&
      [v.commercial_review, v.materials_review].every(
        (s) => Array.from(trimSpaces(s)).length >= 3,
      ))
  );
}
export const operationHandoverCommandSchema =
  operationHandoverOriginalSchema.refine(operationHandoverStaticValid);
export const operationHandoverReadinessSchema = z
  .object({
    tasks_complete: z.boolean(),
    snags_resolved: z.boolean(),
    final_passed: z.boolean(),
    inspections_passed: z.boolean(),
    critical_resolved: z.boolean(),
    ready: z.boolean(),
  })
  .strict()
  .refine(
    (r) =>
      r.ready ===
      (r.tasks_complete &&
        r.snags_resolved &&
        r.final_passed &&
        r.inspections_passed &&
        r.critical_resolved),
  );
const check = z
  .object({
    key: z.string().min(1).max(200),
    label: z.string().min(1).max(10000),
    required: z.boolean(),
  })
  .strict();
const sourceItem = check.extend({
  result: z.enum(OPERATION_HANDOVER_RESULTS),
  note: retainedRawString(6000),
});
export const operationHandoverTemplateSchema = z
  .object({
    id: uuid,
    label: z.string().min(1).max(400),
    version: z.number().int().positive().max(2147483647),
    checklist: z.array(check).min(1).max(OPERATION_HANDOVER_MAX_ITEMS),
  })
  .strict()
  .refine((t) => unique(t.checklist, (r) => r.key));
export const operationHandoverSourceSchema = z
  .object({
    target: operationHandoverTargetSchema,
    number: z.string().min(1).max(200).nullable(),
    planNumber: z.string().min(1).max(200),
    planStatus: z.enum(OPERATION_HANDOVER_PLAN_STATUSES),
    templateId: uuid.nullable(),
    status: z.enum(['new', 'draft', 'approved']),
    checklist: z.array(sourceItem).max(OPERATION_HANDOVER_MAX_ITEMS),
    values: operationHandoverFormSchema,
    readiness: operationHandoverReadinessSchema,
    datePolicy: z
      .object({
        blankDateBehavior: z.literal('keep_existing'),
        canClearDates: z.literal(false),
      })
      .strict(),
    actions: z.array(z.enum(OPERATION_HANDOVER_ACTIONS)).max(3),
    blockers: z.array(z.string().min(1).max(1000)).max(10),
  })
  .strict()
  .refine((s) => {
    if (
      !unique(s.checklist, (r) => r.key) ||
      !unique(s.actions, (a) => a) ||
      !dateOrBlank.safeParse(s.values.handover_date).success ||
      !dateOrBlank.safeParse(s.values.warranty_start).success ||
      !dateOrBlank.safeParse(s.values.warranty_end).success ||
      (s.values.warranty_start &&
        s.values.warranty_end &&
        s.values.warranty_start > s.values.warranty_end)
    )
      return false;
    if (s.status === 'new')
      return (
        s.target.handoverId === null &&
        s.number === null &&
        s.templateId === null &&
        !s.checklist.length &&
        !s.values.results.length &&
        Object.entries(s.values).every(
          ([key, value]) => key === 'results' || value === '',
        ) &&
        s.actions.every((a) => a === 'handover_create')
      );
    if (
      !s.target.handoverId ||
      !s.number ||
      !s.templateId ||
      !s.checklist.length ||
      !s.values.handover_date ||
      s.checklist.length !== s.values.results.length ||
      s.checklist.some((item, index) => {
        const r = s.values.results[index];
        return (
          !r ||
          r.key !== item.key ||
          r.result !== item.result ||
          r.note !== item.note
        );
      }) ||
      s.actions.includes('handover_create')
    )
      return false;
    if (
      s.status === 'approved' ||
      s.target.version > OPERATION_HANDOVER_MAX_VERSION
    )
      return !s.actions.length;
    return s.actions.every(
      (a) =>
        a !== 'handover_approve' ||
        (s.readiness.ready &&
          ['punch_list', 'ready_for_handover'].includes(s.planStatus) &&
          s.target.planVersion <= OPERATION_HANDOVER_MAX_VERSION),
    );
  });
export function newOperationHandoverForm(
  action: OperationHandoverAction,
  source?: OperationHandoverSource,
): OperationHandoverForm | OperationHandoverCreateForm {
  if (action === 'handover_create')
    return { plan_id: source?.target.planId ?? '', template_id: '' };
  if (source)
    return {
      ...source.values,
      results: source.values.results.map((r) => ({ ...r })),
    };
  return {
    results: [],
    customer_notes: '',
    internal_notes: '',
    acknowledgement: '',
    commercial_review: '',
    materials_review: '',
    handover_date: '',
    warranty_start: '',
    warranty_end: '',
  };
}
export function validateOperationHandoverSubmission(
  input: unknown,
  source?: OperationHandoverSource,
  templates?: readonly OperationHandoverTemplate[],
): OperationHandoverCommand {
  const c = operationHandoverCommandSchema.parse(input);
  if (
    source &&
    (stable(c.target) !== stable(source.target) ||
      !source.actions.includes(c.operation))
  )
    throw Error('Review the complete current handover and its permission.');
  if (c.operation === 'handover_create') {
    if (
      templates &&
      !templates.some((t) => t.id === c.values.template_id.toLowerCase())
    )
      throw Error('Choose a current complete handover template.');
  } else if (source) {
    if (
      c.values.results.length !== source.checklist.length ||
      source.checklist.some((item) => {
        const answer = c.values.results.find((r) => r.key === item.key);
        return (
          !answer ||
          (c.operation === 'handover_approve' &&
            item.required &&
            answer.result !== 'pass')
        );
      })
    )
      throw Error('Review every item from the original frozen checklist.');
    const start = c.values.warranty_start || source.values.warranty_start;
    const end = c.values.warranty_end || source.values.warranty_end;
    if (start && end && start > end)
      throw Error(
        'Blank dates keep their saved values. Review the effective warranty dates.',
      );
  }
  return c;
}
const result = z
  .object({
    id: uuid,
    entity: z.literal('handover_records'),
    version: z.number().int().positive().max(2147483647),
    status: z.enum(['draft', 'approved']),
    planId: uuid,
    planVersion: z.number().int().positive().max(2147483647),
    planStatus: z.enum(OPERATION_HANDOVER_PLAN_STATUSES),
  })
  .strict();
function resultMatches(c: OperationHandoverCommand, r: z.infer<typeof result>) {
  return (
    r.planId === c.target.planId &&
    r.version === c.target.version + 1 &&
    (c.operation === 'handover_create' || r.id === c.target.handoverId) &&
    (c.operation === 'handover_approve'
      ? r.status === 'approved' &&
        r.planStatus === 'handed_over' &&
        r.planVersion === c.target.planVersion + 1
      : r.status === 'draft' && r.planVersion === c.target.planVersion)
  );
}
export const operationHandoverReceiptSchema = z
  .object({
    ok: z.literal(true),
    submissionId: uuid,
    operation: z.enum(OPERATION_HANDOVER_ACTIONS),
    projectId: uuid,
    target: operationHandoverTargetSchema,
    values: z.unknown(),
    result,
  })
  .strict()
  .superRefine((r, ctx) => {
    const c = operationHandoverOriginalSchema.safeParse({
      operation: r.operation,
      projectId: r.projectId,
      target: r.target,
      values: r.values,
    });
    if (!c.success || !resultMatches(c.data, r.result))
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid original handover acknowledgment.',
      });
  })
  .transform((r) => r as OperationHandoverReceipt);
function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + stable(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationHandoverReceiptMatches(
  value: unknown,
  c: OperationHandoverCommand,
  submission: string,
): value is OperationHandoverReceipt {
  const p = operationHandoverReceiptSchema.safeParse(value);
  if (!p.success) return false;
  const { ok, submissionId, result: saved, ...original } = p.data;
  void ok;
  void saved;
  return submissionId === submission && stable(original) === stable(c);
}
export const operationHandoverDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    operation: z.enum(OPERATION_HANDOVER_ACTIONS),
    target: operationHandoverTargetSchema,
    values: z.unknown(),
    result,
  })
  .strict();
export const operationHandoverDatePolicy = OPERATION_HANDOVER_DATE_POLICY;
