/** Delegated ordering rights are distinct from material approval and financial settlement. */
export const PROJECT_MATERIAL_ORDER_PERMISSION_ROLES = [
  'manager',
  'architect',
  'structural_designer',
  'site_engineer',
  'watchman',
  'quality_inspector',
  'procurement',
] as const;
export const PROJECT_MATERIAL_ORDER_PERMISSION_FIELDS = [
  'user_id',
  'allowed',
] as const;
export const PROJECT_MATERIAL_ORDER_PERMISSION_MAX_MEMBERS = 250;
export const PROJECT_MATERIAL_ORDER_PERMISSION_MAX_VERSION = 2147483646;
export type ProjectMaterialOrderPermissionAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
export type ProjectMaterialOrderPermissionTarget = {
  context: string;
  version: number;
};
export type ProjectMaterialOrderPermissionMember = {
  userId: string;
  label: string;
  /** The canonical upsert retains an existing site role, even when reactivating it. */
  role: (typeof PROJECT_MATERIAL_ORDER_PERMISSION_ROLES)[number];
  canOrder: boolean;
};
export type ProjectMaterialOrderPermissionForm = {
  user_id: string;
  allowed: string;
};
export type ProjectMaterialOrderPermissionSource =
  ProjectMaterialOrderPermissionTarget & {
    submit: boolean;
    blockers: string[];
    currentValues: ProjectMaterialOrderPermissionForm;
  };
export type ProjectMaterialOrderPermissionCommand = {
  operation: 'material_order_permission';
  projectId: string;
  target: ProjectMaterialOrderPermissionTarget;
  values: ProjectMaterialOrderPermissionForm;
};
export type ProjectMaterialOrderPermissionReceipt =
  ProjectMaterialOrderPermissionCommand & {
    ok: true;
    submissionId: string;
    result: { userId: string; allowed: boolean };
  };
