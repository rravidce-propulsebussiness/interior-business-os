import { expect, it } from 'vitest';
import { operationPlanSnapshotSchema } from './operation-plan-schema';
import { OPERATION_PLAN_MAX_SNAPSHOT_BYTES } from './operation-plan-types';
import { planSnapshot } from './operation-plan-ui.test-fixtures';
import { operationStructureCanonicalInput } from './operation-structure-command';
import type { OperationStructureCommand } from './operation-structure-types';

it.each([
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
] as const)(
  'keeps a valid %s padded physical title readable in a later plan snapshot',
  (operation) => {
    const snapshot = planSnapshot();
    const original = ' '.repeat(700) + '😀'.repeat(200) + ' '.repeat(700);
    const parent = {
      project_id: snapshot.plan.project_id,
      plan_id: snapshot.plan.id,
    };
    const base = {
      projectId: snapshot.plan.project_id,
      target: {
        planId: snapshot.plan.id,
        planVersion: snapshot.plan.version,
        revisionId: '11111111-1111-4111-8111-111111111111',
        revisionVersion: 1,
        recordId: null,
        recordVersion: 0,
        context: snapshot.plan.organization_id + ':' + 'a'.repeat(32),
      },
    };
    let command: OperationStructureCommand;
    if (operation === 'save_work_packages')
      command = {
        ...base,
        operation,
        values: {
          ...parent,
          name: original,
          area_id: '',
          scope_id: '',
          source_type: 'manual',
          source_id: '',
          scope_state: 'in_execution',
          weight: '1',
          notes: '',
        },
      };
    else if (operation === 'save_project_milestones')
      command = {
        ...base,
        operation,
        values: {
          ...parent,
          name: original,
          description: '',
          sequence: '',
          owner_id: '',
          planned_start: '',
          planned_end: '',
          notes: '',
        },
      };
    else
      command = {
        ...base,
        operation,
        values: {
          ...parent,
          title: original,
          description: '',
          area_id: '',
          work_package_id: '',
          milestone_id: '',
          assigned_to: '',
          priority: 'normal',
          weight: '1',
          planned_start: '',
          planned_end: '',
          notes: '',
        },
      };
    const input = operationStructureCanonicalInput(command);
    if (operation === 'save_work_packages')
      snapshot.work_packages[0]!.name = String(input.name);
    else if (operation === 'save_project_milestones')
      snapshot.milestones[0]!.name = String(input.name);
    else snapshot.tasks[0]!.title = String(input.title);
    expect(operationPlanSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(input[operation === 'save_project_tasks' ? 'title' : 'name']).toBe(
      original,
    );
  },
);
it('reads existing longer canonical descriptions without discarding their original text', () => {
  const snapshot = planSnapshot();
  snapshot.tasks[0]!.description =
    '  ' + 'Historical task detail '.repeat(2000) + '\n';
  snapshot.milestones[0]!.notes = 'Recorded note '.repeat(2000);
  expect(operationPlanSnapshotSchema.parse(snapshot)).toEqual(snapshot);
});
it('retains the complete snapshot byte limit when individual physical text is longer', () => {
  const snapshot = planSnapshot();
  snapshot.tasks[0]!.description = 'x'.repeat(
    OPERATION_PLAN_MAX_SNAPSHOT_BYTES,
  );
  expect(operationPlanSnapshotSchema.safeParse(snapshot).success).toBe(false);
});
it.each([' '.repeat(700), ' '.repeat(700) + '😀'.repeat(201)])(
  'does not loosen the actual canonical trimmed title constraint',
  (title) => {
    const snapshot = planSnapshot();
    snapshot.tasks[0]!.title = title;
    expect(operationPlanSnapshotSchema.safeParse(snapshot).success).toBe(false);
  },
);
