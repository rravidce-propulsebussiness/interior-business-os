import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  OPERATION_REQUEST_ACTIONS,
  OPERATION_REQUEST_STATUSES,
  OPERATION_REQUEST_MAX_ITEMS,
  OPERATION_REQUEST_MAX_VERSION,
  OPERATION_REQUEST_MAX_BYTES,
  type OperationRequestAction,
  type OperationRequestCommand,
  type OperationRequestForm,
  type OperationRequestSource,
  type OperationRequestChoices,
  type OperationRequestReceipt,
} from './operation-request-types';

const uuid = z.uuid();
const rawShort = retainedRawString(128);
const rawReason = retainedRawString(16000);
const unique = <T>(rows: readonly T[], key: (row: T) => string) =>
  new Set(rows.map(key)).size === rows.length;
/** PostgreSQL accepts Unicode scalar values, but unfinished local text stays raw. */
function scalarText(value: string) {
  return Array.from(value).every((c) => {
    const code = c.codePointAt(0)!;
    return code !== 0 && !(code >= 0xd800 && code <= 0xdfff);
  });
}
const spaceTrim = (value: string) => value.replace(/^ +| +$/g, '');
function decimal(value: string): bigint | null {
  if (!/^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const n = BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  return value.startsWith('-') ? -n : n;
}
export const operationRequestTargetSchema = z
  .object({
    requestId: uuid.nullable(),
    version: z.number().int().min(0).max(2147483647),
    context: z
      .string()
      .regex(
        /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}:[a-f0-9]{32}$/,
      ),
  })
  .strict()
  .refine((t) => (t.requestId === null ? t.version === 0 : t.version > 0));
export const operationRequestCreateFormSchema = z
  .object({
    source_location_id: rawShort,
    destination_location_id: rawShort,
    reason: rawReason,
    items: z
      .array(
        z
          .object({ variant_id: rawShort, unit: rawShort, quantity: rawShort })
          .strict(),
      )
      .max(OPERATION_REQUEST_MAX_ITEMS),
  })
  .strict();
export const operationRequestApproveFormSchema = z
  .object({
    items: z
      .array(z.object({ id: rawShort, approved_quantity: rawShort }).strict())
      .max(OPERATION_REQUEST_MAX_ITEMS),
  })
  .strict();
export const operationRequestReasonFormSchema = z
  .object({ reason: rawReason })
  .strict();
export const operationRequestSubmitFormSchema = z.object({}).strict();
const common = {
  projectId: uuid.refine((v) => v === v.toLowerCase()),
  target: operationRequestTargetSchema,
};
/** This schema admits unfinished text and empty item lists for durable drafts. */
export const operationRequestOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        ...common,
        operation: z.literal('request_create'),
        values: operationRequestCreateFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('request_submit'),
        values: operationRequestSubmitFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('request_approve'),
        values: operationRequestApproveFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('request_reject'),
        values: operationRequestReasonFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('request_cancel'),
        values: operationRequestReasonFormSchema,
      })
      .strict(),
  ])
  .refine(
    (c) => (c.operation === 'request_create') === (c.target.requestId === null),
  );

export function operationRequestStaticValid(command: OperationRequestCommand) {
  if (
    command.target.version > OPERATION_REQUEST_MAX_VERSION ||
    new TextEncoder().encode(JSON.stringify(command)).length >
      OPERATION_REQUEST_MAX_BYTES
  )
    return false;
  const { values } = command;
  if (command.operation === 'request_submit') return true;
  if ('reason' in values) {
    const count = Array.from(spaceTrim(values.reason)).length;
    if (
      !scalarText(values.reason) ||
      Array.from(values.reason).length > 10000 ||
      count < 3 ||
      (command.operation === 'request_create' && count > 3000)
    )
      return false;
  }
  if (command.operation === 'request_create') {
    const v = command.values;
    return (
      uuid.safeParse(v.source_location_id).success &&
      uuid.safeParse(v.destination_location_id).success &&
      v.source_location_id.toLowerCase() !==
        v.destination_location_id.toLowerCase() &&
      v.items.length > 0 &&
      unique(v.items, (i) => i.variant_id.toLowerCase() + ':' + i.unit) &&
      v.items.every((i) => {
        const n = decimal(i.quantity);
        return (
          uuid.safeParse(i.variant_id).success &&
          scalarText(i.unit) &&
          Array.from(spaceTrim(i.unit)).length >= 1 &&
          Array.from(spaceTrim(i.unit)).length <= 40 &&
          n !== null &&
          n > 0n
        );
      })
    );
  }
  if (command.operation === 'request_approve') {
    const items = command.values.items;
    return (
      items.length > 0 &&
      unique(items, (i) => i.id.toLowerCase()) &&
      items.every(
        (i) =>
          uuid.safeParse(i.id).success &&
          (decimal(i.approved_quantity) ?? -1n) >= 0n,
      ) &&
      items.some((i) => (decimal(i.approved_quantity) ?? 0n) > 0n)
    );
  }
  return true;
}
export const operationRequestCommandSchema =
  operationRequestOriginalSchema.refine(operationRequestStaticValid);
