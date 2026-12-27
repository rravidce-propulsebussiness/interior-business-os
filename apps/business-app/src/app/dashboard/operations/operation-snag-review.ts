import {
  operationSnagActionSchema,
  operationSnagContextSchema,
  operationSnagIdentitySchema,
  operationSnagTargetSchema,
  operationSnagUuidSchema,
} from './operation-snag-schema';
import { operationSnagTargetBelongs } from './operation-snag-model';
import type {
  OperationSnagContext,
  OperationSnagIdentity,
  OperationSnagTarget,
} from './operation-snag-types';

export function operationSnagLink(identity: OperationSnagIdentity): string {
  const value = operationSnagIdentitySchema.parse(identity);
  return (
    '/dashboard/operations/command/' +
    value.operation +
    '?project=' +
    value.projectId +
    (value.mode === 'creation' ? '&draft=' : '&id=') +
    value.recordId
  );
}
export function operationSnagCurrentLink(
  identity: OperationSnagIdentity,
): string {
  const value = operationSnagIdentitySchema.parse(identity);
  return value.mode === 'record'
    ? operationSnagLink(value)
    : '/dashboard/operations/command/snag_create?project=' + value.projectId;
}
export function operationSnagReviewUrl(
  url: string,
  identity: OperationSnagIdentity,
): boolean {
  try {
    const value = operationSnagIdentitySchema.parse(identity),
      parsed = new URL(url);
    if (parsed.hash || parsed.username || parsed.password) return false;
    if (
      value.mode === 'record' &&
      parsed.pathname ===
        '/dashboard/operations/project_snags/' + value.recordId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + value.operation)
      return false;
    const expected = {
      project: value.projectId,
      [value.mode === 'creation' ? 'draft' : 'id']: value.recordId,
    };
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
export async function requestOperationSnagReview(
  identity: OperationSnagIdentity,
  organizationId: string,
  target: OperationSnagTarget | null,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !operationSnagIdentitySchema.safeParse(identity).success ||
    !operationSnagUuidSchema.safeParse(organizationId).success ||
    (target !== null &&
      (!operationSnagTargetSchema.safeParse(target).success ||
        !operationSnagTargetBelongs(identity, target)))
  )
    return false;
  const url = window.location.href;
  if (!operationSnagReviewUrl(url, identity)) return false;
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
        new CustomEvent('business-operation-snag-review', {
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

function workspaceFromModule(value: unknown): OperationSnagContext | null {
  if (!value || typeof value !== 'object' || !('props' in value)) return null;
  const props = value.props;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const data = props as Record<string, unknown>;
  if (data.snagWorkspace !== undefined || data.context !== undefined) {
    const parsed = operationSnagContextSchema.safeParse(
      data.snagWorkspace ?? data.context,
    );
    return parsed.success ? parsed.data : null;
  }
  const { action, identity, ...context } = data;
  if (
    action !== undefined &&
    !operationSnagActionSchema.safeParse(action).success
  )
    return null;
  if (identity !== undefined && identity !== null) {
    const selected = operationSnagIdentitySchema.safeParse(identity);
    if (
      !selected.success ||
      selected.data.projectId !== context.projectId ||
      (action !== undefined && selected.data.operation !== action)
    )
      return null;
  }
  const parsed = operationSnagContextSchema.safeParse(context);
  return parsed.success ? parsed.data : null;
}
export function sameOperationSnagAuthority(
  current: unknown,
  next: unknown,
  identity: OperationSnagIdentity,
): boolean {
  const before = workspaceFromModule(current),
    after = workspaceFromModule(next);
  return (
    !!before &&
    !!after &&
    projectOperationSnagReview(before, after, identity) !== null
  );
}

/** Assignment choices and kept references share one authority context. Keep the
 * incoming snapshot coherent while retaining only already available writers.
 * Raw fields, reviewed sources and original history are separate native records. */
export function projectOperationSnagReview(
  before: OperationSnagContext,
  after: OperationSnagContext,
  identity: OperationSnagIdentity,
): OperationSnagContext | null {
  const previous = operationSnagContextSchema.safeParse(before),
    incoming = operationSnagContextSchema.safeParse(after);
  if (
    !previous.success ||
    !incoming.success ||
    !operationSnagIdentitySchema.safeParse(identity).success
  )
    return null;
  const a = previous.data,
    b = incoming.data;
  if (
    a.organizationId !== b.organizationId ||
    a.actorId !== b.actorId ||
    a.projectId !== b.projectId ||
    a.projectId !== identity.projectId ||
    !a.access.view ||
    !b.access.view
  )
    return null;
  if (!b.access.complete) return structuredClone(b);
  if (!a.access.complete || (!a.creation?.canCreate && b.creation?.canCreate))
    return null;
  for (const key of ['members', 'vendors'] as const)
    if (a.choices[key] === null && b.choices[key] !== null) return null;
  const records = b.records.map((entry) => {
    const old = a.records.find((row) => row.record.id === entry.record.id);
    return {
      ...structuredClone(entry),
      actions: structuredClone(
        entry.actions.filter((action) =>
          old?.actions.some((prior) => prior.operation === action.operation),
        ),
      ),
    };
  });
  const parsed = operationSnagContextSchema.safeParse({
    ...b,
    records,
    access: {
      ...b.access,
      submit:
        !!b.creation?.canCreate ||
        records.some((entry) => entry.actions.length > 0),
    },
  });
  return parsed.success ? parsed.data : null;
}
