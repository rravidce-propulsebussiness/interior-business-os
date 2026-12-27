import { documentFile } from './document-file.ts';
import { projectQuotationId } from './project-source.ts';
import type { AttachmentOwner } from '../platform/attachment-metadata.ts';
import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

export type ProjectAgreementTarget = Readonly<{
  agreementProjectId: string;
}>;

export async function projectAgreementFields(
  store: Pick<ScopedWorkspaceStore, 'mode' | 'getDraft'>,
  target: ProjectAgreementTarget,
  mimeType: string,
) {
  const { agreementProjectId } = target;
  const quotationId = projectQuotationId(agreementProjectId);
  if (store.mode !== 'fixture' || !quotationId)
    throw new Error('Select a saved local project.');
  if (mimeType !== 'application/pdf')
    throw new Error('Choose a PDF for the project agreement.');
  const draft = await store.getDraft('projects', agreementProjectId);
  if (
    draft?.id !== agreementProjectId ||
    draft.module !== 'projects' ||
    draft.data.quotationId !== quotationId
  )
    throw new Error('Save the linked project before attaching an agreement.');
  return { agreementProjectId };
}

export function projectAgreementFile(
  row: { id: string; data: WorkspaceData },
  target: ProjectAgreementTarget,
  owner: AttachmentOwner,
) {
  if (
    owner.mode !== 'fixture' ||
    row.data.agreementProjectId !== target.agreementProjectId
  )
    return null;
  const attachment = documentFile(row.data.attachment, row.id, owner);
  return attachment?.mimeType === 'application/pdf' ? attachment : null;
}
