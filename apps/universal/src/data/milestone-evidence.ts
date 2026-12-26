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

export function matchesEvidence(
  row: { id: string; data: Record<string, unknown> },
  target: EvidenceTarget,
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
