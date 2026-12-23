import {
  OPERATION_PLAN_DATE_POLICY,
  type OperationPlanAction,
  type OperationPlanCommand,
  type OperationPlanSource,
  type OperationPlanSnapshot,
} from './operation-plan-types';
export const planOrg = '11111111-1111-4111-8111-111111111111';
export const planProject = '22222222-2222-4222-8222-222222222222';
export const planId = '33333333-3333-4333-8333-333333333333';
export const planContract = '44444444-4444-4444-8444-444444444444';
export const planRevision = '55555555-5555-4555-8555-555555555555';
export const planSubmission = '66666666-6666-4666-8666-666666666666';
export const planNewContract = '77777777-7777-4777-8777-777777777777';
export const planNewId = '88888888-8888-4888-8888-888888888888';
export const planEstimate = '99999999-9999-4999-8999-999999999999';
export const planPriorRevision = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const planTask = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const stamp = '2026-12-23T10:00:00+00:00';
const row = {
  organization_id: planOrg,
  project_id: planProject,
  version: 1,
  created_by: planOrg,
  created_at: stamp,
  updated_at: stamp,
};
const dates = {
  planned_start: null,
  planned_end: null,
  actual_start: null,
  actual_end: null,
};
export const planReady = () => ({
  tasks_complete: true,
  snags_resolved: true,
  final_passed: true,
  inspections_passed: true,
  critical_resolved: true,
  ready: true,
});
export const planReview = (): OperationPlanSnapshot => ({
  plan: {
    ...row,
    ...dates,
    id: planId,
    contract_id: planContract,
    plan_number: 'PLAN-1',
    status: 'planning',
    manager_id: null,
    notes: 'Original plan notes',
    version: 7,
  },
  work_packages: [],
  milestones: [],
  dependencies: [],
  tasks: [
    {
      ...row,
      ...dates,
      id: planTask,
      plan_id: planId,
      area_id: null,
      work_package_id: null,
      milestone_id: null,
      title: 'Complete original task',
      description: '',
      assigned_to: null,
      priority: 'normal',
      status: 'done',
      completion_percentage: '100',
      weight: '1',
      block_reason: '',
      blocked_at: null,
      blocked_by: null,
      notes: '',
    },
  ],
});
export const planSource = (): OperationPlanSource => ({
  kind: 'plan',
  target: {
    contractId: planContract,
    planId,
    revisionId: null,
    planVersion: 7,
    revisionVersion: 0,
    context: planProject + ':' + 'a'.repeat(32),
  },
  contract: {
    id: planContract,
    number: 'CON-1',
    status: 'active',
    version: 2,
    acceptedAt: stamp,
  },
  plan: planReview().plan,
  revision: null,
  estimate: {
    id: planEstimate,
    rootId: planOrg,
    number: 'EST-1',
    revisionNumber: 2,
    version: 5,
    status: 'approved',
    scopeFingerprint: 'b'.repeat(32),
    currentScopeFingerprint: 'b'.repeat(32),
    matchesCurrentScope: true,
    approvedAt: stamp,
    approvedBy: planOrg,
  },
  review: planReview(),
  savedSnapshot: null,
  draftRevision: {
    id: planRevision,
    number: 2,
    version: 3,
    status: 'draft',
    estimateRevisionId: planEstimate,
    scopeFingerprint: 'b'.repeat(32),
    notes: 'Current draft notes',
    approvedAt: null,
    approvedBy: null,
  },
  approvedRevision: {
    id: planPriorRevision,
    number: 1,
    version: 4,
    status: 'approved',
    estimateRevisionId: planEstimate,
    scopeFingerprint: 'b'.repeat(32),
    notes: 'Original approved notes',
    approvedAt: stamp,
    approvedBy: planOrg,
  },
  nextRevisionNumber: 3,
  readiness: planReady(),
  agreementAuthorized: false,
  hasApprovedHandover: false,
  datePolicy: OPERATION_PLAN_DATE_POLICY,
  allowedStatuses: ['cancelled'],
  actions: ['plan_status'],
  blockers: [],
});
export const planRevisionSource = (approved = false): OperationPlanSource => {
  const base = planSource(),
    revision = (approved ? base.approvedRevision : base.draftRevision)!;
  const saved = planReview();
  saved.plan.version = 6;
  saved.plan.notes = 'Frozen originally approved plan';
  return {
    ...base,
    kind: 'revision',
    revision,
    target: {
      ...base.target,
      revisionId: revision.id,
      revisionVersion: revision.version,
    },
    savedSnapshot: approved ? saved : null,
    allowedStatuses: [],
    actions: approved ? [] : ['plan_refresh', 'plan_approve'],
    blockers: approved ? ['This approved revision is retained.'] : [],
  };
};
export const planCreationSource = (): OperationPlanSource => {
  const base = planSource();
  return {
    ...base,
    kind: 'creation',
    target: {
      ...base.target,
      contractId: planNewContract,
      planId: null,
      revisionId: null,
      planVersion: 0,
      revisionVersion: 0,
    },
    contract: { ...base.contract, id: planNewContract, number: 'CON-NEW' },
    plan: null,
    revision: null,
    review: null,
    savedSnapshot: null,
    draftRevision: null,
    approvedRevision: null,
    nextRevisionNumber: 1,
    allowedStatuses: [],
    actions: ['plan_create'],
  };
};
export const planCommand = (
  operation: OperationPlanAction = 'plan_create',
): OperationPlanCommand => {
  if (operation === 'plan_create')
    return {
      operation,
      projectId: planProject,
      target: planCreationSource().target,
      values: {
        contract_id: planNewContract,
        manager_id: '',
        planned_start: '',
        planned_end: '',
        notes: '  Exact raw plan notes  ',
      },
    };
  if (operation === 'plan_revise')
    return {
      operation,
      projectId: planProject,
      target: planSource().target,
      values: { notes: '  Exact revision notes  ' },
    };
  if (operation === 'plan_status')
    return {
      operation,
      projectId: planProject,
      target: planSource().target,
      values: { status: 'cancelled', reason: '  Original reason  ' },
    };
  return {
    operation,
    projectId: planProject,
    target: planRevisionSource().target,
    values: {},
  };
};
export const planDatabaseReceipt = (c = planCommand()) => {
  const create = c.operation === 'plan_create',
    status = c.operation === 'plan_status',
    revise = c.operation === 'plan_revise',
    approve = c.operation === 'plan_approve';
  const actualPlan = c.target.planId ?? planNewId,
    revision = status
      ? null
      : revise
        ? planNewId
        : (c.target.revisionId ?? planRevision);
  const planVersion = create
      ? 1
      : c.target.planVersion + (revise || status ? 1 : 0),
    revisionVersion = status
      ? null
      : create || revise
        ? 1
        : c.target.revisionVersion + 1;
  const planStatus = status ? c.values.status : 'planning',
    revisionStatus = status ? null : approve ? 'approved' : 'draft';
  return {
    organization_id: planOrg,
    project_id: c.projectId,
    submission_id: planSubmission,
    operation: c.operation,
    target: c.target,
    values: c.values,
    result: {
      id: create || status ? actualPlan : revision,
      entity: create || status ? 'execution_plans' : 'execution_plan_revisions',
      version: create || status ? planVersion : revisionVersion,
      status: create || status ? planStatus : revisionStatus,
      planId: actualPlan,
      planVersion,
      planStatus,
      revisionId: revision,
      revisionVersion,
      revisionStatus,
      estimateRevisionId: status ? null : planEstimate,
      scopeFingerprint: status ? null : 'b'.repeat(32),
      supersededRevision: approve
        ? { id: planPriorRevision, version: 4, status: 'superseded' }
        : null,
    },
  };
};
export const planPayload = () => ({
  organization_id: planOrg,
  project_id: planProject,
  complete: true,
  can_submit: true,
  reason: null,
  creations: [planCreationSource()],
  sources: [planSource(), planRevisionSource(), planRevisionSource(true)],
  managers: [{ id: planOrg, label: 'Current plan manager' }],
  readiness: planReady(),
});
