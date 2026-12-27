import type { ExpoConfig } from 'expo/config';
export default function withSafeNativeUpdates(
  config: ExpoConfig,
  options: { projectRoot: string; now?: number },
): ExpoConfig;
