import { z } from 'zod';
import { operationWorkOrderTargetSchema } from './operation-work-order-schema';
import {
  operationWorkOrderActionSchema,
  operationWorkOrderIndex,
  operationWorkOrderStable,
  type OperationWorkOrderIndex,
} from './operation-work-order-model';
import type {
  OperationWorkOrderAction,
  OperationWorkOrderTarget,
} from './operation-work-order-types';

export function operationWorkOrderLink(
  operation: OperationWorkOrderAction,
  projectId: string,
  targetId: string | null,
): string {
  if (
    !operationWorkOrderActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(projectId).success ||
    (operation === 'work_order_create'
      ? targetId !== null
      : !z.uuid().safeParse(targetId).success)
  )
    throw Error('Invalid work order navigation.');
  return (
    '/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (targetId === null ? '' : '&id=' + targetId)
  );
}
export function operationWorkOrderReviewUrl(
  url: string,
  operation: OperationWorkOrderAction,
  projectId: string,
  targetId: string | null,
): boolean {
  try {
    const parsed = new URL(url);
    if (
      !operationWorkOrderActionSchema.safeParse(operation).success ||
      !z.uuid().safeParse(projectId).success ||
      (operation === 'work_order_create'
        ? targetId !== null
        : !z.uuid().safeParse(targetId).success) ||
      parsed.hash
    )
      return false;
    if (
      targetId !== null &&
      parsed.pathname ===
        '/dashboard/operations/' +
          (operation.startsWith('measurement_')
            ? 'work_measurements'
            : 'subcontractor_work_orders') +
          '/' +
          targetId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + operation)
      return false;
    const entries = [...parsed.searchParams.entries()];
    return (
      entries.length === (targetId === null ? 1 : 2) &&
      parsed.searchParams.getAll('project').length === 1 &&
      parsed.searchParams.get('project') === projectId &&
      (targetId === null
        ? !parsed.searchParams.has('id')
        : parsed.searchParams.getAll('id').length === 1 &&
          parsed.searchParams.get('id') === targetId) &&
      entries.every(([key]) => key === 'project' || key === 'id')
    );
  } catch {
    return false;
  }
}
export async function requestOperationWorkOrderReview(
  operation: OperationWorkOrderAction,
  projectId: string,
  targetId: string | null,
  organizationId: string,
  target: OperationWorkOrderTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !operationWorkOrderTargetSchema.safeParse(target).success ||
    target.targetId !== targetId
  )
    return false;
  const url = window.location.href;
  if (!operationWorkOrderReviewUrl(url, operation, projectId, targetId))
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
      new CustomEvent('business-operation-work-order-review', {
        cancelable: true,
        detail: {
          url,
          organizationId,
          projectId,
          operation,
          targetId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
function workspaceFromModule(value: unknown): OperationWorkOrderIndex | null {
  const p = z
    .object({ props: z.record(z.string(), z.unknown()) })
    .safeParse(value);
  if (!p.success) return null;
  if (p.data.props.workOrderWorkspace !== undefined)
    return operationWorkOrderIndex(p.data.props.workOrderWorkspace);
  const { action, targetId, ...context } = p.data.props;
  if (
    action !== undefined &&
    (!operationWorkOrderActionSchema.safeParse(action).success ||
      (action === 'work_order_create'
        ? targetId !== null
        : !z.uuid().safeParse(targetId).success))
  )
    return null;
  if (action === undefined && targetId !== undefined) return null;
  return operationWorkOrderIndex(context);
}
/** Reviewing one command cannot adopt another work order's changed action grant. */
export function sameOperationWorkOrderAuthority(
  current: unknown,
  next: unknown,
  operation: OperationWorkOrderAction,
  targetId: string | null,
): boolean {
  const a = workspaceFromModule(current),
    b = workspaceFromModule(next);
  if (
    !a ||
    !b ||
    a.organizationId !== b.organizationId ||
    a.projectId !== b.projectId ||
    a.actorId !== b.actorId ||
    !a.access.view ||
    !b.access.view ||
    !a.access.complete ||
    !b.access.complete ||
    (operation === 'work_order_create') !== (targetId === null)
  )
    return false;
  const descriptor = (index: OperationWorkOrderIndex) =>
    [index.creation, ...index.sources]
      .filter((source) => source && source.target.targetId !== targetId)
      .map((source) => ({
        targetId: source!.target.targetId,
        actions: [...source!.actions].sort(),
      }))
      .sort((x, y) => (x.targetId ?? '').localeCompare(y.targetId ?? ''));
  const before = descriptor(a),
    keys = new Set(before.map((item) => item.targetId));
  return (
    operationWorkOrderStable(before) ===
    operationWorkOrderStable(
      descriptor(b).filter((item) => keys.has(item.targetId)),
    )
  );
}
