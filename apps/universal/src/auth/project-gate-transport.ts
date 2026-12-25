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
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity, type SessionScope } from './session-epoch';

type GateOutcome = Exclude<DeliveryOutcome, { kind: 'proven-uncommitted' }>;
type Prepared = Readonly<{
  original: ProjectGateCommandOriginal;
  projectId: string;
  envelope: string;
  encoder: TextEncoder;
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
function json(text: string): unknown {
  return JSON.parse(text, (key, value: unknown) => {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor')
      return invalid();
    return value;
  });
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

/** A deadline or retired epoch resolves even if a platform adapter ignores abort. */
function untilAborted<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', aborted);
      complete();
    };
    const aborted = () =>
      finish(() => reject(new AuthClientError('SESSION_CHANGED')));
    signal.addEventListener('abort', aborted, { once: true });
    task.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
    if (signal.aborted) aborted();
  });
}

async function boundedJson(
  response: Response,
  prepared: Prepared,
  signal: AbortSignal,
): Promise<unknown> {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get('content-type') ?? '',
    )
  )
    return invalid();
  const declared = response.headers.get('content-length');
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) ||
      Number(declared) > PROJECT_GATE_RESPONSE_MAX_BYTES)
  )
    return invalid();
  let text = '';
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const cancel = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener('abort', cancel, { once: true });
    let size = 0;
    try {
      while (true) {
        const chunk = await untilAborted(reader.read(), signal);
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > PROJECT_GATE_RESPONSE_MAX_BYTES) {
          cancel();
          return invalid();
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      signal.removeEventListener('abort', cancel);
      try {
        reader.releaseLock();
      } catch {
        /* an aborted platform read may still be settling */
      }
    }
  } else {
    text = await untilAborted(response.text(), signal);
    if (
      prepared.encoder.encode(text).byteLength > PROJECT_GATE_RESPONSE_MAX_BYTES
    )
      return invalid();
  }
  if (signal.aborted) return invalid();
  return json(text);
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
    private readonly request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }

  async send(entry: Entry): Promise<GateOutcome> {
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
      const receipt = await this.exchange('commit', prepared);
      return receipt ? { kind: 'confirmed', receipt } : unknown;
    } catch {
      return unknown;
    }
  }

  async lookup(entry: Entry): Promise<ExactReceipt | null> {
    try {
      if (
        !['sending', 'unknown'].includes(entry.state) ||
        !Number.isSafeInteger(entry.attempts) ||
        entry.attempts < 1 ||
        entry.receipt !== null
      )
        return null;
      return await this.exchange('receipt', prepare(entry));
    } catch {
      return null;
    }
  }

  private requireOwner(original: ProjectGateCommandOriginal) {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      original.scope.userId !== this.owner.userId ||
      original.scope.organizationId !== this.owner.organizationId
    )
      throw new AuthClientError('SESSION_CHANGED');
  }

  private async exchange(
    path: 'commit' | 'receipt',
    prepared: Prepared,
  ): Promise<ExactReceipt | null> {
    this.requireOwner(prepared.original);
    const url = new URL(
      `/api/universal/project-gate/${path}`,
      this.origin!,
    ).toString();
    const controller = new AbortController();
    const unsubscribe = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
    });
    const timeout = setTimeout(() => controller.abort(), deadlineMs);
    try {
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      this.requireOwner(prepared.original);
      if (
        controller.signal.aborted ||
        typeof token !== 'string' ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        return invalid();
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
          signal: controller.signal,
        }),
        controller.signal,
      );
      this.requireOwner(prepared.original);
      if (
        controller.signal.aborted ||
        response.status !== 200 ||
        response.redirected ||
        (response.url && response.url !== url)
      )
        return invalid();
      const receipt = readReceipt(
        await boundedJson(response, prepared, controller.signal),
        prepared,
      );
      this.requireOwner(prepared.original);
      if (controller.signal.aborted) return invalid();
      return receipt;
    } finally {
      clearTimeout(timeout);
      unsubscribe();
      controller.abort();
    }
  }
}
