import 'server-only';
import { publicAuthOrigin } from '@business-os/auth/origin';
import { createAuthorization } from '@business-os/auth/service';
import { createRepository } from '@business-os/database/repository';
import { createVerifiedBearerDatabase } from '@business-os/database/server';
import { DomainError, idSchema } from '@business-os/shared';
import { ZodError } from 'zod';

export const universalPrivateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Authorization, Origin',
};

/** Deliberately unavailable in production until universal release acceptance.
 * A bearer token never enables an unfinished build against production data. */
export function requireUniversalStaging() {
  if (
    process.env.BUSINESS_OS_UNIVERSAL_STAGING_ENABLED !== 'true' ||
    !['staging', 'development'].includes(process.env.APP_ENV ?? '')
  )
    throw new DomainError('INTERNAL_ERROR');
  universalStagingOrganizations();
}

/** Environment labels alone do not prove that a shared Supabase project only
 * contains test tenants. Explicitly opt in reviewed staging organizations. */
export function universalStagingOrganizations() {
  const configured = process.env.BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS;
  const ids = configured?.split(',').map((value) => value.trim()) ?? [];
  if (
    ids.length === 0 ||
    ids.length > 100 ||
    ids.some((id) => !idSchema.safeParse(id).success) ||
    new Set(ids).size !== ids.length
  )
    throw new DomainError('INTERNAL_ERROR');
  return ids;
}

export function universalJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: universalPrivateHeaders });
}

export function universalFailure(error: unknown) {
  const code = error instanceof DomainError ? error.code : 'INTERNAL_ERROR';
  if (code === 'UNAUTHENTICATED') return universalJson({ error: code }, 401);
  if (code === 'FORBIDDEN') return universalJson({ error: code }, 403);
  if (code === 'VALIDATION_FAILED') return universalJson({ error: code }, 400);
  return universalJson({ error: 'UNAVAILABLE' }, 503);
}

export function universalQuery(request: Request, allowed: readonly string[]) {
  const query = new URL(request.url).searchParams;
  for (const key of query.keys()) {
    if (!allowed.includes(key) || query.getAll(key).length !== 1)
      throw new DomainError('VALIDATION_FAILED');
  }
  return Object.fromEntries(query);
}

export async function universalServices(request: Request) {
  requireUniversalStaging();
  // Mobile requests have no Origin. Browser callers must use the configured
  // public origin; forwarded-host headers are never an authorization input.
  const origin = request.headers.get('origin');
  if (
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    (origin !== null && origin !== publicAuthOrigin(request.url))
  )
    throw new DomainError('FORBIDDEN');
  const header = request.headers.get('authorization');
  const match =
    /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
      header ?? '',
    );
  if (!match?.[1] || match[1].length > 8192)
    throw new DomainError('UNAUTHENTICATED');
  const { client, user } = await createVerifiedBearerDatabase(match[1]);
  const repository = createRepository(client);
  const authorization = createAuthorization({
    ...repository,
    // The explicit provider verification above is valid only in this request.
    // It must not become a process cache or inherit a browser-auth session.
    user: async () => user,
  });
  return { client, user, authorization };
}

export type UniversalServices = Awaited<ReturnType<typeof universalServices>>;

export async function universalOrganization(
  services: UniversalServices,
  organizationId: string,
) {
  if (!universalStagingOrganizations().includes(organizationId))
    throw new DomainError('FORBIDDEN');
  try {
    return await services.authorization.requireOrganizationMembership(
      organizationId,
    );
  } catch (error) {
    // A missing/revoked membership may return no context. It never grants a
    // previous session's roles, permissions or organization selection.
    if (error instanceof ZodError) throw new DomainError('FORBIDDEN');
    throw error;
  }
}

export function universalDatabaseResult<T>(result: {
  data: T | null;
  error: { code?: string } | null;
}): T {
  if (result.error)
    throw new DomainError(
      result.error.code === '42501'
        ? 'FORBIDDEN'
        : result.error.code === 'PGRST301'
          ? 'UNAUTHENTICATED'
          : 'INTERNAL_ERROR',
    );
  if (result.data === null) throw new DomainError('INTERNAL_ERROR');
  return result.data;
}
