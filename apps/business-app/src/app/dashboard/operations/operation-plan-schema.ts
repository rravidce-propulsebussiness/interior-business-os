import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  OPERATION_PLAN_ACTIONS,
  OPERATION_PLAN_STATUSES,
  OPERATION_PLAN_NEXT_STATUSES,
  OPERATION_PLAN_REVISION_STATUSES,
  OPERATION_PLAN_CONTRACT_STATUSES,
  OPERATION_PLAN_MAX_VERSION,
  OPERATION_PLAN_MAX_BYTES,
  OPERATION_PLAN_MAX_REVIEW_ROWS,
  OPERATION_PLAN_MAX_SNAPSHOT_BYTES,
  OPERATION_PLAN_DATE_POLICY,
  type OperationPlanAction,
  type OperationPlanCommand,
  type OperationPlanForm,
  type OperationPlanSource,
  type OperationPlanSnapshot,
  type OperationPlanReceipt,
  type OperationPlanResult,
  type OperationPlanStatus,
} from './operation-plan-types';
const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const integer = z.number().int().positive().max(2147483647);
const rawShort = retainedRawString(128),
  rawLong = retainedRawString(16000);
const scalar = (v: string) =>
  Array.from(v).every((c) => {
    const n = c.codePointAt(0)!;
    return n !== 0 && !(n >= 0xd800 && n <= 0xdfff);
  });
const trimSpaces = (v: string) => v.replace(/^ +| +$/g, '');
const unique = <T>(rows: readonly T[], key: (v: T) => string) =>
  new Set(rows.map(key)).size === rows.length;
export function operationPlanDateValid(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [year, month, day] = v.split('-').map(Number);
  if (!year || !month || !day || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
  );
}
const date = z.string().refine(operationPlanDateValid);
const timestamp = z.iso.datetime({ offset: true });
export const operationPlanTargetSchema = z
  .object({
    contractId: uuid,
    planId: uuid.nullable(),
    revisionId: uuid.nullable(),
    planVersion: z.number().int().min(0).max(2147483647),
    revisionVersion: z.number().int().min(0).max(2147483647),
    context: z
      .string()
      .regex(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
      ),
  })
  .strict()
  .refine((t) =>
    t.planId === null
      ? t.planVersion === 0 && t.revisionId === null && t.revisionVersion === 0
      : t.planVersion > 0 &&
        (t.revisionId === null
          ? t.revisionVersion === 0
          : t.revisionVersion > 0),
  );
export const operationPlanCreateFormSchema = z
  .object({
    contract_id: rawShort,
    manager_id: rawShort,
    planned_start: rawShort,
    planned_end: rawShort,
    notes: rawLong,
  })
  .strict();
export const operationPlanRevisionFormSchema = z
  .object({ notes: rawLong })
  .strict();
export const operationPlanStatusFormSchema = z
  .object({ status: rawShort, reason: rawLong })
  .strict();
export const operationPlanIdentityFormSchema = z.object({}).strict();
const common = { projectId: uuid, target: operationPlanTargetSchema };
/** Raw originals remain representable before dates, notes or choices are complete. */
export const operationPlanOriginalSchema = z
  .discriminatedUnion('operation', [
    z
      .object({
        ...common,
        operation: z.literal('plan_create'),
        values: operationPlanCreateFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('plan_revise'),
        values: operationPlanRevisionFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('plan_status'),
        values: operationPlanStatusFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('plan_refresh'),
        values: operationPlanIdentityFormSchema,
      })
      .strict(),
    z
      .object({
        ...common,
        operation: z.literal('plan_approve'),
        values: operationPlanIdentityFormSchema,
      })
      .strict(),
  ])
  .refine((c) =>
    c.operation === 'plan_create'
      ? c.target.planId === null
      : c.target.planId !== null &&
        (['plan_refresh', 'plan_approve'].includes(c.operation)
          ? c.target.revisionId !== null
          : c.target.revisionId === null),
  );
