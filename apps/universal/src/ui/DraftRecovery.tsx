import { View } from 'react-native';
import type { useDraft } from '../data/use-draft';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Notice, ui } from './components';

export function DraftRecovery({
  draft,
}: {
  draft: ReturnType<typeof useDraft>;
}) {
  const { switching, store } = useWorkspace();
  if (draft.status !== 'error') return null;
  return (
    <View style={{ gap: 12 }}>
      <Notice error>
        {draft.error ?? 'The local draft could not be saved.'}
      </Notice>
      <View style={ui.row}>
        <Button
          title="Retry saving my input"
          disabled={switching || !store || draft.conflict || draft.accessEnded}
          onPress={draft.retry}
        />
        {draft.accessEnded && draft.hasUnsavedInput && (
          <Button
            title="Discard my unsaved input"
            secondary
            disabled={switching || !store}
            onPress={() => void draft.discardUnsaved()}
          />
        )}
        {draft.ready && (
          <Button
            title="Discard my unsaved edits and reload saved draft"
            secondary
            disabled={switching || !store}
            onPress={() => void draft.reloadSaved()}
          />
        )}
      </View>
    </View>
  );
}
