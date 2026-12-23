import { z } from 'zod';
import {
  operationPlanSourceSchema,
  operationPlanReadinessSchema,
  operationPlanOriginalSchema,
  operationPlanTargetSchema,
  validateOperationPlanSubmission,
} from './operation-plan-schema';
import {
  OPERATION_PLAN_ACTIONS,
  OPERATION_PLAN_MAX_CREATIONS,
  OPERATION_PLAN_MAX_SOURCES,
  OPERATION_PLAN_MAX_MANAGERS,
  OPERATION_PLAN_MAX_CONTEXT_BYTES,
  type OperationPlanAction,
  type OperationPlanCommand,
  type OperationPlanContext,
  type OperationPlanForm,
  type OperationPlanSource,
  type OperationPlanTarget,
  type OperationPlanReceipt,
} from './operation-plan-types';

export type OperationPlanRawForm = OperationPlanForm;
export type OperationPlanWorkspaceProps = OperationPlanContext & {
  organizationId: string;
  projectId: string;
};
export const operationPlanActionSchema = z.enum(OPERATION_PLAN_ACTIONS);
export const operationPlanManagersSchema = z
  .array(z.object({ id: z.uuid(), label: z.string().min(1).max(400) }).strict())
  .max(OPERATION_PLAN_MAX_MANAGERS)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
  );
export type OperationPlanManager = z.infer<
  typeof operationPlanManagersSchema
