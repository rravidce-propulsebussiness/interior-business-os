import { describe, expect, it } from 'vitest';
import {
  editOperationStructureField,
  newOperationStructureForm,
  operationStructureEffectiveOptional,
  parseOperationStructureForm,
} from './operation-structure-form';
import {
  structureMilestoneSource,
  structurePlan,
  structureProject,
  structureTaskSource,
  structureWorkSource,
  structureId,
} from './operation-structure-ui.test-fixtures';

describe('structure raw preparations', () => {
  it('keeps the existing hosted creation defaults without assigning optional references or dates', () => {
    expect(
      newOperationStructureForm(
        'save_work_packages',
        structureProject,
        structurePlan,
        structureWorkSource(true),
      ),
    ).toEqual({
      project_id: structureProject,
      plan_id: structurePlan,
      area_id: '',
      scope_id: '',
      name: '',
      source_type: 'manual',
      source_id: '',
      scope_state: 'in_execution',
      weight: '1',
      notes: '',
    });
    const milestone = newOperationStructureForm(
      'save_project_milestones',
      structureProject,
      structurePlan,
      structureMilestoneSource(true),
    );
    expect(milestone.sequence).toBe('');
    expect(milestone.owner_id).toBe('');
    expect(milestone.planned_start).toBe('');
    expect(milestone.planned_end).toBe('');
    const task = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      structureTaskSource(true),
    );
    expect(task).toMatchObject({
      priority: 'normal',
      weight: '1',
      assigned_to: '',
      area_id: '',
      work_package_id: '',
      milestone_id: '',
      planned_start: '',
      planned_end: '',
    });
  });
  it('keeps precision, zero sequence and original whitespace when seeding editable fields', () => {
    const work = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      structureWorkSource(),
    );
    expect(work.weight).toBe('9007199254740993.000001');
    expect(work.notes).toBe('  Original work package notes\nSecond line  ');
    expect(
      newOperationStructureForm(
        'save_project_milestones',
        structureProject,
        structurePlan,
        structureMilestoneSource(),
      ).sequence,
    ).toBe('0');
    const task = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      structureTaskSource(),
    );
    expect(task.weight).toBe(work.weight);
    expect(task.description).toBe('  Complete original task description  ');
    expect(task).not.toHaveProperty('status');
    expect(task).not.toHaveProperty('completion_percentage');
    expect(task).not.toHaveProperty('block_reason');
  });
  it('makes each seed independent without rebasing an existing preparation when the source changes', () => {
    const source = structureTaskSource();
    const original = structuredClone(source);
    const a = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    const b = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    a.notes = '  unfinished first preparation  ';
    a.planned_start = '2026-02-';
    source.record!.notes = 'New server notes';
    source.record!.weight = '2.5';
    const c = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    expect(a.notes).toBe('  unfinished first preparation  ');
    expect(a.planned_start).toBe('2026-02-');
    expect(a.weight).toBe(original.record!.weight);
    expect(b.notes).toBe(original.record!.notes);
    expect(c.notes).toBe('New server notes');
    expect(c.weight).toBe('2.5');
    expect(original.record!.notes).toBe('  Original task notes\nSecond line  ');
  });
  it('rejects a record from another project, plan or entity and cannot create a dependency against a local task draft', () => {
    const source = structureTaskSource();
    expect(() =>
      newOperationStructureForm(
        'save_project_tasks',
        structureId(99),
        structurePlan,
        source,
      ),
    ).toThrow('different project or plan');
    expect(() =>
      newOperationStructureForm(
        'save_project_tasks',
        structureProject,
        structureId(99),
        source,
      ),
    ).toThrow('different project or plan');
    expect(() =>
      newOperationStructureForm(
        'save_project_milestones',
        structureProject,
        structurePlan,
        source,
      ),
    ).toThrow('record type');
    expect(() =>
      newOperationStructureForm(
        'dependency_add',
        structureProject,
        structurePlan,
        structureTaskSource(true),
      ),
    ).toThrow('record type');
    expect(
      newOperationStructureForm(
        'dependency_remove',
        structureProject,
        structurePlan,
        source,
      ),
    ).toEqual({ predecessor_id: '' });
  });
  it.each(['00042', '1.0', '1e3', '+1', ' 1 ', '-', 'unfinished', ''])(
    'retains sequence %j before canonical submission',
    (sequence) => {
      const values = newOperationStructureForm(
        'save_project_milestones',
        structureProject,
        structurePlan,
        structureMilestoneSource(),
      );
      const copy = structuredClone(values);
      const changed = editOperationStructureField(
        'save_project_milestones',
        values,
        'sequence',
        sequence,
      );
      expect(changed).toEqual({ ...copy, sequence });
      expect(values).toEqual(copy);
    },
  );
  it('retains invalid decimals, dates, missing choices and blank notes without copying or normalizing nearby fields', () => {
    const source = structureTaskSource();
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    let next = editOperationStructureField(
      'save_project_tasks',
      values,
      'weight',
      '0001.0000007',
    )!;
    next = editOperationStructureField(
      'save_project_tasks',
      next,
      'planned_start',
      '2026-02-',
    )!;
    next = editOperationStructureField(
      'save_project_tasks',
      next,
      'assigned_to',
      ' unfinished person ',
    )!;
    next = editOperationStructureField(
      'save_project_tasks',
      next,
      'notes',
      '',
    )!;
    expect(next).toMatchObject({
      weight: '0001.0000007',
      planned_start: '2026-02-',
      assigned_to: ' unfinished person ',
      notes: '',
    });
    expect(values.weight).toBe('9007199254740993.000001');
    expect(source.record!.notes).toBe(values.notes);
    expect(next).not.toHaveProperty('status');
  });
  it('updates only the selected scope field, preserving the entered commercial original', () => {
    const values = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      structureWorkSource(),
    );
    values.source_type = 'unfinished source';
    values.source_id = '  original reference  ';
    const next = editOperationStructureField(
      'save_work_packages',
      values,
      'scope_id',
      structureId(50),
    );
    expect(next).toEqual({ ...values, scope_id: structureId(50) });
  });
  it('holds malformed shapes and cannot edit the pinned project or plan through a raw field update', () => {
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      structureTaskSource(),
    );
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        'project_id',
        structureId(90),
      ),
    ).toBeNull();
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        'plan_id',
        structureId(91),
      ),
    ).toBeNull();
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        'status',
        'done',
      ),
    ).toBeNull();
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        '__proto__',
        'value',
      ),
    ).toBeNull();
    expect(
      parseOperationStructureForm('save_project_tasks', {
        ...values,
        weight: 1,
      }),
    ).toBeNull();
    expect(
      parseOperationStructureForm('save_project_tasks', {
        ...values,
        target: {},
      }),
    ).toBeNull();
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        'planned_end',
        'x'.repeat(129),
      ),
    ).toBeNull();
    expect(
      editOperationStructureField(
        'save_project_tasks',
        values,
        'notes',
        'x'.repeat(16000),
      ),
    ).not.toBeNull();
  });
  it('previews blank optional fields against the original source without treating whitespace as blank or losing zero', () => {
    expect(operationStructureEffectiveOptional('', '2026-12-24')).toBe(
      '2026-12-24',
    );
    expect(operationStructureEffectiveOptional('', structureId(55))).toBe(
      structureId(55),
    );
    expect(operationStructureEffectiveOptional('', 0)).toBe('0');
    expect(operationStructureEffectiveOptional('', null)).toBe('');
    expect(operationStructureEffectiveOptional('  ', 'Original notes')).toBe(
      '  ',
    );
    expect(operationStructureEffectiveOptional('2026-02-', '2026-12-24')).toBe(
      '2026-02-',
    );
  });
});
