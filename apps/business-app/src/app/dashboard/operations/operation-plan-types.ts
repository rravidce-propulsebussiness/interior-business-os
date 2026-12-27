import type { Database } from '@business-os/database';

/** Physical planning only. These commands do not create commercial acceptance or payments. */
export const OPERATION_PLAN_ACTIONS = [
  'plan_create',
  'plan_revise',
  'plan_refresh',
  'plan_approve',
  'plan_status',
] as const;
export type OperationPlanAction = (typeof OPERATION_PLAN_ACTIONS)[number];
export const OPERATION_PLAN_STATUSES = [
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
export type OperationPlanStatus = (typeof OPERATION_PLAN_STATUSES)[number];
export const OPERATION_PLAN_NEXT_STATUSES = [
  'planning',
  'in_progress',
  'on_hold',
  'punch_list',
  'ready_for_handover',
  'completed',
  'cancelled',
] as const;
export const OPERATION_PLAN_REVISION_STATUSES = [
  'draft',
  'approved',
  'superseded',
  'cancelled',
] as const;
export type OperationPlanRevisionStatus =
  (typeof OPERATION_PLAN_REVISION_STATUSES)[number];
export const OPERATION_PLAN_CONTRACT_STATUSES = [
  'pending',
  'active',
  'on_hold',
  'completed',
  'closed',
  'cancelled',
] as const;
export const OPERATION_PLAN_MAX_VERSION = 2147483646;
export const OPERATION_PLAN_MAX_BYTES = 20000;
export const OPERATION_PLAN_MAX_CREATIONS = 250;
export const OPERATION_PLAN_MAX_SOURCES = 500;
export const OPERATION_PLAN_MAX_MANAGERS = 250;
export const OPERATION_PLAN_MAX_REVIEW_ROWS = 500;
export const OPERATION_PLAN_MAX_SNAPSHOT_BYTES = 2097152;
export const OPERATION_PLAN_MAX_CONTEXT_BYTES = 1048576;
export const OPERATION_PLAN_DATE_POLICY = {
  blankCreateDateBehavior: 'leave_unset',
  minimum: '0001-01-01',
  maximum: '9999-12-31',
} as const;

export type OperationPlanTarget = {
  contractId: string;
  planId: string | null;
  revisionId: string | null;
  planVersion: number;
  revisionVersion: number;
  context: string;
};
export type OperationPlanCreateForm = {
  contract_id: string;
  manager_id: string;
  planned_start: string;
  planned_end: string;
  notes: string;
};
export type OperationPlanRevisionForm = { notes: string };
export type OperationPlanStatusForm = { status: string; reason: string };
export type OperationPlanIdentityForm = Record<string, never>;
export type OperationPlanForm =
  | OperationPlanCreateForm
  | OperationPlanRevisionForm
  | OperationPlanStatusForm
  | OperationPlanIdentityForm;
export type OperationPlanCommand =
  | {
      operation: 'plan_create';
      projectId: string;
      target: OperationPlanTarget;
      values: OperationPlanCreateForm;
    }
  | {
      operation: 'plan_revise';
      projectId: string;
      target: OperationPlanTarget;
      values: OperationPlanRevisionForm;
    }
  | {
      operation: 'plan_status';
      projectId: string;
      target: OperationPlanTarget;
      values: OperationPlanStatusForm;
    }
  | {
      operation: 'plan_refresh' | 'plan_approve';
      projectId: string;
      target: OperationPlanTarget;
      values: OperationPlanIdentityForm;
    };

export type OperationPlanContract = {
  id: string;
  number: string;
  status: (typeof OPERATION_PLAN_CONTRACT_STATUSES)[number];
  version: number;
  acceptedAt: string;
};
export type OperationPlanEstimate = {
  id: string;
  rootId: string;
  number: string;
  revisionNumber: number;
  version: number;
  status: 'approved';
  scopeFingerprint: string;
  currentScopeFingerprint: string;
  matchesCurrentScope: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
};
export type OperationPlanRevision = {
  id: string;
  number: number;
  version: number;
  status: OperationPlanRevisionStatus;
  estimateRevisionId: string;
  scopeFingerprint: string;
  notes: string;
  approvedAt: string | null;
  approvedBy: string | null;
};
type Tables = Database['public']['Tables'];
export type OperationPlanSnapshot = {
  plan: Tables['execution_plans']['Row'];
  work_packages: Tables['work_packages']['Row'][];
  milestones: Tables['project_milestones']['Row'][];
  tasks: Tables['project_tasks']['Row'][];
  dependencies: Tables['task_dependencies']['Row'][];
};
export type OperationPlanReadiness = {
  tasks_complete: boolean;
  snags_resolved: boolean;
  final_passed: boolean;
  inspections_passed: boolean;
  critical_resolved: boolean;
  ready: boolean;
};
export type OperationPlanSource = {
  kind: 'creation' | 'plan' | 'revision';
  target: OperationPlanTarget;
  contract: OperationPlanContract;
  plan: OperationPlanSnapshot['plan'] | null;
  revision: OperationPlanRevision | null;
  estimate: OperationPlanEstimate | null;
  /** The complete current canonical plan snapshot, including every dependency. */
  review: OperationPlanSnapshot | null;
  /** An approved/superseded record retains its own original immutable snapshot. */
  savedSnapshot: OperationPlanSnapshot | null;
  draftRevision: OperationPlanRevision | null;
  approvedRevision: OperationPlanRevision | null;
  nextRevisionNumber: number | null;
  readiness: OperationPlanReadiness;
  agreementAuthorized: boolean;
  hasApprovedHandover: boolean;
  datePolicy: typeof OPERATION_PLAN_DATE_POLICY;
  allowedStatuses: (typeof OPERATION_PLAN_NEXT_STATUSES)[number][];
  actions: OperationPlanAction[];
  blockers: string[];
};
export type OperationPlanContext = {
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  creations: OperationPlanSource[];
  sources: OperationPlanSource[];
  managers: { id: string; label: string }[];
  readiness: OperationPlanReadiness | null;
  reason: string | null;
};
export type OperationPlanResult = {
  id: string;
  entity: 'execution_plans' | 'execution_plan_revisions';
  version: number;
  status: OperationPlanStatus | OperationPlanRevisionStatus;
  planId: string;
  planVersion: number;
  planStatus: OperationPlanStatus;
  revisionId: string | null;
  revisionVersion: number | null;
  revisionStatus: OperationPlanRevisionStatus | null;
  estimateRevisionId: string | null;
  scopeFingerprint: string | null;
  supersededRevision: {
    id: string;
    version: number;
    status: 'superseded';
  } | null;
};
export type OperationPlanReceipt = OperationPlanCommand & {
  ok: true;
  submissionId: string;
  result: OperationPlanResult;
};
