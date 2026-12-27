import {
  evidenceFields,
  type EvidenceTarget,
} from '../data/milestone-evidence';
import { View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { sameScope } from '../data/outbox';
import {
  projectAgreementFields,
  type ProjectAgreementTarget,
} from '../data/project-agreement';
import {
  diaryAttachmentFields,
  type DiaryAttachmentTarget,
} from '../data/site-diary';
import {
  financeAttachmentFields,
  type FinanceAttachmentTarget,
} from '../data/finance-attachment';
import { serializableData } from '../domain/calculators';
import type { DocumentSpec, LocalAttachment } from '../platform/device-types';
import { Button, Notice, ui } from './components';
import { useScopedTask } from './useScopedTask';

export type AttachmentTarget =
  | EvidenceTarget
  | DiaryAttachmentTarget
  | FinanceAttachmentTarget
  | ProjectAgreementTarget;

export async function rememberAttachment(
  store: NonNullable<ReturnType<typeof useWorkspace>['store']>,
  attachment: LocalAttachment,
  target?: AttachmentTarget,
) {
  if (
    !sameScope(store.scope, attachment.scope) ||
    store.mode !== attachment.mode
  ) {
    throw new Error('The attachment belongs to a different workspace');
  }
  const association =
    target && 'financeDraftId' in target
      ? await financeAttachmentFields(store, target)
      : target && 'agreementProjectId' in target
        ? await projectAgreementFields(store, target, attachment.mimeType)
        : target && 'diaryId' in target
          ? diaryAttachmentFields(target)
          : evidenceFields(target);
  await store.saveDraft(
    'attachments',
    attachment.id,
    serializableData({
      title: attachment.name,
      attachment,
      ...association,
    }),
    null,
  );
}

/** Document content is structured and escaped by the platform adapter. */
export function DocumentActions({
  document,
  disabled = false,
  subject = 'draft',
}: {
  document: DocumentSpec;
  disabled?: boolean;
  subject?: string;
}) {
  const { devices } = useWorkspace();
  const task = useScopedTask(JSON.stringify(document));
  async function run(save: boolean) {
    if (disabled) return;
    const operation = task.begin();
    if (!operation) return;
    let message = '';
    try {
      if (save) {
        await operation.store.flush();
        operation.assertCurrent();
        const attachment = await operation.devices.generatePdf(document);
        try {
          operation.assertCurrent();
          await rememberAttachment(operation.store, attachment);
        } catch (error) {
          await operation.devices.deleteAttachment(attachment).catch(() => {});
          throw error;
        }
        operation.assertCurrent();
        message = 'The draft PDF is saved in Documents on this device.';
      } else {
        await operation.devices.printDocument(document, async () => {
          await operation.store.flush();
          operation.assertCurrent();
        });
      }
    } catch {
      message =
        'The document could not be prepared. Check the draft save status and try again.';
    } finally {
      operation.finish(message);
    }
  }
  return (
    <View style={{ gap: 12 }}>
      <View style={ui.row}>
        <Button
          title={`Print ${subject} / save PDF`}
          secondary
          busy={task.busy}
          disabled={
            disabled || !devices?.capabilities.printDialog || !task.available
          }
          onPress={() => void run(false)}
        />
        {devices?.capabilities.pdfFile && (
          <Button
            title={`Save ${subject} PDF on device`}
            secondary
            busy={task.busy}
            disabled={disabled || !task.available}
            onPress={() => void run(true)}
          />
        )}
      </View>
      {!!task.message && <Notice>{task.message}</Notice>}
    </View>
  );
}
