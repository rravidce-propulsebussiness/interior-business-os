import type { PROJECT_MARKETPLACE_MATERIAL_UNITS } from './project-marketplace-request-types';
/** Existing material-register actions, distinct from supplier acceptance and cash settlement. */
export const PROJECT_MATERIAL_TRANSITION_ACTIONS = [
  'approve',
  'reject',
  'place_outside_order',
  'update_eta',
  'confirm_received',
  'order_amount',
] as const;
export const PROJECT_MATERIAL_TRANSITION_STATUSES = [
  'requested',
  'approved',
  'ordered',
  'received',
  'rejected',
] as const;
export const PROJECT_MATERIAL_TRANSITION_SOURCES = [
  'undecided',
  'marketplace',
  'outside',
] as const;
export const PROJECT_MATERIAL_TRANSITION_WINDOWS = [
  'morning',
  'afternoon',
  'evening',
  'anytime',
] as const;
export const PROJECT_MATERIAL_TRANSITION_FIELDS = [
  'action',
  'decision_note',
  'reference',
  'delivery_date',
  'delivery_window',
  'order_amount',
  'received_quantity',
] as const;
export const PROJECT_MATERIAL_TRANSITION_MAX_VERSION = 2147483600;
export const PROJECT_MATERIAL_TRANSITION_MAX_SOURCES = 250;
export type ProjectMaterialTransitionAction =
  (typeof PROJECT_MATERIAL_TRANSITION_ACTIONS)[number];
export type ProjectMaterialTransitionStatus =
  (typeof PROJECT_MATERIAL_TRANSITION_STATUSES)[number];
export type ProjectMaterialTransitionWindow =
  (typeof PROJECT_MATERIAL_TRANSITION_WINDOWS)[number];
export type ProjectMaterialTransitionForm = {
  action: '' | ProjectMaterialTransitionAction;
  decision_note: string;
  reference: string;
  delivery_date: string;
  delivery_window: string;
  order_amount: string;
  received_quantity: string;
};
export type ProjectMaterialTransitionState = {
  status: ProjectMaterialTransitionStatus;
  source: (typeof PROJECT_MATERIAL_TRANSITION_SOURCES)[number];
  reference: string;
  deliveryDate: string | null;
  deliveryWindow: ProjectMaterialTransitionWindow | null;
  orderAmount: string | null;
  receivedQuantity: string | null;
  decisionNote: string | null;
  marketplaceOrderId: string | null;
  marketplaceStatus: 'requested' | 'accepted' | 'rejected' | null;
};
export type ProjectMaterialTransitionTarget = ProjectMaterialTransitionState & {
  materialId: string;
  item: string;
  quantity: string;
  unit: (typeof PROJECT_MARKETPLACE_MATERIAL_UNITS)[number];
  context: string;
  version: number;
};
export type ProjectMaterialTransitionSource =
  ProjectMaterialTransitionTarget & {
    actions: ProjectMaterialTransitionAction[];
    blockers: string[];
    currentValues: ProjectMaterialTransitionForm;
  };
export type ProjectMaterialTransitionAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
/** Current India site delivery window, never part of an immutable original receipt. */
export type ProjectMaterialTransitionPolicy = {
  today: string;
  minDate: string;
  maxDate: string;
};
export type ProjectMaterialTransitionCommand = {
  operation: 'material_transition';
  projectId: string;
  target: ProjectMaterialTransitionTarget;
  values: ProjectMaterialTransitionForm & {
    action: ProjectMaterialTransitionAction;
  };
};
export type ProjectMaterialTransitionReceipt = {
  ok: true;
  operation: 'material_transition';
  projectId: string;
  materialId: string;
  submissionId: string;
  target: ProjectMaterialTransitionTarget;
  values: ProjectMaterialTransitionCommand['values'];
  result: ProjectMaterialTransitionState;
};
