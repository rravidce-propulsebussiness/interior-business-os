import {
  decodeUniversalLeadCreateAdmission,
  universalLeadCreateAdmissionRequestSchema,
  UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES,
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreatePurpose,
} from '@business-os/core/universal-lead-create-admission';
import { canonicalLeadCreateValue } from '@business-os/core/universal-lead-create';
import { sameScope } from '../data/outbox';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { LeadReadV2Admission } from './lead-read-v2-transport';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

export type ScopedLeadCreateAdmission = Readonly<{
  proof(): UniversalLeadCreateAdmission;
  assertCurrent(): void;
  assertParent(parent: LeadReadV2Admission): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;
type TargetPurpose = 'command' | 'receipt-recovery';
type DirectoryPurpose = 'draft-directory' | 'receipt-directory';
type Dependencies = Readonly<{
  requestId(): string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;
type Slot = { current: ScopedLeadCreateAdmission | null };
type Catalog = {
  epoch: SessionEpoch;
  lifecycle: AdmissionLifecycle;
  sequence: number;
  generation: string | null;
  configuration: string | null;
  catalogValue: string | null;
  slots: Map<string, Slot>;
  usedIds: Set<string>;
};
// Ephemeral ordering for one installed read owner. No persisted authorization,
// alternative database, directory cache or command worker is created here.
const catalogs = new WeakMap<LeadReadV2Admission, Catalog>();

function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}

export class LeadCreateAdmissionTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly clock: () => number;
  private readonly request: UniversalFetch;
  private readonly catalog: Catalog;
  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly parent: LeadReadV2Admission,
    private readonly dependencies: Dependencies,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.clock = dependencies.monotonic ?? (() => performance.now());
    this.request = dependencies.request ?? ((url, init) => fetch(url, init));
    const previous = catalogs.get(parent);
    if (
      previous &&
      (previous.epoch !== tokens.scope ||
        previous.lifecycle !== dependencies.lifecycle)
    )
      throw new AuthClientError('SESSION_CHANGED');
    this.catalog = previous ?? {
      epoch: tokens.scope,
      lifecycle: dependencies.lifecycle,
      sequence: 0,
      generation: null,
      configuration: null,
      catalogValue: null,
      slots: new Map(),
      usedIds: new Set(),
    };
    catalogs.set(parent, this.catalog);
  }

  private requireOwner() {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    this.parent.assertCurrent();
    const access = this.parent.options.access;
    if (
      typeof this.parent.assertInstalled !== 'function' ||
      typeof this.parent.createSynchronizer !== 'function' ||
      !this.tokens.scope.isCurrent(this.owner) ||
      !this.dependencies.lifecycle.isForeground() ||
      access.kind !== 'verified' ||
      this.parent.options.scope.userId !== this.owner.userId ||
      this.parent.options.scope.organizationId !== this.owner.organizationId
    )
      throw new AuthClientError('SESSION_CHANGED');
    const read = access.getAuthority();
    if (
      !read ||
      read.fingerprint !== access.fingerprint ||
      !sameScope(read.scope, this.parent.options.scope) ||
      !read.capabilities.some(
        (capability) =>
          capability.module === 'leads' &&
          capability.domain === 'lead' &&
          capability.projection === 'lead-root-v1' &&
          capability.scope.kind === 'organization' &&
          capability.actions.includes('projection:delta'),
      )
    )
      throw new AuthClientError('SESSION_CHANGED');
    return read;
  }

  private retireSlots() {
    for (const slot of this.catalog.slots.values()) {
      const old = slot.current;
      slot.current = null;
      old?.close();
    }
  }

  private admission(raw: UniversalLeadCreateAdmission, started: number) {
    const proof = immutable(raw);
    const observed = Date.parse(proof.authority.observedAt);
    const expires = Date.parse(proof.authority.expiresAt);
    let last = started;
    let retired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopScope = () => {};
    let stopParent = () => {};
    let stopLifecycle = () => {};
    const listeners = new Set<() => void>();
    const retire = () => {
      if (retired) return;
      retired = true;
      clearTimeout(timer);
      for (const stop of [stopScope, stopParent, stopLifecycle]) {
        try {
          stop();
        } catch {
          /* Retirement remains terminal. */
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
      let next: number;
      try {
        next = this.clock();
      } catch {
        retire();
        return Number.NaN;
      }
      if (!Number.isFinite(next) || next < last) {
        retire();
        return Number.NaN;
      }
      last = next;
      const value = Math.ceil(observed + next - started);
      if (!Number.isSafeInteger(value) || value < observed) {
        retire();
        return Number.NaN;
      }
      return value;
    };
    const assertCurrent = () => {
      try {
        const read = this.requireOwner();
        const time = now();
        if (
          retired ||
          !Number.isFinite(time) ||
          time >= expires ||
          read.fingerprint !== proof.authority.readAuthority.fingerprint ||
          this.catalog.generation !==
            proof.authority.createEnrollment.generation ||
          this.catalog.configuration !== proof.authority.catalogEpoch
        )
          throw new AuthClientError('SESSION_CHANGED');
      } catch {
        retire();
        throw new AuthClientError('SESSION_CHANGED');
      }
    };
    try {
      assertCurrent();
      stopScope = this.tokens.scope.subscribe(() => {
        if (!this.tokens.scope.isCurrent(this.owner)) retire();
      });
      stopParent = this.parent.subscribeRetirement(retire);
      stopLifecycle = this.dependencies.lifecycle.subscribe(retire);
      timer = setTimeout(retire, Math.max(0, expires - now()));
      assertCurrent();
      return Object.freeze({
        proof: () => {
          assertCurrent();
          return proof;
        },
        assertCurrent,
        assertParent: (parent: LeadReadV2Admission) => {
          assertCurrent();
          if (parent !== this.parent)
            throw new AuthClientError('SESSION_CHANGED');
        },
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
        close: retire,
      });
    } catch (error) {
      retire();
      throw error;
    }
  }

  async load(
    draftId: string,
    purpose: TargetPurpose,
  ): Promise<ScopedLeadCreateAdmission> {
    const issued = await this.observe(purpose, draftId);
    issued.assertReturn();
    return issued.handle;
  }

  async directory(
    purpose: DirectoryPurpose,
  ): Promise<ScopedLeadCreateAdmission> {
    const issued = await this.observe(purpose);
    issued.assertReturn();
    return issued.handle;
  }

  private async observe(purpose: UniversalLeadCreatePurpose, draftId?: string) {
    this.requireOwner();
    const expected = universalLeadCreateAdmissionRequestSchema.parse({
      version: 1,
      requestId: this.dependencies.requestId(),
      scope: {
        userId: this.owner.userId,
        organizationId: this.owner.organizationId,
      },
      ...(draftId === undefined ? {} : { draftId }),
      purpose,
    });
    const started = this.clock();
    if (
      !Number.isFinite(started) ||
      started < 0 ||
      this.catalog.usedIds.has(expected.requestId) ||
      this.catalog.usedIds.size >= 1000
    )
      throw new AuthClientError('VALIDATION_FAILED');
    this.catalog.usedIds.add(expected.requestId);
    const key = `${purpose}:${draftId ?? 'directory'}`;
    let slot = this.catalog.slots.get(key);
    if (!slot) {
      slot = { current: null };
      this.catalog.slots.set(key, slot);
    }
    const captured = slot;
    const ticket = ++this.catalog.sequence;
    const controller = new AbortController();
    const assertLatest = () => {
      this.requireOwner();
      if (this.catalog.sequence !== ticket)
        throw new AuthClientError('SESSION_CHANGED');
    };
    const assertRequest = () => {
      assertLatest();
      if (controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    const stopScope = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
    });
    const stopParent = this.parent.subscribeRetirement(() =>
      controller.abort(),
    );
    const stopLifecycle = this.dependencies.lifecycle.subscribe(() =>
      controller.abort(),
    );
    const timer = setTimeout(() => controller.abort(), 20_000);
    let issued: ScopedLeadCreateAdmission | null = null;
    try {
      const url = new URL(
        '/api/universal/leads/create/admission',
        this.origin!,
      );
      const query = {
        organizationId: expected.scope.organizationId,
        requestId: expected.requestId,
        purpose,
        ...(draftId === undefined ? {} : { draftId }),
      };
      for (const [name, value] of Object.entries(query))
        url.searchParams.set(name, value);
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      assertRequest();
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
            Authorization: `Bearer ${token}`,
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
      assertRequest();
      if (
        response.redirected ||
        (response.url && response.url !== url.toString())
      )
        throw new AuthClientError('INVALID_RESPONSE');
      if (response.status !== 200) {
        if ([401, 403, 409, 422].includes(response.status)) {
          this.retireSlots();
          assertRequest();
          if (response.status === 401 || response.status === 409)
            this.parent.close();
        }
        throw new AuthClientError(
          response.status === 401
            ? 'AUTHENTICATION_FAILED'
            : response.status === 403
              ? 'FORBIDDEN'
              : 'NETWORK_UNAVAILABLE',
        );
      }
      const raw = await boundedJsonResponse(response, {
        maxBytes: UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES,
        signal: controller.signal,
      });
      assertRequest();
      let decoded: UniversalLeadCreateAdmission;
      try {
        decoded = decodeUniversalLeadCreateAdmission(raw, expected);
      } catch {
        throw new AuthClientError('INVALID_RESPONSE');
      }
      const read = this.requireOwner();
      const observed = decoded.authority.readAuthority;
      if (
        observed.fingerprint !== read.fingerprint ||
        Date.parse(observed.observedAt) < read.issuedAt ||
        Date.parse(observed.expiresAt) < read.expiresAt
      ) {
        this.parent.close();
        throw new AuthClientError('SESSION_CHANGED');
      }
      const generation = decoded.authority.createEnrollment.generation;
      const configuration = decoded.authority.catalogEpoch;
      if (
        (this.catalog.generation !== null &&
          this.catalog.generation !== generation) ||
        (this.catalog.configuration !== null &&
          this.catalog.configuration !== configuration)
      ) {
        this.retireSlots();
        assertRequest();
        this.catalog.catalogValue = null;
      }
      this.catalog.generation = generation;
      this.catalog.configuration = configuration;
      if (decoded.purpose === 'command') {
        const value = canonicalLeadCreateValue(decoded.catalog);
        if (
          this.catalog.catalogValue !== null &&
          this.catalog.catalogValue !== value
        ) {
          this.parent.close();
          throw new AuthClientError('INVALID_RESPONSE');
        }
        this.catalog.catalogValue = value;
      }
      issued = this.admission(decoded, started);
      assertRequest();
      const old = captured.current;
      captured.current = null;
      old?.close();
      assertRequest();
      issued.assertCurrent();
      captured.current = issued;
      const handle = issued;
      return {
        handle,
        assertReturn: () => {
          try {
            assertLatest();
            handle.assertCurrent();
          } catch (error) {
            handle.close();
            throw error;
          }
        },
      };
    } catch (error) {
      issued?.close();
      if (!this.tokens.scope.isCurrent(this.owner))
        throw new AuthClientError('SESSION_CHANGED');
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      stopScope();
      stopParent();
      stopLifecycle();
      controller.abort();
    }
  }
}
