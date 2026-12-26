import 'server-only';
import {
  decodeUniversalProjectGateAdmission,
  sameUniversalProjectGateAdmissionIdentity,
  UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES,
  universalProjectGateAdmissionRpcSchema,
  universalProjectGatePurposeSchema,
  type UniversalProjectGateAdmission,
  type UniversalProjectGateAdmissionRequest,
} from '@business-os/core/universal-project-gate-admission';
import {
  universalLeadContextSchema as contextSchema,
  universalLeadIdentitySchema as uuid,
  type UniversalLeadContext,
} from '@business-os/core/universal-lead-snapshot';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  type UniversalServices,
} from './universal-request';

export function requireUniversalProjectGateStaging() {
  requireUniversalStaging();
  if (process.env.BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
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
export function projectGateContextIdentity(context: UniversalLeadContext) {
  return canonical({
    ...context,
    roles: context.roles.map(canonical).sort(),
    grants: context.grants.map(canonical).sort(),
    entitlements: [...context.entitlements].sort(),
    industryKeys: [...context.industryKeys].sort(),
  });
}
export class UniversalProjectGateRpcError extends Error {
  constructor(readonly code?: string) {
    super('Current project gate authority is unavailable');
  }
}
export function universalProjectGateFailure(error: unknown) {
  if (error instanceof UniversalProjectGateRpcError) {
    if (error.code === '42501')
      return universalFailure(new DomainError('FORBIDDEN'));
    if (error.code === 'PGRST301')
      return universalFailure(new DomainError('UNAUTHENTICATED'));
    if (error.code === '40001' || error.code === '23505')
      return universalJson({ error: 'ADMISSION_CHANGED' }, 409);
    if (error.code === '54000')
      return universalJson({ error: 'ADMISSION_TOO_LARGE' }, 413);
    if (error.code?.startsWith('22') || error.code === 'P0001')
      return universalJson({ error: 'VALIDATION_FAILED' }, 422);
  }
  if (error instanceof DomainError && error.code === 'CONFLICT')
    return universalJson({ error: 'ADMISSION_CHANGED' }, 409);
  return universalFailure(error);
}
const queryKeys = [
  'organizationId',
  'projectId',
  'requestId',
  'purpose',
] as const;
const inputSchema = z
  .object({
    organizationId: uuid,
    projectId: uuid,
    requestId: uuid,
    purpose: universalProjectGatePurposeSchema,
  })
  .strict();

async function observe(
  services: UniversalServices,
  expected: UniversalProjectGateAdmissionRequest,
): Promise<UniversalProjectGateAdmission> {
  const result = await services.client.rpc('universal_project_gate_admission', {
    p_org: expected.scope.organizationId,
    p_project: expected.projectId,
    p_purpose: expected.purpose,
  });
  if (result.error) throw new UniversalProjectGateRpcError(result.error.code);
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES
  )
    throw new UniversalProjectGateRpcError('54000');
  return decodeUniversalProjectGateAdmission(
    {
      ...universalProjectGateAdmissionRpcSchema.parse(result.data),
      requestId: expected.requestId,
    },
    expected,
  );
}

/** The SQL response owns canonical site-role precedence and exact-project
 * permission. Organization context is compared without flattening branches;
 * neither CRM access nor company-wide project.view is required here. */
export async function universalProjectGateAdmission(request: Request) {
  try {
    requireUniversalProjectGateStaging();
    const parsed = inputSchema.safeParse(universalQuery(request, queryKeys));
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const input = parsed.data;
    const services = await universalServices(request);
    const before = contextSchema.parse(
      await universalOrganization(services, input.organizationId),
    );
    const expected: UniversalProjectGateAdmissionRequest = {
      version: 1,
      requestId: input.requestId,
      scope: { userId: services.user.id, organizationId: input.organizationId },
      projectId: input.projectId,
      purpose: input.purpose,
    };
    const issued = await observe(services, expected);
    if (
      projectGateContextIdentity(before) !==
      projectGateContextIdentity(issued.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');
    requireUniversalProjectGateStaging();
    const current = await universalServices(request);
    if (current.user.id !== expected.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = contextSchema.parse(
      await universalOrganization(current, input.organizationId),
    );
    const latest = await observe(current, expected);
    if (
      projectGateContextIdentity(after) !==
        projectGateContextIdentity(before) ||
      !sameUniversalProjectGateAdmissionIdentity(issued, latest) ||
      Date.parse(latest.authority.observedAt) <
        Date.parse(issued.authority.observedAt) ||
      Date.parse(latest.authority.observedAt) >=
        Date.parse(issued.authority.expiresAt) ||
      Date.parse(latest.authority.expiresAt) <
        Date.parse(issued.authority.expiresAt)
    )
      throw new DomainError('CONFLICT');
    // No second observation can extend the original server deadline. This is
    // a fresh HTTP observation, not a signed/retained cross-request ticket.
    requireUniversalProjectGateStaging();
    return universalJson(issued);
  } catch (error) {
    return universalProjectGateFailure(error);
  }
}
