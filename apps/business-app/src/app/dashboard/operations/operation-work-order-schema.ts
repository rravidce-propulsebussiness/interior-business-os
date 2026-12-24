import { z } from 'zod';
import {
  operationDefinitions,
  parseOperationCommand,
} from '@business-os/core/operations-command';
import {
  OPERATION_WORK_ORDER_ACTIONS,
  OPERATION_WORK_ORDER_STATUSES,
  OPERATION_WORK_ORDER_MAX_VERSION,
  type OperationWorkOrderAction,
  type OperationWorkOrderForm,
  type OperationWorkOrderCommand,
  type OperationWorkOrderSource,
  type OperationWorkOrderChoices,
  type OperationWorkOrderReceipt,
} from './operation-work-order-types';
const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const version = z.number().int().positive().max(2147483647);
export const operationWorkOrderActionSchema = z.enum(
  OPERATION_WORK_ORDER_ACTIONS,
);
export const operationWorkOrderTargetSchema = z
  .object({
    targetId: uuid.nullable(),
    version: z.number().int().nonnegative().max(2147483647),
    context: z
      .string()
      .regex(
        /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}:[a-f0-9]{32}$/,
      ),
  })
  .strict()
  .refine((v) => (v.targetId === null) === (v.version === 0));
export const operationWorkOrderScalar = (s: string) =>
  Array.from(s).every((c) => {
    const n = c.codePointAt(0)!;
    return n !== 0 && !(n >= 0xd800 && n <= 0xdfff);
  });
export const operationWorkOrderUnicode = (s: string) =>
  Array.from(s).every((c) => {
    const n = c.codePointAt(0)!;
    return !(n >= 0xd800 && n <= 0xdfff);
  });
const text = z
  .string()
  .refine((s) => s.length <= 1048576 && operationWorkOrderScalar(s));
