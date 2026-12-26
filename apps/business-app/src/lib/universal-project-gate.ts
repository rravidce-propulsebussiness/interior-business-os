import 'server-only';
import {
  readUniversalJsonBody,
  UniversalBodyError,
} from './universal-json-body';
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
      await readUniversalJsonBody(request, PROJECT_GATE_REQUEST_MAX_BYTES),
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
    if (error instanceof UniversalBodyError)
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
