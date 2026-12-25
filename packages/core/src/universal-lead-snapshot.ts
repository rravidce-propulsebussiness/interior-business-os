import { z } from 'zod';

// Portable wire contract only. Parsing a saved object does not grant workspace access.
export const UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS = 5000;
export const UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES = 65536;
export const UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES = 2097152;
export const UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS = 86400;

export const universalLeadIdentitySchema = z
  .uuid()
  .refine((value) => value === value.toLowerCase());
const instant = z.iso.datetime({ offset: true });
const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
export const universalLeadScopeSchema = z
  .object({
    userId: universalLeadIdentitySchema,
    organizationId: universalLeadIdentitySchema,
  })
  .strict();
const grantScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('organization') }).strict(),
  z
    .object({
      kind: z.literal('branch'),
      branchId: universalLeadIdentitySchema,
    })
    .strict(),
]);
export const universalLeadContextSchema = z
  .object({
    userId: universalLeadIdentitySchema,
    organizationId: universalLeadIdentitySchema,
    membershipId: universalLeadIdentitySchema,
    membershipStatus: z.literal('active'),
    roles: z
      .array(
        z
          .object({
            id: universalLeadIdentitySchema,
            name: z.string().min(1).max(256),
            branchId: universalLeadIdentitySchema.nullable(),
          })
          .strict(),
      )
      .max(1000),
    grants: z
      .array(
        z
          .object({
            permission: z.string().min(1).max(256),
            scope: grantScope,
          })
          .strict(),
      )
      .max(2000),
    entitlements: z.array(z.string().min(1).max(256)).max(300),
    industryKeys: z.array(z.string().min(1).max(256)).max(100),
  })
  .strict();
export const universalLeadAuthoritySchema = z
  .object({
    issuer: z.literal('business-os/universal-lead-read-v1'),
    scope: universalLeadScopeSchema,
    context: universalLeadContextSchema,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    epochs: z
      .object({
        tenant: universalLeadIdentitySchema,
        global: universalLeadIdentitySchema,
        staging: universalLeadIdentitySchema,
      })
      .strict(),
    observedAt: instant,
    expiresAt: instant,
    nextEntitlementTransitionAt: instant.nullable(),
    capabilities: z.tuple([
      z
        .object({
          domain: z.literal('lead'),
          projection: z.literal('lead-root-v1'),
          scope: z.object({ kind: z.literal('organization') }).strict(),
          read: z.literal(true),
        })
        .strict(),
    ]),
  })
  .strict();
export const universalLeadRecordSchema = z
  .object({
    id: universalLeadIdentitySchema,
    organization_id: universalLeadIdentitySchema,
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    updated_at: instant,
    lead_number: z.string(),
    name: z.string(),
    phone: z.string(),
    email: z.string(),
    location: z.string(),
    lifecycle: z.string(),
    stage_id: universalLeadIdentitySchema,
    source_id: universalLeadIdentitySchema,
    assigned_to: universalLeadIdentitySchema.nullable(),
    branch_id: universalLeadIdentitySchema.nullable(),
    priority: z.string(),
    next_follow_up_at: instant.nullable(),
    notes: z.string(),
  })
  .strict();
export const universalLeadSnapshotRpcSchema = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    authority: universalLeadAuthoritySchema,
    snapshot: z
      .object({
        kind: z.literal('snapshot'),
        domain: z.literal('lead'),
        projection: z.literal('lead-root-v1'),
        complete: z.literal(true),
        deletionsAuthoritative: z.literal(true),
        cursor: z
          .object({ generation: universalLeadIdentitySchema, revision })
          .strict(),
        floorRevision: revision,
        recordCount: z
          .number()
          .int()
          .min(0)
          .max(UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS),
        records: z
          .array(universalLeadRecordSchema)
          .max(UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS),
      })
      .strict(),
  })
  .strict();

export const universalLeadSnapshotHttpSchema = universalLeadSnapshotRpcSchema
  .extend({ requestId: universalLeadIdentitySchema })
  .strict();
export type UniversalLeadScope = z.infer<typeof universalLeadScopeSchema>;
export type UniversalLeadContext = z.infer<typeof universalLeadContextSchema>;
export type UniversalLeadAuthority = z.infer<
  typeof universalLeadAuthoritySchema
>;
export type UniversalLeadRecord = z.infer<typeof universalLeadRecordSchema>;
export type UniversalLeadSnapshot = z.infer<
  typeof universalLeadSnapshotHttpSchema
>;

function invalid(): never {
  throw new TypeError('Invalid universal lead snapshot');
}

/** Strict read contract, not an authority issuer. Only a fresh authenticated
 * transport may use this decoded result to create an in-memory admission. */
export function decodeUniversalLeadSnapshot(
  raw: unknown,
  expectedScope: UniversalLeadScope,
  requestId: string,
): UniversalLeadSnapshot {
  if (
    !universalLeadScopeSchema.safeParse(expectedScope).success ||
    !universalLeadIdentitySchema.safeParse(requestId).success
  )
    return invalid();
  const bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).byteLength;
  try {
    if (bytes(raw) > UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES) return invalid();
  } catch {
    return invalid();
  }
  const parsed = universalLeadSnapshotHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const response = parsed.data;
  const sameScope = (scope: UniversalLeadScope) =>
    scope.userId === expectedScope.userId &&
    scope.organizationId === expectedScope.organizationId;
  const grant = response.authority;
  const snapshot = response.snapshot;
  const observed = Date.parse(grant.observedAt);
  const expires = Date.parse(grant.expiresAt);
  if (
    response.requestId !== requestId ||
    !sameScope(response.scope) ||
    !sameScope(grant.scope) ||
    !sameScope(grant.context) ||
    !grant.context.entitlements.includes('crm') ||
    !grant.context.grants.some(
      (item) =>
        item.permission === 'lead.view' && item.scope.kind === 'organization',
    ) ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    !Number.isSafeInteger(expires) ||
    expires <= observed ||
    expires - observed > UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS * 1000 ||
    (grant.nextEntitlementTransitionAt !== null &&
      expires > Date.parse(grant.nextEntitlementTransitionAt)) ||
    snapshot.recordCount !== snapshot.records.length ||
    BigInt(snapshot.floorRevision) > BigInt(snapshot.cursor.revision)
  )
    return invalid();
  let previous = '';
  for (const row of snapshot.records) {
    if (
      row.organization_id !== expectedScope.organizationId ||
      row.id <= previous ||
      bytes(row) > UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES
    )
      return invalid();
    previous = row.id;
  }
  return response;
}
