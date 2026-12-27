import { describe, expect, it } from 'vitest';
import {
  operationStructureCanonicalInput,
  operationStructureCommandSchema,
  operationStructureDateValid,
  operationStructureOriginalSchema,
} from './operation-structure-command';
import {
  OPERATION_STRUCTURE_ACTIONS,
  type OperationStructureAction,
  type OperationStructureCommand,
} from './operation-structure-types';
const id = (value: number) =>
  '00000000-0000-4000-8000-' + String(value).padStart(12, '0');
function command(
  operation: OperationStructureAction,
): OperationStructureCommand {
  const base = {
    projectId: id(1),
    target: {
      planId: id(2),
      planVersion: 7,
      revisionId: id(3),
      revisionVersion: 4,
      recordId: operation.startsWith('dependency_') ? id(4) : null,
      recordVersion: operation.startsWith('dependency_') ? 8 : 0,
      context: id(5) + ':' + 'a'.repeat(32),
    },
  };
  if (operation === 'save_work_packages')
    return {
      ...base,
      operation,
      values: {
        project_id: id(1),
        plan_id: id(2),
        area_id: '',
        scope_id: '',
        name: '  Original work package  ',
        source_type: 'manual',
        source_id: '',
        scope_state: 'in_execution',
        weight: '1.250000',
        notes: '  Original work notes\n',
      },
    };
  if (operation === 'save_project_milestones')
    return {
      ...base,
      operation,
      values: {
        project_id: id(1),
        plan_id: id(2),
        name: 'Original milestone',
        description: '  Original description\n',
        sequence: '00042',
        owner_id: '',
        planned_start: '2026-12-24',
        planned_end: '2027-01-31',
        notes: '',
      },
    };
  if (operation === 'save_project_tasks')
    return {
      ...base,
      operation,
      values: {
        project_id: id(1),
        plan_id: id(2),
        area_id: '',
        work_package_id: '',
        milestone_id: '',
        title: 'Original task',
        description: '',
        assigned_to: '',
        priority: 'normal',
        weight: '0.000001',
        planned_start: '',
        planned_end: '',
        notes: '',
      },
    };
  return { ...base, operation, values: { predecessor_id: id(6) } };
}
describe.each(OPERATION_STRUCTURE_ACTIONS)(
  '%s original preparation',
  (operation) => {
    it('retains exact strings while the submission boundary builds only the canonical input', () => {
      const value = command(operation),
        before = structuredClone(value);
      expect(operationStructureOriginalSchema.parse(value)).toEqual(before);
      expect(operationStructureCommandSchema.safeParse(value).success).toBe(
        true,
      );
      const input = operationStructureCanonicalInput(value);
      expect(input).not.toHaveProperty('target');
      expect(input).not.toHaveProperty('context');
      expect(value).toEqual(before);
      if (operation.startsWith('dependency_'))
        expect(input).toEqual({ id: id(4), version: 8, predecessor_id: id(6) });
      else expect(input).toMatchObject({ project_id: id(1), plan_id: id(2) });
    });
    it('preserves unfinished values without granting submission', () => {
      const value = command(operation);
      if ('weight' in value.values) value.values.weight = '-';
      else if ('sequence' in value.values) value.values.sequence = 'unfinished';
      else value.values.predecessor_id = '  unfinished predecessor ';
      expect(operationStructureOriginalSchema.parse(value)).toEqual(value);
      expect(operationStructureCommandSchema.safeParse(value).success).toBe(
        false,
      );
    });
    it('does not manufacture a new current draft revision when the retained target has none', () => {
      const value = command(operation);
      value.target.revisionId = null;
      value.target.revisionVersion = 0;
      expect(operationStructureOriginalSchema.safeParse(value).success).toBe(
        true,
      );
      expect(operationStructureCommandSchema.safeParse(value).success).toBe(
        false,
      );
    });
  },
);
it('keeps blank optional existing fields omitted, including dates and owner, without clearing saved values', () => {
  const value = command('save_project_milestones');
  if (value.operation !== 'save_project_milestones') throw Error('fixture');
  value.target.recordId = id(7);
  value.target.recordVersion = 9;
  value.values.planned_start = '';
  value.values.planned_end = '';
  value.values.sequence = '';
  const input = operationStructureCanonicalInput(value);
  expect(input).toMatchObject({
    id: id(7),
    version: 9,
    name: 'Original milestone',
    description: '  Original description\n',
  });
  for (const field of [
    'owner_id',
    'notes',
    'planned_start',
    'planned_end',
    'sequence',
  ])
    expect(input).not.toHaveProperty(field);
});
it('converts a valid sequence only for the canonical input and retains its original representation', () => {
  const value = command('save_project_milestones');
  expect(operationStructureCanonicalInput(value).sequence).toBe(42);
  expect(value.values).toHaveProperty('sequence', '00042');
});
it.each([
  ['1.0', 1],
  ['1e3', 1000],
  ['+1', 1],
  [' 1 ', 1],
  [' ', 0],
  ['0x10', 16],
  ['0b10', 2],
  ['0o10', 8],
] as const)(
  'preserves the existing hosted integer conversion for %s without altering its original text',
  (raw, sequence) => {
    const value = command('save_project_milestones');
    if (value.operation !== 'save_project_milestones') throw Error('fixture');
    value.values.sequence = raw;
    expect(operationStructureCanonicalInput(value).sequence).toBe(sequence);
    expect(value.values.sequence).toBe(raw);
  },
);
it.each(['-1', '1.5', 'Infinity', 'NaN', '1e309', '1000001'])(
  'retains an invalid hosted integer %s while refusing submission',
  (raw) => {
    const value = command('save_project_milestones');
    if (value.operation !== 'save_project_milestones') throw Error('fixture');
    value.values.sequence = raw;
    expect(operationStructureOriginalSchema.parse(value)).toEqual(value);
    expect(operationStructureCommandSchema.safeParse(value).success).toBe(
      false,
    );
    expect(value.values.sequence).toBe(raw);
  },
);
it.each([
  '0',
  '0.000000',
  '-1',
  '01',
  '1e3',
  '1.0000001',
  '1000000000000000000',
])(
  'retains an invalid canonical weight %s without rounding or accepting it',
  (weight) => {
    const value = command('save_project_tasks');
    if (value.operation !== 'save_project_tasks') throw Error('fixture');
    value.values.weight = weight;
    expect(operationStructureOriginalSchema.safeParse(value).success).toBe(
      true,
    );
    expect(operationStructureCommandSchema.safeParse(value).success).toBe(
      false,
    );
  },
);
it('keeps a maximum supported exact weight as text rather than a floating point number', () => {
  const value = command('save_work_packages');
  if (value.operation !== 'save_work_packages') throw Error('fixture');
  value.values.weight = '999999999999999999.999999';
  expect(operationStructureCanonicalInput(value).weight).toBe(
    value.values.weight,
  );
});
it.each(['project_id', 'plan_id'] as const)(
  'refuses a substituted %s instead of rewriting the original',
  (field) => {
    const value = command('save_project_tasks');
    if (value.operation !== 'save_project_tasks') throw Error('fixture');
    value.values[field] = id(99);
    const before = structuredClone(value);
    expect(operationStructureOriginalSchema.safeParse(value).success).toBe(
      true,
    );
    expect(() => operationStructureCanonicalInput(value)).toThrow(
      /match the original source/,
    );
    expect(value).toEqual(before);
  },
);
it('rejects payload identity overrides and inconsistent version axes', () => {
  const value = command('save_project_tasks');
  for (const candidate of [
    { ...value, values: { ...value.values, id: id(88) } },
    { ...value, values: { ...value.values, version: '99' } },
    { ...value, target: { ...value.target, recordVersion: 4 } },
    { ...value, target: { ...value.target, revisionVersion: 0 } },
    { ...value, target: { ...value.target, planVersion: 0 } },
  ])
    expect(operationStructureOriginalSchema.safeParse(candidate).success).toBe(
      false,
    );
});
it.each(OPERATION_STRUCTURE_ACTIONS)(
  'allows unchanged parent version maxima for %s while guarding the record version that actually advances',
  (operation) => {
    const value = command(operation);
    value.target.planVersion = 2147483647;
    value.target.revisionVersion = 2147483647;
    expect(operationStructureCommandSchema.safeParse(value).success).toBe(true);
    value.target.recordId = id(40);
    value.target.recordVersion = 2147483647;
    expect(operationStructureOriginalSchema.parse(value)).toEqual(value);
    expect(operationStructureCommandSchema.safeParse(value).success).toBe(
      false,
    );
  },
);
it('requires an existing selected task for dependencies and refuses a self-predecessor', () => {
  const value = command('dependency_add');
  if (value.operation !== 'dependency_add') throw Error('fixture');
  value.values.predecessor_id = value.target.recordId!;
  expect(operationStructureOriginalSchema.safeParse(value).success).toBe(true);
  expect(operationStructureCommandSchema.safeParse(value).success).toBe(false);
  expect(
    operationStructureOriginalSchema.safeParse({
      ...value,
      target: { ...value.target, recordId: null, recordVersion: 0 },
    }).success,
  ).toBe(false);
});
it('refuses an uppercase UUID spelling of the selected task as its own predecessor without rewriting it', () => {
  const value = command('dependency_remove');
  if (value.operation !== 'dependency_remove') throw Error('fixture');
  value.target.recordId = 'abcdefab-abcd-4abc-8abc-abcdefabcdef';
  value.values.predecessor_id = value.target.recordId.toUpperCase();
  const original = value.values.predecessor_id;
  expect(operationStructureOriginalSchema.parse(value)).toEqual(value);
  expect(operationStructureCommandSchema.safeParse(value).success).toBe(false);
  expect(value.values.predecessor_id).toBe(original);
});
it.each([
  '2026-02-29',
  '2028-02-30',
  '2026-13-01',
  '0000-01-01',
  '2026-12-',
  '2026-00-10',
])('does not accept the unfinished or impossible calendar date %s', (date) => {
  expect(operationStructureDateValid(date)).toBe(false);
  const value = command('save_project_milestones');
  if (value.operation !== 'save_project_milestones') throw Error('fixture');
  value.values.planned_start = date;
  expect(operationStructureOriginalSchema.safeParse(value).success).toBe(true);
  expect(operationStructureCommandSchema.safeParse(value).success).toBe(false);
});
it('accepts a real leap day and refuses explicit reversed planned dates', () => {
  expect(operationStructureDateValid('2028-02-29')).toBe(true);
  const value = command('save_project_tasks');
  if (value.operation !== 'save_project_tasks') throw Error('fixture');
  value.values.planned_start = '2028-02-29';
  value.values.planned_end = '2028-02-28';
  expect(operationStructureCommandSchema.safeParse(value).success).toBe(false);
});
it('retains multibyte original text while enforcing the actual canonical UTF-8 byte budget', () => {
  const value = command('save_project_milestones');
  if (value.operation !== 'save_project_milestones') throw Error('fixture');
  value.values.description = '界'.repeat(10000);
  value.values.notes = '界'.repeat(10000);
  expect(operationStructureOriginalSchema.safeParse(value).success).toBe(true);
  expect(() => operationStructureCanonicalInput(value)).toThrow(
    /canonical field budget/,
  );
  expect(value.values.description).toHaveLength(10000);
});

it.each([
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
] as const)(
  'keeps the canonical code-point note limit for %s within the separate byte envelope',
  (operation) => {
    const original = command(operation);
    if (!('notes' in original.values)) throw Error('fixture');
    const mixed = 'a'.repeat(9000) + '😀'.repeat(700);
    original.values.notes = mixed;
    expect(operationStructureCommandSchema.parse(original)).toEqual(original);
    expect(operationStructureCanonicalInput(original).notes).toBe(mixed);
    original.values.notes = 'a'.repeat(10001);
    expect(operationStructureCommandSchema.safeParse(original).success).toBe(
      false,
    );
  },
);