export const operationRequestItemSchema = z
  .object({
    id: uuid,
    variantId: uuid,
    unit: z.string().min(1).max(128),
    quantity: z
      .string()
      .max(40)
      .refine((v) => (decimal(v) ?? 0n) > 0n),
    approvedQuantity: z
      .string()
      .max(40)
      .refine((v) => (decimal(v) ?? -1n) >= 0n)
      .nullable(),
  })
  .strict()
  .refine(
    (i) =>
      i.approvedQuantity === null ||
      decimal(i.approvedQuantity)! <= decimal(i.quantity)!,
  );
export const operationRequestSourceSchema = z
  .object({
    target: operationRequestTargetSchema,
    requestNumber: z.string().min(1).max(200).nullable(),
    status: z.enum(['new', ...OPERATION_REQUEST_STATUSES]),
    sourceLocationId: uuid.nullable(),
    destinationLocationId: uuid.nullable(),
    reason: rawReason,
    items: z.array(operationRequestItemSchema).max(OPERATION_REQUEST_MAX_ITEMS),
    actions: z.array(z.enum(OPERATION_REQUEST_ACTIONS)).max(5),
    blockers: z.array(z.string().min(1).max(1000)).max(10),
  })
  .strict()
  .refine((s) => {
    if (
      !unique(s.actions, (x) => x) ||
      !unique(s.items, (i) => i.id) ||
      !unique(s.items, (i) => i.variantId + ':' + i.unit)
    )
      return false;
    if (s.status === 'new')
      return (
        s.target.requestId === null &&
        s.requestNumber === null &&
        s.sourceLocationId === null &&
        s.destinationLocationId === null &&
        s.reason === '' &&
        !s.items.length &&
        s.actions.every((a) => a === 'request_create')
      );
    if (
      s.target.requestId === null ||
      s.requestNumber === null ||
      s.sourceLocationId === null ||
      s.destinationLocationId === null ||
      !s.items.length ||
      s.actions.includes('request_create')
    )
      return false;
    if (s.target.version > OPERATION_REQUEST_MAX_VERSION && s.actions.length)
      return false;
    return s.actions.every((a) =>
      a === 'request_submit'
        ? s.status === 'draft'
        : a === 'request_approve'
          ? ['submitted', 'approved', 'partially_issued'].includes(s.status)
          : ['draft', 'submitted', 'approved'].includes(s.status),
    );
  });
export const operationRequestLocationSchema = z
  .object({
    id: uuid,
    label: z.string().min(1).max(400),
    version: z.number().int().positive().max(2147483647),
    kind: z.enum([
      'central_store',
      'warehouse',
      'workshop',
      'project_site',
      'other',
    ]),
    projectId: uuid.nullable(),
  })
  .strict()
  .refine((l) => (l.kind === 'project_site') === (l.projectId !== null));
export const operationRequestMaterialSchema = z
  .object({
    id: uuid,
    label: z.string().min(1).max(600),
    version: z.number().int().positive().max(2147483647),
    conversionId: uuid,
    unit: z.string().min(1).max(128),
  })
  .strict();

export function newOperationRequestForm(
  action: OperationRequestAction,
  source?: OperationRequestSource,
): OperationRequestForm {
  if (action === 'request_create')
    return {
      source_location_id: '',
      destination_location_id: '',
      reason: '',
      items: [],
    };
  if (action === 'request_approve')
    return {
      items:
        source?.items.map((i) => ({
          id: i.id,
          approved_quantity: i.approvedQuantity ?? i.quantity,
        })) ?? [],
    };
  if (action === 'request_submit') return {};
  return { reason: '' };
}

