import { z } from 'zod';
import {
  UNIVERSAL_LEAD_AUTHORITY_MAX_SECONDS,
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
  UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS,
  UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES,
  universalLeadAuthoritySchema,
  universalLeadIdentitySchema,
  universalLeadRecordSchema,
  universalLeadScopeSchema,
  universalLeadSnapshotRpcSchema,
  type UniversalLeadScope,
} from './universal-lead-snapshot';

// Proposed read-v2 wire contract only. No server issuer, transport, workspace
// admission or delta worker is enabled by parsing an object with these schemas.
export const UNIVERSAL_LEAD_READ_V2_MAX_BYTES =
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES;
export const UNIVERSAL_LEAD_READ_V2_ROW_MAX_BYTES =
  UNIVERSAL_LEAD_SNAPSHOT_ROW_MAX_BYTES;
export const UNIVERSAL_LEAD_READ_V2_SNAPSHOT_MAX_ROWS =
  UNIVERSAL_LEAD_SNAPSHOT_MAX_ROWS;
export const UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES = 200;

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const universalLeadReadV2RevisionSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .pipe(z.string().refine((value) => BigInt(value) <= 9223372036854775807n));
export const universalLeadReadV2CursorSchema = z
  .object({
    generation: universalLeadIdentitySchema,
    revision: universalLeadReadV2RevisionSchema,
  })
  .strict();
export const universalLeadReadV2EpochsSchema = z
  .object({
    // Opaque digest of the reviewed server authorization guard tuple. It is
    // not a signature, a credential or evidence that a saved object is fresh.
    authorization: fingerprint,
    staging: universalLeadIdentitySchema,
  })
  .strict();
export const universalLeadReadV2AuthoritySchema = universalLeadAuthoritySchema
  .extend({
    issuer: z.literal('business-os/universal-lead-read-v2'),
    epochs: universalLeadReadV2EpochsSchema,
  })
  .strict();
export const universalLeadReadV2ExpectedSchema = z
  .object({
    cursor: universalLeadReadV2CursorSchema,
    authorityFingerprint: fingerprint,
    epochs: universalLeadReadV2EpochsSchema,
  })
  .strict();
const limit = z
  .number()
  .int()
  .min(1)
  .max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES);
export const universalLeadReadV2BootstrapRequestSchema = z
  .object({
    version: z.literal(2),
    requestId: universalLeadIdentitySchema,
    scope: universalLeadScopeSchema,
  })
  .strict();
export const universalLeadReadV2DeltaRequestSchema =
  universalLeadReadV2BootstrapRequestSchema
    .extend({ expected: universalLeadReadV2ExpectedSchema, limit })
    .strict();

export const universalLeadReadV2BootstrapRpcSchema =
  universalLeadSnapshotRpcSchema
    .extend({
      version: z.literal(2),
      authority: universalLeadReadV2AuthoritySchema,
    })
    .strict();
export const universalLeadReadV2BootstrapHttpSchema =
  universalLeadReadV2BootstrapRpcSchema
    .extend({ requestId: universalLeadIdentitySchema })
    .strict();

const change = z
  .object({
    recordId: universalLeadIdentitySchema,
    revision: universalLeadReadV2RevisionSchema.refine(
      (value) => value !== '0',
    ),
    action: z.enum(['upsert', 'delete']),
  })
  .strict();
const deltaPage = z
  .object({
    kind: z.literal('delta'),
    domain: z.literal('lead'),
    projection: z.literal('lead-root-v1'),
    // Completeness applies only to the bounded cursor interval. Deletion
    // authority applies only to explicit tombstones, never absent page rows.
    complete: z.literal(true),
    deletionsAuthoritative: z.literal(true),
    cursor: universalLeadReadV2CursorSchema,
    headRevision: universalLeadReadV2RevisionSchema,
    floorRevision: universalLeadReadV2RevisionSchema,
    hasMore: z.boolean(),
    changeCount: z
      .number()
      .int()
      .min(0)
      .max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES),
    changes: z.array(change).max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES),
    recordCount: z
      .number()
      .int()
      .min(0)
      .max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES),
    records: z
      .array(universalLeadRecordSchema)
      .max(UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES),
  })
  .strict();
const resetPage = z
  .object({
    kind: z.literal('reset-required'),
    domain: z.literal('lead'),
    projection: z.literal('lead-root-v1'),
    complete: z.literal(false),
    deletionsAuthoritative: z.literal(false),
    reason: z.enum([
      'authority-changed',
      'generation-changed',
      'retention-floor',
      'cursor-ahead',
      'feed-unavailable',
      'projection-inconsistent',
    ]),
    observedCursor: universalLeadReadV2CursorSchema.nullable(),
    floorRevision: universalLeadReadV2RevisionSchema.nullable(),
  })
  .strict();
