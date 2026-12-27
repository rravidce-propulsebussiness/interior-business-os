import 'server-only';
import { canAccess } from '@business-os/auth';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from './universal-request';

import {
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
  UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES,
  UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS,
  universalLeadIdentitySchema as uuid,
  universalLeadContextSchema as contextSchema,
  universalLeadAuthoritySchema as authoritySchema,
  universalLeadSnapshotRpcSchema as snapshotSchema,
  type UniversalLeadScope as Scope,
  type UniversalLeadContext as Context,
  type UniversalLeadAuthority as Authority,
} from '@business-os/core/universal-lead-snapshot';
export {
  UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS,
  UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES,
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
  UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS,
} from '@business-os/core/universal-lead-snapshot';

const inputSchema = z
  .object({ organizationId: uuid, requestId: uuid })
  .strict();

function unavailable(): never {
  throw new DomainError('INTERNAL_ERROR');
}
function sameScope(actual: Scope, expected: Scope) {
  return (
    actual.userId === expected.userId &&
    actual.organizationId === expected.organizationId
  );
}
function bytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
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
function contextIdentity(context: Context) {
  return canonical({
    ...context,
    roles: context.roles.map(canonical).sort(),
    grants: context.grants.map(canonical).sort(),
    entitlements: [...context.entitlements].sort(),
    industryKeys: [...context.industryKeys].sort(),
  });
}
function requireLead(context: Context, scope: Scope) {
  if (
    !sameScope(context, scope) ||
    !canAccess(context, {
      organizationId: scope.organizationId,
      permission: 'lead.view',
      moduleKey: 'crm',
    })
  )
    throw new DomainError('FORBIDDEN');
}
function authority(raw: unknown, scope: Scope): Authority {
  const parsed = authoritySchema.safeParse(raw);
  if (!parsed.success) return unavailable();
  const value = parsed.data;
  if (!sameScope(value.scope, scope)) return unavailable();
  requireLead(value.context, scope);
  const observed = Date.parse(value.observedAt);
  const expiry = Date.parse(value.expiresAt);
  if (
    expiry <= observed ||
    expiry - observed > UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS * 1000 ||
    (value.nextEntitlementTransitionAt !== null &&
      expiry > Date.parse(value.nextEntitlementTransitionAt))
  )
    return unavailable();
  return value;
}
function rpc<T>(result: { data: T | null; error: { code?: string } | null }) {
  if (result.error)
    throw new DomainError(
      result.error.code === '42501'
        ? 'FORBIDDEN'
        : result.error.code === '40001'
          ? 'CONFLICT'
          : 'INTERNAL_ERROR',
    );
  if (result.data === null) return unavailable();
  return result.data;
}

/** Read-only, snapshot-only staging boundary. It does not open a workspace,
 * issue command permissions or reconstruct a lease from a client clock. */
export async function universalLeadSnapshot(request: Request) {
  try {
    requireUniversalStaging();
    const input = inputSchema.safeParse(
      universalQuery(request, ['organizationId', 'requestId']),
    );
    if (!input.success) throw new DomainError('VALIDATION_FAILED');
    const services = await universalServices(request);
    const scope = {
      userId: services.user.id,
      organizationId: input.data.organizationId,
    };
    const before = contextSchema.parse(
      await universalOrganization(services, scope.organizationId),
    );
    requireLead(before, scope);
    const raw = rpc(
      await services.client.rpc('universal_lead_snapshot', {
        p_org: scope.organizationId,
      }),
    );
    if (bytes(raw) > UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES) return unavailable();
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) return unavailable();
    const value = parsed.data;
    const grant = authority(value.authority, scope);
    if (
      !sameScope(value.scope, scope) ||
      contextIdentity(before) !== contextIdentity(grant.context) ||
      value.snapshot.recordCount !== value.snapshot.records.length ||
      BigInt(value.snapshot.floorRevision) >
        BigInt(value.snapshot.cursor.revision)
    )
      return unavailable();
    let previous = '';
    for (const record of value.snapshot.records) {
      if (
        record.organization_id !== scope.organizationId ||
        record.id <= previous ||
        bytes(record) > UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES
      )
        return unavailable();
      previous = record.id;
    }

    // A complete long-running read cannot renew a revoked identity or grant.
    // Provider verification and database authority are both fresh here. The
    // returned expiry remains the original database deadline, never extended.
    const latestServices = await universalServices(request);
    if (latestServices.user.id !== scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const latestContext = contextSchema.parse(
      await universalOrganization(latestServices, scope.organizationId),
    );
    requireLead(latestContext, scope);
    const latest = authority(
      rpc(
        await latestServices.client.rpc('universal_lead_authority', {
          p_org: scope.organizationId,
        }),
      ),
      scope,
    );
    if (
      latest.fingerprint !== grant.fingerprint ||
      canonical(latest.epochs) !== canonical(grant.epochs) ||
      contextIdentity(latestContext) !== contextIdentity(grant.context) ||
      contextIdentity(latest.context) !== contextIdentity(grant.context) ||
      Date.parse(latest.observedAt) < Date.parse(grant.observedAt) ||
      Date.parse(latest.observedAt) >= Date.parse(grant.expiresAt)
    )
      throw new DomainError('CONFLICT');
    const response = { ...value, requestId: input.data.requestId };
    if (bytes(response) > UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES)
      return unavailable();
    return universalJson(response);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'CONFLICT')
      return universalJson({ error: 'SNAPSHOT_CHANGED' }, 409);
    return universalFailure(error);
  }
}
