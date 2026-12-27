import { calendarDate } from './calendar-date.ts';
import { documentFile } from './document-file.ts';
import type { LocalAttachment } from '../platform/device-types.ts';

export type EvidenceTarget = Readonly<{
  projectId: string;
  milestoneId: string;
  projectName: string;
  milestoneName: string;
}>;

export function evidenceFields(target?: EvidenceTarget) {
  if (!target) return {};
  if (!target.projectId.trim() || !target.milestoneId.trim())
    throw new Error('Select a saved project and milestone.');
  return {
    evidenceProjectId: target.projectId,
    evidenceMilestoneId: target.milestoneId,
    evidenceProjectName: target.projectName,
    evidenceMilestoneName: target.milestoneName,
  };
}

type EvidenceIdentity = Pick<EvidenceTarget, 'projectId' | 'milestoneId'>;

export function matchesEvidence(
  row: { id: string; data: Record<string, unknown> },
  target: EvidenceIdentity,
) {
  const file = row.data.attachment;
  return (
    !!file &&
    typeof file === 'object' &&
    'id' in file &&
    file.id === row.id &&
    row.data.evidenceProjectId === target.projectId &&
    row.data.evidenceMilestoneId === target.milestoneId
  );
}

export function completionDraft(
  target: EvidenceIdentity,
  row: { id: string; revision: number; data: Record<string, unknown> },
  owner: Pick<LocalAttachment, 'scope' | 'mode'>,
  day: string,
  today: string,
) {
  if (
    owner.mode !== 'fixture' ||
    !calendarDate(day) ||
    !calendarDate(today) ||
    day > today ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !matchesEvidence(row, target) ||
    !documentFile(row.data.attachment, row.id, owner)
  )
    throw new Error('Select valid saved site evidence and a completion date.');
  return {
    date: day,
    evidenceId: row.id,
    evidenceRevision: row.revision,
  };
}

export function readCompletion(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { date, evidenceId, evidenceRevision } = row;
  if (
    typeof date !== 'string' ||
    !calendarDate(date) ||
    typeof evidenceId !== 'string' ||
    !evidenceId.trim() ||
    typeof evidenceRevision !== 'number' ||
    !Number.isSafeInteger(evidenceRevision) ||
    evidenceRevision < 1
  )
    return null;
  return { date, evidenceId, evidenceRevision };
}

export function completionMatches(
  target: EvidenceIdentity,
  recorded: NonNullable<ReturnType<typeof readCompletion>>,
  row: Parameters<typeof completionDraft>[1] | null,
  owner: Parameters<typeof completionDraft>[2],
  today: string,
) {
  if (
    !row ||
    recorded.evidenceId !== row.id ||
    recorded.evidenceRevision !== row.revision
  )
    return false;
  try {
    completionDraft(target, row, owner, recorded.date, today);
    return true;
  } catch {
    return false;
  }
}

export async function verifyCompletionEvidence(
  target: EvidenceIdentity,
  recorded: NonNullable<ReturnType<typeof readCompletion>>,
  row: Parameters<typeof completionDraft>[1] | null,
  owner: Parameters<typeof completionDraft>[2],
  today: string,
  verify: (attachment: LocalAttachment) => Promise<void>,
) {
  if (!row || !completionMatches(target, recorded, row, owner, today))
    throw new Error('The saved evidence no longer matches this completion.');
  const file = documentFile(row.data.attachment, row.id, owner);
  if (!file) throw new Error('The saved evidence file is unavailable.');
  await verify(file);
}
