import {
  operationInspectionActionSchema,
  operationInspectionContextSchema,
  operationInspectionIdentitySchema,
  operationInspectionStable,
  operationInspectionTargetSchema,
  operationInspectionUuidSchema,
} from './operation-inspection-schema';
import type {
  OperationInspectionContext,
  OperationInspectionIdentity,
  OperationInspectionTarget,
} from './operation-inspection-types';

export function operationInspectionLink(
  identity: OperationInspectionIdentity,
  predecessorId?: string | null,
): string {
  const value = operationInspectionIdentitySchema.parse(identity);
  if (
    predecessorId &&
    (value.mode !== 'creation' ||
      !operationInspectionUuidSchema.safeParse(predecessorId).success)
  )
    throw Error(
      'A predecessor hint belongs to an independent inspection creation.',
    );
  return (
    '/dashboard/operations/command/' +
    value.operation +
    '?project=' +
    value.projectId +
    (value.mode === 'creation' ? '&draft=' : '&id=') +
    value.recordId +
    (predecessorId ? '&predecessor=' + predecessorId : '')
  );
}

export function operationInspectionCurrentLink(
  identity: OperationInspectionIdentity,
): string {
  const value = operationInspectionIdentitySchema.parse(identity);
  return value.mode === 'record'
    ? operationInspectionLink(value)
    : '/dashboard/operations/command/inspection_create?project=' +
        value.projectId;
}

export function operationInspectionReviewUrl(
  url: string,
  identity: OperationInspectionIdentity,
): boolean {
  try {
    const value = operationInspectionIdentitySchema.parse(identity),
      parsed = new URL(url);
    if (parsed.hash || parsed.username || parsed.password) return false;
    if (
      value.mode === 'record' &&
      parsed.pathname ===
        '/dashboard/operations/project_inspections/' + value.recordId
    )
      return parsed.search === '';
    if (parsed.pathname !== '/dashboard/operations/command/' + value.operation)
      return false;
    const key = value.mode === 'creation' ? 'draft' : 'id',
      expected = { project: value.projectId, [key]: value.recordId },
      entries = [...parsed.searchParams.entries()],
      hint = parsed.searchParams.get('predecessor');
    return (
      entries.length === (hint === null ? 2 : 3) &&
      Object.entries(expected).every(
        ([name, id]) =>
          parsed.searchParams.getAll(name).length === 1 &&
          parsed.searchParams.get(name) === id,
      ) &&
      (hint === null ||
        (value.mode === 'creation' &&
          parsed.searchParams.getAll('predecessor').length === 1 &&
          operationInspectionUuidSchema.safeParse(hint).success))
    );
  } catch {
    return false;
  }
}

