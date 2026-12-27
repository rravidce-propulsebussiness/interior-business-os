import {
  decodeUniversalProjectSiteReportAdmission,
  universalProjectSiteReportPurposeSchema,
  UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES,
  type UniversalProjectSiteReportAdmission,
  type UniversalProjectSiteReportPurpose,
} from '@business-os/core/universal-project-site-report-admission';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import {
  currentProjectReadAuthority,
  projectAdmissionLifetime,
  projectReadAuthorityIdentity,
  type ProjectGateReadAdmission,
} from './project-gate-admission-transport';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

export type ScopedProjectSiteReportAdmission = Readonly<{
  proof(): UniversalProjectSiteReportAdmission;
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
type ParentChildren = {
  epoch: SessionEpoch;
  lifecycle: AdmissionLifecycle;
  sequence: number;
  observedAt: number;
  generation: string | null;
  usedIds: Set<string>;
  children: Map<
    UniversalProjectSiteReportPurpose,
    ScopedProjectSiteReportAdmission
  >;
};
const parents = new WeakMap<ProjectGateReadAdmission, ParentChildren>();
type RequestOwner = Readonly<{
  id: string;
  started: number;
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

/** Report-only child admission under the existing exact installed project.
 * This never installs a second parent, store, queue, worker or read projection. */
export class ProjectSiteReportAdmissionTransport {
  private readonly scope: SessionScope;
  private readonly origin: string | null;
  private readonly clock: () => number;
  private readonly request: UniversalFetch;
  private readonly state: ParentChildren;

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly parent: ProjectGateReadAdmission,
    private readonly dependencies: Dependencies,
  ) {
    this.scope = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.clock = dependencies.monotonic ?? (() => performance.now());
    this.request = dependencies.request ?? ((url, init) => fetch(url, init));
    currentProjectReadAuthority(parent, tokens, dependencies.lifecycle);
    const previous = parents.get(parent);
    if (
      previous &&
      (previous.epoch !== tokens.scope ||
        previous.lifecycle !== dependencies.lifecycle)
    )
      throw new AuthClientError('SESSION_CHANGED');
    this.state = previous ?? {
      epoch: tokens.scope,
      lifecycle: dependencies.lifecycle,
      sequence: 0,
      observedAt: -1,
      generation: null,
      usedIds: new Set(),
      children: new Map(),
    };
    parents.set(parent, this.state);
  }
  private requireOwner() {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (!this.tokens.scope.isCurrent(this.scope))
      throw new AuthClientError('SESSION_CHANGED');
    return currentProjectReadAuthority(
      this.parent,
      this.tokens,
      this.dependencies.lifecycle,
    );
  }
  private retireChildren() {
    const children = [...this.state.children.values()];
    this.state.children.clear();
    for (const child of children) child.close();
  }
  private begin(): RequestOwner {
    this.requireOwner();
    const ticket = ++this.state.sequence;
    const id = this.dependencies.requestId();
    const started = this.clock();
    if (
      !universalLeadIdentitySchema.safeParse(id).success ||
      !Number.isFinite(started) ||
      started < 0 ||
      this.state.usedIds.has(id) ||
      this.state.usedIds.size >= 1000
    )
      throw new AuthClientError('VALIDATION_FAILED');
    this.state.usedIds.add(id);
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
          /* Cleanup cannot restore authority. */
        }
      }
    };
    const assertCurrent = () => {
      this.requireOwner();
      if (ticket !== this.state.sequence)
        throw new AuthClientError('SESSION_CHANGED');
      if (closed || controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    try {
      for (const subscribe of [
        (retire: () => void) =>
          this.tokens.scope.subscribe(() => {
            if (!this.tokens.scope.isCurrent(this.scope)) retire();
          }),
        (retire: () => void) => this.dependencies.lifecycle.subscribe(retire),
        (retire: () => void) => this.parent.subscribeRetirement(retire),
      ]) {
        const stop = subscribe(() => controller.abort());
        if (typeof stop !== 'function')
          throw new AuthClientError('SESSION_CHANGED');
        stops.push(stop);
      }
      timer = setTimeout(() => controller.abort(), 20_000);
      assertCurrent();
      return { id, started, signal: controller.signal, assertCurrent, close };
    } catch (error) {
      close();
      throw error;
    }
  }
  private async exchange(
    purpose: UniversalProjectSiteReportPurpose,
    owner: RequestOwner,
  ) {
    owner.assertCurrent();
    const token = await untilAborted(
      this.tokens.getAccessToken(this.scope),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      typeof token !== 'string' ||
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      throw new AuthClientError('AUTHENTICATION_FAILED');
    const url = new URL(
      '/api/universal/project-site-report/admission',
      this.origin!,
    );
    url.search = new URLSearchParams({
      organizationId: this.scope.organizationId!,
      projectId: this.parent.projectId,
      requestId: owner.id,
      purpose,
    }).toString();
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
        signal: owner.signal,
      }),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      response.redirected ||
      (response.url && response.url !== url.toString())
    )
      throw new AuthClientError('INVALID_RESPONSE');
    if (response.status !== 200) {
      if ([401, 403, 409].includes(response.status)) this.retireChildren();
      if ([401, 409].includes(response.status)) this.parent.close();
      if (response.status === 401)
        throw new AuthClientError('AUTHENTICATION_FAILED');
      if ([403, 409].includes(response.status))
        throw new AuthClientError('FORBIDDEN');
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    }
    const raw = await boundedJsonResponse(response, {
      maxBytes: UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES,
      signal: owner.signal,
    });
    owner.assertCurrent();
    let proof: UniversalProjectSiteReportAdmission;
    try {
      proof = decodeUniversalProjectSiteReportAdmission(raw, {
        version: 1,
        requestId: owner.id,
        purpose,
        projectId: this.parent.projectId,
        scope: {
          userId: this.scope.userId!,
          organizationId: this.scope.organizationId!,
        },
      });
    } catch {
      throw new AuthClientError('INVALID_RESPONSE');
    }
    owner.assertCurrent();
    return immutable(proof);
  }
  async admit(
    purpose: UniversalProjectSiteReportPurpose,
  ): Promise<ScopedProjectSiteReportAdmission> {
    let owner: RequestOwner | undefined;
    let child: ScopedProjectSiteReportAdmission | undefined;
    try {
      if (!universalProjectSiteReportPurposeSchema.safeParse(purpose).success)
        throw new AuthClientError('VALIDATION_FAILED');
      const original = this.requireOwner();
      owner = this.begin();
      const proof = await this.exchange(purpose, owner);
      owner.assertCurrent();
      const read = proof.authority.readAuthority;
      if (
        projectReadAuthorityIdentity(original) !==
          projectReadAuthorityIdentity(read) ||
        Date.parse(read.observedAt) < Date.parse(original.observedAt) ||
        Date.parse(read.expiresAt) < Date.parse(original.expiresAt)
      ) {
        this.parent.close();
        throw new AuthClientError('SESSION_CHANGED');
      }
      const observed = Date.parse(proof.authority.observedAt);
      if (observed < this.state.observedAt)
        throw new AuthClientError('SESSION_CHANGED');
      const live = projectAdmissionLifetime(
        proof.authority.observedAt,
        proof.authority.expiresAt,
        owner.started,
        this.clock,
        () => {
          this.requireOwner();
        },
        [
          (retire) => this.parent.subscribeRetirement(retire),
          (retire) => this.dependencies.lifecycle.subscribe(retire),
          (retire) =>
            this.tokens.scope.subscribe(() => {
              if (!this.tokens.scope.isCurrent(this.scope)) retire();
            }),
        ],
      );
      const result: ScopedProjectSiteReportAdmission = Object.freeze({
        proof: () => {
          live.assertCurrent();
          return proof;
        },
        assertCurrent: live.assertCurrent,
        assertParent: (parent) => {
          if (parent !== this.parent)
            throw new AuthClientError('SESSION_CHANGED');
          live.assertCurrent();
        },
        subscribeRetirement: live.subscribeRetirement,
        close: live.close,
      });
      child = result;
      if (
        this.state.generation !== null &&
        this.state.generation !== proof.authority.enrollment.generation
      )
        this.retireChildren();
      this.state.children.get(purpose)?.close();
      owner.assertCurrent();
      result.assertCurrent();
      this.state.generation = proof.authority.enrollment.generation;
      this.state.observedAt = observed;
      this.state.children.set(purpose, result);
      owner.assertCurrent();
      result.assertCurrent();
      return result;
    } catch (error) {
      child?.close();
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      owner?.close();
    }
  }
}