export const universalLeadReadV2DeltaRpcSchema = z
  .object({
    version: z.literal(2),
    scope: universalLeadScopeSchema,
    authority: universalLeadReadV2AuthoritySchema,
    expected: universalLeadReadV2ExpectedSchema,
    limit,
    delta: z.discriminatedUnion('kind', [deltaPage, resetPage]),
  })
  .strict();
export const universalLeadReadV2DeltaHttpSchema =
  universalLeadReadV2DeltaRpcSchema
    .extend({ requestId: universalLeadIdentitySchema })
    .strict();

export type UniversalLeadReadV2Epochs = z.infer<
  typeof universalLeadReadV2EpochsSchema
>;
export type UniversalLeadReadV2Authority = z.infer<
  typeof universalLeadReadV2AuthoritySchema
>;
export type UniversalLeadReadV2Expected = z.infer<
  typeof universalLeadReadV2ExpectedSchema
>;
export type UniversalLeadReadV2BootstrapRequest = z.infer<
  typeof universalLeadReadV2BootstrapRequestSchema
>;
export type UniversalLeadReadV2DeltaRequest = z.infer<
  typeof universalLeadReadV2DeltaRequestSchema
>;
export type UniversalLeadReadV2Bootstrap = z.infer<
  typeof universalLeadReadV2BootstrapHttpSchema
>;
export type UniversalLeadReadV2Delta = z.infer<
  typeof universalLeadReadV2DeltaHttpSchema
>;

function invalid(): never {
  throw new TypeError('Invalid universal lead read-v2 response');
}
function byteLength(value: unknown): number {
  try {
    const text = JSON.stringify(value);
    if (typeof text !== 'string') return invalid();
    return new TextEncoder().encode(text).byteLength;
  } catch {
    return invalid();
  }
}
function sameScope(actual: UniversalLeadScope, expected: UniversalLeadScope) {
  return (
    actual.userId === expected.userId &&
    actual.organizationId === expected.organizationId
  );
}
function sameEpochs(
  actual: UniversalLeadReadV2Epochs,
  expected: UniversalLeadReadV2Epochs,
) {
  return (
    actual.authorization === expected.authorization &&
    actual.staging === expected.staging
  );
}
function sameExpected(
  actual: UniversalLeadReadV2Expected,
  expected: UniversalLeadReadV2Expected,
) {
  return (
    actual.cursor.generation === expected.cursor.generation &&
    actual.cursor.revision === expected.cursor.revision &&
    actual.authorityFingerprint === expected.authorityFingerprint &&
    sameEpochs(actual.epochs, expected.epochs)
  );
}
function validateAuthority(
  grant: UniversalLeadReadV2Authority,
  scope: UniversalLeadScope,
) {
  const observed = Date.parse(grant.observedAt);
  const expires = Date.parse(grant.expiresAt);
  if (
    !sameScope(grant.scope, scope) ||
    !sameScope(grant.context, scope) ||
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
      expires > Date.parse(grant.nextEntitlementTransitionAt))
  )
    return invalid();
}
function validateRows(
  records: z.infer<typeof universalLeadRecordSchema>[],
  scope: UniversalLeadScope,
) {
  for (const record of records) {
    if (
      record.organization_id !== scope.organizationId ||
      byteLength(record) > UNIVERSAL_LEAD_READ_V2_ROW_MAX_BYTES
    )
      return invalid();
  }
}

/** Validates a fresh authority observation's contract without issuing access. */
export function decodeUniversalLeadReadV2Authority(
  raw: unknown,
  expectedScope: UniversalLeadScope,
): UniversalLeadReadV2Authority {
  const scope = universalLeadScopeSchema.safeParse(expectedScope);
  if (!scope.success || byteLength(raw) > UNIVERSAL_LEAD_READ_V2_MAX_BYTES)
    return invalid();
  const parsed = universalLeadReadV2AuthoritySchema.safeParse(raw);
  if (!parsed.success) return invalid();
  validateAuthority(parsed.data, scope.data);
  return parsed.data;
}

/** Fresh authenticated I/O, lifecycle fences and a reviewed v2 issuer are
 * separate prerequisites. This function creates no local access capability. */
