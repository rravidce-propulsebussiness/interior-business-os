import { requireOptionalNativeModule } from 'expo';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import type { GoogleCredentialPort } from './auth-controller';
import type { UniversalAuthConfig } from './config';
import { AuthClientError } from './errors';

type NativeGoogleCredentials = {
  signIn(
    webClientId: string,
    iosClientId: string | null,
    nonceDigest: string,
  ): Promise<{ idToken: string }>;
  clear(): Promise<void>;
};

function getNativeModule() {
  return requireOptionalNativeModule<NativeGoogleCredentials>(
    'BusinessGoogleCredentials',
  );
}

export function googleAvailable(config: UniversalAuthConfig): boolean {
  return Boolean(
    config.googleWebClientId &&
    (Platform.OS === 'android' ||
      (Platform.OS === 'ios' && config.googleIosClientId)) &&
    getNativeModule(),
  );
}

export const googleCredentials: GoogleCredentialPort = {
  async signIn(config) {
    const nativeModule = getNativeModule();
    if (!nativeModule || !googleAvailable(config))
      throw new AuthClientError('UNAVAILABLE');
    const random = await Crypto.getRandomBytesAsync(32);
    const nonce = Array.from(random, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      nonce,
    );
    try {
      // The digest is sent to the native provider; only Supabase receives the
      // raw nonce to verify its ID-token claim. Neither value is persisted.
      const result = await nativeModule.signIn(
        config.googleWebClientId!,
        config.googleIosClientId,
        digest,
      );
      return { idToken: result.idToken, nonce };
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? error.code
          : null;
      if (code === 'ERR_GOOGLE_CANCELLED')
        throw new AuthClientError('CANCELLED');
      if (
        code === 'ERR_GOOGLE_UNAVAILABLE' ||
        code === 'ERR_GOOGLE_CONFIGURATION'
      )
        throw new AuthClientError('UNAVAILABLE');
      throw new AuthClientError('AUTHENTICATION_FAILED');
    }
  },
  async clear() {
    await getNativeModule()?.clear();
  },
};
