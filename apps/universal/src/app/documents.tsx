import { supportsTextPreview } from '../platform/text-preview';
import { useScopedTask } from '../ui/useScopedTask';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { documentFile } from '../data/document-file';
import { useLocalRows, useWorkspace } from '../data/WorkspaceProvider';
import type { LocalAttachment } from '../platform/device-types';
import {
  Button,
  Card,
  Empty,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';
import { useAttachmentCapture } from '../ui/useAttachmentCapture';

function TextPreview({ file }: { file: LocalAttachment }) {
  const { store } = useWorkspace();
  const task = useScopedTask(file.id);
  const [preview, setPreview] = useState<{
    owner: typeof store;
    text: string;
    truncated: boolean;
  } | null>(null);
  async function open() {
    const operation = task.begin();
    if (!operation) return;
    try {
      const result = await operation.devices.previewText(file);
      operation.assertCurrent();
      setPreview({ owner: operation.store, ...result });
      operation.finish();
    } catch {
      operation.finish('Unable to open this local file.');
    }
  }
  if (task.available && preview && preview.owner === store)
    return (
      <View>
        <Text selectable style={ui.body}>
          {preview.text}
        </Text>
        {preview.truncated && <Notice>Showing the first 32 KB.</Notice>}
        <Button title="Close preview" onPress={() => setPreview(null)} />
      </View>
    );
  return (
    <View>
      <Button
        title={'Read ' + file.name}
        secondary
        disabled={!task.available || task.busy}
        onPress={() => void open()}
      />
      {!!task.message && <Notice error>{task.message}</Notice>}
    </View>
  );
}

export default function Documents() {
  const { devices, store } = useWorkspace();
  const [removal, setRemoval] = useState<{
    owner: typeof store;
    id: string;
    revision: number;
  } | null>(null);
  const [pagination, setPagination] = useState({
    store,
    page: 0,
    search: '',
  });
  const search = pagination.store === store ? pagination.search : '';
  const find = (value: string) => {
    setRemoval(null);
    setPagination({ store, search: value.slice(0, 500), page: 0 });
  };
  const page = pagination.store === store ? pagination.page : 0;
  const setPage = (next: (page: number) => number) => {
    setRemoval(null);
    setPagination((previous) => ({
      store,
      search,
      page: next(previous.store === store ? previous.page : 0),
    }));
  };
  const { drafts, loading, error, moreDrafts } = useLocalRows(
    'attachments',
    search,
    page * 25,
  );
  const { task, capture } = useAttachmentCapture();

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
      <Field
        label="Search local documents"
        placeholder="File, project or milestone"
        value={search}
        onChange={find}
      />
      {!!search && (
        <Button title="Clear search" secondary onPress={() => find('')} />
      )}
      {!!task.message && <Notice>{task.message}</Notice>}
      {!!error && <Notice error>{error}</Notice>}
      {loading ? (
        <Text style={ui.muted}>Opening local documents…</Text>
      ) : (
        !error &&
        !drafts.length && (
          <Empty
            title={
              page || search.trim()
                ? 'No documents on this page'
                : 'No saved documents'
            }
            detail={
              page
                ? 'Return to the previous page.'
                : search.trim()
                  ? 'Try a different search or clear the filter.'
                  : 'Choose a file, capture a photo, or save a PDF from a quotation, BOQ or cutlist.'
            }
          />
        )
      )}
      {drafts.map((draft) => {
        if (!store) return null;
        const attachment = documentFile(draft.data.attachment, draft.id, store);
        if (!attachment)
          return (
            <Notice key={draft.id} error>
              This file’s details could not be verified in this workspace.
            </Notice>
          );
        return (
          <Card key={draft.id} title={attachment.name}>
            {typeof draft.data.evidenceMilestoneName === 'string' && (
              <Text style={ui.body}>
                {String(draft.data.evidenceProjectName)} ·{' '}
                {draft.data.evidenceMilestoneName}
              </Text>
            )}
            <Text style={ui.muted}>
              {attachment.mimeType} ·{' '}
              {(attachment.byteLength / 1024).toFixed(1)} KB · Saved on this
              device
            </Text>
            {supportsTextPreview(attachment) && (
              <TextPreview key={draft.revision} file={attachment} />
            )}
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
              {removal?.owner === store &&
              removal.id === draft.id &&
              removal.revision === draft.revision ? (
                <>
                  <Notice>
                    This removes the local file, including any milestone link.
                  </Notice>
                  <Button
                    title="Keep file"
                    disabled={task.busy}
                    onPress={() => setRemoval(null)}
                  />
                  <Button
                    title="Confirm file removal"
                    secondary
                    disabled={!task.available || task.busy}
                    onPress={() => {
                      setRemoval(null);
                      void action(attachment, 'remove', draft.revision);
                    }}
                  />
                </>
              ) : (
                <Button
                  title={'Remove ' + attachment.name}
                  secondary
                  disabled={!task.available || task.busy}
                  onPress={() =>
                    setRemoval({
                      owner: store,
                      id: draft.id,
                      revision: draft.revision,
                    })
                  }
                />
              )}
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
          disabled={!moreDrafts || loading || !task.available}
          onPress={() => setPage((value) => value + 1)}
        />
      </View>
    </Screen>
  );
}