export async function requestOperationInspectionReview(
  identity: OperationInspectionIdentity,
  organizationId: string,
  target: OperationInspectionTarget | null,
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !operationInspectionIdentitySchema.safeParse(identity).success ||
    !operationInspectionUuidSchema.safeParse(organizationId).success ||
    (target !== null &&
      (!operationInspectionTargetSchema.safeParse(target).success ||
        (identity.mode === 'creation'
          ? target.inspectionId !== null
          : target.inspectionId !== identity.recordId)))
  )
    return false;
  const url = window.location.href;
  if (!operationInspectionReviewUrl(url, identity)) return false;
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
        new CustomEvent('business-operation-inspection-review', {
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

function workspaceFromModule(
  value: unknown,
): OperationInspectionContext | null {
  if (!value || typeof value !== 'object' || !('props' in value)) return null;
  const props = value.props;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const data = props as Record<string, unknown>;
  if (data.inspectionWorkspace !== undefined) {
    const parsed = operationInspectionContextSchema.safeParse(
      data.inspectionWorkspace,
    );
    return parsed.success ? parsed.data : null;
  }
  const { action, identity, predecessorId, ...context } = data;
  if (
    (action !== undefined &&
      !operationInspectionActionSchema.safeParse(action).success) ||
    (predecessorId !== undefined &&
      predecessorId !== null &&
      !operationInspectionUuidSchema.safeParse(predecessorId).success)
  )
    return null;
  if (identity !== undefined && identity !== null) {
    const selected = operationInspectionIdentitySchema.safeParse(identity);
    if (
      !selected.success ||
      selected.data.projectId !== context.projectId ||
      (action !== undefined && selected.data.operation !== action) ||
      (predecessorId && selected.data.mode !== 'creation')
    )
      return null;
  }
  const parsed = operationInspectionContextSchema.safeParse(context);
  return parsed.success ? parsed.data : null;
}

/** Reviewing one source never acquires neighboring records' authoring grants. */
export function sameOperationInspectionAuthority(
  current: unknown,
  next: unknown,
  identity: OperationInspectionIdentity,
): boolean {
  const a = workspaceFromModule(current),
    b = workspaceFromModule(next);
  return (
    !!a && !!b && projectOperationInspectionReview(a, b, identity) !== null
  );
}

/** A selected source refresh preserves neighboring canonical record bodies and
 * their existing authoring grants. Raw preparations live in separate storage. */
export function projectOperationInspectionReview(
  before: OperationInspectionContext,
  after: OperationInspectionContext,
  identity: OperationInspectionIdentity,
): OperationInspectionContext | null {
  const previous = operationInspectionContextSchema.safeParse(before),
    incoming = operationInspectionContextSchema.safeParse(after);
  if (!previous.success || !incoming.success) return null;
  const a = previous.data,
    b = incoming.data;
  if (
    !operationInspectionIdentitySchema.safeParse(identity).success ||
    !a ||
    !b ||
    a.organizationId !== b.organizationId ||
    a.actorId !== b.actorId ||
    a.projectId !== b.projectId ||
    a.projectId !== identity.projectId ||
    !a.access.view ||
    !b.access.view
  )
    return null;
  // A bounded read-only response can withdraw authoring without destroying the
  // separately retained raw values, captured review, or receipt history.
  if (!b.access.complete) return structuredClone(b);
  if (!a.access.complete || !a.creation || !b.creation) return null;
  if (!a.creation.canCreate && b.creation.canCreate) return null;
  for (const category of [
    'templates',
    'predecessors',
    'areas',
    'packages',
    'inspectors',
  ] as const)
    if (a.choices[category] === null && b.choices[category] !== null)
      return null;
  for (const entry of a.records) {
    const next = b.records.find((row) => row.record.id === entry.record.id),
      selected =
        identity.mode === 'record' && entry.record.id === identity.recordId;
    if (selected) {
      if ((!entry.save && next?.save) || (!entry.approve && next?.approve))
        return null;
    } else if (
      !next ||
      Boolean(entry.save) !== Boolean(next.save) ||
      Boolean(entry.approve) !== Boolean(next.approve)
    )
      return null;
  }
  const records = a.records.flatMap((entry) => {
      if (identity.mode !== 'record' || entry.record.id !== identity.recordId)
        return [structuredClone(entry)];
      const selected = b.records.find(
        (row) => row.record.id === identity.recordId,
      );
      return selected ? [structuredClone(selected)] : [];
    }),
    choices = structuredClone(b.choices);
  if (choices.predecessors !== null)
    choices.predecessors = choices.predecessors.filter((fragment) => {
      const row = records.find(
        (entry) => entry.record.id === fragment.proof.id,
      )?.record;
      return (
        !!row &&
        row.version === fragment.proof.version &&
        row.number === fragment.body.number &&
        row.status === fragment.body.status &&
        row.template_id === fragment.body.templateId &&
        row.is_final === fragment.body.isFinal &&
        row.mandatory === fragment.body.mandatory &&
        operationInspectionStable(row.template_snapshot) ===
          operationInspectionStable(fragment.body.templateSnapshot) &&
        !records.some((entry) => entry.record.predecessor_id === row.id) &&
        !b.records.some((entry) => entry.record.predecessor_id === row.id)
      );
    });
  const submit =
      (b.creation.canCreate &&
        !!choices.templates?.length &&
        !!choices.inspectors?.length) ||
      records.some((entry) => entry.save !== null || entry.approve !== null),
    projected = operationInspectionContextSchema.safeParse({
      ...b,
      records,
      choices,
      access: { ...b.access, submit },
    });
  return projected.success ? projected.data : null;
}
