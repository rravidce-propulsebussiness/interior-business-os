import {
  operationStockActionSchema,
  operationStockContextSchema,
  operationStockIdentitySchema,
  operationStockTargetSchema,
  operationStockUuidSchema,
} from './operation-stock-schema';
import { isOperationStockUsageAction } from './operation-stock-usage-model';
import type {
  OperationStockContext,
  OperationStockIdentity,
  OperationStockTarget,
} from './operation-stock-types';

export function operationStockCurrentLink(
  identity: OperationStockIdentity,
): string {
  const value = operationStockIdentitySchema.parse(identity);
  return (
    '/dashboard/operations/command/' +
    value.operation +
    (value.projectId === null
      ? '?scope=company'
      : '?project=' + value.projectId)
  );
}
export function operationStockLink(identity: OperationStockIdentity): string {
  const value = operationStockIdentitySchema.parse(identity);
  return operationStockCurrentLink(value) + '&draft=' + value.recordId;
}
export function operationStockReviewUrl(
  url: string,
  identity: OperationStockIdentity,
): boolean {
  try {
    const value = operationStockIdentitySchema.parse(identity),
      parsed = new URL(url);
    if (parsed.hash || parsed.username || parsed.password) return false;
    if (parsed.pathname === '/dashboard/operations/stock') {
      const page = parsed.searchParams.get('page'),
        entries = [...parsed.searchParams.entries()];
      return (
        value.projectId !== null &&
        isOperationStockUsageAction(value.operation) &&
        parsed.searchParams.getAll('project').length === 1 &&
        parsed.searchParams.get('project') === value.projectId &&
        entries.length === (page === null ? 1 : 2) &&
        (page === null ||
          (parsed.searchParams.getAll('page').length === 1 &&
            /^(?:[1-9][0-9]{0,3}|10000)$/.test(page)))
      );
    }
    if (parsed.pathname !== '/dashboard/operations/command/' + value.operation)
      return false;
    const expected =
      value.projectId === null
        ? { scope: 'company', draft: value.recordId }
        : { project: value.projectId, draft: value.recordId };
    return (
      [...parsed.searchParams.entries()].length === 2 &&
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
export async function requestOperationStockReview(
  identity: OperationStockIdentity,
  organizationId: string,
  target: OperationStockTarget | null,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !operationStockIdentitySchema.safeParse(identity).success ||
    !operationStockUuidSchema.safeParse(organizationId).success ||
    (target !== null &&
      (!operationStockTargetSchema.safeParse(target).success ||
        target.selection.operation !== identity.operation))
  )
    return false;
  const url = window.location.href;
  if (!operationStockReviewUrl(url, identity)) return false;
  return new Promise<boolean>((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      resolve(ok === true && window.location.href === url);
    };
    const timer = window.setTimeout(() => finish(false), 5000),
      unhandled = window.dispatchEvent(
        new CustomEvent('business-operation-stock-review', {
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

function workspaceFromModule(value: unknown): OperationStockContext | null {
  if (!value || typeof value !== 'object' || !('props' in value)) return null;
  const props = value.props;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const data = props as Record<string, unknown>;
  if (data.stockWorkspace !== undefined) {
    const parsed = operationStockContextSchema.safeParse(data.stockWorkspace);
    return parsed.success ? parsed.data : null;
  }
  const { action, identity, seed, ...context } = data;
  void seed;
  if (
    action !== undefined &&
    !operationStockActionSchema.safeParse(action).success
  )
    return null;
  if (identity !== undefined && identity !== null) {
    const selected = operationStockIdentitySchema.safeParse(identity);
    if (
      !selected.success ||
      selected.data.projectId !== context.projectId ||
      (action !== undefined && selected.data.operation !== action)
    )
      return null;
  }
  const parsed = operationStockContextSchema.safeParse(context);
  return parsed.success ? parsed.data : null;
}

export function sameOperationStockAuthority(
  current: unknown,
  next: unknown,
  identity: OperationStockIdentity,
): boolean {
  const a = workspaceFromModule(current),
    b = workspaceFromModule(next);
  return !!a && !!b && projectOperationStockReview(a, b, identity) !== null;
}

/** Choices share one authority context. Refresh them as one coherent snapshot;
 * raw preparations and captured originals live in independent retained storage. */
export function projectOperationStockReview(
  before: OperationStockContext,
  after: OperationStockContext,
  identity: OperationStockIdentity,
): OperationStockContext | null {
  const previous = operationStockContextSchema.safeParse(before),
    incoming = operationStockContextSchema.safeParse(after);
  if (
    !previous.success ||
    !incoming.success ||
    !operationStockIdentitySchema.safeParse(identity).success
  )
    return null;
  const a = previous.data,
    b = incoming.data;
  if (
    a.organizationId !== b.organizationId ||
    a.actorId !== b.actorId ||
    a.projectId !== b.projectId ||
    a.scope.kind !== b.scope.kind ||
    a.projectId !== identity.projectId ||
    !a.access.view ||
    !b.access.view
  )
    return null;
  if (!b.access.complete) return structuredClone(b);
  if (!a.access.complete) return null;
  if (
    b.bases.some(
      (base) =>
        base.canCreate &&
        !a.bases.find((old) => old.operation === base.operation)?.canCreate,
    )
  )
    return null;
  for (const category of Object.keys(
    a.choices,
  ) as (keyof OperationStockContext['choices'])[])
    if (a.choices[category] === null && b.choices[category] !== null)
      return null;
  return structuredClone(b);
}
