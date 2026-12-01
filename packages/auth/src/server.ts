import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  createServerDatabase,
  isSupabaseConfigured,
} from '@business-os/database/server';
import { createRepository } from '@business-os/database/repository';
import { DomainError } from '@business-os/shared';
import { createAuthorization } from './service';

const getServerServices = cache(async () => {
  if (!isSupabaseConfigured()) throw new DomainError('UNAUTHENTICATED');
  const client = await createServerDatabase();
  const repository = createRepository(client);
  return { client, repository, authorization: createAuthorization(repository) };
});

/** One Supabase auth context per server render; never reused across requests. */
export async function serverServices() {
  return getServerServices();
}
export async function pageServices() {
  if (!isSupabaseConfigured()) redirect('/login');
  const services = await serverServices();
  try {
    // Return the verified user with the request-scoped services, so pages do
    // not perform a second, potentially inconsistent authentication request.
    const user = await services.authorization.requireAuthenticatedUser();
    return { ...services, user };
  } catch (error) {
    if (error instanceof DomainError && error.code === 'UNAUTHENTICATED')
      redirect('/login');
    // A provider outage is not an expired login. Preserve the real failure.
    throw error;
  }
}
/**
 * The proxy strips caller-supplied scope headers and repopulates them from
 * the validated request URL. The database remains authoritative about both
 * membership and active custom hostname ownership.
 */
export async function workspaceScope() {
  if (process.env.BUSINESS_OS_TENANT_ROUTES_ENABLED !== 'true') return null;
  const request = await headers();
  const slug = request.get('x-business-os-workspace-slug');
  const host = request.get('x-business-os-workspace-host');
  if (slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 80)
    return { kind: 'slug' as const, value: slug };
  if (host && /^[a-z0-9.-]{4,253}$/.test(host))
    return { kind: 'hostname' as const, value: host };
  return null;
}

const getActiveOrganization = cache(async () => {
  const { authorization, repository, client } = await serverServices();
  const scope = await workspaceScope();
  let context: Awaited<
    ReturnType<typeof authorization.requireOrganizationMembership>
  > | null;
  if (scope?.kind === 'slug') {
    // Organization reads are limited by RLS to the authenticated member.
    const { data, error } = await client
      .from('organizations')
      .select('id')
      .eq('slug', scope.value)
      .maybeSingle();
    if (error || !data) throw new DomainError('FORBIDDEN');
    context = await authorization.requireOrganizationMembership(data.id);
  } else if (scope?.kind === 'hostname') {
    // A user-controlled Host cannot select a company unless a published,
    // verified and active domain claim maps to their active membership.
    const { data, error } = await client.rpc(
      'workspace_organization_for_hostname',
      { p_hostname: scope.value },
    );
    if (error || !data) throw new DomainError('FORBIDDEN');
    context = await authorization.requireOrganizationMembership(data);
  } else {
    const selected = (await cookies()).get('business-os-organization')?.value;
    if (selected) {
      context = await authorization.requireOrganizationMembership(selected);
    } else {
      const user = await authorization.requireAuthenticatedUser();
      const memberships = await repository.memberships();
      const first = memberships.find(
        (m) => m.user_id === user.id && m.status === 'active',
      );
      context = first
        ? await authorization.requireOrganizationMembership(
            first.organization_id,
          )
        : null;
    }
  }
  if (!context) return null;

  // Keep company workflow visibility compatible with older databases whose
  // organization_context RPC predates industryKeys. The membership is
  // already verified, so this tenant-scoped read is safe and authoritative.
  const links = await client
    .from('organization_industries')
    .select('industry_id')
    .eq('organization_id', context.organizationId);
  if (links.error || !links.data?.length)
    return { ...context, industryKeys: [] };
  const industries = await client
    .from('industries')
    .select('key')
    .in(
      'id',
      links.data.map((link) => link.industry_id),
    )
    .eq('status', 'active');
  return {
    ...context,
    industryKeys: industries.error
      ? []
      : industries.data.map((industry) => industry.key),
  };
});

export async function activeOrganization() {
  return getActiveOrganization();
}
