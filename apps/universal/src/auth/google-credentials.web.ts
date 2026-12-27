import type { GoogleCredentialPort } from './auth-controller';
import type { UniversalAuthConfig } from './config';
import { AuthClientError } from './errors';

// Browser Google Identity Services needs an approved origin and separate popup
// integration. Never substitute browser OAuth for a missing native picker.
export function googleAvailable(config: UniversalAuthConfig): boolean {
  void config;
  return false;
}
export const googleCredentials: GoogleCredentialPort = {
  async signIn() {
    throw new AuthClientError('UNAVAILABLE');
  },
};
