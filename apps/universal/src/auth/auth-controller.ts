import type { AuthConfiguration, UniversalAuthConfig } from './config';
import { AuthClientError, safeAuthError, type AuthErrorCode } from './errors';
import {
  SessionEpoch,
  validIdentity,
  type SessionScope,
} from './session-epoch';
import type { AsyncKeyValueStore } from './secure-session-storage';

export type AuthUser = Readonly<{ id: string; email?: string }>;
type SavedSession = Readonly<{
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: AuthUser;
}>;
export type AuthSnapshot = Readonly<{
  status:
    'disabled' | 'signed-out' | 'restoring' | 'signing-in' | 'authenticated';
  user: AuthUser | null;
  organizationId: string | null;
  error: AuthErrorCode | null;
}>;
export type AuthResult = {
  data: { session: unknown | null };
  error: { code?: string; status?: number } | null;
};
export interface AuthSdkPort {
  signInWithPassword(credentials: {
    email: string;
    password: string;
  }): Promise<AuthResult>;
  signInWithIdToken(credentials: {
    provider: 'google';
    token: string;
    nonce: string;
  }): Promise<AuthResult>;
  refreshSession(credentials: { refresh_token: string }): Promise<AuthResult>;
  signOut(options: { scope: 'local' }): Promise<unknown>;
}
export interface GoogleCredentialPort {
  signIn(
    config: UniversalAuthConfig,
  ): Promise<{ idToken: string; nonce: string }>;
  clear?(): Promise<void>;
}
type Dependencies = Readonly<{
  configuration: AuthConfiguration;
  storage: AsyncKeyValueStore;
  sdk: () => AuthSdkPort;
  google: GoogleCredentialPort;
  now?: () => number;
}>;

const STORAGE_KEY = 'businessos.auth.v1';
const jwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function savedSession(value: unknown): SavedSession {
  if (!value || typeof value !== 'object')
    throw new AuthClientError('INVALID_RESPONSE');
  const session = value as Record<string, unknown>;
  const user = session.user as Record<string, unknown> | undefined;
  if (
    typeof session.access_token !== 'string' ||
    session.access_token.length > 8192 ||
    !jwt.test(session.access_token) ||
    typeof session.refresh_token !== 'string' ||
    session.refresh_token.length < 1 ||
    session.refresh_token.length > 8192 ||
    /\s/.test(session.refresh_token) ||
    !Number.isSafeInteger(session.expires_at) ||
    Number(session.expires_at) < 1 ||
    !user ||
    !validIdentity(user.id) ||
    (user.email !== undefined &&
      (typeof user.email !== 'string' || user.email.length > 320))
  )
    throw new AuthClientError('INVALID_RESPONSE');
  // Deliberately discard provider tokens, user metadata and every other field.
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: Number(session.expires_at),
    user: {
      id: user.id,
      ...(typeof user.email === 'string' ? { email: user.email } : {}),
    },
  };
}

function providerError(error: AuthResult['error']): AuthClientError {
  return new AuthClientError(
    error?.status === 0 || (error?.status ?? 0) >= 500
      ? 'NETWORK_UNAVAILABLE'
      : 'AUTHENTICATION_FAILED',
  );
}

/**
 * Supabase SDK storage and automatic refresh are disabled in the adapter. This
 * controller serializes token persistence and invalidates stale completions.
 * A restored identity is useful for offline data; it is never a permission lease.
 */
export class AuthController {
  readonly scope = new SessionEpoch();
  readonly configuration: AuthConfiguration;
  private snapshot: AuthSnapshot;
  private session: SavedSession | null = null;
  private readonly listeners = new Set<() => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private operation = 0;
  private restored = false;
  private sdkInstance: AuthSdkPort | null = null;
  private readonly now: () => number;

  constructor(private readonly dependencies: Dependencies) {
    this.configuration = dependencies.configuration;
    this.now = dependencies.now ?? Date.now;
    this.snapshot = {
      status: dependencies.configuration.enabled ? 'signed-out' : 'disabled',
      user: null,
      organizationId: null,
      error: null,
    };
  }

