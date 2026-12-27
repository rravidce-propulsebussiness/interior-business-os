import { newOperationPlanForm } from './operation-plan-schema';
import {
  operationPlanCommand,
  selectOperationPlan,
  type OperationPlanWorkspaceProps,
  type OperationPlanRawForm,
} from './operation-plan-model';
import type {
  OperationPlanIdentity,
  OperationPlanView,
} from './operation-plan-native';
import {
  OPERATION_PLAN_DATE_POLICY,
  type OperationPlanAction,
  type OperationPlanSource,
  type OperationPlanSnapshot,
  type OperationPlanReceipt,
  type OperationPlanRevision,
  type OperationPlanStatus,
  type OperationPlanStatusForm,
} from './operation-plan-types';
import type {
  ProtectedOriginalView,
  ProtectedOriginalRef,
} from '../protected-original-model';

export const planId = (n: number) =>
  '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
export const planOrg = planId(1),
  planProject = planId(2),
  planContract = planId(3),
  planOtherContract = planId(4),
  planExistingContract = planId(5),
  planRecord = planId(6),
  planDraftRevision = planId(7),
  planApprovedRevision = planId(8),
  planEstimate = planId(9),
  planManager = planId(11),
  planSubmission = planId(17),
  planCreated = planId(18),
  planCreatedRevision = planId(19),
  planRevisable = planId(20),
  planOtherApprovedRevision = planId(21),
  planRevisableContract = planId(22);
