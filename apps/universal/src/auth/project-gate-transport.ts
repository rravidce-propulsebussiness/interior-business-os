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
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { parseUntrustedJson as json } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity } from './session-epoch';
import { RetainedCommandHttpTransport } from './retained-command-http-transport';

type Prepared = Readonly<{
  original: ProjectGateCommandOriginal;
  projectId: string;
  envelope: string;
  encoder: TextEncoder;
}>;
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

/** Fixed gate codec over the shared retained-command transport lifecycle. */
export class ProjectGateTransport extends RetainedCommandHttpTransport<Prepared> {
  constructor(
    configuration: AuthConfiguration,
    tokens: ScopedTokenSource,
    lifecycle: AdmissionLifecycle,
    request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    super(
      configuration,
      tokens,
      lifecycle,
      {
        prepare,
        readReceipt,
        paths: {
          commit: '/api/universal/project-gate/commit',
          receipt: '/api/universal/project-gate/receipt',
        },
        responseMaxBytes: PROJECT_GATE_RESPONSE_MAX_BYTES,
      },
      request,
    );
  }
}
