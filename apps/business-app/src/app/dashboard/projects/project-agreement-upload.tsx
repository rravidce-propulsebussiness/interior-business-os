import type { WorkspaceData } from './project-v2-data';
import { SignedAgreementUploadForm } from './project-v2-forms';
import { stringValue } from './project-format';

/** One entry point for the existing private-PDF/signing workflow. Uploading
 * evidence never marks an advance paid or grants site execution by itself.
 */
export function ProjectAgreementUpload({ data }: { data: WorkspaceData }) {
  const agreement = data.agreement;
  if (
    !agreement ||
    (agreement.clearanceType === 'signed_copy_recorded' &&
      agreement.currentScope !== false) ||
    !data.site?.canManage ||
    !data.permissions.contractManage
  )
    return null;
  return (
    <details className="pv2-secondary-more">
      <summary>Upload or record signed agreement</summary>
      {agreement.clearanceType === 'signed_copy_recorded' &&
        agreement.currentScope === false && (
          <p>
            The previous signing does not cover the current agreement scope.
            Attach the current signed copy.
          </p>
        )}
      <SignedAgreementUploadForm
        projectId={data.project.id}
        contractId={agreement.contractId}
        media={(data.site.media ?? [])
          .filter(
            (media) =>
              stringValue(media.category) === 'agreement' &&
              stringValue(media.mime) === 'application/pdf',
          )
          .map((media) => ({
            id: media.id,
            name: stringValue(media.filename),
          }))}
      />
    </details>
  );
}
