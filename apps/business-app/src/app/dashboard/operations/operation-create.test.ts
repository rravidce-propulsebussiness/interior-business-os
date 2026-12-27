import { describe, expect, it } from 'vitest';
import { parseOperationCreation } from './operation-create';

const project = '11111111-1111-4111-8111-111111111111';
const plan = '22222222-2222-4222-8222-222222222222';
const task = {
  section: 'operation_create',
  projectId: project,
  values: {
    action: 'save_project_tasks',
    input: {
      project_id: project,
      plan_id: plan,
      title: 'Prepare site',
      priority: 'normal',
      weight: '1',
    },
  },
};

describe('offline operation creation', () => {
  it('retains the original scoped creation using canonical field validation', () => {
    expect(parseOperationCreation(task)).toEqual(task);
    expect(
      parseOperationCreation({
        ...task,
        values: {
          action: 'handover_create',
          input: { plan_id: plan, template_id: plan },
        },
      }).projectId,
    ).toBe(project);
  });

  it('rejects cross-project, replacement, approval and invalid fields', () => {
    expect(() =>
      parseOperationCreation({ ...task, projectId: plan }),
    ).toThrow();
    expect(() =>
      parseOperationCreation({
        ...task,
        values: {
          ...task.values,
          input: { ...task.values.input, id: plan, version: 1 },
        },
      }),
    ).toThrow();
    expect(() =>
      parseOperationCreation({
        ...task,
        values: { action: 'handover_approve', input: { id: plan, version: 1 } },
      }),
    ).toThrow();
    expect(() =>
      parseOperationCreation({
        ...task,
        values: { ...task.values, input: { ...task.values.input, title: '' } },
      }),
    ).toThrow();
  });
});
