import { describe, expect, it, vi } from 'vitest';
import {
  AuthController,
  type AuthResult,
  type AuthSdkPort,
  type GoogleCredentialPort,
} from './auth-controller';
import type { AuthConfiguration } from './config';
import type { AsyncKeyValueStore } from './secure-session-storage';

const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const company = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherCompany = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const now = 1_700_000_000_000;
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://testprojectref.supabase.co',
    projectRef: 'testprojectref',
    publishableKey: 'sb_publishable_test',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function result(
  expires = now / 1000 + 3600,
  refresh = 'refresh-token',
): AuthResult {
  return {
    error: null,
    data: {
      session: {
        access_token: 'header.payload.signature',
        refresh_token: refresh,
        expires_at: expires,
        user: {
          id: user,
          email: 'person@example.test',
          user_metadata: { notSaved: true },
        },
        provider_token: 'provider-credential-must-not-be-saved',
      },
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((value) => {
    resolve = value;
  });
  return { promise, resolve };
}
function fixture() {
  const data = new Map<string, string>();
  const storage: AsyncKeyValueStore = {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  const sdk = {
    signInWithPassword: vi.fn<AuthSdkPort['signInWithPassword']>(async () =>
      result(),
    ),
    signInWithIdToken: vi.fn<AuthSdkPort['signInWithIdToken']>(async () =>
      result(),
    ),
    refreshSession: vi.fn<AuthSdkPort['refreshSession']>(async () => result()),
    signOut: vi.fn<AuthSdkPort['signOut']>(async () => ({})),
  };
  const google = {
    signIn: vi.fn<GoogleCredentialPort['signIn']>(async () => ({
      idToken: 'header.payload.signature',
      nonce: 'a'.repeat(64),
    })),
    clear: vi.fn(async () => {}),
  };
  const create = () =>
    new AuthController({
      configuration,
      storage,
      sdk: () => sdk,
      google,
      now: () => now,
    });
  return { data, storage, sdk, google, create, auth: create() };
}

describe('session epoch and token persistence', () => {
  it('restores a minimal saved identity offline without granting a company or making a request', async () => {
    const { auth, create, sdk, data } = fixture();
    await auth.signInPassword('person@example.test', 'password');
    expect([...data.values()].join()).not.toContain('provider-credential');
    expect([...data.values()].join()).not.toContain('user_metadata');
    sdk.signInWithPassword.mockClear();
    const restored = create();
    await restored.restore();
    expect(restored.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: { id: user },
      organizationId: null,
    });
    expect(sdk.signInWithPassword).not.toHaveBeenCalled();
    expect(sdk.refreshSession).not.toHaveBeenCalled();
  });
  it('rejects a password completion after logout and cannot resurrect its saved session', async () => {
    const { auth, sdk, data } = fixture();
    const pending = deferred<AuthResult>();
    sdk.signInWithPassword.mockReturnValueOnce(pending.promise);
    const login = auth.signInPassword('person@example.test', 'password');
    const rejected = expect(login).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await vi.waitFor(() =>
      expect(sdk.signInWithPassword).toHaveBeenCalledOnce(),
    );
    const logout = auth.signOut();
    expect(auth.scope.capture().userId).toBeNull();
    pending.resolve(result());
    await rejected;
    await logout;
    expect(auth.getSnapshot().status).toBe('signed-out');
    expect(data.size).toBe(0);
  });
  it('does not exchange a late native Google credential after logout', async () => {
    const { auth, google, sdk } = fixture();
    const pending = deferred<{ idToken: string; nonce: string }>();
    google.signIn.mockReturnValueOnce(pending.promise);
    const login = auth.signInGoogle();
    const rejected = expect(login).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await vi.waitFor(() => expect(google.signIn).toHaveBeenCalledOnce());
    const logout = auth.signOut();
    pending.resolve({
      idToken: 'header.payload.signature',
      nonce: 'a'.repeat(64),
    });
    await rejected;
    await logout;
    expect(sdk.signInWithIdToken).not.toHaveBeenCalled();
  });
  it('invalidates a previous company scope and serializes refresh to one provider request', async () => {
    const { auth, sdk } = fixture();
    sdk.signInWithPassword.mockResolvedValueOnce(result(now / 1000 + 10));
    await auth.signInPassword('person@example.test', 'password');
    auth.selectOrganization(company);
    const original = auth.scope.capture();
    await Promise.all([
      auth.getAccessToken(original),
      auth.getAccessToken(original),
    ]);
    expect(sdk.refreshSession).toHaveBeenCalledOnce();
    auth.selectOrganization(otherCompany);
    await expect(auth.getAccessToken(original)).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
  });
  it('retains a rotated account token across a company switch while rejecting the obsolete caller', async () => {
    const { auth, sdk, data } = fixture();
    sdk.signInWithPassword.mockResolvedValueOnce(result(now / 1000 + 10));
    await auth.signInPassword('person@example.test', 'password');
    auth.selectOrganization(company);
    const pending = deferred<AuthResult>();
    sdk.refreshSession.mockReturnValueOnce(pending.promise);
    const token = auth.getAccessToken(auth.scope.capture());
    const rejected = expect(token).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await vi.waitFor(() => expect(sdk.refreshSession).toHaveBeenCalledOnce());
    auth.selectOrganization(otherCompany);
    pending.resolve(result(now / 1000 + 3600, 'rotated-refresh-token'));
    await rejected;
    expect([...data.values()].join()).toContain('rotated-refresh-token');
    expect(await auth.getAccessToken(auth.scope.capture())).toBe(
      'header.payload.signature',
    );
    expect(sdk.refreshSession).toHaveBeenCalledOnce();
  });
  it('keeps saved offline identity on a refresh failure without the controller rescheduling it', async () => {
    const { auth, sdk } = fixture();
    sdk.signInWithPassword.mockResolvedValueOnce(result(now / 1000 + 10));
    await auth.signInPassword('person@example.test', 'password');
    sdk.refreshSession.mockRejectedValueOnce(
      new Error('transport details not for UI'),
    );
    await expect(
      auth.getAccessToken(auth.scope.capture()),
    ).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
    expect(auth.getSnapshot().status).toBe('authenticated');
    expect(sdk.refreshSession).toHaveBeenCalledOnce();
  });
  it('does not report authentication if secure persistence fails', async () => {
    const { auth, storage } = fixture();
    storage.setItem = async () => {
      throw new Error('keychain locked');
    };
    await expect(
      auth.signInPassword('person@example.test', 'password'),
    ).rejects.toMatchObject({ code: 'SESSION_STORAGE' });
    expect(auth.getSnapshot()).toMatchObject({
      status: 'signed-out',
      user: null,
      error: 'SESSION_STORAGE',
    });
  });
});
