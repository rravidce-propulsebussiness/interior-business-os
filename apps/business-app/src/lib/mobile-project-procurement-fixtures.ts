import type {
  ProjectMaterialOrderPermissionCommand,
  ProjectMaterialOrderPermissionReceipt,
} from '../app/dashboard/projects/project-material-order-permission-types';
import type {
  ProjectMaterialCashCommand,
  ProjectMaterialCashReceipt,
} from '../app/dashboard/projects/project-material-cash-types';
import { input as materialInput } from './mobile-project-material-fixtures';
export {
  user,
  org,
  projectId,
  materialId,
  submissionId,
} from './mobile-project-material-fixtures';
import {
  projectId,
  materialId,
  submissionId,
} from './mobile-project-material-fixtures';
export const input: ProjectMaterialOrderPermissionCommand = {
  operation: 'material_order_permission',
  projectId,
  target: { context: materialInput.target.context, version: 4 },
  values: { user_id: '77777777-7777-4777-8777-777777777777', allowed: 'false' },
};
export const receipt: ProjectMaterialOrderPermissionReceipt = {
  ...structuredClone(input),
  ok: true,
  submissionId,
  result: { userId: input.values.user_id, allowed: false },
};
export const cashInput: ProjectMaterialCashCommand = {
  operation: 'material_homeowner_cash',
  projectId,
  target: {
    ...structuredClone(materialInput.target),
    status: 'ordered',
    source: 'outside',
    reference: 'Supplier order 001',
  },
  values: {
    supplier: '  Original supplier  ',
    amount: ' 00123.40 ',
    paid_date: '2026-12-23',
    reference: '  Receipt 001\n',
    note: '  Direct homeowner payment\n  ',
  },
};
export const cashReceipt: ProjectMaterialCashReceipt = {
  ...structuredClone(cashInput),
  ok: true,
  materialId,
  submissionId,
  result: {
    method: 'cash',
    amount: '123.40',
    paidDate: '2026-12-23',
    supplier: 'Original supplier',
    reference: 'Receipt 001',
    note: 'Direct homeowner payment',
  },
};
