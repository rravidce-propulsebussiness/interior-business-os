import type { WorkspaceAuthorization } from './workspace-authority.ts';
import type { WorkspaceLeadCommandOrigin } from './workspace-command-types.ts';
import { WorkspaceDraftConflictError } from './workspace-projection.ts';
import type {
  WorkspaceCommit,
  WorkspaceData,
  WorkspaceRow,
} from './workspace-types.ts';

const markerKind = 'lead-edit-completed-v1';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const fields = ['location', 'name', 'notes', 'phone'] as const;
export type WorkspaceCompletedDraft = Readonly<{
  kind: typeof markerKind;
  submissionId: string;
  submittedDraftRevision: number;
}>;

function authorizationImage(value: WorkspaceAuthorization | undefined) {
  return value
    ? JSON.stringify([
        value.fingerprint,
        value.projection,
        value.branchId,
        value.projectId,
        value.edit?.kind,
        value.edit?.fingerprint,
        value.edit?.enrollmentGeneration,
        value.edit?.kind === 'lead-edit-v1'
          ? value.edit.baseVersion
          : undefined,
        ...(value.edit?.kind === 'project-gate-v1'
          ? [
              value.edit.authorizationEpoch,
              value.edit.projectIncarnation,
              value.submission?.id,
              value.submission?.revision,
            ]
          : []),
        ...(value.edit?.kind === 'lead-create-v1'
          ? [
              value.edit.authorizationEpoch,
              value.edit.catalogEpoch,
              value.submission?.id,
              value.submission?.revision,
            ]
          : []),
        ...(value.edit?.kind === 'project-site-report-v1'
          ? [
              value.edit.authorizationEpoch,
              value.edit.projectIncarnation,
              value.edit.reportContext,
              value.submission?.id,
              value.submission?.revision,
            ]
          : []),
      ])
    : null;
}

/** Local image equality only. It neither verifies a server receipt nor grants
 * permission to read any of the compared values. */
export function sameWorkspaceRowImage(
  left: WorkspaceRow | null,
  right: WorkspaceRow | null,
): boolean {
  if (!left || !right) return left === right;
  return (
    left.kind === right.kind &&
    left.module === right.module &&
    left.id === right.id &&
    left.status === right.status &&
    left.revision === right.revision &&
    left.updatedAt === right.updatedAt &&
    left.deleted === right.deleted &&
    left.json === right.json &&
    left.feed?.generation === right.feed?.generation &&
    left.feed?.revision === right.feed?.revision &&
    authorizationImage(left.authorization) ===
      authorizationImage(right.authorization)
  );
}

export function assertWorkspaceRowImage(
  actual: WorkspaceRow | null,
  expected: WorkspaceRow,
): void {
  if (!sameWorkspaceRowImage(actual, expected))
    throw new WorkspaceDraftConflictError(
      expected.revision,
      actual?.revision ?? null,
    );
}

export function draftMatchesOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceLeadCommandOrigin,
  input: WorkspaceData,
): boolean {
  if (
    !row ||
    row.kind !== 'draft' ||
    row.module !== 'leads' ||
    row.id !== origin.leadId ||
    row.deleted !== 0 ||
    row.status !== 'draft' ||
    row.feed !== undefined ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    row.authorization?.fingerprint !== origin.readFingerprint ||
    row.authorization.projection !== undefined ||
    row.authorization.projectId !== undefined ||
    (row.authorization.branchId ?? null) !== origin.branchId ||
    row.authorization.edit?.kind !== 'lead-edit-v1' ||
    row.authorization.edit.fingerprint !== origin.editFingerprint ||
    row.authorization.edit.enrollmentGeneration !==
      origin.enrollmentGeneration ||
    row.authorization.edit.baseVersion !== origin.baseVersion
  )
    return false;
  const saved: unknown = JSON.parse(row.json);
  if (
    !saved ||
    typeof saved !== 'object' ||
    Array.isArray(saved) ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(saved).sort().join(',') !== fields.join(',') ||
    Object.keys(input).sort().join(',') !== fields.join(',')
  )
    return false;
  return fields.every(
    (field) =>
      typeof (saved as WorkspaceData)[field] === 'string' &&
      typeof input[field] === 'string' &&
      (saved as WorkspaceData)[field] === input[field],
  );
}

