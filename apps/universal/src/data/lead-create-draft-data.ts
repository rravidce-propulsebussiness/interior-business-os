import type { WorkspaceLeadCreateCommandOrigin } from './workspace-command-types.ts';
import type { WorkspaceData, WorkspaceRow } from './workspace-types.ts';

// Local representation only. The shared intake mapper prepares a canonical
// CREATE once at explicit enqueue; this module never normalizes user input.
export const LEAD_CREATE_DRAFT_MODULE = 'lead-create-drafts';
export const LEAD_CREATE_SUBMISSION_MODULE = 'workspace-create-submissions';
export const LEAD_CREATE_RAW_MAX_BYTES = 65536;
const rawTextLimit = 16000;
const topFields = [
  'name',
  'phone',
  'email',
  'location',
  'pincode',
  'notes',
  'service',
  'sourceId',
  'stageId',
  'construction',
  'interior',
  'customAnswers',
];
const constructionFields = [
  'projectType',
  'plotArea',
  'floors',
  'builtUpArea',
  'budget',
  'timeline',
];
const interiorFields = [
  'propertyType',
  'bhk',
  'scope',
  'selectedWork',
  'style',
  'budget',
  'timeline',
];
function invalid(): never {
  throw new Error(
    'Lead create drafts contain only the bounded raw intake fields',
  );
}
function object(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  )
    invalid();
  return value as Record<string, unknown>;
}
function exact(
  value: unknown,
  fields: readonly string[],
): Record<string, unknown> {
  const result = object(value);
  if (
    Object.keys(result).length !== fields.length ||
    Object.keys(result).some((key) => !fields.includes(key))
  )
    invalid();
  return result;
}
function text(value: unknown): void {
  if (typeof value !== 'string' || value.length > rawTextLimit) invalid();
  for (const character of value) {
    const point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) invalid();
  }
}
/** Full form shape, incomplete values. Both inactive/active service subforms
 * and custom-answer strings are retained exactly, including whitespace. */
export function assertLeadCreateDraftData(data: WorkspaceData): void {
  const value = exact(data, topFields);
  for (const key of topFields) {
    if (!['construction', 'interior', 'customAnswers'].includes(key))
      text(value[key]);
  }
  if (!['', 'construction', 'interior'].includes(String(value.service)))
    invalid();
  const construction = exact(value.construction, constructionFields);
  for (const item of Object.values(construction)) text(item);
  const interior = exact(value.interior, interiorFields);
  for (const key of interiorFields)
    if (key !== 'selectedWork') text(interior[key]);
  if (
    !Array.isArray(interior.selectedWork) ||
    interior.selectedWork.length > 10
  )
    invalid();
  for (const item of interior.selectedWork) text(item);
  const answers = object(value.customAnswers);
  if (Object.keys(answers).length > 100) invalid();
  for (const [key, item] of Object.entries(answers)) {
    if (key.length > 64) invalid();
    text(key);
    text(item);
  }
  if (
    new TextEncoder().encode(JSON.stringify(data)).byteLength >
    LEAD_CREATE_RAW_MAX_BYTES
  )
    invalid();
}

/** Exact local correlation, never a persisted permission. */
export function leadCreateDraftHasOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceLeadCreateCommandOrigin,
): boolean {
  return (
    !!row &&
    row.kind === 'draft' &&
    row.module === LEAD_CREATE_DRAFT_MODULE &&
    row.id === origin.draftId &&
    ((row.deleted === 0 && row.status === 'draft') ||
      (row.deleted === 1 && row.status === 'deleted')) &&
    row.feed === undefined &&
    Number.isSafeInteger(row.revision) &&
    row.revision >= 1 &&
    origin.branchId === null &&
    row.authorization?.branchId === undefined &&
    row.authorization?.projectId === undefined &&
    row.authorization?.projection === undefined &&
    row.authorization?.fingerprint === origin.readFingerprint &&
    row.authorization?.edit?.kind === 'lead-create-v1' &&
    row.authorization.edit.fingerprint === origin.authorityFingerprint &&
    row.authorization.edit.enrollmentGeneration ===
      origin.enrollmentGeneration &&
    row.authorization.edit.authorizationEpoch === origin.authorizationEpoch &&
    row.authorization.edit.catalogEpoch === origin.catalogEpoch
  );
}
