import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  operationStockActionSchema,
  operationStockBytes,
  operationStockDateValid,
  operationStockFinanceDecimalSchema,
  operationStockScalar,
  operationStockScaled,
  operationStockTargetSchema,
  operationStockUuidSchema,
} from './operation-stock-schema';
import { operationInspectionJsonbBytes } from './operation-inspection-command';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  OPERATION_STOCK_MAX_CANONICAL_BYTES,
  OPERATION_STOCK_MAX_ORIGINAL_BYTES,
  OPERATION_STOCK_RAW_SHORT,
  OPERATION_STOCK_RAW_TEXT,
  type OperationStockAction,
  type OperationStockCommand,
  type OperationStockForm,
  type OperationStockForms,
  type OperationStockJson,
} from './operation-stock-types';

const short = retainedRawString(OPERATION_STOCK_RAW_SHORT),
  long = retainedRawString(OPERATION_STOCK_RAW_TEXT);
const common = { project_id: short, reason: long };
const references = {
  area_id: short,
  task_id: short,
  work_package_id: short,
  estimate_line_id: short,
  movement_date: short,
};
const outgoing = {
  ...common,
  ...references,
  lot_id: short,
  source_location_id: short,
  quantity: short,
};
const pair = { ...outgoing, destination_location_id: short };
export const operationStockFormSchemas = {
  stock_purchase_receipt: z
    .object({
      ...common,
      ...references,
      receipt_item_id: short,
      destination_location_id: short,
    })
    .strict(),
  stock_transfer: z.object(pair).strict(),
  stock_issue_to_site: z
    .object({ ...pair, request_item_id: short, received_by: long })
    .strict(),
  stock_return_from_site: z
    .object({ ...pair, original_transaction_id: short })
    .strict(),
  stock_consumption: z.object(outgoing).strict(),
  stock_scrap: z.object(outgoing).strict(),
  stock_damage: z.object(outgoing).strict(),
  stock_adjustment: z.object(outgoing).strict(),
  stock_count: z
    .object({
      ...common,
      ...references,
      lot_id: short,
      source_location_id: short,
      physical_quantity: short,
    })
    .strict(),
  stock_reversal: z
    .object({ ...common, original_transaction_id: short })
    .strict(),
} as const;
export const OPERATION_STOCK_FORM_KEYS = Object.fromEntries(
  OPERATION_STOCK_ACTIONS.map((operation) => [
    operation,
    Object.keys(operationStockFormSchemas[operation].shape),
  ]),
) as Record<OperationStockAction, string[]>;
export function operationStockFormSchema<A extends OperationStockAction>(
  operation: A,
): z.ZodType<OperationStockForms[A]> {
  return operationStockFormSchemas[operation] as unknown as z.ZodType<
    OperationStockForms[A]
  >;
}
export function parseOperationStockForm<A extends OperationStockAction>(
  operation: A,
  value: unknown,
): OperationStockForms[A] | null {
  const parsed = operationStockFormSchemas[operation]?.safeParse(value);
  return parsed?.success &&
    operationStockBytes(parsed.data) <= OPERATION_STOCK_MAX_ORIGINAL_BYTES
    ? (parsed.data as OperationStockForms[A])
    : null;
}
/** Exact bounded originals can be looked up before today's write validation. */
export const operationStockOriginalSchema = z
  .object({
    operation: operationStockActionSchema,
    projectId: operationStockUuidSchema.nullable(),
    target: operationStockTargetSchema,
    values: z.unknown(),
  })
  .strict()
  .superRefine((x, ctx) => {
    if (!parseOperationStockForm(x.operation, x.values))
      ctx.addIssue({
        code: 'custom',
        path: ['values'],
        message: 'Retain the exact raw stock fields.',
      });
    if (x.target.selection.operation !== x.operation)
      ctx.addIssue({
        code: 'custom',
        path: ['target'],
        message: 'The stock action differs from its selected proof.',
      });
    if (
      x.projectId === null &&
      !(OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
        x.operation,
      )
    )
      ctx.addIssue({
        code: 'custom',
        path: ['projectId'],
        message: 'This stock action requires a project.',
      });
    if (operationStockBytes(x) > OPERATION_STOCK_MAX_ORIGINAL_BYTES)
      ctx.addIssue({
        code: 'custom',
        message: 'The stock original exceeds its retention budget.',
      });
  }) as z.ZodType<OperationStockCommand>;
export const operationStockJsonbBytes = operationInspectionJsonbBytes;
const rawUuid = (x: string) =>
  operationStockUuidSchema.safeParse(x.toLowerCase()).success;
