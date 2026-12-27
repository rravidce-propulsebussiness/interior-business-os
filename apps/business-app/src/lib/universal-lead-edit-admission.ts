import 'server-only';
import { canAccess } from '@business-os/auth';
import {
  decodeUniversalLeadEditAdmission,
  sameUniversalLeadEditAdmissionIdentity,
  UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES,
  universalLeadEditAdmissionPurposeSchema,
  universalLeadEditAdmissionRpcSchema,
  type UniversalLeadEditAdmission,
  type UniversalLeadEditAdmissionRequest,
} from '@business-os/core/universal-lead-edit-admission';
import {
  universalLeadContextSchema,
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

const inputSchema = z
  .object({
    organizationId: uuid,
    requestId: uuid,
    leadId: uuid,
    purpose: universalLeadEditAdmissionPurposeSchema,
  })
  .strict();
const queryKeys = ['organizationId', 'requestId', 'leadId', 'purpose'] as const;

function requireEditStaging() {
  requireUniversalStaging();
  // Exactly the existing writer's switches; read enrollment alone cannot
  // opt a tenant into this additional observation. SQL repeats private gates.
  if (process.env.BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
  const ids =
    process.env.BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS?.split(
      ',',
    ).map((value) => value.trim()) ?? [];
  if (
    ids.length === 0 ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !uuid.safeParse(id).success)
  )
    throw new DomainError('INTERNAL_ERROR');
  return ids;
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
function contextIdentity(context: UniversalLeadContext) {
  return canonical({
    ...context,
    roles: context.roles.map(canonical).sort(),
    grants: context.grants.map(canonical).sort(),
    entitlements: [...context.entitlements].sort(),
    industryKeys: [...context.industryKeys].sort(),
  });
}
function requirePurpose(
  context: UniversalLeadContext,
  input: UniversalLeadEditAdmissionRequest,
) {
  if (
    context.userId !== input.scope.userId ||
    context.organizationId !== input.scope.organizationId ||
    !canAccess(context, {
      organizationId: input.scope.organizationId,
      permission: 'lead.view',
      moduleKey: 'crm',
    }) ||
    (input.purpose === 'command' &&
      !canAccess(context, {
        organizationId: input.scope.organizationId,
        permission: 'lead.manage',
        moduleKey: 'crm',
      }))
  )
    throw new DomainError('FORBIDDEN');
}
class AdmissionRpcError extends Error {
  readonly code: string | undefined;

  constructor(code?: string) {
    super('Fresh lead edit admission is unavailable');
    this.code = code;
  }
}
async function observe(
  services: UniversalServices,
  expected: UniversalLeadEditAdmissionRequest,
): Promise<UniversalLeadEditAdmission> {
  const result = await services.client.rpc('universal_lead_edit_admission', {
    p_org: expected.scope.organizationId,
    p_lead: expected.leadId,
    p_purpose: expected.purpose,
  });
  if (result.error) throw new AdmissionRpcError(result.error.code);
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES
  )
    throw new AdmissionRpcError('54000');
  return decodeUniversalLeadEditAdmission(
    {
      ...universalLeadEditAdmissionRpcSchema.parse(result.data),
      requestId: expected.requestId,
    },
    expected,
  );
}

/** A fixed fresh observation only. It never queues, commits or recovers a
 * submission, and cannot change a read workspace into an edit workspace. */
export async function universalLeadEditAdmission(request: Request) {
  try {
    const enrolled = requireEditStaging();
    const parsed = inputSchema.safeParse(universalQuery(request, queryKeys));
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const input = parsed.data;
    if (!enrolled.includes(input.organizationId))
      throw new DomainError('FORBIDDEN');
    const services = await universalServices(request);
    const expected: UniversalLeadEditAdmissionRequest = {
      version: 1,
      requestId: input.requestId,
      scope: { userId: services.user.id, organizationId: input.organizationId },
      leadId: input.leadId,
      purpose: input.purpose,
    };
    const before = universalLeadContextSchema.parse(
      await universalOrganization(services, input.organizationId),
    );
    requirePurpose(before, expected);
    const issued = await observe(services, expected);
    if (
      contextIdentity(before) !==
      contextIdentity(issued.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');

    // Verify the provider and canonical authority again after the complete
    // read. Comparing all issuance identity fields catches row/branch/raw
    // baseline changes even if an upstream writer failed to advance version.
    const current = await universalServices(request);
    if (current.user.id !== expected.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = universalLeadContextSchema.parse(
      await universalOrganization(current, input.organizationId),
    );
    requirePurpose(after, expected);
    const latest = await observe(current, expected);
    if (
      contextIdentity(after) !== contextIdentity(before) ||
      !sameUniversalLeadEditAdmissionIdentity(issued, latest) ||
      Date.parse(latest.authority.observedAt) <
        Date.parse(issued.authority.observedAt) ||
      Date.parse(latest.authority.observedAt) >=
        Date.parse(issued.authority.expiresAt)
    )
      throw new DomainError('CONFLICT');
    // Never replace the first observation or extend its original deadline.
    return universalJson(issued);
  } catch (error) {
    if (error instanceof AdmissionRpcError) {
      if (error.code === '42501')
        return universalFailure(new DomainError('FORBIDDEN'));
      if (error.code === 'PGRST301')
        return universalFailure(new DomainError('UNAUTHENTICATED'));
      if (error.code === '40001')
        return universalJson({ error: 'ADMISSION_CHANGED' }, 409);
      if (error.code === '54000')
        return universalJson({ error: 'ADMISSION_TOO_LARGE' }, 413);
      if (error.code?.startsWith('22'))
        return universalJson({ error: 'ADMISSION_UNSUPPORTED' }, 422);
    }
    if (error instanceof DomainError && error.code === 'CONFLICT')
      return universalJson({ error: 'ADMISSION_CHANGED' }, 409);
    return universalFailure(error);
  }
}
