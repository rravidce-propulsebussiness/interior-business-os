import 'server-only';
import { canAccess } from '@business-os/auth';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  decodeUniversalLeadReadV2Authority,
  decodeUniversalLeadReadV2Bootstrap,
  decodeUniversalLeadReadV2Delta,
  universalLeadReadV2BootstrapRpcSchema,
  universalLeadReadV2DeltaRpcSchema,
  universalLeadReadV2RevisionSchema,
  UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES,
  type UniversalLeadReadV2Bootstrap,
  type UniversalLeadReadV2Delta,
} from '@business-os/core/universal-lead-read-v2';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadContextSchema,
  type UniversalLeadContext,
  type UniversalLeadScope,
} from '@business-os/core/universal-lead-snapshot';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from './universal-request';

const bootstrapInput = z
  .object({ organizationId: uuid, requestId: uuid })
  .strict();
const deltaInput = bootstrapInput
  .extend({
    generation: uuid,
    afterRevision: universalLeadReadV2RevisionSchema,
    authorityFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    authorizationEpoch: z.string().regex(/^[a-f0-9]{64}$/),
    stagingEpoch: uuid,
    limit: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .transform(Number)
      .pipe(
        z.number().int().min(1).max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES),
      )
      .default(100),
  })
  .strict();
const bootstrapKeys = ['organizationId', 'requestId'] as const;
const deltaKeys = [
  ...bootstrapKeys,
  'generation',
  'afterRevision',
  'authorityFingerprint',
  'authorizationEpoch',
  'stagingEpoch',
  'limit',
] as const;

class ReadBoundError extends Error {}
function rpc<T>(result: {
  data: T | null;
  error: { code?: string } | null;
}): T {
  if (result.error) {
    if (result.error.code === '54000') throw new ReadBoundError();
    throw new DomainError(
      result.error.code === '42501'
        ? 'FORBIDDEN'
        : result.error.code === '40001'
          ? 'CONFLICT'
          : 'INTERNAL_ERROR',
    );
  }
  if (result.data === null) throw new DomainError('INTERNAL_ERROR');
  return result.data;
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
function requireLead(context: UniversalLeadContext, scope: UniversalLeadScope) {
  if (
    context.userId !== scope.userId ||
    context.organizationId !== scope.organizationId ||
    !canAccess(context, {
      organizationId: scope.organizationId,
      permission: 'lead.view',
      moduleKey: 'crm',
    })
  )
    throw new DomainError('FORBIDDEN');
}
function failure(error: unknown) {
  if (error instanceof ReadBoundError)
    return universalJson({ error: 'READ_TOO_LARGE' }, 413);
  if (error instanceof DomainError && error.code === 'CONFLICT')
    return universalJson({ error: 'READ_CHANGED' }, 409);
  return universalFailure(error);
}

async function finish(
  request: Request,
  scope: UniversalLeadScope,
  before: UniversalLeadContext,
  response: UniversalLeadReadV2Bootstrap | UniversalLeadReadV2Delta,
) {
  const original = response.authority;
  if (contextIdentity(before) !== contextIdentity(original.context))
    throw new DomainError('CONFLICT');
  // Fresh provider verification and authority checks discard an observation
  // revoked during the read. Never replace its original database deadline.
  const services = await universalServices(request);
  if (services.user.id !== scope.userId)
    throw new DomainError('UNAUTHENTICATED');
  const context = universalLeadContextSchema.parse(
    await universalOrganization(services, scope.organizationId),
  );
  requireLead(context, scope);
  const latest = decodeUniversalLeadReadV2Authority(
    rpc(
      await services.client.rpc('universal_lead_read_v2_authority', {
        p_org: scope.organizationId,
      }),
    ),
    scope,
  );
  if (
    latest.fingerprint !== original.fingerprint ||
    canonical(latest.epochs) !== canonical(original.epochs) ||
    contextIdentity(context) !== contextIdentity(original.context) ||
    contextIdentity(latest.context) !== contextIdentity(original.context) ||
    Date.parse(latest.observedAt) < Date.parse(original.observedAt) ||
    Date.parse(latest.observedAt) >= Date.parse(original.expiresAt)
  )
    throw new DomainError('CONFLICT');
  return universalJson(response);
}

/** Independent versioned read lane; does not issue client admission or writes. */
export async function universalLeadReadV2Snapshot(request: Request) {
  try {
    requireUniversalStaging();
    const input = bootstrapInput.safeParse(
      universalQuery(request, bootstrapKeys),
    );
    if (!input.success) throw new DomainError('VALIDATION_FAILED');
    const services = await universalServices(request);
    const scope = {
      userId: services.user.id,
      organizationId: input.data.organizationId,
    };
    const before = universalLeadContextSchema.parse(
      await universalOrganization(services, scope.organizationId),
    );
    requireLead(before, scope);
    const raw = rpc(
      await services.client.rpc('universal_lead_read_v2_snapshot', {
        p_org: scope.organizationId,
      }),
    );
    const value = decodeUniversalLeadReadV2Bootstrap(
      {
        ...universalLeadReadV2BootstrapRpcSchema.parse(raw),
        requestId: input.data.requestId,
      },
      { version: 2, requestId: input.data.requestId, scope },
    );
    return await finish(request, scope, before, value);
  } catch (error) {
    return failure(error);
  }
}

/** Latest-root changes with exact expected epoch/cursor; reset carries no rows. */
export async function universalLeadReadV2Delta(request: Request) {
  try {
    requireUniversalStaging();
    const input = deltaInput.safeParse(universalQuery(request, deltaKeys));
    if (!input.success) throw new DomainError('VALIDATION_FAILED');
    const services = await universalServices(request);
    const scope = {
      userId: services.user.id,
      organizationId: input.data.organizationId,
    };
    const before = universalLeadContextSchema.parse(
      await universalOrganization(services, scope.organizationId),
    );
    requireLead(before, scope);
    const expected = {
      cursor: {
        generation: input.data.generation,
        revision: input.data.afterRevision,
      },
      authorityFingerprint: input.data.authorityFingerprint,
      epochs: {
        authorization: input.data.authorizationEpoch,
        staging: input.data.stagingEpoch,
      },
    };
    const raw = rpc(
      await services.client.rpc('universal_lead_read_v2_delta', {
        p_org: scope.organizationId,
        p_expected: expected,
        p_limit: input.data.limit,
      }),
    );
    const value = decodeUniversalLeadReadV2Delta(
      {
        ...universalLeadReadV2DeltaRpcSchema.parse(raw),
        requestId: input.data.requestId,
      },
      {
        version: 2,
        requestId: input.data.requestId,
        scope,
        expected,
        limit: input.data.limit,
      },
    );
    return await finish(request, scope, before, value);
  } catch (error) {
    return failure(error);
  }
}
