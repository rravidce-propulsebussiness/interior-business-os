import { useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { authController } from '../auth/client';
import { admissionLifecycle } from '../auth/admission-lifecycle';
import {
  AndroidNotificationRegistration,
  type AndroidRegistrationAction,
} from '../auth/android-notification-registration';
import {
  AndroidRegistrationWorkflow,
  type RegistrationObservation,
} from '../auth/android-registration-workflow';
import { androidRegistrationDevice } from '../platform/android-registration-device';
import { Button, Card, Notice, ui } from './components';

function observationText(value: RegistrationObservation) {
  if (value.kind === 'confirmed')
    return value.subscribed
      ? 'The server confirmed registration of this device token.'
      : 'The server confirmed this device token is not registered here.';
  if (value.kind === 'denied')
    return 'Notification permission was not granted.';
  if (value.kind === 'unavailable')
    return 'Android push setup is unavailable on this device.';
  return 'The result is not confirmed. Check registration status before retrying.';
}

/** An explicit staging diagnostic, not a notification receiver or an automatic
 * enrollment. No push token or registration receipt is retained in UI state. */
export function StagingAndroidRegistration({
  online,
  disabled,
}: {
  online: boolean;
  disabled: boolean;
}) {
  const [owner] = useState(() => ({
    scope: authController.scope.capture(),
    workflow: new AndroidRegistrationWorkflow(
      authController.scope,
      androidRegistrationDevice,
      new AndroidNotificationRegistration(
        authController.configuration,
        authController,
        admissionLifecycle,
      ),
    ),
  }));
  const active = useRef(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useLayoutEffect(() => {
    active.current = true;
    const stop = admissionLifecycle.subscribe(() => setMessage(''));
    return () => {
      active.current = false;
      stop();
    };
  }, []);
  const configuration = authController.configuration;
  const current = () =>
    active.current && authController.scope.isCurrent(owner.scope);
  if (
    !configuration.enabled ||
    configuration.config.environment !== 'staging' ||
    !androidRegistrationDevice.available() ||
    !owner.scope.organizationId
  )
    return null;

  async function act(action: AndroidRegistrationAction) {
    if (!current() || disabled || !online || pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await owner.workflow.run(action, current);
      if (current() && admissionLifecycle.isForeground())
        setMessage(observationText(result));
    } finally {
      pending.current = false;
      if (current()) setBusy(false);
    }
  }
  return (
    <Card title="Android notification registration">
      <Text style={ui.muted}>
        Test the current device token against the selected staging company.
        Registration alone does not enable incoming calls or background
        delivery.
      </Text>
      <View style={ui.row}>
        <Button
          title="Register this Android device"
          disabled={disabled || !online}
          busy={busy}
          onPress={() => void act('subscribe')}
        />
        <Button
          title="Check registration"
          secondary
          disabled={disabled || !online || busy}
          onPress={() => void act('status')}
        />
        <Button
          title="Remove current registration"
          secondary
          disabled={disabled || !online || busy}
          onPress={() => void act('unsubscribe')}
        />
      </View>
      {!!message && <Notice>{message}</Notice>}
      <Text style={ui.muted}>
        Remove the registration before leaving the test account. Token rotation,
        logout repair and actual delivery require separate device acceptance.
      </Text>
    </Card>
  );
}
