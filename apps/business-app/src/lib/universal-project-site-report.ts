import 'server-only';
import {
  universalLeadContextSchema,
  universalLeadIdentitySchema,
  type UniversalLeadContext,
} from '@business-os/core/universal-lead-snapshot';
import { DomainError } from '@business-os/shared';
import { UniversalBodyError } from './universal-json-body';
import { ProjectSiteReportRpcError } from './project-site-report-executor';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  type UniversalServices,
} from './universal-request';

export function requireUniversalSiteReportStaging(organizationId?: string) {
  requireUniversalStaging();
  if (process.env.BUSINESS_OS_UNIVERSAL_SITE_REPORT_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
  const ids =
    process.env.BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS?.split(
      ',',
    ).map((value) => value.trim()) ?? [];
  if (
    !ids.length ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !universalLeadIdentitySchema.safeParse(id).success)
  )
    throw new DomainError('INTERNAL_ERROR');
  if (organizationId !== undefined && !ids.includes(organizationId))
    throw new DomainError('FORBIDDEN');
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
export function projectSiteReportContextIdentity(
  context: UniversalLeadContext,
) {
  return canonical({
    ...context,
    roles: context.roles.map(canonical).sort(),
    grants: context.grants.map(canonical).sort(),
    entitlements: [...context.entitlements].sort(),
    industryKeys: [...context.industryKeys].sort(),
  });
}
export async function freshProjectSiteReportOrganization(
  services: UniversalServices,
  scope: { userId: string; organizationId: string },
) {
  requireUniversalSiteReportStaging(scope.organizationId);
  if (services.user.id !== scope.userId)
    throw new DomainError('UNAUTHENTICATED');
  const context = universalLeadContextSchema.parse(
    await universalOrganization(services, scope.organizationId),
  );
  if (
    context.userId !== scope.userId ||
    context.organizationId !== scope.organizationId
  )
    throw new DomainError('FORBIDDEN');
  requireUniversalSiteReportStaging(scope.organizationId);
  return context;
}
export function universalProjectSiteReportFailure(error: unknown) {
  if (error instanceof UniversalBodyError)
    return universalJson({ error: error.code }, error.status);
  if (error instanceof ProjectSiteReportRpcError) {
    if (error.code === '54000')
      return universalJson({ error: 'ADMISSION_TOO_LARGE' }, 413);
    if (error.code === '42501')
      return universalFailure(new DomainError('FORBIDDEN'));
    if (error.code === 'PGRST301')
      return universalFailure(new DomainError('UNAUTHENTICATED'));
    if (error.code === '40001' || error.code === '23505')
      return universalJson({ error: 'CONTEXT_CHANGED' }, 409);
    if (error.code?.startsWith('22') || error.code === 'P0001')
      return universalJson({ error: 'VALIDATION_FAILED' }, 422);
  }
  if (error instanceof DomainError && error.code === 'CONFLICT')
    return universalJson({ error: 'CONTEXT_CHANGED' }, 409);
  return universalFailure(error);
}
