import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  operationInspectionBytes,
  operationInspectionCreateTargetSchema,
  operationInspectionDateValid,
  operationInspectionRecordTargetSchema,
  operationInspectionScalar,
  operationInspectionUuidSchema,
} from './operation-inspection-schema';
import {
  OPERATION_INSPECTION_DECISIONS,
  OPERATION_INSPECTION_MAX_CANONICAL_BYTES,
  OPERATION_INSPECTION_MAX_ITEMS,
  OPERATION_INSPECTION_MAX_ORIGINAL_BYTES,
  OPERATION_INSPECTION_MAX_VERSION,
  OPERATION_INSPECTION_RAW_SHORT,
  OPERATION_INSPECTION_RAW_TEXT,
  OPERATION_INSPECTION_RESULTS,
  type OperationInspectionCommand,
  type OperationInspectionJson,
} from './operation-inspection-types';

const short = retainedRawString(OPERATION_INSPECTION_RAW_SHORT);
const long = retainedRawString(OPERATION_INSPECTION_RAW_TEXT);
export const operationInspectionCreateFormSchema = z
  .object({
    project_id: short,
    template_id: short,
    predecessor_id: short,
    area_id: short,
    work_package_id: short,
    inspector_id: short,
    inspection_date: short,
    notes: long,
  })
  .strict();
export const operationInspectionRawResultSchema = z
  .object({
    key: short,
    result: short,
    note: long,
  })
  .strict();
export const operationInspectionSaveFormSchema = z
  .object({
    results: z
      .array(operationInspectionRawResultSchema)
      .max(OPERATION_INSPECTION_MAX_ITEMS),
    notes: long,
  })
  .strict();
export const operationInspectionApproveFormSchema =
  operationInspectionSaveFormSchema.extend({ status: short }).strict();
/** Lookup accepts the exact bounded raw original before current write validation. */
export const operationInspectionOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        operation: z.literal('inspection_create'),
        projectId: operationInspectionUuidSchema,
        target: operationInspectionCreateTargetSchema,
        values: operationInspectionCreateFormSchema,
      })
      .strict(),
    z
      .object({
        operation: z.literal('inspection_save'),
        projectId: operationInspectionUuidSchema,
        target: operationInspectionRecordTargetSchema,
        values: operationInspectionSaveFormSchema,
      })
      .strict(),
    z
      .object({
        operation: z.literal('inspection_approve'),
        projectId: operationInspectionUuidSchema,
        target: operationInspectionRecordTargetSchema,
        values: operationInspectionApproveFormSchema,
      })
      .strict(),
  ])
  .refine(
    (value) =>
      operationInspectionBytes(value) <=
      OPERATION_INSPECTION_MAX_ORIGINAL_BYTES,
  );

/** JSONB adds a space after every object colon and every container comma.
 * Input values are only Unicode strings, positive int32 versions and arrays;
 * there is no numeric reformatting or object-order assumption in this count. */
export function operationInspectionJsonbBytes(
  value: OperationInspectionJson,
): number {
  const spaces = (part: OperationInspectionJson): number => {
    if (Array.isArray(part))
      return (
        Math.max(0, part.length - 1) +
        part.reduce<number>((sum, item) => sum + spaces(item), 0)
      );
    if (part !== null && typeof part === 'object') {
      const entries = Object.values(part);
      return (
        entries.length +
        Math.max(0, entries.length - 1) +
        entries.reduce<number>((sum, item) => sum + spaces(item), 0)
      );
    }
    return 0;
  };
  return operationInspectionBytes(value) + spaces(value);
}
const rawUuid = (value: string) =>
  operationInspectionUuidSchema.safeParse(value.toLowerCase()).success;
const textValid = (value: string, limit: number) =>
  operationInspectionScalar(value) && Array.from(value).length <= limit;
export function operationInspectionCanonicalInput(
  original: OperationInspectionCommand,
): { [key: string]: OperationInspectionJson } {
  const command = operationInspectionOriginalSchema.parse(original);
  const input: { [key: string]: OperationInspectionJson } = {};
  if (!textValid(command.values.notes, 10000))
    throw Error('Keep inspection notes within 10,000 characters.');
  if (command.values.notes !== '') input.notes = command.values.notes;
  if (command.operation === 'inspection_create') {
    const values = command.values;
    if (
      !Object.values(values).every(operationInspectionScalar) ||
      !rawUuid(values.project_id) ||
      values.project_id.toLowerCase() !== command.projectId
    )
      throw Error('Use the original inspection project and supported text.');
    input.project_id = values.project_id;
    const selections = [
      ['template_id', command.target.selection.template],
      ['predecessor_id', command.target.selection.predecessor],
      ['area_id', command.target.selection.area],
      ['work_package_id', command.target.selection.package],
      ['inspector_id', command.target.selection.inspector],
    ] as const;
    for (const [key, selection] of selections) {
      const value = values[key];
      if (value === '') {
        if (selection !== null)
          throw Error('Review every selected inspection reference.');
      } else {
        if (
          !rawUuid(value) ||
          selection === null ||
          selection.id !== value.toLowerCase()
        )
          throw Error('Review every selected inspection reference.');
        input[key] = value;
      }
    }
    if (values.inspection_date !== '') {
      if (!operationInspectionDateValid(values.inspection_date))
        throw Error(
          'Use a complete inspection date or leave it blank for the server delivery date.',
        );
      input.inspection_date = values.inspection_date;
    }
  } else {
    if (command.target.version > OPERATION_INSPECTION_MAX_VERSION)
      throw Error('The current inspection version cannot advance.');
    const rows = command.values.results;
    if (
      rows.length < 1 ||
      rows.length > OPERATION_INSPECTION_MAX_ITEMS ||
      new Set(rows.map((row) => row.key)).size !== rows.length
    )
      throw Error('Keep every original checklist item exactly once.');
    input.id = command.target.inspectionId;
    input.version = command.target.version;
    input.results = rows.map((row) => {
      if (
        !/^[a-z][a-z0-9_]{0,63}$/.test(row.key) ||
        !(OPERATION_INSPECTION_RESULTS as readonly string[]).includes(
          row.result,
        ) ||
        !textValid(row.note, 3000)
      )
        throw Error(
          'Review each checklist result and keep its note within 3,000 characters.',
        );
      return {
        key: row.key,
        result: row.result,
        ...(row.note === '' ? {} : { note: row.note }),
      };
    });
    if (command.operation === 'inspection_approve') {
      if (
        !(OPERATION_INSPECTION_DECISIONS as readonly string[]).includes(
          command.values.status,
        )
      )
        throw Error('Choose the inspection decision.');
      input.status = command.values.status;
    }
  }
  if (
    operationInspectionJsonbBytes(input) >
    OPERATION_INSPECTION_MAX_CANONICAL_BYTES
  )
    throw Error(
      'Keep the complete canonical inspection input within 100,000 bytes.',
    );
  return input;
}
export const operationInspectionCommandSchema =
  operationInspectionOriginalSchema.superRefine((command, context) => {
    try {
      operationInspectionCanonicalInput(command);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        message:
          error instanceof Error
            ? error.message
            : 'Review the original inspection fields.',
      });
    }
  });
export {
  operationInspectionCreateTargetSchema,
  operationInspectionRecordTargetSchema,
  operationInspectionTargetSchema,
} from './operation-inspection-schema';