  getSnapshot = (): AuthSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async restore(): Promise<void> {
    if (this.restored || !this.configuration.enabled) return;
    this.restored = true;
    const operation = ++this.operation;
    this.update('restoring', null);
    await this.serial(async () => {
      try {
        this.requireOperation(operation);
        const raw = await this.dependencies.storage.getItem(STORAGE_KEY);
        this.requireOperation(operation);
        if (raw === null) {
          this.update('signed-out', null);
          return;
        }
        if (raw.length > 64 * 1024)
          throw new AuthClientError('INVALID_RESPONSE');
        const saved = JSON.parse(raw) as Record<string, unknown>;
        const config = this.requireConfig();
        if (
          saved.version !== 1 ||
          saved.projectRef !== config.projectRef ||
          saved.apiOrigin !== config.apiOrigin
        )
          throw new AuthClientError('INVALID_RESPONSE');
        this.session = savedSession(saved.session);
        this.scope.set(this.session.user.id);
        this.update('authenticated', null);
      } catch (error) {
        if (operation !== this.operation) return;
        this.session = null;
        this.scope.clear();
        let code = safeAuthError(error, 'SESSION_STORAGE').code;
        try {
          await this.dependencies.storage.removeItem(STORAGE_KEY);
        } catch {
          code = 'SESSION_STORAGE';
        }
        if (operation === this.operation) this.update('signed-out', code);
      }
    });
  }

  signInPassword(email: string, password: string): Promise<void> {
    const normalized = email.trim();
    if (
      normalized.length < 3 ||
      normalized.length > 320 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ||
      password.length < 1 ||
      password.length > 4096
    )
      return Promise.reject(new AuthClientError('VALIDATION_FAILED'));
    return this.signIn(() =>
      this.sdk().signInWithPassword({ email: normalized, password }),
    );
  }

  signInGoogle(): Promise<void> {
    return this.signIn(async (checkCurrent) => {
      const credentials = await this.dependencies.google.signIn(
        this.requireConfig(),
      );
      checkCurrent();
      if (
        !jwt.test(credentials.idToken) ||
        credentials.idToken.length > 16384 ||
        !/^[a-f0-9]{64}$/.test(credentials.nonce)
      )
        throw new AuthClientError('INVALID_RESPONSE');
      return this.sdk().signInWithIdToken({
        provider: 'google',
        token: credentials.idToken,
        nonce: credentials.nonce,
      });
    });
  }

  selectOrganization(organizationId: string): void {
    if (!this.session || this.snapshot.status !== 'authenticated')
      throw new AuthClientError('AUTHENTICATION_FAILED');
    if (!validIdentity(organizationId))
      throw new AuthClientError('VALIDATION_FAILED');
    // This is a requested scope, not a grant. The server must resolve membership.
    this.scope.set(this.session.user.id, organizationId);
    this.update('authenticated', null);
  }

  async getAccessToken(scope: SessionScope): Promise<string> {
    this.requireScope(scope);
    if (this.session!.expires_at * 1000 > this.now() + 60_000)
      return this.session!.access_token;
    return this.serial(async () => {
      this.requireScope(scope);
      if (this.session!.expires_at * 1000 > this.now() + 60_000)
        return this.session!.access_token;
      const operation = this.operation;
      let result: AuthResult;
      try {
        result = await this.sdk().refreshSession({
          refresh_token: this.session!.refresh_token,
        });
      } catch {
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      }
      this.requireAccount(operation, scope.userId!);
      if (result.error) throw providerError(result.error);
      const renewed = savedSession(result.data.session);
      if (renewed.user.id !== scope.userId)
        throw new AuthClientError('INVALID_RESPONSE');
      try {
        await this.persist(renewed);
      } catch {
        throw new AuthClientError('SESSION_STORAGE');
      }
      this.requireAccount(operation, scope.userId!);
      this.session = renewed;
      this.update('authenticated', null);
      // A company switch invalidates the API response while retaining this
      // account's rotated refresh token. A logout/account change discards it.
      this.requireScope(scope);
      return renewed.access_token;
    });
  }

