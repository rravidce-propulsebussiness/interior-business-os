import { z } from 'zod';
import {
  operationSnagAssignTargetSchema,
  operationSnagBytes,
  operationSnagCreateTargetSchema,
  operationSnagRecordTargetSchema,
  operationSnagScalar,
  operationSnagTransitionActionSchema,
  operationSnagUuidSchema,
} from './operation-snag-schema';
import {
  OPERATION_SNAG_MAX_CANONICAL_BYTES,
  OPERATION_SNAG_MAX_ORIGINAL_BYTES,
  OPERATION_SNAG_MAX_VERSION,
  OPERATION_SNAG_PRIORITIES,
  OPERATION_SNAG_RAW_SHORT,
  OPERATION_SNAG_RAW_TEXT,
  type OperationSnagCommand,
} from './operation-snag-types';
// Durable raw limits use UTF-16 code units, matching browser fields and native
// storage. Zod's string max counts Unicode code points in the pinned version.
const short = z
    .string()
    .refine((value) => value.length <= OPERATION_SNAG_RAW_SHORT),
  long = z.string().refine((value) => value.length <= OPERATION_SNAG_RAW_TEXT);
export const operationSnagCreateFormSchema = z
  .object({
    project_id: short,
    title: long,
    description: long,
    priority: short,
  })
  .strict();
export const operationSnagAssignFormSchema = z
  .object({ assigned_to: short, vendor_id: short })
  .strict();
export const operationSnagTransitionFormSchema = z
  .object({ status: short, resolution: long, verification: long })
  .strict();
/** Receipt lookup accepts the exact bounded original before checking current write authority. */
export const operationSnagOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        operation: z.literal('snag_create'),
        projectId: operationSnagUuidSchema,
        target: operationSnagCreateTargetSchema,
        values: operationSnagCreateFormSchema,
      })
      .strict(),
    z
      .object({
        operation: z.literal('snag_assign'),
        projectId: operationSnagUuidSchema,
        target: operationSnagAssignTargetSchema,
        values: operationSnagAssignFormSchema,
      })
      .strict(),
    z
      .object({
        operation: operationSnagTransitionActionSchema,
        projectId: operationSnagUuidSchema,
        target: operationSnagRecordTargetSchema,
        values: operationSnagTransitionFormSchema,
      })
      .strict(),
  ])
  .refine(
    (value) => operationSnagBytes(value) <= OPERATION_SNAG_MAX_ORIGINAL_BYTES,
  );
export type OperationSnagCanonicalInput = Record<string, string | number>;
/** The canonical snag input is flat strings plus an int32 version. JSONB adds one
 * space per colon and comma; no numeric or object-order normalization is needed. */
export function operationSnagJsonbBytes(
  value: OperationSnagCanonicalInput,
): number {
  const count = Object.keys(value).length;
  return operationSnagBytes(value) + count + Math.max(0, count - 1);
}
const rawUuid = (value: string) =>
  operationSnagUuidSchema.safeParse(value.toLowerCase()).success;
export function operationSnagCanonicalInput(
  original: OperationSnagCommand,
): OperationSnagCanonicalInput {
  const command = operationSnagOriginalSchema.parse(original),
    input: OperationSnagCanonicalInput = {};
  if (!Object.values(command.values).every(operationSnagScalar))
    throw Error(
      'Use supported text without NUL or incomplete Unicode characters.',
    );
  if (command.operation === 'snag_create') {
    const value = command.values,
      title = value.title.trim();
    if (
      !rawUuid(value.project_id) ||
      value.project_id.toLowerCase() !== command.projectId
    )
      throw Error('Use the original snag project.');
    if (
      title.length < 1 ||
      title.length > 200 ||
      value.description.length > 3000
    )
      throw Error(
        'Use a title within 200 characters and a description within 3,000 characters.',
      );
    if (
      !(OPERATION_SNAG_PRIORITIES as readonly string[]).includes(value.priority)
    )
      throw Error('Choose a snag priority.');
    input.project_id = value.project_id;
    input.title = title;
    input.description = value.description;
    input.priority = value.priority;
  } else {
    if (command.target.version > OPERATION_SNAG_MAX_VERSION)
      throw Error('The current snag version cannot advance.');
    input.id = command.target.snagId;
    input.version = command.target.version;
    if (command.operation === 'snag_assign') {
      const pairs = [
        ['assigned_to', command.target.selection.member],
        ['vendor_id', command.target.selection.vendor],
      ] as const;
      for (const [key, proof] of pairs) {
        const raw = command.values[key];
        if (raw === '') {
          if (proof !== null)
            throw Error('Review the exact selected snag references.');
        } else {
          if (!rawUuid(raw) || proof?.id !== raw.toLowerCase())
            throw Error('Review the exact selected snag references.');
          input[key] = raw;
        }
      }
      if (!input.assigned_to && !input.vendor_id)
        throw Error('Choose a member or vendor, or both.');
    } else {
      if (command.values.status !== command.operation.slice(5))
        throw Error('Keep the action’s original snag status.');
      input.status = command.values.status;
      for (const key of ['resolution', 'verification'] as const) {
        const raw = command.values[key];
        if (Array.from(raw).length > 10000)
          throw Error(
            'Keep each new evidence field within 10,000 characters; an empty field preserves existing evidence.',
          );
        if (raw !== '') input[key] = raw;
      }
      const required =
        command.operation === 'snag_ready_for_review'
          ? 'resolution'
          : ['snag_verified', 'snag_closed', 'snag_reopened'].includes(
                command.operation,
              )
            ? 'verification'
            : null;
      if (required) {
        const raw = command.values[required];
        if (
          raw.trim().length === 0 ||
          Array.from(raw.replace(/^ +| +$/g, '')).length < 3
        )
          throw Error(
            'Enter the required resolution or verification evidence with at least three characters.',
          );
      }
    }
  }
  if (operationSnagJsonbBytes(input) > OPERATION_SNAG_MAX_CANONICAL_BYTES)
    throw Error('Keep the complete canonical snag input within 20,000 bytes.');
  return input;
}
export const operationSnagCommandSchema =
  operationSnagOriginalSchema.superRefine((value, context) => {
    try {
      operationSnagCanonicalInput(value);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        message:
          error instanceof Error ? error.message : 'Review the snag command.',
      });
    }
  });
export {
  operationSnagActionSchema,
  operationSnagIdentitySchema,
  operationSnagTargetSchema,
  operationSnagUuidSchema,
} from './operation-snag-schema';
