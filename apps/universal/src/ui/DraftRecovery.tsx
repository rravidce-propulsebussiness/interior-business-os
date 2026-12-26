import { useState } from 'react';
import { View } from 'react-native';
import type { useDraft } from '../data/use-draft';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Notice, ui } from './components';

function ConfirmDiscard({
  title,
  discard,
}: {
  title: string;
  discard(): Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming)
    return (
      <Button title={title} secondary onPress={() => setConfirming(true)} />
    );
  return (
    <View style={{ gap: 12 }}>
      <Notice>
        Discarding removes your unsaved changes from this device. The saved
        draft will stay unchanged.
      </Notice>
      <View style={ui.row}>
        <Button
          title="Keep my changes"
          disabled={busy}
          onPress={() => setConfirming(false)}
        />
        <Button
          title="Confirm discard"
          secondary
          busy={busy}
          onPress={() => {
            setBusy(true);
            void discard().finally(() => {
              setBusy(false);
              setConfirming(false);
            });
          }}
        />
      </View>
    </View>
  );
}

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
        {!draft.accessEnded && !draft.conflict && (
          <Button
            title={
              draft.ready ? 'Retry saving my input' : 'Retry loading draft'
            }
            disabled={switching || !store}
            onPress={draft.retry}
          />
        )}
        {!switching && store && draft.hasUnsavedInput && draft.accessEnded && (
          <ConfirmDiscard
            title="Discard my unsaved input"
            discard={draft.discardUnsaved}
          />
        )}
        {!switching && store && draft.ready && (
          <ConfirmDiscard
            title="Discard my unsaved edits and reload saved draft"
            discard={draft.reloadSaved}
          />
        )}
      </View>
    </View>
  );
}
