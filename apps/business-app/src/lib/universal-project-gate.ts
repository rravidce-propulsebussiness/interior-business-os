import 'server-only';
import {
  PROJECT_GATE_ORIGINAL_MAX_UNITS,
  PROJECT_GATE_REQUEST_MAX_BYTES,
  PROJECT_GATE_RESPONSE_MAX_BYTES,
  type ProjectGateApiRequest,
  type ProjectGateApiResponse,
} from '@business-os/core/project-gate';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  executeProjectGateInContext,
  ProjectGateRpcError,
} from '../app/api/mobile/editor/project-gate';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from './universal-request';

const input = z
  .object({
    version: z.literal(1),
    original: z
      .object({
        scope: z
          .object({ userId: z.uuid(), organizationId: z.uuid() })
          .strict(),
        id: z.uuid(),
        operation: z.literal('gate_add'),
        // Preserve the caller's serialized original exactly, including JSON
        // whitespace. Domain validation does not rewrite its raw field strings.
        body: z
          .string()
          .refine(
            (value) =>
              value.length > 0 &&
              value.length <= PROJECT_GATE_ORIGINAL_MAX_UNITS,
          ),
      })
      .strict(),
  })
  .strict();

class RequestBodyError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function readInput(request: Request): Promise<unknown> {
  const mime = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (mime?.toLowerCase() !== 'application/json')
    throw new RequestBodyError(415, 'UNSUPPORTED_MEDIA_TYPE');
  const encoding = request.headers
    .get('content-encoding')
    ?.trim()
    .toLowerCase();
  if (encoding && encoding !== 'identity')
    throw new RequestBodyError(415, 'UNSUPPORTED_CONTENT_ENCODING');
  const length = request.headers.get('content-length');
  let declared: number | null = null;
  if (length !== null) {
    if (!/^\d+$/.test(length))
      throw new RequestBodyError(400, 'VALIDATION_FAILED');
    declared = Number(length);
    if (
      !Number.isSafeInteger(declared) ||
      declared > PROJECT_GATE_REQUEST_MAX_BYTES
    )
      throw new RequestBodyError(413, 'PAYLOAD_TOO_LARGE');
  }
  if (!request.body) throw new RequestBodyError(400, 'VALIDATION_FAILED');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (request.signal.aborted)
        throw new RequestBodyError(400, 'VALIDATION_FAILED');
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PROJECT_GATE_REQUEST_MAX_BYTES)
        throw new RequestBodyError(413, 'PAYLOAD_TOO_LARGE');
      chunks.push(value);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // A disconnected request may already have closed its stream.
    }
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError(400, 'VALIDATION_FAILED');
  } finally {
    reader.releaseLock();
  }
  if (declared !== null && declared !== size)
    throw new RequestBodyError(400, 'VALIDATION_FAILED');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new RequestBodyError(400, 'VALIDATION_FAILED');
  }
}

/** A fixed route chooses commit or receipt lookup. Neither a request field nor
 * an error can switch a receipt lookup into a writer or initiate a retry. */
export async function universalProjectGate(
  request: Request,
  mode: 'commit' | 'receipt',
) {
  try {
    requireUniversalStaging();
    universalQuery(request, []);
    const payload: ProjectGateApiRequest = input.parse(
      await readInput(request),
    );
    const { original } = payload;
    const services = await universalServices(request);
    if (original.scope.userId !== services.user.id)
      throw new DomainError('FORBIDDEN');
    const context = await universalOrganization(
      services,
      original.scope.organizationId,
    );
    const receipt = await executeProjectGateInContext(
      JSON.parse(original.body),
      original.id,
      { client: services.client, organizationId: context.organizationId },
      mode === 'receipt',
    );
    const response: ProjectGateApiResponse = receipt
      ? { version: 1, outcome: 'confirmed', original, receipt }
      : { version: 1, outcome: 'unknown', original, receipt: null };
    if (
      new TextEncoder().encode(JSON.stringify(response)).byteLength >
      PROJECT_GATE_RESPONSE_MAX_BYTES
    )
      throw new DomainError('INTERNAL_ERROR');
    return universalJson(response);
  } catch (error) {
    if (error instanceof RequestBodyError)
      return universalJson({ error: error.code }, error.status);
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return universalFailure(new DomainError('VALIDATION_FAILED'));
    if (error instanceof ProjectGateRpcError) {
      if (error.code === '42501')
        return universalFailure(new DomainError('FORBIDDEN'));
      if (error.code === 'PGRST301')
        return universalFailure(new DomainError('UNAUTHENTICATED'));
      if (error.code === '40001' || error.code === '23505')
        return universalJson({ error: 'CONFLICT' }, 409);
      if (error.code?.startsWith('22') || error.code === 'P0001')
        return universalJson({ error: 'VALIDATION_FAILED' }, 422);
    }
    // RPC/provider failures may occur after the server has committed. No
    // failure response asserts non-commit, exposes provider details or retries.
    return universalFailure(error);
  }
}