const date = z.iso.date().refine((v) => v >= '0001-01-01');
const timestamp = z.iso.datetime({ offset: true });
export const operationWorkOrderDecimal = (s: string): bigint => {
  if (!/^-?\d+(\.\d{1,6})?$/.test(s) || s.length > 26)
    throw Error('Enter a complete decimal value.');
  const neg = s.startsWith('-');
  const [whole, fraction = ''] = (neg ? s.slice(1) : s).split('.');
  return (
    BigInt(whole!) * 1000000n * (neg ? -1n : 1n) +
    BigInt(fraction.padEnd(6, '0')) * (neg ? -1n : 1n)
  );
};
const decimal = text.refine((v) => {
  try {
    return operationWorkOrderDecimal(v) >= 0n;
  } catch {
    return false;
  }
});
export const operationWorkOrderRecordSchema = z
  .object({
    id: uuid,
    organization_id: uuid,
    project_id: uuid,
    plan_id: uuid,
    vendor_id: uuid,
    area_id: uuid.nullable(),
    number: text,
    title: text,
    scope: text,
    unit: text,
    quantity: decimal.refine((v) => operationWorkOrderDecimal(v) > 0n),
    status: z.enum([
      'draft',
      'issued',
      'in_progress',
      'partially_completed',
      'completed',
      'cancelled',
    ]),
    completed_percentage: decimal,
    accepted_percentage: decimal,
    planned_start: date.nullable(),
    planned_end: date.nullable(),
    actual_start: date.nullable(),
    actual_end: date.nullable(),
    notes: text,
    document_snapshot: z.record(z.string(), z.unknown()).nullable(),
    version,
    created_by: uuid.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .strict()
  .refine(
    (v) =>
      operationWorkOrderDecimal(v.accepted_percentage) <=
        operationWorkOrderDecimal(v.completed_percentage) &&
      operationWorkOrderDecimal(v.completed_percentage) <= 100000000n,
  );
export const operationWorkOrderMeasurementSchema = z
  .object({
    id: uuid,
    organization_id: uuid,
    project_id: uuid,
    work_order_id: uuid,
    area_id: uuid.nullable(),
    quantity: decimal.refine((v) => operationWorkOrderDecimal(v) > 0n),
    unit: text,
    measurement_date: date,
    note: text,
    status: z.enum(['measured', 'verified', 'rejected', 'certified']),
    decision_reason: text,
    certified_by: uuid.nullable(),
    certified_at: timestamp.nullable(),
    version,
    created_by: uuid.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .strict();
export const operationWorkOrderChoiceSchema = z
  .object({ id: uuid, label: text, version })
  .strict();
export const operationWorkOrderPlanSchema = operationWorkOrderChoiceSchema
  .extend({
    currency: z.string().regex(/^[A-Z]{3}$/),
    precision: z.number().int().min(0).max(6),
  })
  .strict();
export const operationWorkOrderChoicesSchema = z
  .object({
    plans: z.array(operationWorkOrderPlanSchema).max(500),
    vendors: z.array(operationWorkOrderChoiceSchema).max(500),
    areas: z.array(operationWorkOrderChoiceSchema).max(500),
  })
  .strict()
  .refine((v) =>
    Object.values(v).every(
      (rows) => new Set(rows.map((r) => r.id)).size === rows.length,
    ),
  );
export const operationWorkOrderSourceSchema = z
  .object({
    target: operationWorkOrderTargetSchema,
    entity: z.enum(['subcontractor_work_orders', 'work_measurements']),
    label: text,
    status: z.enum(['new', ...OPERATION_WORK_ORDER_STATUSES]),
    record: z
      .union([
        operationWorkOrderRecordSchema,
        operationWorkOrderMeasurementSchema,
      ])
      .nullable(),
    workOrder: operationWorkOrderRecordSchema.nullable(),
    cost: z.record(z.string(), z.unknown()).nullable(),
    actions: z.array(operationWorkOrderActionSchema).max(8),
    blockers: z.array(text).max(10),
  })
  .strict()
  .refine((v) => {
    if (new Set(v.actions).size !== v.actions.length) return false;
    if (v.status === 'new')
      return (
        v.target.targetId === null &&
        v.target.version === 0 &&
        v.record === null &&
        v.workOrder === null &&
        v.cost === null &&
        v.entity === 'subcontractor_work_orders' &&
        v.actions.every((a) => a === 'work_order_create')
      );
    if (
      !v.record ||
      !v.workOrder ||
      v.record.id !== v.target.targetId ||
      v.record.version !== v.target.version ||
      v.record.status !== v.status ||
      v.record.organization_id !== v.workOrder.organization_id ||
      v.record.project_id !== v.workOrder.project_id
    )
      return false;
    if (v.entity === 'work_measurements') {
      if (
        !('work_order_id' in v.record) ||
        v.record.work_order_id !== v.workOrder.id ||
        v.actions.some((a) => !a.startsWith('measurement_'))
      )
        return false;
    } else if (
      'work_order_id' in v.record ||
      stable(v.record) !== stable(v.workOrder) ||
      v.actions.some(
        (a) => !a.startsWith('work_order_') || a === 'work_order_create',
      )
    )
      return false;
    return (
      v.actions.every((a) => allowed(v.status, a, v.workOrder!.status)) &&
      (!(
        v.target.version > OPERATION_WORK_ORDER_MAX_VERSION ||
        v.workOrder.version > OPERATION_WORK_ORDER_MAX_VERSION
      ) ||
        v.actions.length === 0)
    );
  });
export function allowed(
  status: string,
  action: OperationWorkOrderAction,
  parent = status,
): boolean {
  switch (action) {
    case 'work_order_issue':
      return status === 'draft';
    case 'work_order_cancel':
      return ![
        'new',
        'completed',
        'cancelled',
        'measured',
        'verified',
        'rejected',
        'certified',
      ].includes(status);
    case 'work_order_progress':
      return ['issued', 'in_progress', 'partially_completed'].includes(status);
    case 'work_order_measure':
      return [
        'issued',
        'in_progress',
        'partially_completed',
        'completed',
      ].includes(status);
    case 'measurement_verify':
      return status === 'measured' && parent !== 'cancelled';
    case 'measurement_reject':
      return (
        ['measured', 'verified'].includes(status) && parent !== 'cancelled'
      );
    case 'measurement_certify':
      return status === 'verified' && parent !== 'cancelled';
    default:
      return status === 'new';
  }
}
export function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ':' + stable(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationWorkOrderFields(operation: OperationWorkOrderAction) {
  return operationDefinitions[operation]!.fields.filter(
    (f) => !['id', 'version'].includes(f.key),
  );
}
export function newOperationWorkOrderForm(
  operation: OperationWorkOrderAction,
  source?: OperationWorkOrderSource,
): OperationWorkOrderForm {
  return Object.fromEntries(
    operationWorkOrderFields(operation).map((f) => [
      f.key,
      operation === 'work_order_progress' && source?.workOrder
        ? String(
            source.workOrder[
              f.key as 'completed_percentage' | 'accepted_percentage'
            ],
          )
        : '',
    ]),
  );
}
export function parseOperationWorkOrderRaw(
  operation: OperationWorkOrderAction,
  value: unknown,
): OperationWorkOrderForm | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = operationWorkOrderFields(operation).map((f) => f.key);
  const raw = value as Record<string, unknown>;
  if (
    Object.keys(raw).length !== fields.length ||
    fields.some(
      (k) =>
        typeof raw[k] !== 'string' ||
        (raw[k] as string).length >
          (['title', 'scope', 'unit', 'notes', 'note', 'reason'].includes(k)
            ? 32768
            : 128),
    ) ||
    new TextEncoder().encode(JSON.stringify(raw)).length > 131072
  )
    return null;
  return structuredClone(raw) as OperationWorkOrderForm;
}
export const operationWorkOrderOriginalSchema = z
  .object({
    operation: operationWorkOrderActionSchema,
    projectId: uuid,
    target: operationWorkOrderTargetSchema,
    values: z.unknown(),
  })
  .strict()
  .refine(
    (v) =>
      (v.operation === 'work_order_create') === (v.target.targetId === null) &&
      parseOperationWorkOrderRaw(v.operation, v.values) !== null,
  )
  .transform((v) => ({
    ...v,
    values: parseOperationWorkOrderRaw(v.operation, v.values)!,
  }));
export function operationWorkOrderCanonicalInput(
  command: OperationWorkOrderCommand,
): Record<string, unknown> {
  const original = operationWorkOrderOriginalSchema.parse(command);
  if (original.target.version > OPERATION_WORK_ORDER_MAX_VERSION)
    throw Error('Review the current record version.');
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(original.values)) {
    if (!operationWorkOrderScalar(value))
      throw Error('Complete the Unicode text before submitting.');
    if (value !== '')
      input[key] = ['plan_id', 'vendor_id', 'area_id'].includes(key)
        ? value.toLowerCase()
        : value;
  }
  if (original.target.targetId !== null) {
    input.id = original.target.targetId;
    input.version = original.target.version;
  }
  const canonical = parseOperationCommand({
    action: original.operation,
    input,
  }).input;
  for (const field of ['title', 'scope', 'unit', 'notes', 'note', 'reason'])
    if (
      typeof canonical[field] === 'string' &&
      Array.from(canonical[field] as string).length > 10000
    )
      throw Error('The canonical text exceeds its field limit.');
  const trimmed = (key: string) =>
    String(canonical[key] ?? '').replace(/^ +| +$/g, '');
  if (
    original.operation === 'work_order_create' &&
    (Array.from(trimmed('scope')).length < 3 ||
      Array.from(trimmed('scope')).length > 10000 ||
      operationWorkOrderDecimal(String(canonical.quantity)) <= 0n ||
      operationWorkOrderDecimal(String(canonical.agreed_amount)) < 0n)
  )
    throw Error(
      'Enter the complete work scope, positive quantity and agreed amount.',
    );
  if (
    original.operation === 'work_order_measure' &&
    (Array.from(trimmed('note')).length < 3 ||
      Array.from(trimmed('note')).length > 3000 ||
      operationWorkOrderDecimal(String(canonical.quantity)) <= 0n)
  )
    throw Error(
      'Enter a positive measured quantity and complete measurement note.',
    );
  if (
    [
      'work_order_cancel',
      'measurement_verify',
      'measurement_reject',
      'measurement_certify',
    ].includes(original.operation) &&
    Array.from(trimmed('reason')).length < 3
  )
    throw Error('Enter a complete decision reason.');
  if (original.operation === 'work_order_progress') {
    const completed = operationWorkOrderDecimal(
        String(canonical.completed_percentage),
      ),
      accepted = operationWorkOrderDecimal(
        String(canonical.accepted_percentage),
      );
    if (
      completed < 0n ||
      completed > 100000000n ||
      accepted < 0n ||
      accepted > completed
    )
      throw Error(
        'Accepted progress must be between zero and completed progress.',
      );
  }
  for (const key of ['planned_start', 'planned_end', 'measurement_date'])
    if (canonical[key] !== undefined) date.parse(canonical[key]);
  if (
    typeof canonical.planned_start === 'string' &&
    typeof canonical.planned_end === 'string' &&
    canonical.planned_end < canonical.planned_start
  )
    throw Error('Planned end cannot precede planned start.');
  const bytes =
    new TextEncoder().encode(JSON.stringify(canonical)).length +
    Math.max(0, Object.keys(canonical).length * 2 - 1);
  if (bytes > 30000)
    throw Error('The canonical work order exceeds its byte limit.');
  return canonical;
}
export function validateOperationWorkOrderSubmission(
  command: OperationWorkOrderCommand,
  source: OperationWorkOrderSource,
  choices: OperationWorkOrderChoices,
): OperationWorkOrderCommand {
  const value = operationWorkOrderOriginalSchema.parse(command),
    review = operationWorkOrderSourceSchema.parse(source),
    options = operationWorkOrderChoicesSchema.parse(choices);
  if (
    stable(value.target) !== stable(review.target) ||
    !review.actions.includes(value.operation)
  )
    throw Error('Review the current physical work order source.');
  const input = operationWorkOrderCanonicalInput(value);
  if (value.operation === 'work_order_create') {
    const plan = options.plans.find((p) => p.id === input.plan_id);
    if (!plan || !options.vendors.some((v) => v.id === input.vendor_id))
      throw Error('Review the selected plan and subcontractor.');
    const amount = operationWorkOrderDecimal(String(input.agreed_amount));
    if (amount % 10n ** BigInt(6 - plan.precision) !== 0n)
      throw Error('Use the contract monetary precision.');
  }
  if (input.area_id && !options.areas.some((a) => a.id === input.area_id))
    throw Error('Review the selected project area.');
  return value;
}
export const operationWorkOrderReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: operationWorkOrderActionSchema,
    projectId: uuid,
    submissionId: uuid,
    target: operationWorkOrderTargetSchema,
    values: z.unknown(),
    result: z
      .object({
        id: uuid,
        entity: z.enum(['subcontractor_work_orders', 'work_measurements']),
        version,
        status: z.enum(OPERATION_WORK_ORDER_STATUSES),
        record: z.union([
          operationWorkOrderRecordSchema,
          operationWorkOrderMeasurementSchema,
        ]),
        workOrder: operationWorkOrderRecordSchema,
      })
      .strict(),
  })
  .strict()
  .refine((v) => {
    const original = operationWorkOrderOriginalSchema.safeParse({
      operation: v.operation,
      projectId: v.projectId,
      target: v.target,
      values: v.values,
    });
    const r = v.result;
    return (
      original.success &&
      r.record.id === r.id &&
      r.record.status === r.status &&
      r.record.version === r.version &&
      r.record.project_id === v.projectId &&
      r.workOrder.project_id === v.projectId &&
      r.workOrder.organization_id === r.record.organization_id &&
      (r.entity === 'work_measurements'
        ? 'work_order_id' in r.record &&
          r.record.work_order_id === r.workOrder.id
        : !('work_order_id' in r.record) &&
          stable(r.record) === stable(r.workOrder))
    );
  })
  .transform((v) => ({
    ...v,
    values: parseOperationWorkOrderRaw(v.operation, v.values)!,
  }));
export function operationWorkOrderReceiptMatches(
  value: unknown,
  original: OperationWorkOrderCommand,
  submission: string,
  source?: OperationWorkOrderSource,
): value is OperationWorkOrderReceipt {
  try {
    const r = operationWorkOrderReceiptSchema.parse(value),
      input = operationWorkOrderCanonicalInput(original);
    if (
      r.submissionId !== submission ||
      r.operation !== original.operation ||
      r.projectId !== original.projectId ||
      stable(r.target) !== stable(original.target) ||
      stable(r.values) !== stable(original.values)
    )
      return false;
    const result = r.result,
      record = result.record,
      parent = result.workOrder;
    const measure = r.operation === 'work_order_measure',
      creation = r.operation === 'work_order_create';
    if (
      result.version !==
        (measure || creation ? 1 : original.target.version + 1) ||
      (!measure && !creation && result.id !== original.target.targetId)
    )
      return false;
    const sameDecimal = (a: string, b: unknown) =>
      operationWorkOrderDecimal(a) === operationWorkOrderDecimal(String(b));
    const expected =
      r.operation === 'work_order_create'
        ? 'draft'
        : r.operation === 'work_order_issue'
          ? 'issued'
          : r.operation === 'work_order_cancel'
            ? 'cancelled'
            : measure
              ? 'measured'
              : r.operation === 'measurement_verify'
                ? 'verified'
                : r.operation === 'measurement_reject'
                  ? 'rejected'
                  : r.operation === 'measurement_certify'
                    ? 'certified'
                    : operationWorkOrderDecimal(
                          String(input.completed_percentage),
                        ) === 100000000n &&
                        operationWorkOrderDecimal(
                          String(input.accepted_percentage),
                        ) === 100000000n
                      ? 'completed'
                      : operationWorkOrderDecimal(
                            String(input.completed_percentage),
                          ) > 0n
                        ? 'partially_completed'
                        : 'in_progress';
    if (result.status !== expected) return false;
    if (creation) {
      if (
        'work_order_id' in record ||
        record.plan_id !== input.plan_id ||
        record.vendor_id !== input.vendor_id ||
        record.area_id !== (input.area_id ?? null) ||
        record.title !== input.title ||
        record.scope !== input.scope ||
        record.unit !== input.unit ||
        !sameDecimal(record.quantity, input.quantity) ||
        record.planned_start !== (input.planned_start ?? null) ||
        record.planned_end !== (input.planned_end ?? null) ||
        record.notes !== (input.notes ?? '') ||
        record.completed_percentage !== '0' ||
        record.accepted_percentage !== '0' ||
        record.actual_start !== null ||
        record.actual_end !== null ||
        record.document_snapshot !== null
      )
        return false;
    } else if (measure) {
      if (
        !('work_order_id' in record) ||
        record.work_order_id !== original.target.targetId ||
        parent.version !== original.target.version + 1 ||
        record.unit !== parent.unit ||
        !sameDecimal(record.quantity, input.quantity) ||
        record.note !== input.note ||
        record.area_id !== (input.area_id ?? null) ||
        (input.measurement_date &&
          record.measurement_date !== input.measurement_date) ||
        record.decision_reason !== '' ||
        record.certified_by !== null ||
        record.certified_at !== null
      )
        return false;
    } else if (r.operation.startsWith('measurement_')) {
      if (
        !('work_order_id' in record) ||
        record.decision_reason !== input.reason ||
        (r.operation === 'measurement_certify'
          ? record.certified_by === null || record.certified_at === null
          : record.certified_by !== null || record.certified_at !== null)
      )
        return false;
    } else if (
      r.operation === 'work_order_issue' &&
      parent.document_snapshot === null
    )
      return false;
    else if (
      r.operation === 'work_order_progress' &&
      (!sameDecimal(parent.completed_percentage, input.completed_percentage) ||
        !sameDecimal(parent.accepted_percentage, input.accepted_percentage))
    )
      return false;
    if (source) {
      operationWorkOrderSourceSchema.parse(source);
      if (
        stable(source.target) !== stable(original.target) ||
        (source.record &&
          source.record.organization_id !== record.organization_id)
      )
        return false;
      if (source.workOrder) {
        const before = source.workOrder;
        const omit = (v: Record<string, unknown>, keys: string[]) =>
          Object.fromEntries(
            Object.entries(v).filter(([k]) => !keys.includes(k)),
          );
        if (measure) {
          if (
            stable(omit(parent, ['version', 'updated_at'])) !==
            stable(omit(before, ['version', 'updated_at']))
          )
            return false;
        } else if (r.operation.startsWith('measurement_')) {
          if (
            stable(parent) !== stable(before) ||
            !source.record ||
            stable(
              omit(record, [
                'version',
                'status',
                'decision_reason',
                'certified_by',
                'certified_at',
                'updated_at',
              ]),
            ) !==
              stable(
                omit(source.record, [
                  'version',
                  'status',
                  'decision_reason',
                  'certified_by',
                  'certified_at',
                  'updated_at',
                ]),
              )
          )
            return false;
        } else {
          const changes = [
            'version',
            'status',
            'updated_at',
            ...(r.operation === 'work_order_issue'
              ? ['document_snapshot']
              : r.operation === 'work_order_progress'
                ? [
                    'completed_percentage',
                    'accepted_percentage',
                    'actual_start',
                    'actual_end',
                  ]
                : []),
          ];
          if (stable(omit(parent, changes)) !== stable(omit(before, changes)))
            return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export const operationWorkOrderCommandSchema =
  operationWorkOrderOriginalSchema.refine((value) => {
    try {
      operationWorkOrderCanonicalInput(value);
      return true;
    } catch {
      return false;
    }
  });
export const operationWorkOrderDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    actor_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    operation: operationWorkOrderActionSchema,
    target: z.unknown(),
    values: z.unknown(),
    result: z.unknown(),
  })
  .strict();