export const planContext = planOrg + ':' + 'a'.repeat(32);
const stamp = '2026-12-23T00:00:00Z';
export function planSnapshot(
  recordId = planRecord,
  contractId = planExistingContract,
  offset = 30,
): OperationPlanSnapshot {
  const common = {
    organization_id: planOrg,
    project_id: planProject,
    created_by: planManager,
    created_at: stamp,
    updated_at: stamp,
    version: 1,
  };
  return {
    plan: {
      ...common,
      id: recordId,
      contract_id: contractId,
      plan_number: recordId === planRecord ? 'PLAN-ONE' : 'PLAN-TWO',
      status: 'planning',
      manager_id: planManager,
      notes: '  Current plan notes  ',
      planned_start: '2026-12-23',
      planned_end: '2027-01-31',
      actual_start: null,
      actual_end: null,
      version: 7,
    },
    work_packages: [
      {
        ...common,
        id: planId(offset + 2),
        plan_id: recordId,
        area_id: null,
        scope_id: null,
        name: 'Original living room work',
        source_type: 'manual',
        source_id: null,
        scope_state: 'estimated',
        weight: '1',
        notes: '  Work package notes  ',
      },
    ],
    milestones: [
      {
        ...common,
        id: planId(offset + 3),
        plan_id: recordId,
        name: 'Original fit-out milestone',
        description: '  Complete milestone description  ',
        sequence: 1,
        owner_id: planManager,
        status: 'not_started',
        completion_percentage: '0',
        planned_start: null,
        planned_end: null,
        actual_start: null,
        actual_end: null,
        notes: '  Milestone notes  ',
      },
    ],
    tasks: [0, 1].map((index) => ({
      ...common,
      id: planId(offset + index),
      plan_id: recordId,
      area_id: null,
      work_package_id: planId(offset + 2),
      milestone_id: planId(offset + 3),
      title: index ? 'Original dependent task' : 'Original installation task',
      description: '  Complete original task description  ',
      assigned_to: planManager,
      priority: 'normal',
      status: 'todo',
      completion_percentage: '0',
      weight: '1',
      block_reason: '',
      blocked_at: null,
      blocked_by: null,
      planned_start: null,
      planned_end: null,
      actual_start: null,
      actual_end: null,
      notes: '  Original task notes  ',
    })),
    dependencies: [
      {
        ...common,
        id: planId(offset + 4),
        task_id: planId(offset + 1),
        predecessor_id: planId(offset),
      },
    ],
  };
}
function approved(id: string, estimate = planEstimate): OperationPlanRevision {
  return {
    id,
    number: 1,
    version: 2,
    status: 'approved',
    estimateRevisionId: estimate,
    scopeFingerprint: 'a'.repeat(32),
    notes: '  Original approved revision notes  ',
    approvedAt: stamp,
    approvedBy: planManager,
  };
}
export function planWorkspace(): OperationPlanWorkspaceProps {
  const readiness = {
    tasks_complete: true,
    snags_resolved: true,
    final_passed: true,
    inspections_passed: true,
    critical_resolved: true,
    ready: true,
  };
  const estimate = {
    id: planEstimate,
    rootId: planId(10),
    number: 'EST-ONE',
    revisionNumber: 2,
    version: 3,
    status: 'approved' as const,
    scopeFingerprint: 'a'.repeat(32),
    currentScopeFingerprint: 'a'.repeat(32),
    matchesCurrentScope: true,
    approvedAt: stamp,
    approvedBy: planManager,
  };
  const contract = (id: string, number: string) => ({
    id,
    number,
    status: 'active' as const,
    version: 3,
    acceptedAt: stamp,
  });
  const creation = (id: string, number: string): OperationPlanSource => ({
    kind: 'creation',
    target: {
      contractId: id,
      planId: null,
      revisionId: null,
      planVersion: 0,
      revisionVersion: 0,
      context: planContext,
    },
    contract: contract(id, number),
    plan: null,
    revision: null,
    estimate: structuredClone(estimate),
    review: null,
    savedSnapshot: null,
    draftRevision: null,
    approvedRevision: null,
    nextRevisionNumber: 1,
    readiness: structuredClone(readiness),
    agreementAuthorized: true,
    hasApprovedHandover: false,
    datePolicy: OPERATION_PLAN_DATE_POLICY,
    allowedStatuses: [],
    actions: ['plan_create'],
    blockers: [],
  });
  const review = planSnapshot(),
    draft: OperationPlanRevision = {
      id: planDraftRevision,
      number: 2,
      version: 4,
      status: 'draft',
      estimateRevisionId: planEstimate,
      scopeFingerprint: 'a'.repeat(32),
      notes: '  Original draft revision notes  ',
      approvedAt: null,
      approvedBy: null,
    };
  const source: OperationPlanSource = {
    kind: 'plan',
    target: {
      contractId: planExistingContract,
      planId: planRecord,
      revisionId: null,
      planVersion: 7,
      revisionVersion: 0,
      context: planContext,
    },
    contract: contract(planExistingContract, 'CONTRACT-ONE'),
    plan: review.plan,
    revision: null,
    estimate: structuredClone(estimate),
    review,
    savedSnapshot: null,
    draftRevision: draft,
    approvedRevision: approved(planApprovedRevision),
    nextRevisionNumber: 3,
    readiness: structuredClone(readiness),
    agreementAuthorized: true,
    hasApprovedHandover: false,
    datePolicy: OPERATION_PLAN_DATE_POLICY,
    allowedStatuses: ['in_progress', 'cancelled'],
    actions: ['plan_status'],
    blockers: [],
  };
  const revision: OperationPlanSource = {
    ...structuredClone(source),
    kind: 'revision',
    target: {
      ...source.target,
      revisionId: planDraftRevision,
      revisionVersion: 4,
    },
    revision: structuredClone(draft),
    allowedStatuses: [],
    actions: ['plan_refresh', 'plan_approve'],
  };
  const saved = planSnapshot();
  saved.plan.version = 6;
  saved.plan.notes = '  Frozen approved plan notes  ';
  saved.tasks[0]!.title = 'Frozen approved installation task';
  const approvedSource: OperationPlanSource = {
    ...structuredClone(source),
    kind: 'revision',
    target: {
      ...source.target,
      revisionId: planApprovedRevision,
      revisionVersion: 2,
    },
    revision: approved(planApprovedRevision),
    savedSnapshot: saved,
    allowedStatuses: [],
    actions: [],
  };
  const otherReview = planSnapshot(planRevisable, planRevisableContract, 50),
    otherApproved = approved(planOtherApprovedRevision, planId(61));
  const other: OperationPlanSource = {
    ...structuredClone(source),
    target: {
      ...source.target,
      contractId: planRevisableContract,
      planId: planRevisable,
    },
    contract: contract(planRevisableContract, 'CONTRACT-TWO'),
    plan: otherReview.plan,
    estimate: {
      ...structuredClone(estimate),
      id: planId(61),
      rootId: planId(60),
      number: 'EST-TWO',
    },
    review: otherReview,
    draftRevision: null,
    approvedRevision: otherApproved,
    nextRevisionNumber: 2,
    actions: ['plan_revise', 'plan_status'],
  };
  const otherSaved = structuredClone(otherReview);
  otherSaved.plan.version = 6;
  otherSaved.tasks[0]!.title = 'Other frozen approved task';
  const otherHistory: OperationPlanSource = {
    ...structuredClone(other),
    kind: 'revision',
    target: {
      ...other.target,
      revisionId: planOtherApprovedRevision,
      revisionVersion: 2,
    },
    revision: otherApproved,
    savedSnapshot: otherSaved,
    allowedStatuses: [],
    actions: [],
  };
  return {
    organizationId: planOrg,
    projectId: planProject,
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    creations: [
      creation(planContract, 'CONTRACT-A'),
      creation(planOtherContract, 'CONTRACT-B'),
    ],
    sources: [source, revision, approvedSource, other, otherHistory],
    managers: [
      { id: planManager, label: 'Original project manager' },
      { id: planId(70), label: 'Alternate project manager' },
    ],
    readiness,
    reason: null,
  };
}
export function planIdentity(
  operation: OperationPlanAction = 'plan_status',
  recordId?: string,
): OperationPlanIdentity {
  return {
    operation,
    projectId: planProject,
    recordId:
      recordId ??
      (operation === 'plan_create'
        ? planContract
        : operation === 'plan_revise'
          ? planRevisable
          : operation === 'plan_status'
            ? planRecord
            : planDraftRevision),
  };
}
export function planCompleteValues(
  operation: OperationPlanAction,
): OperationPlanRawForm {
  if (operation === 'plan_create')
    return {
      contract_id: planContract,
      manager_id: planManager,
      planned_start: '2026-12-23',
      planned_end: '2027-01-31',
      notes: '  Original creation notes  ',
    };
  if (operation === 'plan_revise')
    return { notes: '  Original revision notes  ' };
  if (operation === 'plan_status')
    return {
      status: 'in_progress',
      reason: '  Original physical start reason  ',
    };
  return {};
}
export function planNativeView(
  operation: OperationPlanAction = 'plan_status',
  values: OperationPlanRawForm | null = planCompleteValues(operation),
  recordId?: string,
): OperationPlanView {
  const identity = planIdentity(operation, recordId),
    selection = selectOperationPlan(
      planWorkspace(),
      operation,
      identity.recordId,
    )!;
  if (!selection) throw Error('Fixture requires a complete plan source');
  return {
    supported: true,
    ...identity,
    token: 'a'.repeat(64),
    target: structuredClone(selection.source.target),
    currentTarget: structuredClone(selection.source.target),
    source: structuredClone(selection.source),
    currentSource: structuredClone(selection.source),
    managers: structuredClone(selection.managers),
    currentManagers: structuredClone(selection.managers),
    values: values && structuredClone(values),
    currentValues: newOperationPlanForm(operation, selection.source),
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit:
      !!values &&
      !!operationPlanCommand(
        operation,
        planProject,
        selection.source.target,
        values,
        selection.source,
        selection.managers,
      ),
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export function planReceipt(
  view: OperationPlanView,
  submissionId = planSubmission,
): OperationPlanReceipt {
  const command = operationPlanCommand(
    view.operation,
    view.projectId,
    view.target,
    view.values!,
    view.source,
    view.managers,
  );
  if (!command)
    throw Error('Fixture requires a complete original plan command');
  const create = view.operation === 'plan_create',
    revise = view.operation === 'plan_revise',
    status = view.operation === 'plan_status',
    approve = view.operation === 'plan_approve';
  const recordId = create ? planCreated : view.target.planId!,
    revisionId = status
      ? null
      : create || revise
        ? planCreatedRevision
        : view.target.revisionId!,
    planVersion = create
      ? 1
      : view.target.planVersion + (revise || status ? 1 : 0),
    revisionVersion = status
      ? null
      : create || revise
        ? 1
        : view.target.revisionVersion + 1,
    planStatus = create
      ? 'planning'
      : status
        ? ((view.values as OperationPlanStatusForm)
            .status as OperationPlanStatus)
        : (view.source.plan!.status as OperationPlanStatus);
  const revisionStatus = status ? null : approve ? 'approved' : 'draft';
  return {
    ...command,
    ok: true,
    submissionId,
    result: {
      id: create || status ? recordId : revisionId!,
      entity: create || status ? 'execution_plans' : 'execution_plan_revisions',
      version: create || status ? planVersion : revisionVersion!,
      status: create || status ? planStatus : revisionStatus!,
      planId: recordId,
      planVersion,
      planStatus,
      revisionId,
      revisionVersion,
      revisionStatus,
      estimateRevisionId: status ? null : view.source.estimate!.id,
      scopeFingerprint: status ? null : view.source.estimate!.scopeFingerprint,
      supersededRevision:
        approve && view.source.approvedRevision
          ? {
              id: view.source.approvedRevision.id,
              version: view.source.approvedRevision.version,
              status: 'superseded',
            }
          : null,
    },
  };
}
export function planSubmittedView(
  operation: OperationPlanAction = 'plan_status',
): OperationPlanView {
  const view = planNativeView(operation);
  return {
    ...view,
    status: 'pending',
    canSave: false,
    canSubmit: false,
    submissionId: planSubmission,
  };
}
export function planLargeOriginalSource(): OperationPlanSource {
  const source = planNativeView().source,
    task = source.review!.tasks[0]!;
  source.review!.tasks.push(
    ...Array.from({ length: 90 }, (_, index) => ({
      ...structuredClone(task),
      id: planId(1000 + index),
      title: 'Retained original task ' + index,
      notes: 'x'.repeat(16000),
    })),
  );
  return source;
}
export function planProtectedView(
  operation: OperationPlanAction = 'plan_status',
  status: 'draft' | 'review' | 'done' = 'draft',
): ProtectedOriginalView & {
  ref: Extract<ProtectedOriginalRef, { family: 'operation_plan' }>;
  source: OperationPlanSource;
} {
  const view = planNativeView(operation);
  return {
    supported: true,
    ref: {
      family: 'operation_plan',
      sourceMenu: 'c'.repeat(64),
      operation,
      projectId: view.projectId,
      recordId: view.recordId,
    },
    token: 'd'.repeat(64),
    status,
    target: view.target,
    source: view.source,
    managers: view.managers,
    values: view.values,
    submissionId: status === 'draft' ? null : planSubmission,
    receipt: status === 'done' ? planReceipt(view) : null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'The original plan review and approved snapshot remain read-only.',
  };
}
export function planLegacyProtectedView(
  family: 'legacy_plan_creation' | 'legacy_plan_record' = 'legacy_plan_record',
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done' = 'draft',
  includeProject = false,
): ProtectedOriginalView {
  const input =
    family === 'legacy_plan_creation'
      ? {
          action: 'plan_create' as const,
          input: {
            contract_id: planContract,
            planned_start: '2026-02-',
            manager_id: ' unfinished manager ',
            notes: '  Original legacy creation notes  ',
          },
        }
      : {
          action: 'plan_status' as const,
          input: {
            id: planRecord,
            version: 7,
            status: ' in progress later ',
            reason: '  Original legacy status reason  ',
          },
        };
  return {
    supported: true,
    ref: {
      family,
      sourceMenu: 'e'.repeat(64),
      projectId: planProject,
      key: planSubmission,
    },
    token: 'f'.repeat(64),
    status,
    target: null,
    values: null,
    submissionId: planSubmission,
    receipt: null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: false,
    canRestore: false,
    canRequeue: false,
    hasHistory: false,
    message: 'Stored legacy execution plan evidence only.',
    legacyInput: {
      section: 'operations',
      ...(includeProject ? { projectId: planProject } : {}),
      values: input,
    },
    legacyAcknowledgment:
      status === 'done'
        ? {
            kind: 'stored_legacy_evidence',
            remoteId: planRecord,
            acknowledgedVersion: 7,
            receipt: { status: 'stored legacy evidence' },
          }
        : null,
  };
}