>[number];
export function operationPlanStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationPlanStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([key, item]) =>
            JSON.stringify(key) + ':' + operationPlanStable(item),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationPlanSourceKey(source: OperationPlanSource): string {
  return source.kind === 'creation'
    ? 'contract:' + source.target.contractId
    : source.kind === 'plan'
      ? 'plan:' + source.target.planId
      : 'revision:' + source.target.revisionId;
}
export const operationPlanWorkspaceSchema = z
  .object({
    organizationId: z.uuid(),
    projectId: z.uuid(),
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    creations: z
      .array(operationPlanSourceSchema)
      .max(OPERATION_PLAN_MAX_CREATIONS),
    sources: z.array(operationPlanSourceSchema).max(OPERATION_PLAN_MAX_SOURCES),
    managers: operationPlanManagersSchema,
    readiness: operationPlanReadinessSchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((p) => {
    const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;
    const all = [...p.creations, ...p.sources];
    const plans = p.sources.filter((source) => source.kind === 'plan');
    const occupied = new Set(
      p.sources.map((source) => source.target.contractId),
    );
    if (
      !unique(all.map(operationPlanSourceKey)) ||
      !unique(plans.map((source) => source.target.contractId)) ||
      p.creations.some(
        (source) =>
          source.kind !== 'creation' || occupied.has(source.target.contractId),
      ) ||
      p.sources.some(
        (source) =>
          source.kind === 'creation' ||
          source.plan?.project_id !== p.projectId ||
          source.plan.organization_id !== p.organizationId,
      )
    )
      return false;
    if (!p.access.complete || !p.access.view)
      return (
        !p.access.submit &&
        !all.length &&
        !p.managers.length &&
        p.readiness === null &&
        p.reason !== null &&
        (!p.access.complete || p.access.view)
      );
    // An explicit selected-source review may retain neighboring original sources.
    // Each source proves its own readiness and snapshot; top-level readiness is
    // the freshly fetched project state, never a replacement for those originals.
    return (
      p.reason === null &&
      p.readiness !== null &&
      p.access.submit === all.some((source) => source.actions.length > 0)
    );
  });
export type OperationPlanIndex = OperationPlanWorkspaceProps;
export type OperationPlanSelection = {
  operation: OperationPlanAction;
  projectId: string;
  recordId: string;
  organizationId: string;
  source: OperationPlanSource;
  managers: OperationPlanManager[];
  submit: boolean;
  scope: string;
};
export function operationPlanIndex(value: unknown): OperationPlanIndex | null {
  try {
    if (
      new TextEncoder().encode(JSON.stringify(value)).length >
      OPERATION_PLAN_MAX_CONTEXT_BYTES
    )
      return null;
    const parsed = operationPlanWorkspaceSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export function sameOperationPlanTarget(
  a: OperationPlanTarget,
  b: OperationPlanTarget,
): boolean {
  return (
    operationPlanTargetSchema.safeParse(a).success &&
    operationPlanTargetSchema.safeParse(b).success &&
    a.contractId === b.contractId &&
    a.planId === b.planId &&
    a.revisionId === b.revisionId &&
    a.planVersion === b.planVersion &&
    a.revisionVersion === b.revisionVersion &&
    a.context === b.context
  );
}
function normalizedSource(source: OperationPlanSource) {
  return {
    ...source,
    actions: [...source.actions].sort(),
    allowedStatuses: [...source.allowedStatuses].sort(),
  };
}
function normalizedManagers(managers: readonly OperationPlanManager[]) {
  return [...managers].sort((a, b) => a.id.localeCompare(b.id));
}
export function sameOperationPlanSource(
  a: OperationPlanSource | null,
  b: OperationPlanSource | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    operationPlanStable(normalizedSource(a)) ===
    operationPlanStable(normalizedSource(b))
  );
}
export function sameOperationPlanManagers(
  a: readonly OperationPlanManager[],
  b: readonly OperationPlanManager[],
): boolean {
  return (
    operationPlanStable(normalizedManagers(a)) ===
    operationPlanStable(normalizedManagers(b))
  );
}
export function selectOperationPlan(
  index: OperationPlanIndex | null,
  operation: OperationPlanAction,
  recordId: string | null,
): OperationPlanSelection | null {
  if (
    !index?.access.view ||
    !index.access.complete ||
    !z.uuid().safeParse(recordId).success
  )
    return null;
  const source =
    operation === 'plan_create'
      ? index.creations.find((item) => item.target.contractId === recordId)
      : index.sources.find((item) =>
          operation === 'plan_revise' || operation === 'plan_status'
            ? item.kind === 'plan' && item.target.planId === recordId
            : item.kind === 'revision' && item.target.revisionId === recordId,
        );
  if (!source) return null;
  const managers = operation === 'plan_create' ? index.managers : [];
  return {
    operation,
    projectId: index.projectId,
    recordId: recordId!,
    organizationId: index.organizationId,
    source: structuredClone(source),
    managers: structuredClone(managers),
    submit: index.access.submit && source.actions.includes(operation),
    scope: operationPlanStable([
      index.organizationId,
      index.projectId,
      index.access,
      operation,
      normalizedSource(source),
      normalizedManagers(managers),
    ]),
  };
}
export function operationPlanCommand(
  operation: OperationPlanAction,
  projectId: string,
  target: OperationPlanTarget,
  values: OperationPlanRawForm,
  source?: OperationPlanSource,
  managers?: readonly OperationPlanManager[],
): OperationPlanCommand | null {
  try {
    return validateOperationPlanSubmission(
      { operation, projectId, target, values },
      source,
      managers,
    );
  } catch {
    return null;
  }
}
export function parseOperationPlanForm(
  operation: OperationPlanAction,
  projectId: string,
  target: OperationPlanTarget,
  values: unknown,
): OperationPlanRawForm {
  return operationPlanOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  }).values;
}
export function sameOperationPlanForm(
  a: OperationPlanRawForm | null,
  b: OperationPlanRawForm | null,
): boolean {
  return operationPlanStable(a) === operationPlanStable(b);
}
export function operationPlanReceiptSourceMatches(
  receipt: OperationPlanReceipt,
  source: OperationPlanSource,
): boolean {
  if (!sameOperationPlanTarget(receipt.target, source.target)) return false;
  if (receipt.operation === 'plan_status') return source.kind === 'plan';
  const result = receipt.result;
  if (
    !source.estimate ||
    result.estimateRevisionId !== source.estimate.id ||
    result.scopeFingerprint !== source.estimate.scopeFingerprint
  )
    return false;
  if (
    receipt.operation !== 'plan_create' &&
    result.planStatus !== source.plan?.status
  )
    return false;
  if (
    receipt.operation === 'plan_revise' &&
    result.revisionId === source.approvedRevision?.id
  )
    return false;
  if (receipt.operation === 'plan_approve') {
    const prior = source.approvedRevision;
    return prior
      ? result.supersededRevision?.id === prior.id &&
          result.supersededRevision.version === prior.version &&
          result.supersededRevision.status === 'superseded'
      : result.supersededRevision === null;
  }
  return true;
}
export function operationPlanTitle(action: OperationPlanAction): string {
  return (
    {
      plan_create: 'Create execution plan',
      plan_revise: 'Create plan revision',
      plan_refresh: 'Refresh draft estimate basis',
      plan_approve: 'Approve plan revision',
      plan_status: 'Update execution status',
    } as const
  )[action];
}
export function operationPlanPhase(status: string): string {
  return status === 'done'
    ? 'Original execution plan command acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for original confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent execution plan preparation';
}
