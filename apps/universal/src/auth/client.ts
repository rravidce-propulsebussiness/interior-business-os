import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'expo-crypto';
import { AndroidNotificationRegistration } from './android-notification-registration';
import { CallingReadTransport } from './calling-read-transport';
import { admissionLifecycle } from './admission-lifecycle';
import { AuthController } from './auth-controller';
import { readAuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { googleCredentials } from './google-credentials';
import { ProjectGateTransport } from './project-gate-transport';
import { LeadSnapshotTransport } from './lead-snapshot-transport';
import { ScopedApiTransport } from './scoped-api';
import { sessionStorage } from './session-storage';

const configuration = readAuthConfiguration();

export const authController = new AuthController({
  configuration,
  storage: sessionStorage,
  google: googleCredentials,
  sdk: () => {
    if (!configuration.enabled) throw new AuthClientError('UNAVAILABLE');
    const client = createClient(
      configuration.config.supabaseUrl,
      configuration.config.publishableKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      },
    );
    return {
      signInWithPassword: (credentials) =>
        client.auth.signInWithPassword(credentials),
      signInWithIdToken: (credentials) =>
        client.auth.signInWithIdToken(credentials),
      refreshSession: (credentials) => client.auth.refreshSession(credentials),
      signOut: (options) => client.auth.signOut(options),
    };
  },
});

export const universalApi = new ScopedApiTransport(
  configuration,
  authController,
);

/** Build only for an explicitly admitted workspace owner. The returned
 * transport cannot survive an account/company epoch change and is not wired
 * into the synthetic workspace, sign-in UI, or an automatic replay loop. */
export function createProjectGateTransport() {
  return new ProjectGateTransport(configuration, authController);
}

/** Explicit fresh admission for the same shared workspace; never persisted as a grant. */
export function createLeadSnapshotTransport() {
  return new LeadSnapshotTransport(configuration, authController, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Explicit registration only. Creating this adapter never asks for permission or registers a token. */
export function createAndroidNotificationRegistration() {
  return new AndroidNotificationRegistration(configuration, authController);
}

/** Fixed metadata reads for an explicitly reviewed staging line. No polling or call controls. */
export function createCallingReadTransport(connectionId: string) {
  return new CallingReadTransport(
    configuration,
    authController,
    connectionId,
    admissionLifecycle,
  );
}
