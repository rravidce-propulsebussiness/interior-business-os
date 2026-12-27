/** Physical handover work; these commands do not record payment or customer acceptance. */
export const OPERATION_HANDOVER_ACTIONS = [
  'handover_create',
  'handover_save',
  'handover_approve',
] as const;
export type OperationHandoverAction =
  (typeof OPERATION_HANDOVER_ACTIONS)[number];
export const OPERATION_HANDOVER_PLAN_STATUSES = [
  'not_started',
  'planning',
  'in_progress',
  'on_hold',
  'punch_list',
  'ready_for_handover',
  'handed_over',
  'completed',
  'cancelled',
] as const;
export type OperationHandoverPlanStatus =
  (typeof OPERATION_HANDOVER_PLAN_STATUSES)[number];
export const OPERATION_HANDOVER_RESULTS = [
  'not_checked',
  'pass',
  'fail',
  'na',
] as const;
export type OperationHandoverResultValue =
  (typeof OPERATION_HANDOVER_RESULTS)[number];
export const OPERATION_HANDOVER_MAX_ITEMS = 100;
export const OPERATION_HANDOVER_MAX_SOURCES = 250;
export const OPERATION_HANDOVER_MAX_TEMPLATES = 250;
export const OPERATION_HANDOVER_MAX_VERSION = 2147483646;
export const OPERATION_HANDOVER_MAX_BYTES = 14000;
export const OPERATION_HANDOVER_DATE_POLICY = {
  blankDateBehavior: 'keep_existing',
  canClearDates: false,
} as const;
export type OperationHandoverTarget = {
  handoverId: string | null;
  planId: string;
  planVersion: number;
  version: number;
  context: string;
};
export type OperationHandoverCreateForm = {
  plan_id: string;
  template_id: string;
};
export type OperationHandoverForm = {
  results: { key: string; result: string; note: string }[];
  customer_notes: string;
  internal_notes: string;
  acknowledgement: string;
  commercial_review: string;
  materials_review: string;
  handover_date: string;
  warranty_start: string;
  warranty_end: string;
};
export type OperationHandoverCommand =
  | {
      operation: 'handover_create';
      projectId: string;
      target: OperationHandoverTarget;
      values: OperationHandoverCreateForm;
    }
  | {
      operation: 'handover_save' | 'handover_approve';
      projectId: string;
      target: OperationHandoverTarget;
      values: OperationHandoverForm;
    };
export type OperationHandoverChecklistItem = {
  key: string;
  label: string;
  required: boolean;
  result: OperationHandoverResultValue;
  note: string;
};
export type OperationHandoverTemplate = {
  id: string;
  label: string;
  version: number;
  checklist: { key: string; label: string; required: boolean }[];
};
export type OperationHandoverReadiness = {
  tasks_complete: boolean;
  snags_resolved: boolean;
  final_passed: boolean;
  inspections_passed: boolean;
  critical_resolved: boolean;
  ready: boolean;
};
export type OperationHandoverSource = {
  target: OperationHandoverTarget;
  number: string | null;
  planNumber: string;
  planStatus: OperationHandoverPlanStatus;
  templateId: string | null;
  status: 'new' | 'draft' | 'approved';
  checklist: OperationHandoverChecklistItem[];
  values: OperationHandoverForm;
  readiness: OperationHandoverReadiness;
  datePolicy: typeof OPERATION_HANDOVER_DATE_POLICY;
  actions: OperationHandoverAction[];
  blockers: string[];
};
export type OperationHandoverContext = {
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  creations: OperationHandoverSource[];
  sources: OperationHandoverSource[];
  templates: OperationHandoverTemplate[];
  readiness: OperationHandoverReadiness | null;
  reason: string | null;
};
export type OperationHandoverReceipt = OperationHandoverCommand & {
  ok: true;
  submissionId: string;
  result: {
    id: string;
    entity: 'handover_records';
    version: number;
    status: 'draft' | 'approved';
    planId: string;
    planVersion: number;
    planStatus: OperationHandoverPlanStatus;
  };
};
