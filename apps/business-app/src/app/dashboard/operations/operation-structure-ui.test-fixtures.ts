import { OPERATION_STRUCTURE_FIELD_POLICY } from './operation-structure-types';
import type { OperationStructureFieldSource } from './operation-structure-form';
import type {
  OperationStructureChoices,
  OperationStructureAction,
  OperationStructureSource,
  OperationStructureIdentity,
  OperationStructureReceipt,
} from './operation-structure-types';
import { newOperationStructureForm } from './operation-structure-form';
import { operationStructureCanonicalInput } from './operation-structure-command';
import {
  operationStructureCommand,
  operationStructureOriginalSource,
  type OperationStructureWorkspaceProps,
} from './operation-structure-model';
import type { OperationStructureView } from './operation-structure-native';

export const structureId = (n: number) =>
  '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
export const structureOrg = structureId(1),
  structureProject = structureId(2),
  structurePlan = structureId(3),
  structureContract = structureId(4),
  structureRevision = structureId(5),
  structureArea = structureId(6),
  structureScope = structureId(7),
  structureQuotation = structureId(8),
  structureMember = structureId(9),
  structureWork = structureId(10),
  structureMilestone = structureId(11),
  structureTask = structureId(12),
  structurePredecessor = structureId(13),
  structureOtherPlan = structureId(14);

const stamp = '2026-12-23T00:00:00Z';
const common = {
  organization_id: structureOrg,
  project_id: structureProject,
  plan_id: structurePlan,
  version: 2,
  created_by: structureMember,
  created_at: stamp,
  updated_at: stamp,
};
const target = (recordId: string | null) => ({
  planId: structurePlan,
  planVersion: 7,
  revisionId: structureRevision,
  revisionVersion: 3,
  recordId,
  recordVersion: recordId === null ? 0 : 2,
  context: structureOrg + ':' + 'a'.repeat(32),
});
export function structureWorkSource(
  creation = false,
): Extract<OperationStructureFieldSource, { entity: 'work_packages' }> {
  return {
    entity: 'work_packages',
    target: target(creation ? null : structureWork),
    fieldPolicy: OPERATION_STRUCTURE_FIELD_POLICY,
    record: creation
      ? null
      : {
          ...common,
          id: structureWork,
          name: 'Original kitchen cabinetry',
          area_id: structureArea,
          scope_id: null,
          source_type: 'manual',
          source_id: null,
          scope_state: 'in_execution',
          weight: '9007199254740993.000001',
          notes: '  Original work package notes\nSecond line  ',
        },
  };
}
export function structureMilestoneSource(
  creation = false,
): Extract<OperationStructureFieldSource, { entity: 'project_milestones' }> {
  return {
    entity: 'project_milestones',
    target: target(creation ? null : structureMilestone),
    fieldPolicy: OPERATION_STRUCTURE_FIELD_POLICY,
    record: creation
      ? null
      : {
          ...common,
          id: structureMilestone,
          name: 'Original fit-out milestone',
          description: '  Complete original milestone description  ',
          sequence: 0,
          owner_id: structureMember,
          status: 'in_progress',
          completion_percentage: '35.250000',
          planned_start: '2026-12-24',
          planned_end: '2026-12-31',
          actual_start: '2026-12-23',
          actual_end: null,
          notes: '  Original milestone notes  ',
        },
  };
}
export function structureTaskSource(
  creation = false,
): Extract<OperationStructureFieldSource, { entity: 'project_tasks' }> {
  return {
    entity: 'project_tasks',
    target: target(creation ? null : structureTask),
    fieldPolicy: OPERATION_STRUCTURE_FIELD_POLICY,
    record: creation
      ? null
      : {
          ...common,
          id: structureTask,
          title: 'Original cabinet installation',
          description: '  Complete original task description  ',
          area_id: structureArea,
          work_package_id: structureWork,
          milestone_id: structureMilestone,
          assigned_to: structureMember,
          priority: 'high',
          status: 'blocked',
          completion_percentage: '25.000000',
          weight: '9007199254740993.000001',
          block_reason: '  Awaiting the original material delivery  ',
          blocked_at: stamp,
          blocked_by: structureMember,
          planned_start: '2026-12-24',
          planned_end: '2026-12-31',
          actual_start: '2026-12-23',
          actual_end: null,
          notes: '  Original task notes\nSecond line  ',
        },
  };
}
export function structureChoices(): OperationStructureChoices {
  return {
    areas: [{ id: structureArea, label: 'Kitchen', version: 1 }],
    scopes: [
      {
        id: structureScope,
        label: 'Approved cabinetry estimate scope',
        contractId: structureContract,
        revisionId: structureId(15),
        sourceType: 'quotation',
        sourceId: structureQuotation,
      },
    ],
    commercialSources: [
      {
        contractId: structureContract,
        sourceType: 'quotation',
        sourceId: structureQuotation,
        label: 'Quotation Q-ONE',
      },
    ],
    members: [{ id: structureMember, label: 'Current eligible member' }],
    workPackages: [
      {
        id: structureWork,
        label: 'Kitchen cabinetry',
        version: 2,
        planId: structurePlan,
      },
      {
        id: structureId(16),
        label: 'Work from another plan',
        version: 1,
        planId: structureOtherPlan,
      },
    ],
    milestones: [
      {
        id: structureMilestone,
        label: 'Fit-out milestone',
        version: 2,
        planId: structurePlan,
      },
    ],
    tasks: [
      {
        id: structureTask,
        label: 'Original cabinet installation',
        version: 2,
        planId: structurePlan,
        status: 'blocked',
      },
      {
        id: structurePredecessor,
        label: 'Complete the electrical work',
        version: 4,
        planId: structurePlan,
        status: 'done',
      },
      {
        id: structureId(17),
        label: 'Task from another plan',
        version: 1,
        planId: structureOtherPlan,
        status: 'todo',
      },
    ],
    dependencies: [
      {
        id: structureId(18),
        planId: structurePlan,
        taskId: structureTask,
        predecessorId: structurePredecessor,
        version: 1,
      },
    ],
  };
}

