import { z } from 'zod';
import { operationPlanTargetSchema } from './operation-plan-schema';
import { operationPlanTargetBelongs } from './operation-plan-native';
import {
  operationPlanActionSchema,
  operationPlanIndex,
  operationPlanStable,
  type OperationPlanIndex,
} from './operation-plan-model';
import type {
  OperationPlanAction,
  OperationPlanTarget,
} from './operation-plan-types';

export function operationPlanLink(
  operation: OperationPlanAction,
  projectId: string,
  recordId: string,
): string {
  if (
    !operationPlanActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(recordId).success
  )
    throw Error('Invalid plan navigation.');
  return (
    '/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (operation === 'plan_create' ? '&contract=' : '&id=') +
    recordId
  );
}
export function operationPlanReviewUrl(
  url: string,
  operation: OperationPlanAction,
  projectId: string,
  recordId: string,
): boolean {
  try {
    const parsed = new URL(url);
    if (
      !operationPlanActionSchema.safeParse(operation).success ||
      !z.uuid().safeParse(projectId).success ||
      !z.uuid().safeParse(recordId).success ||
      parsed.hash
    )
      return false;
    if (
      operation !== 'plan_create' &&
      parsed.pathname ===
        '/dashboard/operations/' +
          (operation === 'plan_revise' || operation === 'plan_status'
            ? 'execution_plans'
            : 'execution_plan_revisions') +
          '/' +
          recordId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + operation)
      return false;
    const key = operation === 'plan_create' ? 'contract' : 'id';
    const entries = [...parsed.searchParams.entries()];
    return (
      entries.length === 2 &&
      parsed.searchParams.getAll('project').length === 1 &&
      parsed.searchParams.get('project') === projectId &&
      parsed.searchParams.getAll(key).length === 1 &&
      parsed.searchParams.get(key) === recordId &&
      entries.every(([name]) => name === 'project' || name === key)
    );
  } catch {
    return false;
  }
}
export async function requestOperationPlanReview(
  operation: OperationPlanAction,
  projectId: string,
  recordId: string,
  organizationId: string,
  target: OperationPlanTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !operationPlanTargetSchema.safeParse(target).success ||
    !operationPlanTargetBelongs({ operation, projectId, recordId }, target)
  )
    return false;
  const url = window.location.href;
  if (!operationPlanReviewUrl(url, operation, projectId, recordId))
    return false;
  return new Promise<boolean>((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      resolve(ok === true && window.location.href === url);
    };
    const timer = window.setTimeout(() => finish(false), 5000);
    const unhandled = window.dispatchEvent(
      new CustomEvent('business-operation-plan-review', {
        cancelable: true,
        detail: {
          url,
          organizationId,
          projectId,
          operation,
          recordId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
function workspaceFromModule(value: unknown): OperationPlanIndex | null {
  const parsed = z
    .object({ props: z.record(z.string(), z.unknown()) })
    .safeParse(value);
  if (!parsed.success) return null;
  if (parsed.data.props.planWorkspace !== undefined)
    return operationPlanIndex(parsed.data.props.planWorkspace);
  const { action, recordId, ...context } = parsed.data.props;
  if (
    action !== undefined &&
    (!operationPlanActionSchema.safeParse(action).success ||
      (action === 'plan_create'
        ? recordId !== null && !z.uuid().safeParse(recordId).success
        : !z.uuid().safeParse(recordId).success))
  )
    return null;
  if (action === undefined && recordId !== undefined) return null;
  return operationPlanIndex(context);
}
/** A selected plan review cannot adopt a neighboring plan's changed action grant. */
export function sameOperationPlanAuthority(
  current: unknown,
  next: unknown,
  operation: OperationPlanAction,
  recordId: string,
): boolean {
  const a = workspaceFromModule(current),
    b = workspaceFromModule(next);
  if (
    !a ||
    !b ||
    a.organizationId !== b.organizationId ||
    a.projectId !== b.projectId ||
    !a.access.view ||
    !b.access.view ||
    !a.access.complete ||
    !b.access.complete ||
    !operationPlanActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(recordId).success
  )
    return false;
  const selected =
    (operation === 'plan_create'
      ? 'contract:'
      : operation === 'plan_revise' || operation === 'plan_status'
        ? 'plan:'
        : 'revision:') + recordId;
  const descriptor = (index: OperationPlanIndex) =>
    [...index.creations, ...index.sources]
      .map((source) => ({
        key:
          source.kind === 'creation'
            ? 'contract:' + source.target.contractId
            : source.kind === 'plan'
              ? 'plan:' + source.target.planId
              : 'revision:' + source.target.revisionId,
        actions: [...source.actions].sort(),
      }))
      .filter((source) => source.key !== selected)
      .sort((x, y) => x.key.localeCompare(y.key));
  const before = descriptor(a),
    keys = new Set(before.map((item) => item.key));
  return (
    operationPlanStable(before) ===
    operationPlanStable(descriptor(b).filter((item) => keys.has(item.key)))
  );
}
