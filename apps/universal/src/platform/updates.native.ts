import Constants from 'expo-constants';
import * as Network from 'expo-network';
import * as Updates from 'expo-updates';
import { AppState } from 'react-native';
import { createUpdateCoordinator } from './update-policy.ts';
import type {
  AvailableUpdate,
  UpdateCoordinator,
  UpdateCoordinatorOptions,
  UpdateRuntime,
} from './update-policy.ts';

export function getExpoUpdateRuntime(): UpdateRuntime {
  const configuration = Constants.expoConfig?.updates;
  // Expo strips the certificate path and signing metadata from its public config. This marker is
  // generated from the actual CNG certificate by release-config.mjs, never inferred from env alone.
  const signing = Constants.expoConfig?.extra?.nativeUpdateSigning as
    { certificateSha256?: unknown; keyId?: unknown } | undefined;
  const signingConfigured =
    typeof signing?.certificateSha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(signing.certificateSha256);
  return {
    enabled: Updates.isEnabled && configuration?.enabled !== false,
    url: configuration?.url ?? null,
    runtimeVersion: Updates.runtimeVersion,
    channel: Updates.channel,
    signingCertificateConfigured: signingConfigured,
    signingKeyId:
      typeof signing?.keyId === 'string' &&
      /^[A-Za-z0-9_.-]{1,80}$/.test(signing.keyId)
        ? signing.keyId
        : null,
    antiBrickingEnabled: configuration?.disableAntiBrickingMeasures !== true,
    automaticNativeChecksDisabled:
      configuration?.checkAutomatically === 'NEVER',
  };
}

function manifestUpdate(result: unknown, fetching: boolean): AvailableUpdate {
  const value = result as {
    isAvailable?: boolean;
    isNew?: boolean;
    isRollBackToEmbedded?: boolean;
    manifest?: { id?: string; runtimeVersion?: string };
  };
  const rollback = value.isRollBackToEmbedded === true;
  return {
    available: (fetching ? value.isNew : value.isAvailable) === true,
    rollback,
    id: rollback ? 'embedded' : (value.manifest?.id ?? null),
    runtimeVersion: rollback
      ? Updates.runtimeVersion
      : (value.manifest?.runtimeVersion ?? null),
  };
}

export function createExpoUpdateCoordinator(
  options: UpdateCoordinatorOptions,
): UpdateCoordinator {
  return createUpdateCoordinator(
    {
      runtime: getExpoUpdateRuntime,
      check: async () =>
        manifestUpdate(await Updates.checkForUpdateAsync(), false),
      fetch: async () => manifestUpdate(await Updates.fetchUpdateAsync(), true),
      reload: () => Updates.reloadAsync(),
    },
    {
      ...options,
      getActivity: () => ({
        ...options.getActivity(),
        appInactive: AppState.currentState !== 'active',
      }),
    },
  );
}

export function startAutomaticUpdateChecks(
  coordinator: UpdateCoordinator,
): () => void {
  let disposed = false;
  const check = async () => {
    try {
      const network = await Network.getNetworkStateAsync();
      if (
        disposed ||
        AppState.currentState !== 'active' ||
        !network.isConnected ||
        network.isInternetReachable === false
      )
        return;
      await coordinator.checkAndStage();
      if (!disposed) await coordinator.activateWhenSafe();
    } catch {
      /* Offline/OS failures do not interrupt normal business work. */
    }
  };
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') void check();
  });
  void check();
  return () => {
    disposed = true;
    subscription.remove();
    coordinator.stop();
  };
}