export function structureSource(
  operation: OperationStructureAction,
  creation = false,
): OperationStructureSource {
  const source =
    operation === 'save_work_packages'
      ? structureWorkSource(creation)
      : operation === 'save_project_milestones'
        ? structureMilestoneSource(creation)
        : structureTaskSource(creation);
  const actions: OperationStructureAction[] =
    source.entity === 'project_tasks' && !creation
      ? ['save_project_tasks', 'dependency_add', 'dependency_remove']
      : [
          source.entity === 'work_packages'
            ? 'save_work_packages'
            : source.entity === 'project_milestones'
              ? 'save_project_milestones'
              : 'save_project_tasks',
        ];
  return {
    ...source,
    plan: {
      id: structurePlan,
      version: 7,
      contractId: structureContract,
      status: 'planning',
    },
    draftRevision: {
      id: structureRevision,
      number: 2,
      version: 3,
      status: 'draft',
    },
    keptReferences: [],
    actions,
    blockers: [],
  };
}
export function structureIdentity(
  operation: OperationStructureAction = 'save_project_tasks',
  mode: 'creation' | 'record' = 'record',
  local = structureId(99),
): OperationStructureIdentity {
  return {
    operation,
    projectId: structureProject,
    planId: structurePlan,
    mode,
    recordId:
      mode === 'creation'
        ? local
        : operation === 'save_work_packages'
          ? structureWork
          : operation === 'save_project_milestones'
            ? structureMilestone
            : structureTask,
  };
}
export function structureWorkspace(
  operation: OperationStructureAction = 'save_project_tasks',
): OperationStructureWorkspaceProps {
  const source = structureSource(operation);
  return {
    organizationId: structureOrg,
    projectId: structureProject,
    entity: source.entity,
    access: {
      schemaVersion: 1,
      complete: true,
      view: true,
      executionView: true,
      submit: true,
    },
    creations: [structureSource(operation, true)],
    sources: [source],
    choices: structureChoices(),
    reason: null,
  };
}
export function structureView(
  identity = structureIdentity(),
): OperationStructureView {
  const currentSource = structureSource(
    identity.operation,
    identity.mode === 'creation',
  );
  const currentValues = newOperationStructureForm(
    identity.operation,
    identity.projectId,
    identity.planId,
    currentSource,
  );
  const values = structuredClone(currentValues);
  if ('name' in values && !values.name)
    values.name = '  New independent structure record  ';
  if ('title' in values && !values.title)
    values.title = '  New independent task  ';
  if ('predecessor_id' in values) values.predecessor_id = structurePredecessor;
  const currentChoices = structureChoices();
  return {
    supported: true,
    ...identity,
    token: 'a'.repeat(64),
    target: currentSource.target,
    currentTarget: currentSource.target,
    values,
    currentValues,
    source: operationStructureOriginalSource(currentSource),
    currentSource,
    currentChoices,
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit: !!operationStructureCommand(
      identity.operation,
      identity.projectId,
      currentSource.target,
      values,
      currentSource,
      currentChoices,
    ),
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export const structureSubmission = structureId(101);
export function structureReceipt(
  view = structureView(),
  submissionId = structureSubmission,
): OperationStructureReceipt {
  const command = operationStructureCommand(
    view.operation,
    view.projectId,
    view.target,
    view.values!,
  );
  if (!command) throw Error('The fixture needs a canonical original.');
  const base =
    view.source.record ??
    (view.source.entity === 'work_packages'
      ? structureWorkSource().record!
      : view.source.entity === 'project_milestones'
        ? structureMilestoneSource().record!
        : structureTaskSource().record!);
  const record = structuredClone(base);
  if (view.mode === 'creation') {
    record.id = structureId(102);
    if ('area_id' in record) record.area_id = null;
    if ('scope_id' in record) {
      record.scope_id = null;
      record.source_id = null;
    }
    if ('description' in record) {
      record.description = '';
      record.planned_start = null;
      record.planned_end = null;
      record.actual_start = null;
      record.actual_end = null;
      record.completion_percentage = '0';
    }
    if ('sequence' in record) {
      record.sequence = 0;
      record.owner_id = null;
      record.status = 'not_started';
    }
    if ('assigned_to' in record) {
      record.assigned_to = null;
      record.work_package_id = null;
      record.milestone_id = null;
      record.status = 'todo';
      record.block_reason = '';
      record.blocked_at = null;
      record.blocked_by = null;
    }
    record.notes = '';
  }
  if (!view.operation.startsWith('dependency_')) {
    const input = operationStructureCanonicalInput(command);
    for (const [key, value] of Object.entries(input)) {
      if (key !== 'id' && key !== 'version')
        (record as Record<string, unknown>)[key] = value;
    }
    if ('scope_id' in record && record.scope_id) {
      const scope = view.currentChoices.scopes?.find(
        (item) => item.id === record.scope_id,
      );
      if (scope) {
        record.source_type = scope.sourceType;
        record.source_id = scope.sourceId;
      }
    }
  }
  record.version = view.target.recordVersion + 1;
  record.updated_at = '2026-12-24T00:00:00Z';
  return {
    ...command,
    ok: true,
    submissionId,
    result: {
      id: record.id,
      entity: view.source.entity,
      version: record.version,
      planId: view.target.planId,
      planVersion: view.target.planVersion,
      revisionId: view.target.revisionId!,
      revisionVersion: view.target.revisionVersion,
      record,
      dependency:
        'predecessor_id' in command.values
          ? {
              predecessorId: command.values.predecessor_id,
              present: view.operation === 'dependency_add',
              record:
                view.operation === 'dependency_add'
                  ? {
                      id: structureId(18),
                      organization_id: structureOrg,
                      project_id: structureProject,
                      task_id: structureTask,
                      predecessor_id: command.values.predecessor_id,
                      version: 1,
                      created_by: structureMember,
                      created_at: stamp,
                      updated_at: stamp,
                    }
                  : null,
            }
          : null,
    },
  };
}
