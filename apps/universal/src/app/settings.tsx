import { useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import {
  canReadPaymentTemplate,
  paymentTemplateId,
  paymentTemplateModule,
} from '../data/payment-template';
import { Button, Card, Notice, Screen, ui } from '../ui/components';
import { colors } from '../ui/tokens';
import { useUpdates } from '../ui/UpdateProvider';
import { PaymentTemplateSettings } from '../ui/PaymentTemplateSettings';

export default function Settings() {
  const { store, account, switchAccount, syncEnabled, setSyncEnabled } =
    useWorkspace();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const updates = useUpdates();
  const currentWorkspace = account === 0 ? 'A' : 'B';
  const nextWorkspace = account === 0 ? 'B' : 'A';
  async function switchWorkspace() {
    setBusy(true);
    setMessage('');
    try {
      await switchAccount();
    } catch {
      setMessage('The workspace could not be switched safely.');
    } finally {
      setBusy(false);
    }
  }
  async function requestPersistence() {
    try {
      const granted = await globalThis.navigator?.storage?.persist?.();
      setMessage(
        granted
          ? 'The browser granted persistent storage for this workspace.'
          : 'The browser did not grant persistent storage. Keep a server-confirmed copy of important work when live sync is configured.',
      );
    } catch {
      setMessage('This browser cannot grant persistent storage.');
    }
  }
  return (
    <Screen
      title="Sync & settings"
      headingTestID="workspace-heading:/settings"
      subtitle="Control local storage, disconnected work and workspace isolation."
      actions={
        <Button
          title={`Switch to test workspace ${nextWorkspace}`}
          testID={`workspace-switch:${nextWorkspace}`}
          secondary
          busy={busy}
          disabled={!store}
          onPress={() => void switchWorkspace()}
        />
      }
    >
      <Card title="Synchronization">
        <View style={ui.row}>
          <Text style={{ ...ui.body, flex: 1 }}>
            Automatically sync when connected
          </Text>
          <Switch
            accessibilityLabel="Automatically sync when connected"
            value={syncEnabled}
            disabled={!store}
            trackColor={{ true: colors.primary }}
            onValueChange={(value) => {
              void setSyncEnabled(value).catch(() =>
                setMessage('The sync setting could not be saved.'),
              );
            }}
          />
        </View>
        <Text style={ui.muted}>
          {syncEnabled
            ? 'Your preference is saved. This development build has no live server transport, so it will not send records.'
            : 'Disconnected mode is selected. Local records and drafts remain available.'}
        </Text>
      </Card>
      <Card title="Protected local data">
        <Text style={ui.body}>
          {Platform.OS === 'web'
            ? 'Browser records are encrypted in IndexedDB. Browser-origin access remains a security boundary; encryption does not protect against malicious code running in the same origin.'
            : 'Native storage requires SQLCipher and a device-protected key. If encryption cannot be verified, the database does not open.'}
        </Text>
        {Platform.OS === 'web' && (
          <Button
            title="Request persistent browser storage"
            secondary
            onPress={() => void requestPersistence()}
          />
        )}
      </Card>
      <Card title="Workspace isolation">
        <Text
          accessibilityLabel={`Active synthetic workspace: ${currentWorkspace}`}
          testID={
            store && !busy ? `workspace-active:${currentWorkspace}` : undefined
          }
          style={ui.body}
        >
          Active synthetic workspace: {currentWorkspace}
        </Text>
        <Text style={ui.muted}>
          Switching saves pending edits before opening the selected workspace.
          Drafts remain scoped to their original user and organization.
        </Text>
      </Card>
      {canReadPaymentTemplate(store) &&
        store?.can('draft:write', paymentTemplateModule, {
          id: paymentTemplateId,
        }) && <PaymentTemplateSettings />}
      <Card title="Application updates">
        <Text style={ui.body}>
          {updates.status.state === 'unconfigured'
            ? 'Automatic updates are not configured for this development build.'
            : `Update status: ${updates.status.state}`}
        </Text>
        <View style={ui.row}>
          <Button
            title="Check for updates"
            secondary
            disabled={!store}
            busy={['checking', 'downloading', 'activating'].includes(
              updates.status.state,
            )}
            onPress={() => void updates.check()}
          />
          {updates.status.state === 'ready' && (
            <Button
              title="Activate verified update"
              onPress={() => void updates.activate()}
            />
          )}
        </View>
        <Text style={ui.muted}>
          Production activation requires the approved runtime, signed update
          configuration and verified binary identity. Updates wait for active
          calls, transactions and unsaved work.
        </Text>
      </Card>
      {message && <Notice>{message}</Notice>}
    </Screen>
  );
}
