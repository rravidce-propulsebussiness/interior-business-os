import { createClient } from '@supabase/supabase-js';
import { AuthController } from './auth-controller';
import { readAuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { googleCredentials } from './google-credentials';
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
