import type { ProjectMaterialTransitionTarget } from './project-material-transition-types';
export const PROJECT_MATERIAL_CASH_FIELDS = [
  'supplier',
  'amount',
  'paid_date',
  'reference',
  'note',
] as const;
export const PROJECT_MATERIAL_CASH_MAX_VERSION = 2147483600;
export const PROJECT_MATERIAL_CASH_MAX_SOURCES = 250;
export type ProjectMaterialCashAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
/** An unpaid, confirmed material snapshot. It does not authorize any company ledger entry. */
export type ProjectMaterialCashTarget = ProjectMaterialTransitionTarget;
export type ProjectMaterialCashForm = {
  supplier: string;
  amount: string;
  paid_date: string;
  reference: string;
  note: string;
};
export type ProjectMaterialCashSource = ProjectMaterialCashTarget & {
  submit: boolean;
  blockers: string[];
  currentValues: ProjectMaterialCashForm;
};
export type ProjectMaterialCashPolicy = { today: string; maxDate: string };
export type ProjectMaterialCashCommand = {
  operation: 'material_homeowner_cash';
  projectId: string;
  target: ProjectMaterialCashTarget;
  values: ProjectMaterialCashForm;
};
export type ProjectMaterialCashResult = {
  method: 'cash';
  amount: string;
  paidDate: string;
  supplier: string;
  reference: string;
  note: string;
};
export type ProjectMaterialCashReceipt = ProjectMaterialCashCommand & {
  ok: true;
  materialId: string;
  submissionId: string;
  result: ProjectMaterialCashResult;
};
