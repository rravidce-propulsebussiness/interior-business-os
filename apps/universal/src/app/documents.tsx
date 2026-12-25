import { useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalRows, useWorkspace } from '../data/WorkspaceProvider';
import type { LocalAttachment } from '../platform/device-types';
import { rememberAttachment } from '../ui/DocumentActions';
import { Button, Card, Empty, Notice, Screen, ui } from '../ui/components';
import { useScopedTask } from '../ui/useScopedTask';

export default function Documents() {
  const { devices, store } = useWorkspace();
  const [pagination, setPagination] = useState({ store, page: 0 });
  const page = pagination.store === store ? pagination.page : 0;
  const setPage = (next: (page: number) => number) =>
    setPagination((previous) => ({
      store,
      page: next(previous.store === store ? previous.page : 0),
    }));
  const { drafts, loading, error } = useLocalRows('attachments', '', page * 25);
  const task = useScopedTask();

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
      for (const attachment of selected) {
        operation.assertCurrent();
        await rememberAttachment(operation.store, attachment);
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

  async function action(
    attachment: LocalAttachment,
    kind: 'share' | 'print' | 'remove',
    revision: number,
  ) {
    const operation = task.begin();
    if (!operation) return;
    let message = '';
    try {
      operation.assertCurrent();
      if (kind === 'share') await operation.devices.shareAttachment(attachment);
      else if (kind === 'print')
        await operation.devices.printAttachment(attachment);
      else {
        // Claim the exact listed metadata revision before removing its immutable local bytes.
        // A concurrent metadata edit must not leave a newer row pointing at a deleted file.
        await operation.store.deleteDraft(
          'attachments',
          attachment.id,
          revision,
        );
        operation.assertCurrent();
        await operation.devices.deleteAttachment(attachment);
      }
    } catch {
      message =
        'This document action could not finish. Please retry it in the same workspace.';
    } finally {
      operation.finish(message);
    }
  }
  return (
    <Screen
      title="Documents & photos"
      subtitle="Keep files with the current workspace and use them without a connection."
    >
      <Card title="Add to this device">
        <View style={ui.row}>
          <Button
            title="Choose files"
            disabled={
              !task.available || !devices?.capabilities.persistentAttachments
            }
            busy={task.busy}
            onPress={() => void capture(false)}
          />
          {devices?.capabilities.camera && (
            <Button
              title="Take a photo"
              secondary
              disabled={!task.available}
              busy={task.busy}
              onPress={() => void capture(true)}
            />
          )}
        </View>
        <Text style={ui.muted}>
          Files stay in protected local storage. Uploads and cross-device
          restoration require the attachment sync service, which is not
          connected in this development build.
        </Text>
      </Card>
      {!!task.message && <Notice>{task.message}</Notice>}
      {!!error && <Notice error>{error}</Notice>}
      {loading ? (
        <Text style={ui.muted}>Opening local documents…</Text>
      ) : (
        !drafts.length && (
          <Empty
            title="No saved documents"
            detail="Choose a file, capture a photo, or save a PDF from a quotation, BOQ or cutlist."
          />
        )
      )}
      {drafts.map((draft) => {
        const attachment = draft.data.attachment as unknown as
          LocalAttachment | undefined;
        if (!attachment || attachment.id !== draft.id) return null;
        return (
          <Card key={draft.id} title={attachment.name}>
            <Text style={ui.muted}>
              {attachment.mimeType} ·{' '}
              {(attachment.byteLength / 1024).toFixed(1)} KB · Saved on this
              device
            </Text>
            <View style={ui.row}>
              <Button
                title={'Share ' + attachment.name}
                secondary
                busy={task.busy}
                disabled={!task.available}
                onPress={() => void action(attachment, 'share', draft.revision)}
              />
              {attachment.mimeType === 'application/pdf' && (
                <Button
                  title={'Print ' + attachment.name}
                  secondary
                  busy={task.busy}
                  disabled={!task.available}
                  onPress={() =>
                    void action(attachment, 'print', draft.revision)
                  }
                />
              )}
              <Button
                title={'Remove ' + attachment.name}
                secondary
                busy={task.busy}
                disabled={!task.available}
                onPress={() =>
                  void action(attachment, 'remove', draft.revision)
                }
              />
            </View>
          </Card>
        );
      })}
      <View style={ui.row}>
        <Button
          title="Previous documents"
          secondary
          disabled={!page || !task.available}
          onPress={() => setPage((value) => Math.max(0, value - 1))}
        />
        <Text style={ui.muted}>Page {page + 1}</Text>
        <Button
          title="Next documents"
          secondary
          disabled={drafts.length < 25 || !task.available}
          onPress={() => setPage((value) => value + 1)}
        />
      </View>
    </Screen>
  );
}
