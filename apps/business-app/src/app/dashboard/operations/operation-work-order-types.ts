/** Work-order commands retain public physical evidence. Cost authority is separate. */
export const OPERATION_WORK_ORDER_ACTIONS = [
  'work_order_create',
  'work_order_issue',
  'work_order_cancel',
  'work_order_progress',
  'work_order_measure',
  'measurement_verify',
  'measurement_reject',
  'measurement_certify',
] as const;
export type OperationWorkOrderAction =
  (typeof OPERATION_WORK_ORDER_ACTIONS)[number];
export const OPERATION_WORK_ORDER_STATUSES = [
  'draft',
  'issued',
  'in_progress',
  'partially_completed',
  'completed',
  'cancelled',
  'measured',
  'verified',
  'rejected',
  'certified',
] as const;
export type OperationWorkOrderStatus =
  (typeof OPERATION_WORK_ORDER_STATUSES)[number];
export const OPERATION_WORK_ORDER_MAX_SOURCES = 500;
export const OPERATION_WORK_ORDER_MAX_CHOICES = 500;
export const OPERATION_WORK_ORDER_MAX_VERSION = 2147483646;
export const OPERATION_WORK_ORDER_MAX_BYTES = 131072;
export type OperationWorkOrderTarget = {
  targetId: string | null;
  version: number;
  context: string;
};
export type OperationWorkOrderForm = Record<string, string>;
export type OperationWorkOrderCommand = {
  operation: OperationWorkOrderAction;
  projectId: string;
  target: OperationWorkOrderTarget;
  values: OperationWorkOrderForm;
};
export type OperationWorkOrderRecord = {
  id: string;
  organization_id: string;
  project_id: string;
  plan_id: string;
  vendor_id: string;
  area_id: string | null;
  number: string;
  title: string;
  scope: string;
  unit: string;
  quantity: string;
  status:
    | 'draft'
    | 'issued'
    | 'in_progress'
    | 'partially_completed'
    | 'completed'
    | 'cancelled';
  completed_percentage: string;
  accepted_percentage: string;
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  notes: string;
  document_snapshot: Record<string, unknown> | null;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type OperationWorkOrderMeasurement = {
  id: string;
  organization_id: string;
  project_id: string;
  work_order_id: string;
  area_id: string | null;
  quantity: string;
  unit: string;
  measurement_date: string;
  note: string;
  status: 'measured' | 'verified' | 'rejected' | 'certified';
  decision_reason: string;
  certified_by: string | null;
  certified_at: string | null;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type OperationWorkOrderResult = {
  id: string;
  entity: 'subcontractor_work_orders' | 'work_measurements';
  version: number;
  status: OperationWorkOrderStatus;
  record: OperationWorkOrderRecord | OperationWorkOrderMeasurement;
  workOrder: OperationWorkOrderRecord;
};
export type OperationWorkOrderReceipt = OperationWorkOrderCommand & {
  ok: true;
  submissionId: string;
  result: OperationWorkOrderResult;
};
export type OperationWorkOrderChoice = {
  id: string;
  label: string;
  version: number;
};
export type OperationWorkOrderPlan = OperationWorkOrderChoice & {
  currency: string;
  precision: number;
};
export type OperationWorkOrderChoices = {
  plans: OperationWorkOrderPlan[];
  vendors: OperationWorkOrderChoice[];
  areas: OperationWorkOrderChoice[];
};
export type OperationWorkOrderSource = {
  target: OperationWorkOrderTarget;
  entity: 'subcontractor_work_orders' | 'work_measurements';
  label: string;
  status: 'new' | OperationWorkOrderStatus;
  record: OperationWorkOrderRecord | OperationWorkOrderMeasurement | null;
  workOrder: OperationWorkOrderRecord | null;
  cost: Record<string, unknown> | null;
  actions: OperationWorkOrderAction[];
  blockers: string[];
};
export type OperationWorkOrderContext = {
  actorId: string;
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  creation: OperationWorkOrderSource | null;
  sources: OperationWorkOrderSource[];
  choices: OperationWorkOrderChoices;
  reason: string | null;
};