function canonicalInput(
  c: OperationPlanCommand,
): Record<string, string | number> {
  if (c.operation === 'plan_create')
    return {
      contract_id: c.values.contract_id,
      notes: c.values.notes,
      ...(c.values.manager_id ? { manager_id: c.values.manager_id } : {}),
      ...(c.values.planned_start
        ? { planned_start: c.values.planned_start }
        : {}),
      ...(c.values.planned_end ? { planned_end: c.values.planned_end } : {}),
    };
  if (c.operation === 'plan_revise')
    return {
      id: c.target.planId!,
      version: c.target.planVersion,
      notes: c.values.notes,
    };
  if (c.operation === 'plan_status')
    return {
      id: c.target.planId!,
      version: c.target.planVersion,
      status: c.values.status,
      reason: c.values.reason,
    };
  return { id: c.target.revisionId!, version: c.target.revisionVersion };
}
export function operationPlanCanonicalBytes(c: OperationPlanCommand) {
  const input = canonicalInput(c),
    fields = Object.keys(input).length;
  // PostgreSQL jsonb::text inserts one space after each colon and comma.
  return (
    new TextEncoder().encode(JSON.stringify(input)).length + 2 * fields - 1
  );
}
export function operationPlanStaticValid(c: OperationPlanCommand) {
  if (operationPlanCanonicalBytes(c) > OPERATION_PLAN_MAX_BYTES) return false;
  if (
    (c.operation === 'plan_revise' || c.operation === 'plan_status') &&
    c.target.planVersion > OPERATION_PLAN_MAX_VERSION
  )
    return false;
  if (
    (c.operation === 'plan_refresh' || c.operation === 'plan_approve') &&
    c.target.revisionVersion > OPERATION_PLAN_MAX_VERSION
  )
    return false;
  if (c.operation === 'plan_create') {
    const v = c.values;
    return (
      z.uuid().safeParse(v.contract_id).success &&
      v.contract_id.toLowerCase() === c.target.contractId &&
      (v.manager_id === '' || z.uuid().safeParse(v.manager_id).success) &&
      [v.planned_start, v.planned_end].every(
        (s) => s === '' || operationPlanDateValid(s),
      ) &&
      (!v.planned_start ||
        !v.planned_end ||
        v.planned_start <= v.planned_end) &&
      scalar(v.notes) &&
      Array.from(v.notes).length <= 10000
    );
  }
  if (c.operation === 'plan_revise')
    return scalar(c.values.notes) && Array.from(c.values.notes).length <= 10000;
  if (c.operation === 'plan_status')
    return (
      OPERATION_PLAN_NEXT_STATUSES.some((s) => s === c.values.status) &&
      scalar(c.values.reason) &&
      Array.from(c.values.reason).length <= 10000 &&
      c.values.reason.trim().length > 0 &&
      (!['on_hold', 'cancelled'].includes(c.values.status) ||
        Array.from(trimSpaces(c.values.reason)).length >= 3)
    );
  return true;
}
export const operationPlanCommandSchema = operationPlanOriginalSchema.refine(
  operationPlanStaticValid,
);
export const operationPlanReadinessSchema = z
  .object({
    tasks_complete: z.boolean(),
    snags_resolved: z.boolean(),
    final_passed: z.boolean(),
    inspections_passed: z.boolean(),
    critical_resolved: z.boolean(),
    ready: z.boolean(),
  })
  .strict()
  .refine(
    (r) =>
      r.ready ===
      (r.tasks_complete &&
        r.snags_resolved &&
        r.final_passed &&
        r.inspections_passed &&
        r.critical_resolved),
  );
// Historical physical rows may contain longer text than a new command allows.
// The complete context/snapshot byte budgets remain the read boundaries.
const text = z.string().max(OPERATION_PLAN_MAX_SNAPSHOT_BYTES).refine(scalar),
  label = z.string().min(1).max(400).refine(scalar);
const physicalTitle = text.refine((value) => {
  const length = Array.from(trimSpaces(value)).length;
  return length >= 1 && length <= 200;
});
const fraction = z
  .string()
  .max(64)
  .regex(/^\d+(?:\.\d{1,6})?$/);
const progress = fraction.refine((v) => Number(v) <= 100),
  weight = fraction.refine((v) => Number(v) > 0);
const row = {
  id: uuid,
  organization_id: uuid,
  project_id: uuid,
  version: integer,
  created_by: uuid.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
};
const dates = {
  planned_start: date.nullable(),
  planned_end: date.nullable(),
  actual_start: date.nullable(),
  actual_end: date.nullable(),
};
const planRow = z
  .object({
    ...row,
    ...dates,
    contract_id: uuid,
    plan_number: label,
    status: z.enum(OPERATION_PLAN_STATUSES),
    manager_id: uuid.nullable(),
    notes: text,
  })
  .strict();
