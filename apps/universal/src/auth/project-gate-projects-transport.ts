import {
  decodeUniversalProjectGateProjects,
  type UniversalProjectGateProjects,
} from '@business-os/core/universal-project-gate-admission';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionScope } from './session-epoch';

/** A transient name/code picker. Its rows are never installed as records or
 * interpreted as draft/submit access. Selection needs a new exact admission. */
export class ProjectGateProjectsTransport {
  private readonly scope: SessionScope;
  private readonly origin: string | null;
  private sequence = 0;
  private readonly usedIds = new Set<string>();
  private abort: (() => void) | null = null;
  private closed = false;
  private watching = false;
  private stopScope = () => {};
  private stopLifecycle = () => {};
  private readonly listeners = new Set<() => void>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly dependencies: Readonly<{
      requestId(): string;
      lifecycle: AdmissionLifecycle;
      request?: UniversalFetch;
    }>,
  ) {
    this.scope = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }
  assertCurrent = () => {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      this.closed ||
      !this.tokens.scope.isCurrent(this.scope) ||
      !this.dependencies.lifecycle.isForeground() ||
      !universalLeadIdentitySchema.safeParse(this.scope.userId).success ||
      !universalLeadIdentitySchema.safeParse(this.scope.organizationId).success
    )
      throw new AuthClientError('SESSION_CHANGED');
  };
  close = () => {
    if (this.closed) return;
    this.closed = true;
    this.abort?.();
    this.abort = null;
    this.stopScope();
    this.stopLifecycle();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* Retired picker cannot revive. */
      }
    }
    this.listeners.clear();
  };
  subscribeRetirement = (listener: () => void) => {
    if (this.closed) {
      listener();
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private watch() {
    if (this.watching) return;
    this.watching = true;
    const scopeStop = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(this.scope)) this.close();
    });
    if (this.closed) scopeStop();
    else this.stopScope = scopeStop;
    this.assertCurrent();
    const lifecycleStop = this.dependencies.lifecycle.subscribe(() =>
      this.close(),
    );
    if (this.closed) lifecycleStop();
    else this.stopLifecycle = lifecycleStop;
    this.assertCurrent();
  }
  async load(): Promise<UniversalProjectGateProjects> {
    this.assertCurrent();
    this.watch();
    this.abort?.();
    const sequence = ++this.sequence;
    const id = this.dependencies.requestId();
    if (
      !universalLeadIdentitySchema.safeParse(id).success ||
      this.usedIds.has(id) ||
      this.usedIds.size >= 1000
    )
      throw new AuthClientError('VALIDATION_FAILED');
    this.usedIds.add(id);
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.abort = abort;
    const timer = setTimeout(abort, 20_000);
    const guard = () => {
      this.assertCurrent();
      if (sequence !== this.sequence || controller.signal.aborted)
        throw new AuthClientError('SESSION_CHANGED');
    };
    try {
      guard();
      const token = await untilAborted(
        this.tokens.getAccessToken(this.scope),
        controller.signal,
      );
      guard();
      if (
        typeof token !== 'string' ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        throw new AuthClientError('AUTHENTICATION_FAILED');
      const url = new URL('/api/universal/project-gate/projects', this.origin!);
      url.searchParams.set('organizationId', this.scope.organizationId!);
      url.searchParams.set('requestId', id);
      const request =
        this.dependencies.request ?? ((target, init) => fetch(target, init));
      const response = await untilAborted(
        request(url.toString(), {
          method: 'GET',
          headers: {
            Authorization: 'Bearer ' + token,
            Accept: 'application/json',
          },
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        }),
        controller.signal,
      );
      guard();
      if (
        response.redirected ||
        (response.url && response.url !== url.toString())
      )
        throw new AuthClientError('INVALID_RESPONSE');
      if (response.status !== 200)
        throw new AuthClientError(
          response.status === 401
            ? 'AUTHENTICATION_FAILED'
            : response.status === 403
              ? 'FORBIDDEN'
              : 'NETWORK_UNAVAILABLE',
        );
      const raw = await untilAborted(
        boundedJsonResponse(response, {
          maxBytes: 262144,
          signal: controller.signal,
        }),
        controller.signal,
      );
      guard();
      const value = decodeUniversalProjectGateProjects(raw, {
        version: 1,
        requestId: id,
        scope: {
          userId: this.scope.userId!,
          organizationId: this.scope.organizationId!,
        },
      });
      guard();
      Object.freeze(value.scope);
      for (const row of value.projects) Object.freeze(row);
      Object.freeze(value.projects);
      return Object.freeze(value);
    } finally {
      clearTimeout(timer);
      if (this.abort === abort) this.abort = null;
      // Cleanup callbacks are also an authority boundary before public return.
      guard();
    }
  }
}
