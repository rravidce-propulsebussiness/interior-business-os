import {
  decodeUniversalProjectGateAdmission,
  UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES,
  UNIVERSAL_PROJECT_GATE_PROJECTION,
  type UniversalProjectGateAdmission,
  type UniversalProjectGatePurpose,
  type UniversalProjectGateReadAuthority,
} from '@business-os/core/universal-project-gate-admission';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import { sameScope } from '../data/outbox';
import type {
  ScopedWorkspaceStore,
  WorkspaceAuthority,
  WorkspaceOptions,
} from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';
import {
  getWorkspaceAuthorityOwner,
  type WorkspaceAuthorityOwner,
  type WorkspaceReadAdmission,
} from './workspace-read-owner';

export type ProjectGateReadAdmission = WorkspaceReadAdmission &
  Readonly<{
    kind: 'project-gate';
    projectId: string;
    /** Presentation only. Creating or sending requires a fresh command child. */
    canSubmit: boolean;
    assertInstalled(store: ScopedWorkspaceStore): void;
  }>;
export type ScopedProjectGateAdmission = Readonly<{
  proof(): UniversalProjectGateAdmission;
  assertCurrent(): void;
  assertParent(parent: ProjectGateReadAdmission): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;
type Dependencies = Readonly<{
  requestId(): string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;
type ChildSlot = {
  sequence: number;
  current: ScopedProjectGateAdmission | null;
};
type ParentState = {
  epoch: SessionEpoch;
  scope: SessionScope;
  lifecycle: AdmissionLifecycle;
  owner: WorkspaceAuthorityOwner;
  read: UniversalProjectGateReadAuthority;
  usedIds: Set<string>;
  children: Map<UniversalProjectGatePurpose, ChildSlot>;
};
// Runtime identity only. No cached JSON or saved fingerprint can enter this map.
const parents = new WeakMap<ProjectGateReadAdmission, ParentState>();

/** Read-only access to an authentic live parent. A copied object, saved proof,
 * foreign epoch or different lifecycle can never enter the private parent map.
 * This exposes no gate child or gate-submit authority. */
export function currentProjectReadAuthority(
  parent: ProjectGateReadAdmission,
  tokens: ScopedTokenSource,
  lifecycle: AdmissionLifecycle,
): UniversalProjectGateReadAuthority {
  const state = parents.get(parent);
  if (
    !state ||
    state.epoch !== tokens.scope ||
    state.lifecycle !== lifecycle ||
    !tokens.scope.isCurrent(state.scope) ||
    !lifecycle.isForeground()
  )
    throw new AuthClientError('SESSION_CHANGED');
  state.owner.assertAdmission(parent);
  parent.assertCurrent();
  return state.read;
}
type RequestOwner = Readonly<{
  started: number;
  id: string;
  ticket: number;
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
type Lifetime = Readonly<{
  now(): number;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;

function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(object)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(object[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
export function projectReadAuthorityIdentity(
  read: UniversalProjectGateReadAuthority,
): string {
  return canonical({
    ...read,
    observedAt: null,
    expiresAt: null,
    context: {
      ...read.context,
      roles: read.context.roles.map(canonical).sort(),
      grants: read.context.grants.map(canonical).sort(),
      entitlements: [...read.context.entitlements].sort(),
      industryKeys: [...read.context.industryKeys].sort(),
    },
  });
}
export function projectAdmissionLifetime(
  observedAt: string,
  expiresAt: string,
  started: number,
  monotonic: () => number,
  requireOwner: () => void,
  subscriptions: readonly ((retire: () => void) => () => void)[],
): Lifetime {
  const observed = Date.parse(observedAt);
  const expires = Date.parse(expiresAt);
  let last = started;
  let retired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stops: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const close = () => {
    if (retired) return;
    retired = true;
    clearTimeout(timer);
    for (const stop of stops.splice(0)) {
      try {
        stop();
      } catch {
        /* Cleanup cannot restore authority. */
      }
    }
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* Isolate retirement observers. */
      }
    }
    listeners.clear();
  };
  const now = () => {
    let current: number;
    try {
      current = monotonic();
    } catch {
      close();
      return Number.NaN;
    }
    if (!Number.isFinite(current) || current < last) {
      close();
      return Number.NaN;
    }
    last = current;
    const time = Math.ceil(observed + current - started);
    if (!Number.isSafeInteger(time) || time < observed) {
      close();
      return Number.NaN;
    }
    return time;
  };
  const assertCurrent = () => {
    try {
      requireOwner();
      const time = now();
      if (retired || !Number.isFinite(time) || time >= expires)
        throw new AuthClientError('SESSION_CHANGED');
    } catch {
      close();
      throw new AuthClientError('SESSION_CHANGED');
    }
  };
  try {
    assertCurrent();
    for (const subscribe of subscriptions) {
      const stop = subscribe(close);
      if (typeof stop !== 'function')
        throw new AuthClientError('SESSION_CHANGED');
      // A synchronous retirement during subscribe must not leak its observer.
      if (retired) {
        stop();
        throw new AuthClientError('SESSION_CHANGED');
      }
      stops.push(stop);
    }
    timer = setTimeout(close, Math.max(0, expires - now()));
    assertCurrent();
    return Object.freeze({
      now,
      assertCurrent,
      subscribeRetirement(listener: () => void) {
        if (retired) {
          listener();
          return () => {};
        }
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      close,
    });
  } catch (error) {
    close();
    throw error;
  }
}

/** Fixed exact-project staging admission. It shares the lead transports'
 * epoch owner and the existing workspace store, and schedules no delta loop.
 * Parent installation grants only the declared one-project header projection. */
export class ProjectGateAdmissionTransport {
  private readonly scope: SessionScope;
  private readonly origin: string | null;
  private readonly owner: WorkspaceAuthorityOwner;
  private readonly clock: () => number;
  private readonly request: UniversalFetch;
  private readonly usedIds = new Set<string>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly dependencies: Dependencies,
  ) {
    this.scope = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.clock = dependencies.monotonic ?? (() => performance.now());
    this.request = dependencies.request ?? ((url, init) => fetch(url, init));
    this.owner = getWorkspaceAuthorityOwner(
      tokens,
      this.scope,
      dependencies.lifecycle,
    );
  }
  private requireOwner() {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    this.owner.assertOwner();
    if (
      !this.tokens.scope.isCurrent(this.scope) ||
      !this.dependencies.lifecycle.isForeground() ||
      !universalLeadIdentitySchema.safeParse(this.scope.userId).success ||
      !universalLeadIdentitySchema.safeParse(this.scope.organizationId).success
    )
      throw new AuthClientError('SESSION_CHANGED');
  }
  private parentState(parent: ProjectGateReadAdmission): ParentState {
    this.requireOwner();
    const state = parents.get(parent);
    if (
      !state ||
      state.epoch !== this.tokens.scope ||
      state.lifecycle !== this.dependencies.lifecycle ||
      state.owner !== this.owner ||
      state.scope.epoch !== this.scope.epoch
    )
      throw new AuthClientError('SESSION_CHANGED');
    this.owner.assertAdmission(parent);
    return state;
  }
  private begin(
    parent?: ProjectGateReadAdmission,
    purpose?: UniversalProjectGatePurpose,
  ): RequestOwner {
    this.requireOwner();
    const state = parent ? this.parentState(parent) : null;
    let slot: ChildSlot | undefined;
    if (state) {
      if (!purpose) throw new AuthClientError('VALIDATION_FAILED');
      slot = state.children.get(purpose);
      if (!slot) {
        slot = { sequence: 0, current: null };
        state.children.set(purpose, slot);
      }
    }
    const ticket = slot ? ++slot.sequence : this.owner.begin();
    const started = this.clock();
    const id = this.dependencies.requestId();
    const used = state?.usedIds ?? this.usedIds;
    if (
      !Number.isFinite(started) ||
      started < 0 ||
      !universalLeadIdentitySchema.safeParse(id).success ||
      used.has(id) ||
      used.size >= 1000
    )
      throw new AuthClientError('VALIDATION_FAILED');
    used.add(id);
    const controller = new AbortController();
    const stops: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timer);
      for (const stop of stops.splice(0)) {
        try {
          stop();
        } catch {
          /* Cleanup cannot revive a request. */
        }
      }
    };
    const assertCurrent = () => {
      this.requireOwner();
      if (parent) this.parentState(parent);
      if (slot ? ticket !== slot.sequence : false)
        throw new AuthClientError('SESSION_CHANGED');
      if (!slot) this.owner.assertLatest(ticket);
      if (closed || controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    try {
      stops.push(
        this.tokens.scope.subscribe(() => {
          if (!this.tokens.scope.isCurrent(this.scope)) controller.abort();
        }),
      );
      stops.push(
        this.dependencies.lifecycle.subscribe(() => controller.abort()),
      );
      if (parent)
        stops.push(parent.subscribeRetirement(() => controller.abort()));
      timer = setTimeout(() => controller.abort(), 20_000);
      assertCurrent();
      return {
        started,
        id,
        ticket,
        signal: controller.signal,
        assertCurrent,
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  }
  private async exchange(
    projectId: string,
    purpose: UniversalProjectGatePurpose,
    request: RequestOwner,
    parent?: ProjectGateReadAdmission,
  ): Promise<UniversalProjectGateAdmission> {
    request.assertCurrent();
    const url = new URL('/api/universal/project-gate/admission', this.origin!);
    url.searchParams.set('organizationId', this.scope.organizationId!);
    url.searchParams.set('projectId', projectId);
    url.searchParams.set('purpose', purpose);
    url.searchParams.set('requestId', request.id);
    const token = await untilAborted(
      this.tokens.getAccessToken(this.scope),
      request.signal,
    );
    request.assertCurrent();
    if (
      typeof token !== 'string' ||
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      throw new AuthClientError('AUTHENTICATION_FAILED');
    const response = await untilAborted(
      this.request(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
        },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: request.signal,
      }),
      request.signal,
    );
    request.assertCurrent();
    if (
      response.redirected ||
      (response.url && response.url !== url.toString())
    )
      throw new AuthClientError('INVALID_RESPONSE');
    if (response.status !== 200) {
      if ([401, 403, 409].includes(response.status)) {
        if (parent) parent.close();
        else this.owner.invalidate();
      }
      if (response.status === 401)
        throw new AuthClientError('AUTHENTICATION_FAILED');
      if ([403, 409].includes(response.status))
        throw new AuthClientError('FORBIDDEN');
      if (response.status === 413) throw new AuthClientError('UNAVAILABLE');
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    }
    const raw = await boundedJsonResponse(response, {
      maxBytes: UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES,
      signal: request.signal,
    });
    request.assertCurrent();
    let value: UniversalProjectGateAdmission;
    try {
      value = decodeUniversalProjectGateAdmission(raw, {
        version: 1,
        requestId: request.id,
        projectId,
        purpose,
        scope: {
          userId: this.scope.userId!,
          organizationId: this.scope.organizationId!,
        },
      });
    } catch {
      throw new AuthClientError('INVALID_RESPONSE');
    }
    request.assertCurrent();
    return immutable(value);
  }
  async load(projectId: string): Promise<ProjectGateReadAdmission> {
    let request: RequestOwner | undefined;
    let admission: ProjectGateReadAdmission | undefined;
    try {
      if (!universalLeadIdentitySchema.safeParse(projectId).success)
        throw new AuthClientError('VALIDATION_FAILED');
      request = this.begin();
      // Viewing a header never implicitly asks for draft or dispatch authority.
      const response = await this.exchange(
        projectId,
        'receipt-recovery',
        request,
      );
      request.assertCurrent();
      const read = response.authority.readAuthority;
      const target = Object.freeze({
        projectId,
        ...(read.target.branchId === null
          ? {}
          : { branchId: read.target.branchId }),
      });
      const live = projectAdmissionLifetime(
        read.observedAt,
        read.expiresAt,
        request.started,
        this.clock,
        () => this.requireOwner(),
        [
          (retire) =>
            this.tokens.scope.subscribe(() => {
              if (!this.tokens.scope.isCurrent(this.scope)) retire();
            }),
          (retire) => this.dependencies.lifecycle.subscribe(retire),
        ],
      );
      const authority: WorkspaceAuthority = immutable({
        scope: { ...response.scope },
        fingerprint: read.fingerprint,
        issuedAt: Date.parse(read.observedAt),
        expiresAt: Date.parse(read.expiresAt),
        capabilities: [
          {
            module: 'projects',
            domain: 'project',
            projection: UNIVERSAL_PROJECT_GATE_PROJECTION,
            scope: { kind: 'project', projectId },
            actions: ['record:read', 'projection:replace'],
          },
        ],
      });
      const options: WorkspaceOptions = Object.freeze({
        scope: authority.scope,
        now: live.now,
        access: Object.freeze({
          kind: 'verified' as const,
          fingerprint: read.fingerprint,
          getAuthority: () => {
            try {
              live.assertCurrent();
              return authority;
            } catch {
              return null;
            }
          },
        }),
      });
      const row = Object.freeze({
        id: projectId,
        body: JSON.stringify(response.snapshot.records[0]),
        target,
      });
      const next = Object.freeze({ ...response.snapshot.cursor });
      const installed = new WeakSet<ScopedWorkspaceStore>();
      const state: ParentState = {
        epoch: this.tokens.scope,
        scope: this.scope,
        lifecycle: this.dependencies.lifecycle,
        owner: this.owner,
        read,
        usedIds: new Set([request.id]),
        children: new Map(),
      };
      const result: ProjectGateReadAdmission = Object.freeze({
        kind: 'project-gate',
        projectId,
        canSubmit: response.authority.access.submit,
        options,
        recordCount: 1,
        observedAt: read.observedAt,
        expiresAt: read.expiresAt,
        assertCurrent: live.assertCurrent,
        subscribeRetirement: live.subscribeRetirement,
        close: live.close,
        assertInstalled: (store) => {
          this.owner.assertAdmission(result);
          if (
            !installed.has(store) ||
            !store.isActive() ||
            store.mode !== 'verified' ||
            !sameScope(store.scope, response.scope) ||
            !store.can('record:read', 'projects', {
              ...target,
              id: projectId,
            }) ||
            !store.can('projection:replace', 'projects', {
              ...target,
              id: projectId,
              projection: UNIVERSAL_PROJECT_GATE_PROJECTION,
            })
          )
            throw new AuthClientError('FORBIDDEN');
          this.owner.assertAdmission(result);
        },
        install: async (store) => {
          this.owner.assertAdmission(result);
          if (
            store.mode !== 'verified' ||
            !sameScope(store.scope, response.scope)
          )
            throw new AuthClientError('SESSION_CHANGED');
          const expected = await store.cursor('project');
          this.owner.assertAdmission(result);
          await store.replaceSnapshot(
            {
              scope: response.scope,
              domain: 'project',
              authorityFingerprint: read.fingerprint,
              projection: UNIVERSAL_PROJECT_GATE_PROJECTION,
              expected,
              next,
              records: [row],
            },
            () => this.owner.assertAdmission(result),
          );
          this.owner.assertAdmission(result);
          installed.add(store);
        },
      });
      parents.set(result, state);
      live.subscribeRetirement(() => {
        for (const slot of state.children.values()) {
          const old = slot.current;
          slot.current = null;
          old?.close();
        }
      });
      admission = result;
      this.owner.accept(request.ticket, result);
      request.assertCurrent();
      result.assertCurrent();
      return result;
    } catch (error) {
      admission?.close();
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      request?.close();
    }
  }
  async admit(
    parent: ProjectGateReadAdmission,
    purpose: UniversalProjectGatePurpose,
  ): Promise<ScopedProjectGateAdmission> {
    let request: RequestOwner | undefined;
    let child: ScopedProjectGateAdmission | undefined;
    try {
      if (!['command', 'receipt-recovery'].includes(purpose))
        throw new AuthClientError('VALIDATION_FAILED');
      const state = this.parentState(parent);
      request = this.begin(parent, purpose);
      const proof = await this.exchange(
        parent.projectId,
        purpose,
        request,
        parent,
      );
      request.assertCurrent();
      const read = proof.authority.readAuthority;
      // A fresh observation may not keep a parent whose deadline has shortened,
      // or substitute an observation older than the installed header. A later
      // deadline remains bounded by the original parent's finite lifetime.
      if (
        projectReadAuthorityIdentity(state.read) !==
          projectReadAuthorityIdentity(read) ||
        Date.parse(read.observedAt) < Date.parse(state.read.observedAt) ||
        Date.parse(read.expiresAt) < Date.parse(state.read.expiresAt)
      ) {
        parent.close();
        throw new AuthClientError('SESSION_CHANGED');
      }
      const live = projectAdmissionLifetime(
        proof.authority.observedAt,
        proof.authority.expiresAt,
        request.started,
        this.clock,
        () => {
          this.parentState(parent);
        },
        [
          (retire) => parent.subscribeRetirement(retire),
          (retire) => this.dependencies.lifecycle.subscribe(retire),
          (retire) =>
            this.tokens.scope.subscribe(() => {
              if (!this.tokens.scope.isCurrent(this.scope)) retire();
            }),
        ],
      );
      const result: ScopedProjectGateAdmission = Object.freeze({
        proof: () => {
          live.assertCurrent();
          return proof;
        },
        assertCurrent: live.assertCurrent,
        assertParent: (expected) => {
          if (expected !== parent) throw new AuthClientError('SESSION_CHANGED');
          live.assertCurrent();
        },
        subscribeRetirement: live.subscribeRetirement,
        close: live.close,
      });
      child = result;
      const slot = state.children.get(purpose)!;
      const old = slot.current;
      slot.current = null;
      old?.close();
      request.assertCurrent();
      result.assertCurrent();
      slot.current = result;
      request.assertCurrent();
      result.assertCurrent();
      return result;
    } catch (error) {
      child?.close();
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      request?.close();
    }
  }
}
