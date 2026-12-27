import type { FeedSyncResult } from '../data/feed-sync';
import { Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Notice, ui } from './components';

const readResults: Record<FeedSyncResult, string> = {
  updated: 'Last check completed · leads updated.',
  unchanged: 'Last check completed · no newer changes.',
  snapshot: 'Last check completed · saved lead list refreshed.',
  error: 'The last check could not finish. Saved records remain available.',
  blocked: 'The last check was deferred. Try again when connected.',
  busy: 'Another lead update is in progress.',
  revoked: 'Access has changed. Sign in again to refresh leads.',
};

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
    : readSync.lastResult
      ? readResults[readSync.lastResult]
      : null;
  return (
    <Card title="Staging lead updates">
      {status && (
        <Text style={ui.muted} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
      {readSync.paused ? (
        <Text style={ui.muted}>Automatic updates paused.</Text>
      ) : (
        !status && (
          <Text style={ui.muted}>
            Automatic checks run while connected and this workspace is open.
          </Text>
        )
      )}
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
          You can refresh leads manually when connected. This pause applies to
          automatic updates in this app session.
        </Notice>
      )}
    </Card>
  );
}
