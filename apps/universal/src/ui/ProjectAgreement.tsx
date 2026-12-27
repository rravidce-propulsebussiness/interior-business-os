import { useState } from 'react';
import { Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { projectAgreementFile } from '../data/project-agreement';
import { Button, Card, Notice, ui } from './components';
import { LocalAttachmentActions } from './LocalAttachmentActions';
import { useAttachmentCapture } from './useAttachmentCapture';

export function ProjectAgreement({
  projectId,
  saved,
}: {
  projectId: string;
  saved: boolean;
}) {
  const workspace = useWorkspace();
  const { devices, store } = workspace;
  const [offset, setOffset] = useState(0);
  const target = { agreementProjectId: projectId };
  const { task, capture } = useAttachmentCapture(target);
  const { drafts, loading, error, moreDrafts } = useWorkspaceRows(
    workspace,
    'attachments',
    projectId,
    offset,
  );
  const files = store
    ? drafts.flatMap((row) => {
        const file = projectAgreementFile(row, target, store);
        return file ? [file] : [];
      })
    : [];
  return (
    <Card title="Project agreement">
      <Text style={ui.muted}>
        Optional. Keep agreement PDFs with this local project draft.
      </Text>
      <Button
        title="Attach agreement PDF"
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
            title="Previous agreements"
            secondary
            disabled={!offset || loading}
            onPress={() => setOffset(Math.max(0, offset - 25))}
          />
          <Button
            title="Next agreements"
            secondary
            disabled={!moreDrafts || loading}
            onPress={() => setOffset(offset + 25)}
          />
        </View>
      )}
    </Card>
  );
}