/** The encrypted marker is a receipt correlation, never persisted authority.
 * Reserved malformed markers fail closed instead of becoming generic deletes. */
export function parseCompletedDraft(
  row: WorkspaceRow | null,
): WorkspaceCompletedDraft | null {
  if (!row) return null;
  const value: unknown = JSON.parse(row.json);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (value as { kind?: unknown }).kind !== markerKind
  )
    return null;
  const marker = value as WorkspaceCompletedDraft;
  if (
    Object.keys(value).sort().join(',') !==
      'kind,submissionId,submittedDraftRevision' ||
    row.kind !== 'draft' ||
    row.module !== 'leads' ||
    row.deleted !== 1 ||
    row.status !== 'deleted' ||
    row.feed !== undefined ||
    row.authorization?.edit?.kind !== 'lead-edit-v1' ||
    !uuid.test(row.id) ||
    typeof marker.submissionId !== 'string' ||
    !uuid.test(marker.submissionId) ||
    !Number.isSafeInteger(marker.submittedDraftRevision) ||
    marker.submittedDraftRevision < 1 ||
    !Number.isSafeInteger(row.revision) ||
    row.revision !== marker.submittedDraftRevision + 1
  )
    throw new Error('Invalid completed lead draft marker');
  return Object.freeze({ ...marker });
}

export class WorkspaceDraftCompletedError extends Error {
  constructor() {
    super('This submitted draft is complete; fresh editing access is required');
    this.name = 'WorkspaceDraftCompletedError';
  }
}

export function assertOrdinaryDraftMutation(row: WorkspaceRow | null): void {
  if (parseCompletedDraft(row)) throw new WorkspaceDraftCompletedError();
}

export function makeCompletedDraft(
  row: WorkspaceRow,
  submissionId: string,
  submittedDraftRevision: number,
  updatedAt: number,
): WorkspaceRow {
  if (
    row.kind !== 'draft' ||
    row.module !== 'leads' ||
    row.deleted !== 0 ||
    row.status !== 'draft' ||
    row.revision !== submittedDraftRevision ||
    !Number.isSafeInteger(updatedAt) ||
    updatedAt < 0
  )
    throw new Error('Invalid submitted draft completion');
  const completed: WorkspaceRow = {
    ...row,
    revision: row.revision + 1,
    status: 'deleted',
    deleted: 1,
    updatedAt,
    json: JSON.stringify({
      kind: markerKind,
      submissionId,
      submittedDraftRevision,
    }),
  };
  parseCompletedDraft(completed);
  return completed;
}

export function assertDraftCompletion(
  completion: NonNullable<WorkspaceCommit['completeDraft']>,
): void {
  const marker = parseCompletedDraft(completion.row);
  const expected = completion.expected;
  if (
    !marker ||
    expected.kind !== 'draft' ||
    expected.module !== 'leads' ||
    expected.id !== completion.row.id ||
    expected.deleted !== 0 ||
    expected.status !== 'draft' ||
    expected.feed !== undefined ||
    expected.revision !== marker.submittedDraftRevision ||
    authorizationImage(expected.authorization) !==
      authorizationImage(completion.row.authorization) ||
    typeof completion.eligible !== 'function'
  )
    throw new Error('Invalid conditional lead draft completion');
}

export function draftCompletionEligible(
  completion: NonNullable<WorkspaceCommit['completeDraft']>,
): boolean {
  try {
    return completion.eligible() === true;
  } catch {
    // Optional cleanup authority can end while receipt authority is still
    // valid. The mandatory transaction guard independently protects that receipt.
    return false;
  }
}

// Internal local-transaction control only. The backend retries with the
// optional draft change omitted; no command is resent to the server.
export class WorkspaceDraftCompletionSuppressed extends Error {}
