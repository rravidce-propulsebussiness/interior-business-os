'use client';
import { usesPhoneDraft } from '../phone-draft-mode';
import { ProjectMaterialTransitionEditor } from './project-material-transition-editor';
export function ProjectMaterialTransitionEntry({
  projectId,
  materialId,
}: {
  projectId: string;
  materialId: string;
}) {
  return usesPhoneDraft() ? (
    <details className="pv2-material-delivery-actions">
      <summary>Material decision &amp; delivery</summary>
      <ProjectMaterialTransitionEditor
        projectId={projectId}
        materialId={materialId}
      />
    </details>
  ) : null;
}
