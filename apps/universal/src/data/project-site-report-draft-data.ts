import { PROJECT_DAILY_REPORT_FIELDS } from '@business-os/core/project-daily-report';
import type { WorkspaceProjectSiteReportCommandOrigin } from './workspace-command-types.ts';
import type { WorkspaceData, WorkspaceRow } from './workspace-types.ts';

export const PROJECT_SITE_REPORT_DRAFT_MODULE = 'project-site-report-drafts';
export const PROJECT_SITE_REPORT_SUBMISSION_MODULE =
  'workspace-site-report-submissions';

/** Storage bounds only. An unfinished field is retained exactly; the shared
 * canonical report validator decides whether it may become a submission. */
export function assertProjectSiteReportDraftData(data: WorkspaceData): void {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some(
      (key) =>
        !PROJECT_DAILY_REPORT_FIELDS.includes(
          key as (typeof PROJECT_DAILY_REPORT_FIELDS)[number],
        ) ||
        typeof data[key] !== 'string' ||
        data[key].length > 16000,
    )
  )
    throw new Error('Report drafts contain only the eight bounded raw fields');
  for (const value of Object.values(data) as string[]) {
    for (const character of value) {
      const point = character.codePointAt(0)!;
      if (point >= 0xd800 && point <= 0xdfff)
        throw new Error('Report draft strings must retain their UTF-8 form');
    }
  }
}

/** Exact local correlation only. Matching saved metadata grants no access. */
export function projectSiteReportDraftHasOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceProjectSiteReportCommandOrigin,
): boolean {
  return !!(
    row &&
    row.kind === 'draft' &&
    row.module === PROJECT_SITE_REPORT_DRAFT_MODULE &&
    row.id === origin.draftId &&
    ((row.deleted === 0 && row.status === 'draft') ||
      (row.deleted === 1 && row.status === 'deleted')) &&
    row.feed === undefined &&
    Number.isSafeInteger(row.revision) &&
    row.revision >= 1 &&
    row.authorization?.fingerprint === origin.readFingerprint &&
    row.authorization.projection === undefined &&
    row.authorization.projectId === origin.projectId &&
    (row.authorization.branchId ?? null) === origin.branchId &&
    row.authorization.edit?.kind === 'project-site-report-v1' &&
    row.authorization.edit.fingerprint === origin.authorityFingerprint &&
    row.authorization.edit.enrollmentGeneration ===
      origin.enrollmentGeneration &&
    row.authorization.edit.authorizationEpoch === origin.authorizationEpoch &&
    row.authorization.edit.projectIncarnation === origin.projectIncarnation &&
    row.authorization.edit.reportContext === origin.reportContext
  );
}

export function projectSiteReportDraftMatchesOrigin(
  row: WorkspaceRow | null,
  origin: WorkspaceProjectSiteReportCommandOrigin,
  fields: WorkspaceData,
): boolean {
  if (
    !row ||
    !projectSiteReportDraftHasOrigin(row, origin) ||
    row.deleted !== 0 ||
    row.authorization?.submission
  )
    return false;
  const saved: unknown = JSON.parse(row.json);
  const keys = [...PROJECT_DAILY_REPORT_FIELDS].sort().join(',');
  if (
    !saved ||
    typeof saved !== 'object' ||
    Array.isArray(saved) ||
    Object.keys(saved).sort().join(',') !== keys ||
    Object.keys(fields).sort().join(',') !== keys
  )
    return false;
  return PROJECT_DAILY_REPORT_FIELDS.every(
    (field) =>
      typeof (saved as WorkspaceData)[field] === 'string' &&
      typeof fields[field] === 'string' &&
      (saved as WorkspaceData)[field] === fields[field],
  );
}
