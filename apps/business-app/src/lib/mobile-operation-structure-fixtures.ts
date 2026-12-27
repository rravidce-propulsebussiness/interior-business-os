import type {
  OperationStructureAction,
  OperationStructureCommand,
  OperationStructureReceipt,
} from '../app/dashboard/operations/operation-structure-types';
import {
  planId,
  planOrg,
  planProject,
  planRecord,
  planDraftRevision,
  planManager,
  planSnapshot,
} from '../app/dashboard/operations/operation-plan-ui.test-fixtures';

export const user = planManager;
export const org = planOrg;
export const project = planProject;
export const plan = planRecord;
export const revision = planDraftRevision;
export const submissionId = planId(700);
export const created = planId(701);
export const snapshot = planSnapshot();
export function inputFor(
  operation: OperationStructureAction,
  editing = false,
): OperationStructureCommand {
  const record =
    operation === 'save_work_packages'
      ? snapshot.work_packages[0]!
      : operation === 'save_project_milestones'
        ? snapshot.milestones[0]!
        : snapshot.tasks[1]!;
  const existing = editing || operation.startsWith('dependency_');
  const common = {
    projectId: project,
    target: {
      planId: plan,
      planVersion: snapshot.plan.version,
      revisionId: revision,
      revisionVersion: 3,
      recordId: existing ? record.id : null,
      recordVersion: existing ? record.version : 0,
      context: org + ':' + 'a'.repeat(32),
    },
  };
  const parent = { project_id: project, plan_id: plan };
  if (operation === 'save_work_packages')
    return {
      ...common,
      operation,
      values: {
        ...parent,
        area_id: '',
        scope_id: '',
        name: '  Original package  ',
        source_type: 'manual',
        source_id: '',
        scope_state: 'in_execution',
        weight: '1.250000',
        notes: '  Original package notes\n',
      },
    };
  if (operation === 'save_project_milestones')
    return {
      ...common,
      operation,
      values: {
        ...parent,
        name: 'Original milestone',
        description: '  Original description\n',
        sequence: '00042',
        owner_id: '',
        planned_start: '',
        planned_end: '',
        notes: '  Original milestone notes\n',
      },
    };
  if (operation === 'save_project_tasks')
    return {
      ...common,
      operation,
      values: {
        ...parent,
        area_id: '',
        work_package_id: '',
        milestone_id: '',
        title: 'Original task',
        description: '  Original task description\n',
        assigned_to: '',
        priority: 'normal',
        weight: '0.000001',
        planned_start: '',
        planned_end: '',
        notes: '  Original task notes\n',
      },
    };
  return {
    ...common,
    operation,
    values: { predecessor_id: snapshot.tasks[0]!.id },
  };
}

/** Concrete canonical outcomes for transport tests. Dependency add models an
 * existing edge: only the selected task version advances. */
export function receiptFor(
  command: OperationStructureCommand,
): OperationStructureReceipt {
  const id = command.target.recordId ?? created;
  const version = command.target.recordVersion + 1;
  const base = {
    id,
    version,
    planId: plan,
    planVersion: command.target.planVersion,
    revisionId: revision,
    revisionVersion: command.target.revisionVersion,
  };
  const head = { ...structuredClone(command), ok: true as const, submissionId };
  if (command.operation === 'save_work_packages')
    return {
      ...head,
      result: {
        ...base,
        entity: 'work_packages',
        dependency: null,
        record: {
          ...snapshot.work_packages[0]!,
          id,
          version,
          name: command.values.name,
          source_type: 'manual',
          scope_state: command.values.scope_state,
          weight: command.values.weight,
          notes: command.values.notes,
        },
      },
    };
  if (command.operation === 'save_project_milestones')
    return {
      ...head,
      result: {
        ...base,
        entity: 'project_milestones',
        dependency: null,
        record: {
          ...snapshot.milestones[0]!,
          id,
          version,
          name: command.values.name,
          description: command.values.description,
          sequence: 42,
          owner_id: command.target.recordId
            ? snapshot.milestones[0]!.owner_id
            : null,
          notes: command.values.notes,
        },
      },
    };
  if (command.operation === 'save_project_tasks')
    return {
      ...head,
      result: {
        ...base,
        entity: 'project_tasks',
        dependency: null,
        record: {
          ...snapshot.tasks[1]!,
          id,
          version,
          title: command.values.title,
          description: command.values.description,
          area_id: command.target.recordId ? snapshot.tasks[1]!.area_id : null,
          work_package_id: command.target.recordId
            ? snapshot.tasks[1]!.work_package_id
            : null,
          milestone_id: command.target.recordId
            ? snapshot.tasks[1]!.milestone_id
            : null,
          assigned_to: command.target.recordId
            ? snapshot.tasks[1]!.assigned_to
            : null,
          priority: command.values.priority,
          weight: command.values.weight,
          notes: command.values.notes,
        },
      },
    };
  return {
    ...head,
    result: {
      ...base,
      entity: 'project_tasks',
      record: { ...snapshot.tasks[1]!, id, version },
      dependency: {
        predecessorId: command.values.predecessor_id,
        present: command.operation === 'dependency_add',
        record:
          command.operation === 'dependency_add'
            ? structuredClone(snapshot.dependencies[0]!)
            : null,
      },
    },
  };
}
export const input = inputFor('dependency_add');
export const receipt = receiptFor(input);
