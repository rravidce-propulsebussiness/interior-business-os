import type { WorkspaceProjectGateCommandOrigin } from './workspace-command-types.ts';
import type { WorkspaceData, WorkspaceRow } from './workspace-types.ts';

// Storage identities and bounds only. Canonical submit validation remains in
// the shared project-gate contract and the existing server writer.
export const PROJECT_GATE_DRAFT_MODULE = 'project-gate-drafts';
export const PROJECT_GATE_SUBMISSION_MODULE = 'workspace-gate-submissions';
export const PROJECT_GATE_DRAFT_FIELDS = [
  'kind',
  'description',
  'notes',
] as const;
export const PROJECT_GATE_DRAFT_MAX_FIELD_UNITS = 16000;

/** Incomplete raw input is durable. No trimming, defaulting or conversion into
 * a valid business command happens here. Strings must retain their UTF-8 form. */
export function assertProjectGateDraftData(data: WorkspaceData): void {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some(
      (key) =>
        !PROJECT_GATE_DRAFT_FIELDS.includes(
          key as (typeof PROJECT_GATE_DRAFT_FIELDS)[number],
        ) ||
        typeof data[key] !== 'string' ||
        data[key].length > PROJECT_GATE_DRAFT_MAX_FIELD_UNITS,
    )
  )
    throw new Error(
      'Gate drafts contain only bounded raw kind, description and notes fields',
    );
  for (const value of Object.values(data) as string[]) {
    for (const character of value) {
      const point = character.codePointAt(0)!;
      if (point >= 0xd800 && point <= 0xdfff)
        throw new Error(
          'Gate draft strings must have an exact UTF-8 representation',
        );
    }
  }
}

/** Exact local correlation; this comparison never authorizes a draft read. */
export function projectGateDraftHasOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceProjectGateCommandOrigin,
): boolean {
  if (
    !row ||
    row.kind !== 'draft' ||
    row.module !== PROJECT_GATE_DRAFT_MODULE ||
    row.id !== origin.draftId ||
    !(
      (row.deleted === 0 && row.status === 'draft') ||
      (row.deleted === 1 && row.status === 'deleted')
    ) ||
    row.feed !== undefined ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    row.authorization?.fingerprint !== origin.readFingerprint ||
    row.authorization.projection !== undefined ||
    row.authorization.projectId !== origin.projectId ||
    (row.authorization.branchId ?? null) !== origin.branchId ||
    row.authorization.edit?.kind !== 'project-gate-v1' ||
    row.authorization.edit.fingerprint !== origin.authorityFingerprint ||
    row.authorization.edit.enrollmentGeneration !==
      origin.enrollmentGeneration ||
    row.authorization.edit.authorizationEpoch !== origin.authorizationEpoch ||
    row.authorization.edit.projectIncarnation !== origin.projectIncarnation
  )
    return false;
  return true;
}
export function projectGateDraftMatchesOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceProjectGateCommandOrigin,
  fields: WorkspaceData,
): boolean {
  if (
    !row ||
    !projectGateDraftHasOrigin(row, origin) ||
    row.deleted !== 0 ||
    row.authorization?.submission
  )
    return false;
  const saved: unknown = JSON.parse(row.json);
  if (
    !saved ||
    typeof saved !== 'object' ||
    Array.isArray(saved) ||
    Object.keys(saved).sort().join(',') !== 'description,kind,notes' ||
    Object.keys(fields).sort().join(',') !== 'description,kind,notes'
  )
    return false;
  return PROJECT_GATE_DRAFT_FIELDS.every(
    (field) =>
      typeof (saved as WorkspaceData)[field] === 'string' &&
      typeof fields[field] === 'string' &&
      (saved as WorkspaceData)[field] === fields[field],
  );
}
