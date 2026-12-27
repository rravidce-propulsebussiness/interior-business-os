import {
  decodeUniversalLeadEditAdmission,
  universalLeadEditAdmissionRequestSchema,
  UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES,
  type UniversalLeadEditAdmission,
  type UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import { sameScope } from '../data/outbox';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { LeadReadAdmission } from './lead-snapshot-transport';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

/** Runtime authority bound to one live read admission. proof() returns a
 * copied frozen observation, never a grant that may be saved and reopened. */
export type ScopedLeadEditAdmission = Readonly<{
  proof(): UniversalLeadEditAdmission;
  assertCurrent(): void;
  assertParent(parent: LeadReadAdmission): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;
type Dependencies = Readonly<{
  requestId(): string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;
type Slot = { sequence: number; current: ScopedLeadEditAdmission | null };
type Catalog = {
  epoch: SessionEpoch;
  lifecycle: AdmissionLifecycle;
  sequence: number;
  generation: string | null;
  targets: Map<string, string>;
  slots: Map<string, Slot>;
  usedIds: Set<string>;
};
// Ephemeral observation ordering only. Drafts, outbox and projections remain
// in the existing workspace engine; this map owns no persistent cache.
const catalogs = new WeakMap<LeadReadAdmission, Catalog>();

function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}

export class LeadEditAdmissionTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly clock: () => number;
  private readonly request: UniversalFetch;
  private readonly catalog: Catalog;
  private readonly tokens: ScopedTokenSource;
  private readonly parent: LeadReadAdmission;
  private readonly dependencies: Dependencies;

  constructor(
    configuration: AuthConfiguration,
    tokens: ScopedTokenSource,
    parent: LeadReadAdmission,
    dependencies: Dependencies,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.tokens = tokens;
    this.parent = parent;
    this.dependencies = dependencies;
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
      targets: new Map(),
      slots: new Map(),
      usedIds: new Set(),
    };
    catalogs.set(parent, this.catalog);
  }

  private targetIdentity(proof: UniversalLeadEditAdmission): string {
    const target = proof.authority.target;
    return JSON.stringify([
      target.leadId,
      target.branchId,
      target.currentVersion,
      target.lifecycle,
    ]);
  }

  private retireSlots(leadId?: string) {
    for (const [key, slot] of this.catalog.slots) {
      if (leadId !== undefined && !key.startsWith(`${leadId}:`)) continue;
      const old = slot.current;
      slot.current = null;
      old?.close();
    }
  }

  private requireOwner() {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    this.parent.assertCurrent();
    const access = this.parent.options.access;
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      !this.dependencies.lifecycle.isForeground() ||
      access.kind !== 'verified' ||
      this.parent.options.scope.userId !== this.owner.userId ||
      this.parent.options.scope.organizationId !== this.owner.organizationId
    )
      throw new AuthClientError('SESSION_CHANGED');
    const current = access.getAuthority();
    if (
      !current ||
      current.fingerprint !== access.fingerprint ||
      !sameScope(current.scope, this.parent.options.scope)
    )
      throw new AuthClientError('SESSION_CHANGED');
    return current;
  }

  private admission(
    raw: UniversalLeadEditAdmission,
    started: number,
  ): ScopedLeadEditAdmission {
    // The strict decoder made independent copies before freezing. No caller
    // can alter the baseline/target/capability while asynchronous storage runs.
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
      stopScope();
      stopParent();
      stopLifecycle();
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          /* isolate observers */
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
            proof.authority.editEnrollment.generation ||
          this.catalog.targets.get(proof.authority.target.leadId) !==
            this.targetIdentity(proof)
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
        assertParent: (parent: LeadReadAdmission) => {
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

  /** Fixed fresh GET only. This method neither opens write access in the
   * workspace nor creates, dispatches, retries or recovers an outbox entry. */
  async load(
    leadId: string,
    purpose: UniversalLeadEditAdmissionPurpose,
  ): Promise<ScopedLeadEditAdmission> {
    this.requireOwner();
    const expected = universalLeadEditAdmissionRequestSchema.parse({
      version: 1,
      requestId: this.dependencies.requestId(),
      scope: {
        userId: this.owner.userId,
        organizationId: this.owner.organizationId,
      },
      leadId,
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
    const key = `${leadId}:${purpose}`;
    let slot = this.catalog.slots.get(key);
    if (!slot) {
      slot = { sequence: 0, current: null };
      this.catalog.slots.set(key, slot);
    }
    const captured = slot;
    // All record/purpose observations share the parent's enrollment/read
    // authority. A later request fences an older response across those slots.
    const ticket = ++this.catalog.sequence;
    captured.sequence = ticket;
    const controller = new AbortController();
    const assertCurrent = () => {
      this.requireOwner();
      if (captured.sequence !== ticket || this.catalog.sequence !== ticket)
        throw new AuthClientError('SESSION_CHANGED');
      if (controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    const invalidate = () => {
      assertCurrent();
      this.catalog.sequence++;
      this.retireSlots(leadId);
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
    let issued: ScopedLeadEditAdmission | null = null;
    try {
      const url = new URL('/api/universal/leads/edit/admission', this.origin!);
      for (const [key, value] of Object.entries({
        organizationId: expected.scope.organizationId,
        requestId: expected.requestId,
        leadId,
        purpose,
      }))
        url.searchParams.set(key, value);
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      assertCurrent();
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
      assertCurrent();
      if (
        response.redirected ||
        (response.url && response.url !== url.toString())
      )
        throw new AuthClientError('INVALID_RESPONSE');
      if (response.status !== 200) {
        if (response.status === 401 || response.status === 409) {
          invalidate();
          // 409 is the fixed route's changed authority/target observation.
          // Its scope is deliberately not guessed from an error body.
          this.parent.close();
        } else if (response.status === 403) invalidate();
        else if (response.status === 422) {
          // Unsupported current baseline cannot preserve old edit permission.
          // A separate exact receipt-recovery observation has no baseline.
          assertCurrent();
          this.catalog.sequence++;
          const old = captured.current;
          captured.current = null;
          old?.close();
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
        maxBytes: UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES,
        signal: controller.signal,
      });
      assertCurrent();
      let decoded: UniversalLeadEditAdmission;
      try {
        decoded = decodeUniversalLeadEditAdmission(raw, expected);
      } catch {
        throw new AuthClientError('INVALID_RESPONSE');
      }
      const read = this.requireOwner();
      if (decoded.authority.readAuthority.fingerprint !== read.fingerprint) {
        // This fresh scoped observation proves the captured read owner stale.
        // Closing it also retires every dependent target/purpose admission.
        this.parent.close();
        throw new AuthClientError('SESSION_CHANGED');
      }
      if (Date.parse(decoded.authority.observedAt) < read.issuedAt)
        throw new AuthClientError('SESSION_CHANGED');
      const generation = decoded.authority.editEnrollment.generation;
      if (
        this.catalog.generation !== null &&
        this.catalog.generation !== generation
      ) {
        this.catalog.generation = generation;
        this.catalog.targets.clear();
        this.retireSlots();
        assertCurrent();
      } else this.catalog.generation = generation;
      const target = this.targetIdentity(decoded);
      const previousTarget = this.catalog.targets.get(leadId);
      this.catalog.targets.set(leadId, target);
      if (previousTarget !== undefined && previousTarget !== target) {
        this.retireSlots(leadId);
        assertCurrent();
      }
      issued = this.admission(decoded, started);
      assertCurrent();
      const old = captured.current;
      captured.current = null;
      old?.close();
      // A retirement callback can synchronously request newer authority.
      assertCurrent();
      issued.assertCurrent();
      captured.current = issued;
      return issued;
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
