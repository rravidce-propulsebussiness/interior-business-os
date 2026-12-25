import 'server-only';
import { canAccess } from '@business-os/auth';
import {
  decodeUniversalLeadCreateAdmission,
  sameUniversalLeadCreateAdmissionIdentity,
  UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES,
  universalLeadCreateAdmissionRpcSchema,
  universalLeadCreateAdmissionRequestSchema,
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreateAdmissionRequest,
} from '@business-os/core/universal-lead-create-admission';
import { canonicalLeadCreateValue } from '@business-os/core/universal-lead-create';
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

const queryKeys = [
  'organizationId',
  'requestId',
  'draftId',
  'purpose',
] as const;
const queryBase = z.object({ organizationId: uuid, requestId: uuid }).strict();
const query = z.discriminatedUnion('purpose', [
  queryBase.extend({ purpose: z.literal('command'), draftId: uuid }),
  queryBase.extend({ purpose: z.literal('receipt-recovery'), draftId: uuid }),
  queryBase.extend({ purpose: z.literal('draft-directory') }),
  queryBase.extend({ purpose: z.literal('receipt-directory') }),
]);
export function requireLeadCreateStaging() {
  requireUniversalStaging();
  if (process.env.BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
  const ids =
    process.env.BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ORGANIZATION_IDS?.split(
      ',',
    ).map((value) => value.trim()) ?? [];
  if (
    !ids.length ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !uuid.safeParse(id).success)
  )
    throw new DomainError('INTERNAL_ERROR');
  return ids;
}
export function leadCreateContextIdentity(context: UniversalLeadContext) {
  return canonicalLeadCreateValue({
    ...context,
    roles: context.roles.map(canonicalLeadCreateValue).sort(),
    grants: context.grants.map(canonicalLeadCreateValue).sort(),
    entitlements: [...context.entitlements].sort(),
    industryKeys: [...context.industryKeys].sort(),
  });
}
export function requireLeadCreatePurpose(
  context: UniversalLeadContext,
  expected: UniversalLeadCreateAdmissionRequest,
) {
  if (
    context.userId !== expected.scope.userId ||
    context.organizationId !== expected.scope.organizationId ||
    !canAccess(context, {
      organizationId: expected.scope.organizationId,
      permission: 'lead.view',
      moduleKey: 'crm',
    }) ||
    ((expected.purpose === 'command' ||
      expected.purpose === 'draft-directory') &&
      !canAccess(context, {
        organizationId: expected.scope.organizationId,
        permission: 'lead.create',
        moduleKey: 'crm',
      }))
  )
    throw new DomainError('FORBIDDEN');
}
export class LeadCreateRpcError extends Error {
  constructor(readonly code?: string) {
    super('Scoped lead creation is unavailable');
  }
}
export async function observeLeadCreateAdmission(
  services: UniversalServices,
  expected: UniversalLeadCreateAdmissionRequest,
): Promise<UniversalLeadCreateAdmission> {
  const result = await services.client.rpc('universal_lead_create_admission', {
    p_org: expected.scope.organizationId,
    p_draft: 'draftId' in expected ? expected.draftId : null,
    p_purpose: expected.purpose,
  });
  if (result.error) throw new LeadCreateRpcError(result.error.code);
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES
  )
    throw new LeadCreateRpcError('54000');
  return decodeUniversalLeadCreateAdmission(
    {
      ...universalLeadCreateAdmissionRpcSchema.parse(result.data),
      requestId: expected.requestId,
    },
    expected,
  );
}
export function assertLeadCreateObservation(
  before: UniversalLeadCreateAdmission,
  after: UniversalLeadCreateAdmission,
) {
  if (
    !sameUniversalLeadCreateAdmissionIdentity(before, after) ||
    Date.parse(after.authority.observedAt) <
      Date.parse(before.authority.observedAt) ||
    Date.parse(after.authority.observedAt) >=
      Date.parse(before.authority.expiresAt) ||
    Date.parse(after.authority.expiresAt) <
      Date.parse(before.authority.expiresAt) ||
    Date.now() >= Date.parse(before.authority.expiresAt)
  )
    throw new DomainError('CONFLICT');
}
export function leadCreateFailure(error: unknown) {
  if (error instanceof LeadCreateRpcError) {
    if (error.code === '42501')
      return universalFailure(new DomainError('FORBIDDEN'));
    if (error.code === 'PGRST301')
      return universalFailure(new DomainError('UNAUTHENTICATED'));
    if (error.code === '40001' || error.code === '23505')
      return universalJson({ error: 'CREATE_CHANGED' }, 409);
    if (error.code === '54000')
      return universalJson({ error: 'CREATE_TOO_LARGE' }, 413);
    if (error.code?.startsWith('22') || error.code?.startsWith('23'))
      return universalJson({ error: 'CREATE_UNSUPPORTED' }, 422);
  }
  if (error instanceof DomainError && error.code === 'CONFLICT')
    return universalJson({ error: 'CREATE_CHANGED' }, 409);
  return universalFailure(error);
}

/** Explicit fresh capture observation. It returns no record snapshot, writes
 * no receipt and cannot turn a read parent into a generic create permission. */
export async function universalLeadCreateAdmission(request: Request) {
  try {
    const organizations = requireLeadCreateStaging();
    const parsed = query.safeParse(universalQuery(request, queryKeys));
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    if (!organizations.includes(parsed.data.organizationId))
      throw new DomainError('FORBIDDEN');
    const services = await universalServices(request);
    const expected = universalLeadCreateAdmissionRequestSchema.parse({
      version: 1,
      requestId: parsed.data.requestId,
      ...('draftId' in parsed.data ? { draftId: parsed.data.draftId } : {}),
      purpose: parsed.data.purpose,
      scope: {
        userId: services.user.id,
        organizationId: parsed.data.organizationId,
      },
    });
    const before = universalLeadContextSchema.parse(
      await universalOrganization(services, expected.scope.organizationId),
    );
    requireLeadCreatePurpose(before, expected);
    const issued = await observeLeadCreateAdmission(services, expected);
    if (
      leadCreateContextIdentity(before) !==
      leadCreateContextIdentity(issued.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');
    const current = await universalServices(request);
    if (current.user.id !== expected.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = universalLeadContextSchema.parse(
      await universalOrganization(current, expected.scope.organizationId),
    );
    requireLeadCreatePurpose(after, expected);
    const latest = await observeLeadCreateAdmission(current, expected);
    if (
      leadCreateContextIdentity(after) !== leadCreateContextIdentity(before) ||
      leadCreateContextIdentity(after) !==
        leadCreateContextIdentity(latest.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');
    assertLeadCreateObservation(issued, latest);
    return universalJson(issued);
  } catch (error) {
    return leadCreateFailure(error);
  }
}
