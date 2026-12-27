import { readAuthConfiguration } from '../auth/config';
import { nativeIntentPath } from '../auth/native-intent';

export function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): string {
  const configuration = readAuthConfiguration();
  return nativeIntentPath(
    path,
    configuration.enabled ? configuration.config.apiOrigin : undefined,
  );
}
