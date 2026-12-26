import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  matchesEvidence,
  type EvidenceTarget,
} from '../data/milestone-evidence';
import { useWorkspace } from '../data/WorkspaceProvider';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { Button, Notice, ui } from './components';
import { useAttachmentCapture } from './useAttachmentCapture';

export function MilestoneEvidence({
  target,
  saved,
}: {
  target: EvidenceTarget;
  saved: boolean;
}) {
  const workspace = useWorkspace();
  const { devices } = workspace;
  const [offset, setOffset] = useState(0);
  const { task, capture } = useAttachmentCapture(target);
  const { drafts, loading, error, moreDrafts } = useWorkspaceRows(
    workspace,
    'attachments',
    target.milestoneId,
    offset,
  );
  const files = drafts.filter((row) => matchesEvidence(row, target));
  const disabled = !saved || !task.available;
  return (
    <View style={{ gap: 10 }}>
      <Text style={ui.section}>Site evidence</Text>
      <Text style={ui.muted}>
        Saved locally in Documents. Evidence still requires review.
      </Text>
      <View style={ui.row}>
        <Button
          title="Attach evidence"
          secondary
          busy={task.busy}
          disabled={disabled || !devices?.capabilities.persistentAttachments}
          onPress={() => void capture(false)}
        />
        {devices?.capabilities.camera && (
          <Button
            title="Take site photo"
            secondary
            busy={task.busy}
            disabled={disabled}
            onPress={() => void capture(true)}
          />
        )}
      </View>
      {!!task.message && <Notice>{task.message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {files.map((file) => (
        <Text key={file.id} style={ui.body}>
          {String(file.data.title)}
        </Text>
      ))}
      {offset > 0 && (
        <Button
          title="Previous evidence"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset - 25)}
        />
      )}
      {moreDrafts && (
        <Button
          title="More evidence"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset + 25)}
        />
      )}
    </View>
  );
}
