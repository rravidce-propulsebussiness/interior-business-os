import {
  operationStructureDependencyFormSchema,
  operationStructureMilestoneFormSchema,
  operationStructureTaskFormSchema,
  operationStructureWorkFormSchema,
} from './operation-structure-command';
import type {
  OperationStructureAction,
  OperationStructureDependencyForm,
  OperationStructureForm,
  OperationStructureMilestone,
  OperationStructureMilestoneForm,
  OperationStructureSource,
  OperationStructureTask,
  OperationStructureTaskForm,
  OperationStructureWork,
  OperationStructureWorkForm,
} from './operation-structure-types';

/** The fields only need the selected entity record, not a current workspace grant. */
export type OperationStructureRecordEvidence =
  | { entity: 'work_packages'; record: OperationStructureWork | null }
  | { entity: 'project_milestones'; record: OperationStructureMilestone | null }
  | { entity: 'project_tasks'; record: OperationStructureTask | null };

export type OperationStructureSourceEvidence =
  OperationStructureRecordEvidence &
    Pick<OperationStructureSource, 'fieldPolicy'>;
/** Local editor wrapper; public originals carry their target separately. */
export type OperationStructureFieldSource = OperationStructureSourceEvidence &
  Pick<OperationStructureSource, 'target'>;

export function parseOperationStructureForm(
  operation: OperationStructureAction,
  value: unknown,
): OperationStructureForm | null {
  if (
    ![
      'save_work_packages',
      'save_project_milestones',
      'save_project_tasks',
      'dependency_add',
      'dependency_remove',
    ].includes(operation)
  )
    return null;
  const result = (
    operation === 'save_work_packages'
      ? operationStructureWorkFormSchema
      : operation === 'save_project_milestones'
        ? operationStructureMilestoneFormSchema
        : operation === 'save_project_tasks'
          ? operationStructureTaskFormSchema
          : operationStructureDependencyFormSchema
  ).safeParse(value);
  return result.success ? result.data : null;
}

export function newOperationStructureForm(
  operation: 'save_work_packages',
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureWorkForm;
export function newOperationStructureForm(
  operation: 'save_project_milestones',
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureMilestoneForm;
export function newOperationStructureForm(
  operation: 'save_project_tasks',
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureTaskForm;
export function newOperationStructureForm(
  operation: 'dependency_add' | 'dependency_remove',
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureDependencyForm;
export function newOperationStructureForm(
  operation: OperationStructureAction,
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureForm;
/** Called only when an explicit new preparation is opened. A later source read
 * must not replace the user's raw form with another call to this seed helper. */
export function newOperationStructureForm(
  operation: OperationStructureAction,
  projectId: string,
  planId: string,
  source: OperationStructureRecordEvidence,
): OperationStructureForm {
  if (
    source.record &&
    (source.record.project_id !== projectId || source.record.plan_id !== planId)
  )
    throw Error('The saved record belongs to a different project or plan.');
  const common = { project_id: projectId, plan_id: planId };
  if (operation === 'save_work_packages' && source.entity === 'work_packages') {
    const row = source.record;
    return {
      ...common,
      area_id: row?.area_id ?? '',
      scope_id: row?.scope_id ?? '',
      name: row?.name ?? '',
      source_type: row?.source_type ?? 'manual',
      source_id: row?.source_id ?? '',
      scope_state: row?.scope_state ?? 'in_execution',
      weight: row?.weight ?? '1',
      notes: row?.notes ?? '',
    };
  }
  if (
    operation === 'save_project_milestones' &&
    source.entity === 'project_milestones'
  ) {
    const row = source.record;
    return {
      ...common,
      name: row?.name ?? '',
      description: row?.description ?? '',
      sequence: row ? String(row.sequence) : '',
      owner_id: row?.owner_id ?? '',
      planned_start: row?.planned_start ?? '',
      planned_end: row?.planned_end ?? '',
      notes: row?.notes ?? '',
    };
  }
  if (operation === 'save_project_tasks' && source.entity === 'project_tasks') {
    const row = source.record;
    return {
      ...common,
      area_id: row?.area_id ?? '',
      work_package_id: row?.work_package_id ?? '',
      milestone_id: row?.milestone_id ?? '',
      title: row?.title ?? '',
      description: row?.description ?? '',
      assigned_to: row?.assigned_to ?? '',
      priority: row?.priority ?? 'normal',
      weight: row?.weight ?? '1',
      planned_start: row?.planned_start ?? '',
      planned_end: row?.planned_end ?? '',
      notes: row?.notes ?? '',
    };
  }
  if (
    (operation === 'dependency_add' || operation === 'dependency_remove') &&
    source.entity === 'project_tasks' &&
    source.record
  )
    return { predecessor_id: '' };
  throw Error('This preparation does not match the selected record type.');
}

/** Raw updates never use the canonical payload conversion. In particular,
 * sequence, weights, dates and whitespace remain exactly as entered. */
export function editOperationStructureField(
  operation: OperationStructureAction,
  original: OperationStructureForm,
  key: string,
  value: string,
): OperationStructureForm | null {
  const form = parseOperationStructureForm(operation, original);
  if (
    !form ||
    key === 'project_id' ||
    key === 'plan_id' ||
    !Object.hasOwn(form, key)
  )
    return null;
  return parseOperationStructureForm(operation, { ...form, [key]: value });
}

/** Preview the canonical keep-existing rule without modifying the raw original.
 * Eligibility and submission validation still require a complete current source. */
export function operationStructureEffectiveOptional(
  raw: string,
  saved: string | number | null | undefined,
): string {
  return raw === '' ? (saved == null ? '' : String(saved)) : raw;
}
