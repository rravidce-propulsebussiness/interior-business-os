import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import { parseOperationCommand } from '@business-os/core/operations-command';
import {
  OPERATION_STRUCTURE_MAX_ORIGINAL_BYTES,
  OPERATION_STRUCTURE_MAX_VERSION,
  type OperationStructureCommand,
} from './operation-structure-types';

const uuid = z.uuid().refine((value) => value === value.toLowerCase());
const integer = z.number().int().min(0).max(2147483647);
const short = retainedRawString(128);
const long = retainedRawString(16000);
const scalar = (value: string) =>
  Array.from(value).every((character) => {
    const code = character.codePointAt(0)!;
    return code !== 0 && !(code >= 0xd800 && code <= 0xdfff);
  });
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;
export const operationStructureTargetSchema = z
  .object({
    planId: uuid,
    planVersion: integer.positive(),
    revisionId: uuid.nullable(),
    revisionVersion: integer,
    recordId: uuid.nullable(),
    recordVersion: integer,
    context: z
      .string()
      .regex(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
      ),
  })
  .strict()
  .refine(
    (target) =>
      (target.revisionId === null
        ? target.revisionVersion === 0
        : target.revisionVersion > 0) &&
      (target.recordId === null
        ? target.recordVersion === 0
        : target.recordVersion > 0),
  );
export const operationStructureWorkFormSchema = z
  .object({
    project_id: short,
    plan_id: short,
    area_id: short,
    scope_id: short,
    name: long,
    source_type: short,
    source_id: short,
    scope_state: short,
    weight: short,
    notes: long,
  })
  .strict();
export const operationStructureMilestoneFormSchema = z
  .object({
    project_id: short,
    plan_id: short,
    name: long,
    description: long,
    sequence: short,
    owner_id: short,
    planned_start: short,
    planned_end: short,
    notes: long,
  })
  .strict();
export const operationStructureTaskFormSchema = z
  .object({
    project_id: short,
    plan_id: short,
    area_id: short,
    work_package_id: short,
    milestone_id: short,
    title: long,
    description: long,
    assigned_to: short,
    priority: short,
    weight: short,
    planned_start: short,
    planned_end: short,
    notes: long,
  })
  .strict();
export const operationStructureDependencyFormSchema = z
  .object({
    predecessor_id: short,
  })
  .strict();
const identity = { projectId: uuid, target: operationStructureTargetSchema };
/** Preserve unfinished strings and the exact original before current validation. */
export const operationStructureOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        ...identity,
        operation: z.literal('save_work_packages'),
        values: operationStructureWorkFormSchema,
      })
      .strict(),
    z
      .object({
        ...identity,
        operation: z.literal('save_project_milestones'),
        values: operationStructureMilestoneFormSchema,
      })
      .strict(),
    z
      .object({
        ...identity,
        operation: z.literal('save_project_tasks'),
        values: operationStructureTaskFormSchema,
      })
      .strict(),
    z
      .object({
        ...identity,
        operation: z.literal('dependency_add'),
        values: operationStructureDependencyFormSchema,
      })
      .strict(),
    z
      .object({
        ...identity,
        operation: z.literal('dependency_remove'),
        values: operationStructureDependencyFormSchema,
      })
      .strict(),
  ])
  .refine(
    (command) =>
      (command.operation.startsWith('save_') ||
        command.target.recordId !== null) &&
      bytes(command) <= OPERATION_STRUCTURE_MAX_ORIGINAL_BYTES,
  );

export function operationStructureDateValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
  );
}
/** Only this submission boundary converts a numeric field. Blank optional fields
 * follow the existing hosted payload behavior; raw preparation is never changed. */
export function operationStructureCanonicalInput(
  command: OperationStructureCommand,
) {
  const value = operationStructureOriginalSchema.parse(command);
  const target = value.target;
  if (
    !target.revisionId ||
    target.recordVersion > OPERATION_STRUCTURE_MAX_VERSION
  )
    throw Error(
      'Review a current draft plan revision and writable record version before changing its structure.',
    );
  if (!Object.values(value.values).every(scalar))
    throw Error('The original fields contain unsupported text.');
  const input: Record<string, string | number> = {};
  for (const [key, raw] of Object.entries(value.values)) {
    if (raw === '') continue;
    if (key === 'sequence') {
      const sequence = Number(raw);
      if (!Number.isInteger(sequence) || sequence < 0 || sequence > 1000000)
        throw Error('Enter a whole milestone sequence from 0 to 1000000.');
      input[key] = sequence;
    } else input[key] = raw;
  }
  if (
    'project_id' in value.values &&
    (value.values.project_id !== value.projectId ||
      value.values.plan_id !== target.planId)
  )
    throw Error(
      'The project and execution plan must match the original source.',
    );
  if (target.recordId !== null) {
    input.id = target.recordId;
    input.version = target.recordVersion;
  }
  if (
    'weight' in value.values &&
    (!/^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/.test(value.values.weight) ||
      /^0(?:\.0+)?$/.test(value.values.weight))
  )
    throw Error(
      'Enter a positive exact weight with at most six decimal places.',
    );
  for (const key of ['name', 'title']) {
    const text = input[key];
    if (
      typeof text === 'string' &&
      Array.from(text.replace(/^ +| +$/g, '')).length > 200
    )
      throw Error('Keep the name or title within 200 characters.');
  }
  for (const key of ['planned_start', 'planned_end']) {
    const date = input[key];
    if (typeof date === 'string' && !operationStructureDateValid(date))
      throw Error('Enter a complete valid planned date.');
  }
  if (
    typeof input.planned_start === 'string' &&
    typeof input.planned_end === 'string' &&
    input.planned_end < input.planned_start
  )
    throw Error('The planned end cannot precede the planned start.');
  if (
    'predecessor_id' in value.values &&
    value.values.predecessor_id.toLowerCase() === target.recordId
  )
    throw Error('A task cannot be its own predecessor.');
  const parsed = parseOperationCommand({ action: value.operation, input });
  const budget = value.operation.startsWith('save_') ? 60000 : 15000;
  // The canonical object is flat. PostgreSQL JSONB adds one space after each
  // colon and comma compared with JSON.stringify's compact representation.
  if (bytes(parsed.input) + Object.keys(parsed.input).length * 2 - 1 > budget)
    throw Error('The original command exceeds the canonical field budget.');
  return parsed.input;
}
export const operationStructureCommandSchema =
  operationStructureOriginalSchema.refine((value) => {
    try {
      operationStructureCanonicalInput(value);
      return true;
    } catch {
      return false;
    }
  }, 'Check the original fields and current draft plan revision.');
