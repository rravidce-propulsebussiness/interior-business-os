import {
  PROJECT_GATE_KINDS,
  PROJECT_GATE_ORIGINAL_MAX_UNITS,
  PROJECT_GATE_REQUEST_MAX_BYTES,
  PROJECT_GATE_RESPONSE_MAX_BYTES,
  projectGateDescriptionLength,
  projectGateInputFits,
  type ProjectGateApiRequest,
  type ProjectGateCommandOriginal,
  type ProjectGateReceipt,
} from '@business-os/core/project-gate';
import {
  sameOriginal,
  type Command,
  type Entry,
  type ExactReceipt,
} from '../data/outbox';
import type { CanonicalTransport, DeliveryOutcome } from '../data/sync-worker';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import {
  untilAborted,
  boundedJsonResponse,
  parseUntrustedJson as json,
} from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity, type SessionScope } from './session-epoch';

type GateOutcome = Exclude<DeliveryOutcome, { kind: 'proven-uncommitted' }>;
type Prepared = Readonly<{
  original: ProjectGateCommandOriginal;
  projectId: string;
  envelope: string;
  encoder: TextEncoder;
}>;
type RequestOwner = Readonly<{
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
const unknown: GateOutcome = Object.freeze({ kind: 'unknown' });
const deadlineMs = 20_000;

function invalid(): never {
  throw new AuthClientError('INVALID_RESPONSE');
}
function exactObject(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid();
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    return invalid();
  return value as Record<string, unknown>;
}
/** Validate without rebuilding, trimming, normalizing, or replacing the retained original. */
function prepare(entry: Entry): Prepared {
  // Hermes supplies both codecs in this locked RN/Expo runtime. A custom or
  // incomplete runtime must fail before token access or network dispatch.
  if (typeof TextEncoder !== 'function' || typeof TextDecoder !== 'function')
    return invalid();
  const encoder = new TextEncoder();
  if (
    !validIdentity(entry.scope?.userId) ||
    !validIdentity(entry.scope?.organizationId) ||
    !validIdentity(entry.id) ||
    entry.operation !== 'gate_add' ||
    typeof entry.body !== 'string' ||
    !entry.body.length ||
    entry.body.length > PROJECT_GATE_ORIGINAL_MAX_UNITS
  )
    return invalid();
  const original: ProjectGateCommandOriginal = Object.freeze({
    scope: Object.freeze({
      userId: entry.scope.userId,
      organizationId: entry.scope.organizationId,
    }),
    id: entry.id,
    operation: 'gate_add',
    body: entry.body,
  });
  const command = exactObject(json(original.body), [
    'operation',
    'projectId',
    'target',
    'values',
  ]);
  exactObject(command.target, []);
  const values = exactObject(command.values, ['kind', 'description', 'notes']);
  if (
    command.operation !== 'gate_add' ||
    !validIdentity(command.projectId) ||
    typeof values.kind !== 'string' ||
    typeof values.description !== 'string' ||
    typeof values.notes !== 'string' ||
    !PROJECT_GATE_KINDS.some((kind) => kind === values.kind) ||
    values.description.length > 16000 ||
    values.notes.length > 16000
  )
    return invalid();
  const form = {
    kind: values.kind,
    description: values.description,
    notes: values.notes,
  };
  const descriptionLength = projectGateDescriptionLength(form.description);
  if (
    descriptionLength < 3 ||
    descriptionLength > 1500 ||
    Array.from(form.notes).length > 3000 ||
    !projectGateInputFits(form)
  )
    return invalid();
  const request: ProjectGateApiRequest = { version: 1, original };
  const envelope = JSON.stringify(request);
  if (encoder.encode(envelope).byteLength > PROJECT_GATE_REQUEST_MAX_BYTES)
    return invalid();
  return { original, projectId: command.projectId, envelope, encoder };
}

function readReceipt(value: unknown, prepared: Prepared): ExactReceipt | null {
  const response = exactObject(value, [
    'version',
    'outcome',
    'original',
    'receipt',
  ]);
  const echoed = exactObject(response.original, [
    'scope',
    'id',
    'operation',
    'body',
  ]);
  exactObject(echoed.scope, ['userId', 'organizationId']);
  if (
    response.version !== 1 ||
    !sameOriginal(prepared.original, echoed as Command)
  )
    return invalid();
  if (response.outcome === 'unknown' && response.receipt === null) return null;
  if (response.outcome !== 'confirmed') return invalid();
  const receipt = exactObject(response.receipt, [
    'ok',
    'operation',
    'projectId',
    'entryId',
    'submissionId',
  ]);
  if (
    receipt.ok !== true ||
    receipt.operation !== 'gate_add' ||
    receipt.projectId !== prepared.projectId ||
    receipt.submissionId !== prepared.original.id ||
    !validIdentity(receipt.entryId)
  )
    return invalid();
  // Stable field order lets repeated exact receipt reads confirm the same local
  // receipt even if an HTTP serializer uses a different object-key order.
  const verified: ProjectGateReceipt = {
    ok: true,
    operation: 'gate_add',
    projectId: prepared.projectId,
    entryId: receipt.entryId,
    submissionId: prepared.original.id,
  };
  return Object.freeze({
    ...prepared.original,
    receipt: JSON.stringify(verified),
  });
}

/**
 * One fixed canonical gate transport, owned by one authenticated epoch. It does
 * not create a lease, queue, worker, or UI admission. Durable claiming/holding
 * belongs to the existing outbox; no uncertain outcome can authorize a retry.
 */
export class ProjectGateTransport implements CanonicalTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly attempted = new Set<string>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }

  async send(entry: Entry): Promise<GateOutcome> {
    let owner: RequestOwner | undefined;
    try {
      if (
        entry.state !== 'sending' ||
        entry.attempts !== 1 ||
        entry.receipt !== null
      )
        return unknown;
      const prepared = prepare(entry);
      this.requireOwner(prepared.original);
      if (this.attempted.has(prepared.original.id)) return unknown;
      // Claim this process-local attempt before token refresh or any other wait.
      // Cross-process replay protection remains the durable outbox's job.
      this.attempted.add(prepared.original.id);
      owner = this.observe(prepared.original);
      const receipt = await this.exchange('commit', prepared, owner);
      // Keep both observers alive across exchange's terminal return microtask.
      // An account or foreground transition cannot expose a stale receipt.
      owner.assertCurrent();
      return receipt ? { kind: 'confirmed', receipt } : unknown;
    } catch {
      return unknown;
    } finally {
      owner?.close();
    }
  }

  async lookup(entry: Entry): Promise<ExactReceipt | null> {
    let owner: RequestOwner | undefined;
    try {
      if (
        !['sending', 'unknown'].includes(entry.state) ||
        !Number.isSafeInteger(entry.attempts) ||
        entry.attempts < 1 ||
        entry.receipt !== null
      )
        return null;
      const prepared = prepare(entry);
      owner = this.observe(prepared.original);
      const receipt = await this.exchange('receipt', prepared, owner);
      owner.assertCurrent();
      return receipt;
    } catch {
      return null;
    } finally {
      owner?.close();
    }
  }

  private requireOwner(original: ProjectGateCommandOriginal) {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      original.scope.userId !== this.owner.userId ||
      original.scope.organizationId !== this.owner.organizationId ||
      !this.lifecycle.isForeground()
    )
      throw new AuthClientError('SESSION_CHANGED');
  }

  private observe(original: ProjectGateCommandOriginal): RequestOwner {
    this.requireOwner(original);
    const controller = new AbortController();
    let stopScope = () => {};
    let stopLifecycle = () => {};
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timeout);
      for (const stop of [stopScope, stopLifecycle]) {
        try {
          stop();
        } catch {
          /* Observer cleanup cannot revive or confirm a request. */
        }
      }
    };
    try {
      stopScope = this.tokens.scope.subscribe(() => {
        if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
      });
      // Any lifecycle transition permanently ends this request, even if the
      // app resumes before the next await settles or its clock was paused.
      stopLifecycle = this.lifecycle.subscribe(() => controller.abort());
      timeout = setTimeout(() => controller.abort(), deadlineMs);
      const assertCurrent = () => {
        this.requireOwner(original);
        if (controller.signal.aborted)
          throw new AuthClientError('NETWORK_UNAVAILABLE');
      };
      assertCurrent();
      return { signal: controller.signal, assertCurrent, close };
    } catch (error) {
      close();
      throw error;
    }
  }

  private async exchange(
    path: 'commit' | 'receipt',
    prepared: Prepared,
    owner: RequestOwner,
  ): Promise<ExactReceipt | null> {
    owner.assertCurrent();
    const url = new URL(
      `/api/universal/project-gate/${path}`,
      this.origin!,
    ).toString();
    const token = await untilAborted(
      this.tokens.getAccessToken(this.owner),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      typeof token !== 'string' ||
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      return invalid();
    owner.assertCurrent();
    const response = await untilAborted(
      this.request(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: prepared.envelope,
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
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url)
    )
      return invalid();
    const raw = await boundedJsonResponse(response, {
      maxBytes: PROJECT_GATE_RESPONSE_MAX_BYTES,
      signal: owner.signal,
    });
    owner.assertCurrent();
    return readReceipt(raw, prepared);
  }
}