const workRow = z
  .object({
    ...row,
    plan_id: uuid,
    area_id: uuid.nullable(),
    scope_id: uuid.nullable(),
    name: physicalTitle,
    source_type: z.enum(['manual', 'quotation', 'change_order']),
    source_id: uuid.nullable(),
    scope_state: z.enum([
      'not_estimated',
      'estimated',
      'procurement_required',
      'procurement_ready',
      'in_execution',
      'completed',
      'removed_pending_confirmation',
      'no_longer_required',
    ]),
    weight,
    notes: text,
  })
  .strict();
const milestoneRow = z
  .object({
    ...row,
    ...dates,
    plan_id: uuid,
    name: physicalTitle,
    description: text,
    sequence: z.number().int(),
    owner_id: uuid.nullable(),
    status: z.enum([
      'not_started',
      'in_progress',
      'blocked',
      'completed',
      'cancelled',
    ]),
    completion_percentage: progress,
    notes: text,
  })
  .strict();
const taskRow = z
  .object({
    ...row,
    ...dates,
    plan_id: uuid,
    area_id: uuid.nullable(),
    work_package_id: uuid.nullable(),
    milestone_id: uuid.nullable(),
    title: physicalTitle,
    description: text,
    assigned_to: uuid.nullable(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']),
    status: z.enum(['todo', 'in_progress', 'blocked', 'done', 'cancelled']),
    completion_percentage: progress,
    weight,
    block_reason: text,
    blocked_at: timestamp.nullable(),
    blocked_by: uuid.nullable(),
    notes: text,
  })
  .strict();
const dependencyRow = z
  .object({ ...row, task_id: uuid, predecessor_id: uuid })
  .strict();
/** Exactly the five physical canonical snapshot collections; no financial fields. */
export const operationPlanSnapshotSchema = z
  .object({
    plan: planRow,
    work_packages: z.array(workRow).max(OPERATION_PLAN_MAX_REVIEW_ROWS),
    milestones: z.array(milestoneRow).max(OPERATION_PLAN_MAX_REVIEW_ROWS),
    tasks: z.array(taskRow).max(OPERATION_PLAN_MAX_REVIEW_ROWS),
    dependencies: z.array(dependencyRow).max(OPERATION_PLAN_MAX_REVIEW_ROWS),
  })
  .strict()
  .refine((s) => {
    const rows = [
      ...s.work_packages,
      ...s.milestones,
      ...s.tasks,
      ...s.dependencies,
    ];
    if (
      new TextEncoder().encode(JSON.stringify(s)).length >
        OPERATION_PLAN_MAX_SNAPSHOT_BYTES ||
      rows.some(
        (r) =>
          r.organization_id !== s.plan.organization_id ||
          r.project_id !== s.plan.project_id,
      ) ||
      [s.work_packages, s.milestones, s.tasks, s.dependencies].some(
        (rs) => new Set(rs.map((r) => r.id)).size !== rs.length,
      ) ||
      [...s.work_packages, ...s.milestones, ...s.tasks].some(
        (r) => r.plan_id !== s.plan.id,
      )
    )
      return false;
    const tasks = new Set(s.tasks.map((r) => r.id)),
      milestones = new Set(s.milestones.map((r) => r.id)),
      work = new Set(s.work_packages.map((r) => r.id));
    return (
      s.tasks.every(
        (t) =>
          (t.work_package_id === null || work.has(t.work_package_id)) &&
          (t.milestone_id === null || milestones.has(t.milestone_id)),
      ) &&
      s.dependencies.every(
        (d) =>
          d.task_id !== d.predecessor_id &&
          tasks.has(d.task_id) &&
          tasks.has(d.predecessor_id),
      ) &&
      unique(s.dependencies, (d) => d.task_id + ':' + d.predecessor_id)
    );
  })
  .transform((s) => s as OperationPlanSnapshot);
const fingerprint = z.string().regex(/^[0-9a-f]{32}$/);
export const operationPlanContractSchema = z
  .object({
    id: uuid,
    number: label,
    status: z.enum(OPERATION_PLAN_CONTRACT_STATUSES),
    version: integer,
    acceptedAt: timestamp,
  })
  .strict();
export const operationPlanEstimateSchema = z
  .object({
    id: uuid,
    rootId: uuid,
    number: label,
    revisionNumber: integer,
    version: integer,
    status: z.literal('approved'),
    scopeFingerprint: fingerprint,
    currentScopeFingerprint: fingerprint,
    matchesCurrentScope: z.boolean(),
    approvedAt: timestamp.nullable(),
    approvedBy: uuid.nullable(),
  })
  .strict()
  .refine(
    (e) =>
      e.matchesCurrentScope ===
      (e.scopeFingerprint === e.currentScopeFingerprint),
  );
export const operationPlanRevisionSchema = z
  .object({
    id: uuid,
    number: integer,
    version: integer,
    status: z.enum(OPERATION_PLAN_REVISION_STATUSES),
    estimateRevisionId: uuid,
    scopeFingerprint: fingerprint,
    notes: text,
    approvedAt: timestamp.nullable(),
    approvedBy: uuid.nullable(),
  })
  .strict()
  .refine((r) =>
    ['approved', 'superseded'].includes(r.status)
      ? r.approvedAt !== null && r.approvedBy !== null
      : r.approvedAt === null && r.approvedBy === null,
  );

export function operationPlanTransitions(
  source: Pick<
    OperationPlanSource,
    | 'plan'
    | 'approvedRevision'
    | 'readiness'
    | 'agreementAuthorized'
    | 'hasApprovedHandover'
  >,
): OperationPlanStatus[] {
  const p = source.plan;
  if (!p) return [];
  const transitions: Record<string, OperationPlanStatus[]> = {
    not_started: ['planning', 'in_progress', 'cancelled'],
    planning: ['in_progress', 'cancelled'],
    in_progress: ['on_hold', 'punch_list', 'cancelled'],
    on_hold: ['in_progress', 'cancelled'],
    punch_list: ['in_progress', 'ready_for_handover'],
    ready_for_handover: ['punch_list'],
    handed_over: ['completed'],
  };
  return (transitions[p.status] ?? []).filter(
    (status) =>
      (status !== 'in_progress' ||
        (source.approvedRevision !== null && source.agreementAuthorized)) &&
      (!['ready_for_handover', 'completed'].includes(status) ||
        source.readiness.ready) &&
      (status !== 'completed' || source.hasApprovedHandover),
  );
}
export const operationPlanSourceSchema = z
  .object({
    kind: z.enum(['creation', 'plan', 'revision']),
    target: operationPlanTargetSchema,
    contract: operationPlanContractSchema,
    plan: planRow.nullable(),
    revision: operationPlanRevisionSchema.nullable(),
    estimate: operationPlanEstimateSchema.nullable(),
    review: operationPlanSnapshotSchema.nullable(),
    savedSnapshot: operationPlanSnapshotSchema.nullable(),
    draftRevision: operationPlanRevisionSchema.nullable(),
    approvedRevision: operationPlanRevisionSchema.nullable(),
    nextRevisionNumber: integer.nullable(),
    readiness: operationPlanReadinessSchema,
    agreementAuthorized: z.boolean(),
    hasApprovedHandover: z.boolean(),
    datePolicy: z
      .object({
        blankCreateDateBehavior: z.literal('leave_unset'),
        minimum: z.literal('0001-01-01'),
        maximum: z.literal('9999-12-31'),
      })
      .strict(),
    allowedStatuses: z.array(z.enum(OPERATION_PLAN_NEXT_STATUSES)).max(7),
    actions: z.array(z.enum(OPERATION_PLAN_ACTIONS)).max(5),
    blockers: z.array(z.string().min(1).max(1000)).max(10),
  })
  .strict()
  .refine((s) => {
    if (
      s.target.contractId !== s.contract.id ||
      !unique(s.actions, (a) => a) ||
      !unique(s.allowedStatuses, (a) => a) ||
      (s.draftRevision && s.draftRevision.status !== 'draft') ||
      (s.approvedRevision && s.approvedRevision.status !== 'approved')
    )
      return false;
    if (s.kind === 'creation')
      return (
        s.target.planId === null &&
        s.plan === null &&
        s.revision === null &&
        s.review === null &&
        s.savedSnapshot === null &&
        s.draftRevision === null &&
        s.approvedRevision === null &&
        s.nextRevisionNumber === 1 &&
        s.allowedStatuses.length === 0 &&
        s.actions.every((a) => a === 'plan_create') &&
        (!s.actions.length ||
          (s.estimate?.matchesCurrentScope === true &&
            !['closed', 'cancelled'].includes(s.contract.status)))
      );
    if (
      !s.plan ||
      !s.review ||
      s.target.planId !== s.plan.id ||
      s.target.planVersion !== s.plan.version ||
      s.plan.contract_id !== s.contract.id ||
      stable(s.review.plan) !== stable(s.plan) ||
      s.actions.includes('plan_create') ||
      (s.savedSnapshot &&
        (s.savedSnapshot.plan.id !== s.plan.id ||
          s.savedSnapshot.plan.organization_id !== s.plan.organization_id ||
          s.savedSnapshot.plan.project_id !== s.plan.project_id ||
          s.savedSnapshot.plan.contract_id !== s.contract.id))
    )
      return false;
    if (s.kind === 'plan')
      return (
        s.target.revisionId === null &&
        s.revision === null &&
        s.savedSnapshot === null &&
        s.actions.every((a) => a === 'plan_revise' || a === 'plan_status') &&
        s.actions.includes('plan_status') === s.allowedStatuses.length > 0 &&
        s.allowedStatuses.every((status) =>
          operationPlanTransitions(s).includes(status),
        ) &&
        (!s.actions.length ||
          s.target.planVersion <= OPERATION_PLAN_MAX_VERSION) &&
        (!s.actions.includes('plan_revise') ||
          (!s.draftRevision &&
            s.nextRevisionNumber !== null &&
            s.estimate?.matchesCurrentScope === true &&
            !['completed', 'cancelled', 'handed_over'].includes(s.plan.status)))
      );
    if (
      !s.revision ||
      s.target.revisionId !== s.revision.id ||
      s.target.revisionVersion !== s.revision.version ||
      s.allowedStatuses.length ||
      s.actions.some((a) => a !== 'plan_refresh' && a !== 'plan_approve') ||
      (['approved', 'superseded'].includes(s.revision.status) &&
        !s.savedSnapshot)
    )
      return false;
    if (s.revision.status !== 'draft') return !s.actions.length;
    return (
      stable(s.revision) === stable(s.draftRevision) &&
      (!s.actions.length || s.revision.version <= OPERATION_PLAN_MAX_VERSION) &&
      (!s.actions.includes('plan_refresh') ||
        (s.estimate?.matchesCurrentScope === true &&
          !['completed', 'cancelled', 'handed_over'].includes(
            s.plan.status,
          ))) &&
      (!s.actions.includes('plan_approve') ||
        (s.estimate?.matchesCurrentScope === true &&
          s.revision.estimateRevisionId === s.estimate.id &&
          s.revision.scopeFingerprint === s.estimate.scopeFingerprint &&
          s.review.tasks.length > 0))
    );
  })
  .transform((s) => s as OperationPlanSource);

export function newOperationPlanForm(
  action: OperationPlanAction,
  source?: OperationPlanSource,
): OperationPlanForm {
  if (action === 'plan_create')
    return {
      contract_id: source?.target.contractId ?? '',
      manager_id: '',
      planned_start: '',
      planned_end: '',
      notes: '',
    };
  if (action === 'plan_revise') return { notes: '' };
  if (action === 'plan_status') return { status: '', reason: '' };
  return {};
}
export function validateOperationPlanSubmission(
  input: unknown,
  source?: OperationPlanSource,
  managers?: readonly { id: string; label: string }[],
): OperationPlanCommand {
  const c = operationPlanCommandSchema.parse(input);
  if (
    source &&
    (stable(c.target) !== stable(source.target) ||
      !source.actions.includes(c.operation))
  )
    throw Error('Review the complete current plan, revision and authority.');
  if (
    c.operation === 'plan_create' &&
    c.values.manager_id &&
    managers &&
    !managers.some((m) => m.id === c.values.manager_id.toLowerCase())
  )
    throw Error(
      'Choose a current eligible project manager or leave the optional choice empty.',
    );
  if (
    c.operation === 'plan_status' &&
    source &&
    !source.allowedStatuses.some((status) => status === c.values.status)
  )
    throw Error('Choose a currently eligible physical execution status.');
  return c;
}
export const operationPlanResultSchema = z
  .object({
    id: uuid,
    entity: z.enum(['execution_plans', 'execution_plan_revisions']),
    version: integer,
    status: z.enum([
      ...OPERATION_PLAN_STATUSES,
      ...OPERATION_PLAN_REVISION_STATUSES,
    ]),
    planId: uuid,
    planVersion: integer,
    planStatus: z.enum(OPERATION_PLAN_STATUSES),
    revisionId: uuid.nullable(),
    revisionVersion: integer.nullable(),
    revisionStatus: z.enum(OPERATION_PLAN_REVISION_STATUSES).nullable(),
    estimateRevisionId: uuid.nullable(),
    scopeFingerprint: fingerprint.nullable(),
    supersededRevision: z
      .object({ id: uuid, version: integer, status: z.literal('superseded') })
      .strict()
      .nullable(),
  })
  .strict();
function resultMatches(c: OperationPlanCommand, r: OperationPlanResult) {
  if (c.operation !== 'plan_create' && r.planId !== c.target.planId)
    return false;
  if (c.operation === 'plan_status')
    return (
      r.id === r.planId &&
      r.entity === 'execution_plans' &&
      r.version === c.target.planVersion + 1 &&
      r.planVersion === r.version &&
      r.status === r.planStatus &&
      r.planStatus === c.values.status &&
      r.revisionId === null &&
      r.revisionVersion === null &&
      r.revisionStatus === null &&
      r.estimateRevisionId === null &&
      r.scopeFingerprint === null &&
      r.supersededRevision === null
    );
  if (
    r.revisionId === null ||
    r.revisionVersion === null ||
    r.revisionStatus === null ||
    r.estimateRevisionId === null ||
    r.scopeFingerprint === null
  )
    return false;
  if (c.operation === 'plan_create')
    return (
      r.id === r.planId &&
      r.entity === 'execution_plans' &&
      r.version === 1 &&
      r.planVersion === 1 &&
      r.status === 'planning' &&
      r.planStatus === 'planning' &&
      r.revisionVersion === 1 &&
      r.revisionStatus === 'draft' &&
      r.supersededRevision === null
    );
  if (
    r.entity !== 'execution_plan_revisions' ||
    r.id !== r.revisionId ||
    r.version !== r.revisionVersion ||
    r.status !== r.revisionStatus
  )
    return false;
  if (c.operation === 'plan_revise')
    return (
      r.planVersion === c.target.planVersion + 1 &&
      r.revisionVersion === 1 &&
      r.revisionStatus === 'draft' &&
      r.supersededRevision === null
    );
  return (
    r.planVersion === c.target.planVersion &&
    r.revisionId === c.target.revisionId &&
    r.revisionVersion === c.target.revisionVersion + 1 &&
    (c.operation === 'plan_refresh'
      ? r.revisionStatus === 'draft' && r.supersededRevision === null
      : r.revisionStatus === 'approved' &&
        (r.supersededRevision === null ||
          r.supersededRevision.id !== r.revisionId))
  );
}
export const operationPlanReceiptSchema = z
  .object({
    ok: z.literal(true),
    submissionId: uuid,
    operation: z.enum(OPERATION_PLAN_ACTIONS),
    projectId: uuid,
    target: operationPlanTargetSchema,
    values: z.unknown(),
    result: operationPlanResultSchema,
  })
  .strict()
  .superRefine((r, ctx) => {
    const c = operationPlanOriginalSchema.safeParse({
      operation: r.operation,
      projectId: r.projectId,
      target: r.target,
      values: r.values,
    });
    if (!c.success || !resultMatches(c.data, r.result))
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid original execution plan acknowledgment.',
      });
  })
  .transform((r) => r as OperationPlanReceipt);
function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, value]) => JSON.stringify(k) + ':' + stable(value))
        .join(',') +
      '}'
    );
  return JSON.stringify(v);
}
export function operationPlanReceiptMatches(
  value: unknown,
  c: OperationPlanCommand,
  submission: string,
): value is OperationPlanReceipt {
  const parsed = operationPlanReceiptSchema.safeParse(value);
  if (!parsed.success) return false;
  const { ok, submissionId, result, ...original } = parsed.data;
  void ok;
  void result;
  return submissionId === submission && stable(original) === stable(c);
}
export const operationPlanDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    operation: z.enum(OPERATION_PLAN_ACTIONS),
    target: operationPlanTargetSchema,
    values: z.unknown(),
    result: operationPlanResultSchema,
  })
  .strict();
export const operationPlanDatePolicy = OPERATION_PLAN_DATE_POLICY;
