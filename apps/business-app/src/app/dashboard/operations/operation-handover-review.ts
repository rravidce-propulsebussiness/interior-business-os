import { z } from 'zod';
import { operationHandoverTargetSchema } from './operation-handover-schema';
import {
  operationHandoverActionSchema,
  operationHandoverIndex,
  operationHandoverStable,
  type OperationHandoverIndex,
} from './operation-handover-model';
import type {
  OperationHandoverAction,
  OperationHandoverTarget,
} from './operation-handover-types';

export function operationHandoverLink(
  operation: OperationHandoverAction,
  projectId: string,
  recordId: string,
): string {
  if (
    !operationHandoverActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(recordId).success
  )
    throw Error('Invalid handover navigation.');
  return (
    '/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (operation === 'handover_create' ? '&plan=' : '&id=') +
    recordId
  );
}
export function operationHandoverReviewUrl(
  url: string,
  operation: OperationHandoverAction,
  projectId: string,
  recordId: string,
): boolean {
  try {
    const parsed = new URL(url);
    if (
      !operationHandoverActionSchema.safeParse(operation).success ||
      !z.uuid().safeParse(projectId).success ||
      !z.uuid().safeParse(recordId).success ||
      parsed.hash
    )
      return false;
    if (
      operation !== 'handover_create' &&
      parsed.pathname === '/dashboard/operations/handover_records/' + recordId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + operation)
      return false;
    const key = operation === 'handover_create' ? 'plan' : 'id';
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
export async function requestOperationHandoverReview(
  operation: OperationHandoverAction,
  projectId: string,
  recordId: string,
  organizationId: string,
  target: OperationHandoverTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !operationHandoverTargetSchema.safeParse(target).success ||
    (operation === 'handover_create'
      ? target.handoverId !== null || target.planId !== recordId
      : target.handoverId !== recordId)
  )
    return false;
  const url = window.location.href;
  if (!operationHandoverReviewUrl(url, operation, projectId, recordId))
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
      new CustomEvent('business-operation-handover-review', {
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
function workspaceFromModule(value: unknown): OperationHandoverIndex | null {
  const parsed = z
    .object({ props: z.record(z.string(), z.unknown()) })
    .safeParse(value);
  if (!parsed.success) return null;
  if (parsed.data.props.handoverWorkspace !== undefined)
    return operationHandoverIndex(parsed.data.props.handoverWorkspace);
  const { action, recordId, ...context } = parsed.data.props;
  if (
    action !== undefined &&
    (!operationHandoverActionSchema.safeParse(action).success ||
      (action === 'handover_create'
        ? recordId !== null && !z.uuid().safeParse(recordId).success
        : !z.uuid().safeParse(recordId).success))
  )
    return null;
  if (action === undefined && recordId !== undefined) return null;
  return operationHandoverIndex(context);
}
/** A selected handover review cannot adopt a neighboring plan's changed action grant. */
export function sameOperationHandoverAuthority(
  current: unknown,
  next: unknown,
  operation: OperationHandoverAction,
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
    !operationHandoverActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(recordId).success
  )
    return false;
  const selected =
    (operation === 'handover_create' ? 'plan:' : 'handover:') + recordId;
  const descriptor = (index: OperationHandoverIndex) =>
    [...index.creations, ...index.sources]
      .map((source) => ({
        key:
          source.target.handoverId === null
            ? 'plan:' + source.target.planId
            : 'handover:' + source.target.handoverId,
        actions: [...source.actions].sort(),
      }))
      .filter((source) => source.key !== selected)
      .sort((x, y) => x.key.localeCompare(y.key));
  const before = descriptor(a),
    keys = new Set(before.map((item) => item.key));
  return (
    operationHandoverStable(before) ===
    operationHandoverStable(descriptor(b).filter((item) => keys.has(item.key)))
  );
}