/** Uses only existing input fields. PostgreSQL request_hash remains server-only. */
export function operationStockCanonicalInput(
  original: OperationStockCommand,
  submissionId: string,
): { [key: string]: OperationStockJson } {
  const command = operationStockOriginalSchema.parse(original),
    raw = command.values as unknown as Record<string, string>;
  operationStockUuidSchema.parse(submissionId);
  if (!Object.values(raw).every(operationStockScalar))
    throw Error('Use supported Unicode stock fields.');
  if (
    command.projectId === null
      ? raw.project_id !== ''
      : !rawUuid(raw.project_id!) ||
        raw.project_id!.toLowerCase() !== command.projectId
  )
    throw Error('Use the original stock project or explicit company scope.');
  const reason = raw.reason!.replace(/^ +| +$/g, '');
  if (Array.from(reason).length < 3 || Array.from(reason).length > 3000)
    throw Error(
      'Use a stock reason between 3 and 3,000 characters after ordinary spaces are trimmed.',
    );
  const input: { [key: string]: OperationStockJson } = {
    idempotency_key: submissionId,
    reason: raw.reason!,
  };
  if (command.projectId !== null) input.project_id = raw.project_id!;
  const selection = command.target.selection as unknown as Record<
    string,
    { id: string } | null | string
  >;
  const fields = {
    receipt_item_id: 'receipt',
    lot_id: 'lot',
    source_location_id: 'source',
    destination_location_id: 'destination',
    request_item_id: 'requestItem',
    original_transaction_id:
      command.operation === 'stock_reversal' ? 'original' : 'originalIssue',
    area_id: 'area',
    task_id: 'task',
    work_package_id: 'package',
    estimate_line_id: 'estimateLine',
  };
  for (const [field, key] of Object.entries(fields)) {
    if (!Object.hasOwn(raw, field)) continue;
    const value = raw[field]!,
      selected = selection[key];
    if (value === '') {
      if (
        selected !== null ||
        !['area_id', 'task_id', 'work_package_id', 'estimate_line_id'].includes(
          field,
        )
      )
        throw Error('Review every required and optional stock reference.');
    } else {
      if (
        !rawUuid(value) ||
        !selected ||
        typeof selected !== 'object' ||
        selected.id !== value.toLowerCase()
      )
        throw Error(
          'Stock fields must match the exact reviewed reference proofs.',
        );
      if (
        command.projectId === null &&
        ['area_id', 'task_id', 'work_package_id', 'estimate_line_id'].includes(
          field,
        )
      )
        throw Error('Project references require a project stock scope.');
      input[field] = value;
    }
  }
  if (Object.hasOwn(raw, 'movement_date') && raw.movement_date !== '') {
    if (!operationStockDateValid(raw.movement_date!))
      throw Error('Use a complete stock movement date.');
    // Future-date admission uses PostgreSQL current_date at delivery, not a device clock.
    input.movement_date = raw.movement_date!;
  }
  if (Object.hasOwn(raw, 'quantity')) {
    const value = operationStockFinanceDecimalSchema.parse(raw.quantity),
      q = operationStockScaled(value);
    if (q === 0n || (q < 0n && command.operation !== 'stock_adjustment'))
      throw Error(
        'Use a positive stock quantity, or a nonzero signed adjustment.',
      );
    input.quantity = value;
  }
  if (Object.hasOwn(raw, 'physical_quantity')) {
    const value = operationStockFinanceDecimalSchema.parse(
      raw.physical_quantity,
    );
    if (operationStockScaled(value) < 0n)
      throw Error('Physical stock cannot be negative.');
    input.physical_quantity = value;
  }
  if (Object.hasOwn(raw, 'received_by') && raw.received_by !== '')
    input.received_by = raw.received_by!;
  if (operationStockJsonbBytes(input) > OPERATION_STOCK_MAX_CANONICAL_BYTES)
    throw Error(
      'The canonical stock command must fit within 20,000 JSONB bytes.',
    );
  return input;
}
// Every UUID has the same JSON byte length. This key is used only for admission,
// never as a preparation, project, submission, or database identity.
const admissionKey = '11111111-1111-4111-8111-111111111111';
export const operationStockCommandSchema =
  operationStockOriginalSchema.superRefine((x, ctx) => {
    try {
      operationStockCanonicalInput(x, admissionKey);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message:
          error instanceof Error ? error.message : 'Review the stock command.',
      });
    }
  });
export type OperationStockRawForm = OperationStockForm;
