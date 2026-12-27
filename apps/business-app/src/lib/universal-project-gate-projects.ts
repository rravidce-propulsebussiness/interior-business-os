import 'server-only';
import { DomainError } from '@business-os/shared';
import {
  decodeUniversalProjectGateProjects,
  universalProjectGateProjectsRpcSchema,
  UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES,
  type UniversalProjectGateProjects,
  type UniversalProjectGateProjectsRequest,
} from '@business-os/core/universal-project-gate-admission';
import {
  universalLeadContextSchema as contextSchema,
  universalLeadIdentitySchema as uuid,
} from '@business-os/core/universal-lead-snapshot';
import { z } from 'zod';
import {
  projectGateContextIdentity,
  requireUniversalProjectGateStaging,
  UniversalProjectGateRpcError,
  universalProjectGateFailure,
} from './universal-project-gate-admission';
import {
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  type UniversalServices,
} from './universal-request';

const inputSchema = z
  .object({ organizationId: uuid, requestId: uuid })
  .strict();
async function observe(
  services: UniversalServices,
  expected: UniversalProjectGateProjectsRequest,
): Promise<UniversalProjectGateProjects> {
  const result = await services.client.rpc('universal_project_gate_projects', {
    p_org: expected.scope.organizationId,
  });
  if (result.error) throw new UniversalProjectGateRpcError(result.error.code);
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES
  )
    throw new UniversalProjectGateRpcError('54000');
  return decodeUniversalProjectGateProjects(
    {
      ...universalProjectGateProjectsRpcSchema.parse(result.data),
      requestId: expected.requestId,
    },
    expected,
  );
}

/** Ephemeral reviewed-site choices only. Each selected ID requires its own
 * exact admission; this handler issues no cache, draft or command capability. */
export async function universalProjectGateProjects(request: Request) {
  try {
    requireUniversalProjectGateStaging();
    const parsed = inputSchema.safeParse(
      universalQuery(request, ['organizationId', 'requestId']),
    );
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const input = parsed.data;
    const services = await universalServices(request);
    const before = contextSchema.parse(
      await universalOrganization(services, input.organizationId),
    );
    const expected: UniversalProjectGateProjectsRequest = {
      version: 1,
      requestId: input.requestId,
      scope: { userId: services.user.id, organizationId: input.organizationId },
    };
    const first = await observe(services, expected);
    requireUniversalProjectGateStaging();
    const current = await universalServices(request);
    if (current.user.id !== expected.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = contextSchema.parse(
      await universalOrganization(current, input.organizationId),
    );
    const latest = await observe(current, expected);
    requireUniversalProjectGateStaging();
    if (
      projectGateContextIdentity(before) !==
        projectGateContextIdentity(after) ||
      JSON.stringify(first) !== JSON.stringify(latest)
    )
      throw new DomainError('CONFLICT');
    return universalJson(first);
  } catch (error) {
    return universalProjectGateFailure(error);
  }
}
