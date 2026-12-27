import type { LocalAttachment } from '../platform/device-types';
import { rememberAttachment, type AttachmentTarget } from './DocumentActions';
import { useScopedTask } from './useScopedTask';

export function useAttachmentCapture(target?: AttachmentTarget) {
  const task = useScopedTask(
    !target
      ? ''
      : 'financeDraftId' in target
        ? JSON.stringify([target.financeModule, target.financeDraftId])
        : 'agreementProjectId' in target
          ? JSON.stringify(['agreement', target.agreementProjectId])
          : 'diaryId' in target
            ? JSON.stringify(['diary', target.diaryId])
            : JSON.stringify([target.projectId, target.milestoneId]),
  );

  async function capture(photo: boolean) {
    const operation = task.begin();
    if (!operation) return;
    let selected: LocalAttachment[] = [];
    const remembered = new Set<string>();
    let message = '';
    try {
      selected = photo
        ? [await operation.devices.capturePhoto()].filter(
            (value): value is LocalAttachment => value !== null,
          )
        : await operation.devices.pickDocuments();
      operation.assertCurrent();
      if (
        target &&
        'agreementProjectId' in target &&
        selected.some(({ mimeType }) => mimeType !== 'application/pdf')
      ) {
        message = 'Choose PDF files for the project agreement.';
        return;
      }
      for (const attachment of selected) {
        operation.assertCurrent();
        await rememberAttachment(operation.store, attachment, target);
        remembered.add(attachment.id);
      }
      if (selected.length)
        message =
          String(selected.length) + ' attachment(s) saved in this workspace.';
    } catch {
      message = remembered.size
        ? String(remembered.size) +
          ' attachment(s) were saved. The remaining files could not be stored.'
        : 'The attachment could not be saved. Check permission and available storage.';
    } finally {
      // Compensate unreferenced files from an ordinary partial failure. A retired/revoked scope may
      // defer encrypted orphan cleanup; it must never gain an authorization bypass for cleanup.
      await Promise.allSettled(
        selected
          .filter((attachment) => !remembered.has(attachment.id))
          .map((attachment) => operation.devices.deleteAttachment(attachment)),
      );
      operation.finish(message);
    }
  }

  return { task, capture };
}
