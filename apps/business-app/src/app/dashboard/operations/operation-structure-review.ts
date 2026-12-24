import { z } from 'zod';
import { operationStructureTargetSchema } from './operation-structure-command';
import {
  operationStructureActionSchema,
  operationStructureEntity,
  operationStructureIdentitySchema,
  operationStructureIndex,
  operationStructureSourceKey,
  operationStructureStable,
  operationStructureTargetBelongs,
  type OperationStructureIndex,
} from './operation-structure-model';
import type {
  OperationStructureIdentity,
  OperationStructureTarget,
} from './operation-structure-types';

export function operationStructureLink(
  identity: OperationStructureIdentity,
): string {
  const value = operationStructureIdentitySchema.parse(identity);
  return (
    '/dashboard/operations/command/' +
    value.operation +
    '?project=' +
    value.projectId +
    '&plan=' +
    value.planId +
    (value.mode === 'creation' ? '&draft=' : '&id=') +
    value.recordId
  );
}
/** Current-source navigation never reuses an old creation's local identity. */
export function operationStructureCurrentLink(
  identity: OperationStructureIdentity,
): string {
  const value = operationStructureIdentitySchema.parse(identity);
  return value.mode === 'record'
    ? operationStructureLink(value)
    : '/dashboard/operations/command/' +
        value.operation +
        '?project=' +
        value.projectId +
        '&plan=' +
        value.planId;
}
export function operationStructureReviewUrl(
  url: string,
  identity: OperationStructureIdentity,
): boolean {
  try {
    const value = operationStructureIdentitySchema.parse(identity),
      parsed = new URL(url);
    if (parsed.hash) return false;
    if (
      value.mode === 'record' &&
      parsed.pathname ===
        '/dashboard/operations/' +
          operationStructureEntity(value.operation) +
          '/' +
          value.recordId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + value.operation)
      return false;
    const key = value.mode === 'creation' ? 'draft' : 'id';
    const expected = {
      project: value.projectId,
      plan: value.planId,
      [key]: value.recordId,
    };
    return (
      [...parsed.searchParams.entries()].length === 3 &&
      Object.entries(expected).every(
        ([name, id]) =>
          parsed.searchParams.getAll(name).length === 1 &&
          parsed.searchParams.get(name) === id,
      )
    );
  } catch {
    return false;
  }
}
export async function requestOperationStructureReview(
  identity: OperationStructureIdentity,
  organizationId: string,
  target: OperationStructureTarget,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !z.uuid().safeParse(organizationId).success ||
    !operationStructureTargetSchema.safeParse(target).success ||
    !operationStructureTargetBelongs(identity, target)
  )
    return false;
  const url = window.location.href;
  if (!operationStructureReviewUrl(url, identity)) return false;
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
      new CustomEvent('business-operation-structure-review', {
        cancelable: true,
        detail: {
          url,
          organizationId,
          ...structuredClone(identity),
          target: structuredClone(target),
          complete: finish,
        },
      }),
    );
    if (unhandled) finish(false);
  });
}
function workspaceFromModule(value: unknown): OperationStructureIndex | null {
  const parsed = z
    .object({ props: z.record(z.string(), z.unknown()) })
    .safeParse(value);
  if (!parsed.success) return null;
  if (parsed.data.props.structureWorkspace !== undefined)
    return operationStructureIndex(parsed.data.props.structureWorkspace);
  const { action, identity, planId, ...context } = parsed.data.props;
  if (
    action !== undefined &&
    !operationStructureActionSchema.safeParse(action).success
  )
    return null;
  if (
    planId !== undefined &&
    planId !== null &&
    !z.uuid().safeParse(planId).success
  )
    return null;
  if (identity !== undefined && identity !== null) {
    const selected = operationStructureIdentitySchema.safeParse(identity);
    if (
      !selected.success ||
      (action !== undefined && action !== selected.data.operation) ||
      selected.data.projectId !== context.projectId ||
      operationStructureEntity(selected.data.operation) !== context.entity ||
      (planId !== undefined &&
        planId !== null &&
        planId !== selected.data.planId)
    )
      return null;
  }
  return operationStructureIndex(context);
}
/** A selected review cannot acquire a neighboring form's independent authority. */
export function sameOperationStructureAuthority(
  current: unknown,
  next: unknown,
  identity: OperationStructureIdentity,
): boolean {
  const a = workspaceFromModule(current),
    b = workspaceFromModule(next);
  if (
    !operationStructureIdentitySchema.safeParse(identity).success ||
    !a ||
    !b ||
    a.organizationId !== b.organizationId ||
    a.projectId !== b.projectId ||
    a.projectId !== identity.projectId ||
    a.entity !== b.entity ||
    a.entity !== operationStructureEntity(identity.operation) ||
    !a.access.complete ||
    !b.access.complete ||
    !a.access.view ||
    !b.access.view ||
    !a.access.executionView ||
    !b.access.executionView
  )
    return false;
  const selected =
    a.entity +
    ':' +
    identity.planId +
    ':' +
    (identity.mode === 'creation' ? 'creation' : identity.recordId);
  const descriptor = (index: OperationStructureIndex) =>
    [...index.creations, ...index.sources]
      .map((source) => ({
        key: operationStructureSourceKey(source),
        actions: [...source.actions].sort(),
      }))
      .filter((source) => source.key !== selected)
      .sort((x, y) => x.key.localeCompare(y.key));
  const before = descriptor(a),
    keys = new Set(before.map((source) => source.key));
  const availability = (index: OperationStructureIndex) =>
    Object.fromEntries(
      Object.entries(index.choices).map(([key, values]) => [
        key,
        values !== null,
      ]),
    );
  return (
    operationStructureStable(before) ===
      operationStructureStable(
        descriptor(b).filter((source) => keys.has(source.key)),
      ) &&
    operationStructureStable(availability(a)) ===
      operationStructureStable(availability(b))
  );
}
