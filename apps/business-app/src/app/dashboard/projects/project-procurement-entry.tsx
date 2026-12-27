'use client';
import { usesPhoneDraft } from '../phone-draft-mode';
import { ProjectProcurementEditor } from './project-procurement-editor';
import {
  projectProcurementTitle,
  type ProjectProcurementIdentity,
} from './project-procurement-model';
export function ProjectProcurementEntry(identity: ProjectProcurementIdentity) {
  return usesPhoneDraft() ? (
    <details className="pv2-material-delivery-actions">
      <summary>{projectProcurementTitle(identity.operation)}</summary>
      <ProjectProcurementEditor {...identity} />
    </details>
  ) : null;
}
