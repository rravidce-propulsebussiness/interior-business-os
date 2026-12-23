import { z } from 'zod';
import { operationRequestTargetSchema } from './operation-request-schema';
import {
  operationRequestActionSchema,
  operationRequestIndex,
  operationRequestStable,
  type OperationRequestIndex,
} from './operation-request-model';
import type {
  OperationRequestAction,
  OperationRequestTarget,
} from './operation-request-types';

export function operationRequestLink(
  operation: OperationRequestAction,
  projectId: string,
  requestId: string | null,
): string {
  if (
    !operationRequestActionSchema.safeParse(operation).success ||
    !z.uuid().safeParse(projectId).success ||
    (operation === 'request_create'
      ? requestId !== null
      : !z.uuid().safeParse(requestId).success)
  )
    throw Error('Invalid request navigation.');
  return (
    '/dashboard/operations/command/' +
    operation +
    '?project=' +
    projectId +
    (requestId === null ? '' : '&id=' + requestId)
  );
}
export function operationRequestReviewUrl(
  url: string,
  operation: OperationRequestAction,
  projectId: string,
  requestId: string | null,
): boolean {
  try {
    const parsed = new URL(url);
    if (
      !operationRequestActionSchema.safeParse(operation).success ||
      !z.uuid().safeParse(projectId).success ||
      (operation === 'request_create'
        ? requestId !== null
        : !z.uuid().safeParse(requestId).success) ||
      parsed.hash
    )
      return false;
    if (
      requestId !== null &&
      parsed.pathname ===
        '/dashboard/operations/material_issue_requests/' + requestId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + operation)
      return false;
    const entries = [...parsed.searchParams.entries()];
    return (
      entries.length === (requestId === null ? 1 : 2) &&
      parsed.searchParams.getAll('project').length === 1 &&
      parsed.searchParams.get('project') === projectId &&
      (requestId === null
        ? !parsed.searchParams.has('id')
        : parsed.searchParams.getAll('id').length === 1 &&
          parsed.searchParams.get('id') === requestId) &&
      entries.every(([key]) => key === 'project' || key === 'id')
    );
  } catch {
    return false;
  }
}
export async function requestOperationRequestReview(
  operation: OperationRequestAction,
  projectId: string,
  requestId: string | null,
  organizationId: string,
  target: OperationRequestTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !operationRequestTargetSchema.safeParse(target).success ||
    target.requestId !== requestId
  )
    return false;
  const url = window.location.href;
  if (!operationRequestReviewUrl(url, operation, projectId, requestId))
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
      new CustomEvent('business-operation-request-review', {
        cancelable: true,
        detail: {
          url,
          organizationId,
          projectId,
          operation,
          requestId,
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
function workspaceFromModule(value: unknown): OperationRequestIndex | null {
  const p = z
    .object({ props: z.record(z.string(), z.unknown()) })
    .safeParse(value);
  if (!p.success) return null;
  if (p.data.props.requestWorkspace !== undefined)
    return operationRequestIndex(p.data.props.requestWorkspace);
  const { action, requestId, ...context } = p.data.props;
  if (
    action !== undefined &&
    (!operationRequestActionSchema.safeParse(action).success ||
      (action === 'request_create'
        ? requestId !== null
        : !z.uuid().safeParse(requestId).success))
  )
    return null;
  if (action === undefined && requestId !== undefined) return null;
  return operationRequestIndex(context);
}
/** Reviewing one command cannot adopt another request's changed action grant. */
export function sameOperationRequestAuthority(
  current: unknown,
  next: unknown,
  operation: OperationRequestAction,
  requestId: string | null,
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
    (operation === 'request_create') !== (requestId === null)
  )
    return false;
  const descriptor = (index: OperationRequestIndex) =>
    [index.creation, ...index.sources]
      .filter((source) => source && source.target.requestId !== requestId)
      .map((source) => ({
        requestId: source!.target.requestId,
        actions: [...source!.actions].sort(),
      }))
      .sort((x, y) => (x.requestId ?? '').localeCompare(y.requestId ?? ''));
  const before = descriptor(a),
    keys = new Set(before.map((item) => item.requestId));
  return (
    operationRequestStable(before) ===
    operationRequestStable(
      descriptor(b).filter((item) => keys.has(item.requestId)),
    )
  );
}