  async signOut(): Promise<void> {
    const operation = ++this.operation;
    this.session = null;
    this.scope.clear();
    this.update(this.configuration.enabled ? 'signed-out' : 'disabled', null);
    await this.serial(async () => {
      try {
        await this.dependencies.storage.removeItem(STORAGE_KEY);
      } catch {
        if (operation === this.operation)
          this.update('signed-out', 'SESSION_STORAGE');
        throw new AuthClientError('SESSION_STORAGE');
      } finally {
        // These calls clear provider selection / in-memory state, never revoke
        // another device's session and never authorize replay of pending work.
        if (this.sdkInstance)
          await this.sdkInstance.signOut({ scope: 'local' }).catch(() => {});
        await this.dependencies.google.clear?.().catch(() => {});
      }
    });
  }

  private signIn(
    invoke: (checkCurrent: () => void) => Promise<AuthResult>,
  ): Promise<void> {
    this.requireConfig();
    const operation = ++this.operation;
    this.restored = true;
    this.session = null;
    this.scope.clear();
    this.update('signing-in', null);
    return this.serial(async () => {
      try {
        this.requireOperation(operation);
        try {
          await this.dependencies.storage.removeItem(STORAGE_KEY);
        } catch {
          throw new AuthClientError('SESSION_STORAGE');
        }
        this.requireOperation(operation);
        let result: AuthResult;
        try {
          result = await invoke(() => this.requireOperation(operation));
        } catch (error) {
          throw safeAuthError(error, 'NETWORK_UNAVAILABLE');
        }
        this.requireOperation(operation);
        if (result.error) throw providerError(result.error);
        const session = savedSession(result.data.session);
        try {
          await this.persist(session);
        } catch {
          throw new AuthClientError('SESSION_STORAGE');
        }
        this.requireOperation(operation);
        this.session = session;
        this.scope.set(session.user.id);
        this.update('authenticated', null);
      } catch (error) {
        const failure = safeAuthError(error);
        if (operation === this.operation) {
          this.session = null;
          this.scope.clear();
          let code = failure.code;
          try {
            await this.dependencies.storage.removeItem(STORAGE_KEY);
          } catch {
            code = 'SESSION_STORAGE';
          }
          if (operation === this.operation) this.update('signed-out', code);
        }
        throw failure;
      }
    });
  }

  private requireConfig(): UniversalAuthConfig {
    if (!this.configuration.enabled) throw new AuthClientError('UNAVAILABLE');
    return this.configuration.config;
  }
  private sdk(): AuthSdkPort {
    this.requireConfig();
    return (this.sdkInstance ??= this.dependencies.sdk());
  }
  private requireOperation(operation: number) {
    if (operation !== this.operation)
      throw new AuthClientError('SESSION_CHANGED');
  }
  private requireAccount(operation: number, userId: string) {
    this.requireOperation(operation);
    if (this.session?.user.id !== userId)
      throw new AuthClientError('SESSION_CHANGED');
  }
  private requireScope(scope: SessionScope) {
    this.requireConfig();
    if (!this.scope.isCurrent(scope))
      throw new AuthClientError('SESSION_CHANGED');
    if (
      !this.session ||
      this.snapshot.status !== 'authenticated' ||
      !scope.userId ||
      scope.userId !== this.session.user.id
    )
      throw new AuthClientError('AUTHENTICATION_FAILED');
  }
  private persist(session: SavedSession) {
    const config = this.requireConfig();
    return this.dependencies.storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        projectRef: config.projectRef,
        apiOrigin: config.apiOrigin,
        session,
      }),
    );
  }
  private update(status: AuthSnapshot['status'], error: AuthErrorCode | null) {
    this.snapshot = {
      status,
      user: this.session?.user ?? null,
      organizationId: this.scope.capture().organizationId,
      error,
    };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* isolate observers */
      }
    }
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.catch(() => {});
    return result;
  }
}