export function validateOperationRequestSubmission(
  input: unknown,
  source?: OperationRequestSource,
  choices?: OperationRequestChoices,
): OperationRequestCommand {
  const c = operationRequestCommandSchema.parse(input);
  if (
    source &&
    (source.target.requestId !== c.target.requestId ||
      source.target.version !== c.target.version ||
      source.target.context !== c.target.context ||
      !source.actions.includes(c.operation))
  )
    throw Error(
      'Review the original request against its complete current source and permission.',
    );
  if (c.operation === 'request_approve' && source) {
    if (
      c.values.items.length !== source.items.length ||
      c.values.items.some((i) => {
        const original = source.items.find(
          (row) => row.id.toLowerCase() === i.id.toLowerCase(),
        );
        const n = decimal(i.approved_quantity)!;
        return (
          !original ||
          n <
            (original.approvedQuantity === null
              ? 0n
              : decimal(original.approvedQuantity)!) ||
          n > decimal(original.quantity)!
        );
      })
    )
      throw Error(
        'Review every requested item and its total approved quantity.',
      );
  }
  if (
    c.operation === 'request_create' &&
    choices &&
    (!choices.stores.some(
      (s) => s.id.toLowerCase() === c.values.source_location_id.toLowerCase(),
    ) ||
      !choices.sites.some(
        (s) =>
          s.id.toLowerCase() ===
            c.values.destination_location_id.toLowerCase() &&
          s.projectId === c.projectId,
      ) ||
      c.values.items.some(
        (i) =>
          !choices.materials.some(
            (m) =>
              m.id.toLowerCase() === i.variant_id.toLowerCase() &&
              m.unit === i.unit,
          ),
      ))
  )
    throw Error(
      'Choose the current store, project site, material and purchase unit.',
    );
  return c;
}

const resultSchema = z
  .object({
    id: uuid,
    entity: z.literal('material_issue_requests'),
    version: z.number().int().positive().max(2147483647),
    status: z.enum(OPERATION_REQUEST_STATUSES),
  })
  .strict();
function resultMatches(
  c: OperationRequestCommand,
  result: z.infer<typeof resultSchema>,
) {
  if (c.operation === 'request_create')
    return result.version === 1 && result.status === 'draft';
  if (
    result.id !== c.target.requestId ||
    result.version !== c.target.version + 1
  )
    return false;
  return c.operation === 'request_submit'
    ? result.status === 'submitted'
    : c.operation === 'request_reject'
      ? result.status === 'rejected'
      : c.operation === 'request_cancel'
        ? result.status === 'cancelled'
        : ['approved', 'partially_issued'].includes(result.status);
}
export const operationRequestReceiptSchema = z
  .object({
    ok: z.literal(true),
    submissionId: uuid,
    operation: z.enum(OPERATION_REQUEST_ACTIONS),
    projectId: uuid,
    target: operationRequestTargetSchema,
    values: z.unknown(),
    result: resultSchema,
  })
  .strict()
  .superRefine((r, ctx) => {
    // A stored original is proof of its own completed delivery. Current
    // submission rules must not retroactively make that proof unrecoverable.
    const c = operationRequestOriginalSchema.safeParse({
      operation: r.operation,
      projectId: r.projectId,
      target: r.target,
      values: r.values,
    });
    if (!c.success || !resultMatches(c.data, r.result))
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid original request acknowledgment.',
      });
  })
  .transform((r) => r as OperationRequestReceipt);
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
export function operationRequestReceiptMatches(
  value: unknown,
  command: OperationRequestCommand,
  submission: string,
): value is OperationRequestReceipt {
  const p = operationRequestReceiptSchema.safeParse(value);
  if (!p.success) return false;
  const { ok, submissionId, result, ...original } = p.data;
  void ok;
  void result;
  return submissionId === submission && stable(original) === stable(command);
}
export const operationRequestDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    operation: z.enum(OPERATION_REQUEST_ACTIONS),
    target: operationRequestTargetSchema,
    values: z.unknown(),
    result: resultSchema,
  })
  .strict();
