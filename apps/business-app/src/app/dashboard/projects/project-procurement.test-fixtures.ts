import {
  input,
  cashInput,
  receipt,
  cashReceipt,
  projectId,
  materialId,
  org,
  submissionId,
} from '../../../lib/mobile-project-procurement-fixtures';
import {
  newProjectProcurementForm,
  type ProjectProcurementOperation,
  type ProjectProcurementIdentity,
  type ProjectProcurementView,
  type ProjectProcurementProviderProps,
} from './project-procurement-model';
export {
  input,
  cashInput,
  receipt,
  cashReceipt,
  projectId,
  materialId,
  org,
  submissionId,
};
export const other = '99999999-9999-4999-8999-999999999999';
export const policy = { today: '2026-12-23', maxDate: '2026-12-23' };
export const members = [
  {
    userId: input.values.user_id,
    label: 'Current procurement employee',
    role: 'procurement' as const,
    canOrder: true,
  },
];
export const identity = (
  operation: ProjectProcurementOperation,
): ProjectProcurementIdentity => ({
  operation,
  projectId,
  recordId: operation === 'material_order_permission' ? projectId : materialId,
});
export function provider(): ProjectProcurementProviderProps {
  const access = { schemaVersion: 1 as const, complete: true, submit: true };
  return {
    projectId,
    organizationId: org,
    materialOrderPermissionAccess: access,
    materialOrderPermissionSource: {
      ...input.target,
      submit: true,
      blockers: [],
      currentValues: { user_id: '', allowed: 'true' },
    },
    materialOrderPermissionMembers: structuredClone(members),
    materialOrderPermissionReason: null,
    materialCashAccess: access,
    materialCashSources: [
      {
        ...cashInput.target,
        submit: true,
        blockers: [],
        currentValues: {
          supplier: '',
          amount: '',
          paid_date: '',
          reference: '',
          note: '',
        },
      },
    ],
    materialCashPolicy: { ...policy },
    materialCashReason: null,
  };
}
export function nativeView(
  operation: ProjectProcurementOperation,
): ProjectProcurementView {
  const command = operation === 'material_order_permission' ? input : cashInput;
  return {
    supported: true,
    ...identity(operation),
    token: 'a'.repeat(64),
    target: structuredClone(command.target),
    currentTarget: structuredClone(command.target),
    values: structuredClone(command.values),
    currentValues: newProjectProcurementForm(operation),
    members:
      operation === 'material_order_permission' ? structuredClone(members) : [],
    policy: operation === 'material_homeowner_cash' ? { ...policy } : null,
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit: true,
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export function doneView(
  operation: ProjectProcurementOperation,
): ProjectProcurementView {
  const view = nativeView(operation);
  return {
    ...view,
    status: 'done',
    canSave: false,
    canSubmit: false,
    canStartCurrent: true,
    currentTarget: { ...view.target, version: view.target.version + 1 },
    submissionId,
    receipt: structuredClone(
      operation === 'material_order_permission' ? receipt : cashReceipt,
    ),
  };
}