export function decodeUniversalLeadReadV2Bootstrap(
  raw: unknown,
  expectedRequest: UniversalLeadReadV2BootstrapRequest,
): UniversalLeadReadV2Bootstrap {
  const input =
    universalLeadReadV2BootstrapRequestSchema.safeParse(expectedRequest);
  if (!input.success || byteLength(raw) > UNIVERSAL_LEAD_READ_V2_MAX_BYTES)
    return invalid();
  const parsed = universalLeadReadV2BootstrapHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const response = parsed.data;
  const request = input.data;
  if (
    response.requestId !== request.requestId ||
    !sameScope(response.scope, request.scope)
  )
    return invalid();
  validateAuthority(response.authority, request.scope);
  const snapshot = response.snapshot;
  if (
    snapshot.recordCount !== snapshot.records.length ||
    BigInt(snapshot.floorRevision) > BigInt(snapshot.cursor.revision)
  )
    return invalid();
  validateRows(snapshot.records, request.scope);
  let previous = '';
  for (const row of snapshot.records) {
    if (row.id <= previous) return invalid();
    previous = row.id;
  }
  return response;
}

/** The feed retains the latest head for each root, not every historical
 * event. A reset has no rows and cannot advance a persisted cursor. */
export function decodeUniversalLeadReadV2Delta(
  raw: unknown,
  expectedRequest: UniversalLeadReadV2DeltaRequest,
): UniversalLeadReadV2Delta {
  const input =
    universalLeadReadV2DeltaRequestSchema.safeParse(expectedRequest);
  if (!input.success || byteLength(raw) > UNIVERSAL_LEAD_READ_V2_MAX_BYTES)
    return invalid();
  const parsed = universalLeadReadV2DeltaHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const response = parsed.data;
  const request = input.data;
  if (
    response.requestId !== request.requestId ||
    !sameScope(response.scope, request.scope) ||
    response.limit !== request.limit ||
    !sameExpected(response.expected, request.expected)
  )
    return invalid();
  validateAuthority(response.authority, request.scope);
  const authorityMatches =
    response.authority.fingerprint === request.expected.authorityFingerprint &&
    sameEpochs(response.authority.epochs, request.expected.epochs);
  const expected = request.expected.cursor;
  const after = BigInt(expected.revision);
  const page = response.delta;
  if (page.kind === 'reset-required') {
    if ((page.observedCursor === null) !== (page.floorRevision === null))
      return invalid();
    if (
      page.observedCursor &&
      page.floorRevision !== null &&
      BigInt(page.floorRevision) > BigInt(page.observedCursor.revision)
    )
      return invalid();
    if (page.reason === 'authority-changed') {
      if (authorityMatches) return invalid();
      return response;
    }
    if (!authorityMatches) return invalid();
    if (page.reason === 'feed-unavailable') {
      if (page.observedCursor !== null) return invalid();
      return response;
    }
    if (page.observedCursor === null || page.floorRevision === null)
      return invalid();
    if (page.reason === 'generation-changed') {
      if (page.observedCursor.generation === expected.generation)
        return invalid();
      return response;
    }
    if (page.observedCursor.generation !== expected.generation)
      return invalid();
    const head = BigInt(page.observedCursor.revision);
    const floor = BigInt(page.floorRevision);
    if (
      page.reason === 'retention-floor'
        ? after >= floor
        : page.reason === 'cursor-ahead'
          ? after <= head
          : after < floor || after > head
    )
      return invalid();
    return response;
  }

  const head = BigInt(page.headRevision);
  const next = BigInt(page.cursor.revision);
  if (
    !authorityMatches ||
    page.cursor.generation !== expected.generation ||
    BigInt(page.floorRevision) > after ||
    after > head ||
    next < after ||
    next > head ||
    page.changeCount !== page.changes.length ||
    page.changeCount > request.limit ||
    page.recordCount !== page.records.length ||
    (page.hasMore && page.changeCount !== request.limit)
  )
    return invalid();
  let previous = after;
  const ids = new Set<string>();
  const upserts: string[] = [];
  for (const item of page.changes) {
    const revision = BigInt(item.revision);
    if (ids.has(item.recordId) || revision <= previous || revision > head)
      return invalid();
    ids.add(item.recordId);
    previous = revision;
    if (item.action === 'upsert') upserts.push(item.recordId);
  }
  if (page.hasMore) {
    if (next !== previous || next >= head) return invalid();
  } else if (next !== head || previous !== head) return invalid();
  if (page.recordCount !== upserts.length) return invalid();
  validateRows(page.records, request.scope);
  for (let index = 0; index < upserts.length; index++) {
    if (page.records[index]?.id !== upserts[index]) return invalid();
  }
  return response;
}
