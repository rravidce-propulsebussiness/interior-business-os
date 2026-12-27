import { createUpdateCoordinator } from './update-policy.ts';
import type {
  UpdateCoordinator,
  UpdateCoordinatorOptions,
  UpdateRuntime,
} from './update-policy.ts';

export function getExpoUpdateRuntime(): UpdateRuntime {
  return {
    enabled: false,
    url: null,
    runtimeVersion: null,
    channel: null,
    signingCertificateConfigured: false,
    signingKeyId: null,
    antiBrickingEnabled: true,
    automaticNativeChecksDisabled: true,
  };
}
export function createExpoUpdateCoordinator(
  options: UpdateCoordinatorOptions,
): UpdateCoordinator {
  const unsupported = async (): Promise<never> => {
    throw new Error('Native OTA updates are unavailable in this runtime');
  };
  return createUpdateCoordinator(
    {
      runtime: getExpoUpdateRuntime,
      check: unsupported,
      fetch: unsupported,
      reload: unsupported,
    },
    options,
  );
}
export function startAutomaticUpdateChecks(
  coordinator: UpdateCoordinator,
): () => void {
  // Browser deployment updates need service-worker/version lifecycle handling, not native Expo OTA.
  return () => coordinator.stop();
}
