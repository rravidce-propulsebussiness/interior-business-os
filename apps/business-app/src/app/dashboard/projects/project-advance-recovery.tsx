import type { WorkspaceData } from './project-v2-data';
import { ProjectAdvanceAction } from './project-next-forms';
import { quotedAdvanceRecoveryPercent } from './project-advance-recovery-policy';

export function ProjectAdvanceRecovery({ data }: { data: WorkspaceData }) {
  const percent = quotedAdvanceRecoveryPercent(data);
  if (percent === null) return null;
  return (
    <details className="pv2-secondary-more">
      <summary>Prepare missing advance request</summary>
      <p>
        The signed agreement is recorded. Prepare its quoted advance proforma
        without uploading the agreement again. This does not record a receipt.
      </p>
      <ProjectAdvanceAction
        projectId={data.project.id}
        defaultPercent={percent}
        fixedPercent
      />
    </details>
  );
}
