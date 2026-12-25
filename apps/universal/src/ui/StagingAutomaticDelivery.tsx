import { useState } from 'react';
import { Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Notice, ui } from './components';

/** Explicit opt-in for this foreground verified workspace, not a new grant. */
export function StagingAutomaticDelivery() {
  const { store, autoSendEnabled, setAutoSendEnabled, switching } =
    useWorkspace();
  const [error, setError] = useState(false);
  if (
    !store ||
    store.mode !== 'verified' ||
    typeof setAutoSendEnabled !== 'function'
  )
    return null;
  return (
    <View style={{ gap: 6 }}>
      <Button
        title={
          autoSendEnabled
            ? 'Automatic sending: on'
            : 'Automatic sending: off'
        }
        secondary
        disabled={switching}
        onPress={() => {
          try {
            setAutoSendEnabled(store, !autoSendEnabled);
            setError(false);
          } catch {
            setError(true);
          }
        }}
      />
      <Text style={ui.muted}>
        Explicitly submitted offline work can send on reconnection while this
        workspace remains authorized. A new sign-in requires fresh access.
      </Text>
      {error && <Notice error>Automatic sending could not be changed.</Notice>}
    </View>
  );
}
