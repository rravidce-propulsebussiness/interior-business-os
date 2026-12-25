import { Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Notice, ui } from './components';

/** Controls only the admitted lead read coordinator. It never writes workspace
 * settings or changes record, draft, command or device permissions. */
export function StagingReadControls() {
  const {
    kind,
    store,
    readSync,
    switching,
    online,
    refreshStagingLeads,
    setStagingReadsPaused,
    isCurrentScope,
  } = useWorkspace();
  if (kind !== 'staging' || !store || !readSync) return null;
  const status = readSync.refreshing
    ? 'Updating leads…'
    : !online
      ? 'Offline · authorized records remain available until access ends.'
      : readSync.paused
        ? 'Automatic updates paused.'
        : readSync.lastResult === 'error'
          ? 'The last check could not finish. Saved records remain available.'
          : readSync.lastResult === 'updated'
            ? 'Last check completed · leads updated.'
            : readSync.lastResult === 'unchanged'
              ? 'Last check completed · no newer changes.'
              : 'Checking for lead updates while this workspace is open.';
  return (
    <Card title="Staging lead updates">
      <Text style={ui.muted} accessibilityLiveRegion="polite">
        {status}
      </Text>
      <View style={ui.row}>
        <Button
          title="Refresh leads"
          busy={readSync.refreshing}
          disabled={switching || !online}
          onPress={() => {
            if (isCurrentScope(store))
              void refreshStagingLeads().catch(() => undefined);
          }}
        />
        <Button
          title={
            readSync.paused
              ? 'Resume automatic updates'
              : 'Pause automatic updates'
          }
          secondary
          disabled={switching}
          onPress={() => {
            if (!isCurrentScope(store)) return;
            try {
              setStagingReadsPaused(!readSync.paused);
            } catch {
              // Scope retirement owns the visible status; this old event cannot
              // change a replacement workspace or restore access.
            }
          }}
        />
      </View>
      {readSync.paused && (
        <Notice>
          You can still refresh leads manually. This pause applies to automatic
          updates in this app session.
        </Notice>
      )}
    </Card>
  );
}
