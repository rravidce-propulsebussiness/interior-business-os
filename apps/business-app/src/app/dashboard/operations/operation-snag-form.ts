import {
  operationSnagAssignFormSchema,
  operationSnagCreateFormSchema,
  operationSnagTransitionFormSchema,
} from './operation-snag-command';
import type {
  OperationSnagAction,
  OperationSnagAssignForm,
  OperationSnagCreateForm,
  OperationSnagForm,
  OperationSnagRecord,
  OperationSnagTransitionAction,
  OperationSnagTransitionForm,
} from './operation-snag-types';
export function parseOperationSnagForm(
  operation: OperationSnagAction,
  value: unknown,
): OperationSnagForm | null {
  const parsed = (
    operation === 'snag_create'
      ? operationSnagCreateFormSchema
      : operation === 'snag_assign'
        ? operationSnagAssignFormSchema
        : operationSnagTransitionFormSchema
  ).safeParse(value);
  return parsed.success ? parsed.data : null;
}
export function newOperationSnagForm(
  operation: 'snag_create',
  projectId: string,
  record?: OperationSnagRecord | null,
  seed?: Partial<OperationSnagCreateForm>,
): OperationSnagCreateForm;
export function newOperationSnagForm(
  operation: 'snag_assign',
  projectId: string,
  record?: OperationSnagRecord | null,
): OperationSnagAssignForm;
export function newOperationSnagForm(
  operation: OperationSnagTransitionAction,
  projectId: string,
  record?: OperationSnagRecord | null,
): OperationSnagTransitionForm;
export function newOperationSnagForm(
  operation: OperationSnagAction,
  projectId: string,
  record?: OperationSnagRecord | null,
  seed?: Partial<OperationSnagCreateForm>,
): OperationSnagForm;
export function newOperationSnagForm(
  operation: OperationSnagAction,
  projectId: string,
  record: OperationSnagRecord | null = null,
  seed: Partial<OperationSnagCreateForm> = {},
): OperationSnagForm {
  if (operation === 'snag_create')
    return {
      project_id: projectId,
      title: seed.title ?? '',
      description: seed.description ?? '',
      priority: seed.priority ?? 'low',
    };
  if (operation === 'snag_assign')
    return {
      assigned_to: record?.assigned_to ?? '',
      vendor_id: record?.vendor_id ?? '',
    };
  return {
    status: operation.slice(5),
    resolution: record?.resolution ?? '',
    verification: record?.verification ?? '',
  };
}
export function editOperationSnagField(
  operation: OperationSnagAction,
  value: OperationSnagForm,
  key: string,
  raw: string,
): OperationSnagForm | null {
  if (!(key in value)) return null;
  return parseOperationSnagForm(operation, { ...value, [key]: raw });
}
export function operationSnagEffectiveEvidence(
  raw: string,
  prior: string,
): string {
  return raw === '' ? prior : raw;
}
