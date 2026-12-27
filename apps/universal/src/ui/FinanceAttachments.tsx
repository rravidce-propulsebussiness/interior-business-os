import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  financeAttachment,
  type FinanceAttachmentTarget,
} from '../data/finance-attachment';
import { useWorkspace } from '../data/WorkspaceProvider';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { Button, Card, Notice, ui } from './components';
import { LocalAttachmentActions } from './LocalAttachmentActions';
import { useAttachmentCapture } from './useAttachmentCapture';

export function FinanceAttachments({
  target,
  saved,
}: {
  target: FinanceAttachmentTarget;
  saved: boolean;
}) {
  const workspace = useWorkspace();
  const { devices, store } = workspace;
  const [offset, setOffset] = useState(0);
  const { task, capture } = useAttachmentCapture(target);
  const { drafts, loading, error, moreDrafts } = useWorkspaceRows(
    workspace,
    'attachments',
    target.financeDraftId,
    offset,
  );
  const files = store
    ? drafts.flatMap((row) => {
        const file = financeAttachment(row, target, store);
        return file ? [file] : [];
      })
    : [];
  return (
    <Card title="Supporting files">
      <Button
        title="Attach supporting files"
        secondary
        busy={task.busy}
        disabled={
          !saved ||
          !task.available ||
          !devices?.capabilities.persistentAttachments
        }
        onPress={() => void capture(false)}
      />
      {!!task.message && <Notice>{task.message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {files.map((file) => (
        <View key={file.id} style={{ gap: 8 }}>
          <Text style={ui.body}>{file.name}</Text>
          <LocalAttachmentActions file={file} />
        </View>
      ))}
      {(offset > 0 || moreDrafts) && (
        <View style={ui.row}>
          <Button
            title="Previous supporting files"
            secondary
            disabled={!offset || loading}
            onPress={() => setOffset(Math.max(0, offset - 25))}
          />
          <Button
            title="Next supporting files"
            secondary
            disabled={!moreDrafts || loading}
            onPress={() => setOffset(offset + 25)}
          />
        </View>
      )}
    </Card>
  );
}
