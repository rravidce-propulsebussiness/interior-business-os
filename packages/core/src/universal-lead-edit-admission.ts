import { z } from 'zod';
import {
  universalLeadEditBodySchema,
  UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION,
} from './universal-lead-edit';
import {
  decodeUniversalLeadReadV2Authority,
  universalLeadReadV2AuthoritySchema,
} from './universal-lead-read-v2';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema,
} from './universal-lead-snapshot';

// A fresh authenticated server observation is required. Parsing or saving this
// contract grants neither workspace access nor permission to replay a command.
export const UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_SECONDS = 300;
export const UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES = 262144;
export const universalLeadEditAdmissionPurposeSchema = z.enum([
  'command',
  'receipt-recovery',
]);
const instant = z.iso.datetime({ offset: true });
const recordScope = z
  .object({ kind: z.literal('record'), id: uuid, branchId: uuid.nullable() })
  .strict();
const capability = z
  .object({
    domain: z.literal('lead'),
    operation: z.literal('lead_edit'),
    scope: recordScope,
  })
  .strict();
const authority = z
  .object({
    issuer: z.literal('business-os/universal-lead-edit-admission-v1'),
    scope: universalLeadScopeSchema,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    readAuthority: universalLeadReadV2AuthoritySchema,
    editEnrollment: z
      .object({ generation: uuid, reviewedUntil: instant })
      .strict(),
    observedAt: instant,
    expiresAt: instant,
    target: z
      .object({
        leadId: uuid,
        branchId: uuid.nullable(),
        currentVersion: z.number().int().min(1).max(2147483647),
        lifecycle: z.enum(['open', 'won', 'lost', 'archived']),
      })
      .strict(),
  })
  .strict();
const command = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('command'),
    authority: authority.extend({
      capabilities: z.tuple([
        capability.extend({
          actions: z.tuple([
            z.literal('draft:read'),
            z.literal('draft:write'),
            z.literal('command:create'),
          ]),
          baseVersion: z
            .number()
            .int()
            .min(1)
            .max(UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION),
          fields: z.tuple([
            z.literal('name'),
            z.literal('phone'),
            z.literal('location'),
            z.literal('notes'),
          ]),
        }),
      ]),
    }),
    baseline: universalLeadEditBodySchema,
  })
  .strict();
const recovery = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('receipt-recovery'),
    authority: authority.extend({
      capabilities: z.tuple([
        capability.extend({ actions: z.tuple([z.literal('receipt:read')]) }),
      ]),
    }),
    baseline: z.null(),
  })
  .strict();
export const universalLeadEditAdmissionRpcSchema = z.discriminatedUnion(
  'purpose',
  [command, recovery],
);
export const universalLeadEditAdmissionHttpSchema = z.discriminatedUnion(
  'purpose',
  [command.extend({ requestId: uuid }), recovery.extend({ requestId: uuid })],
);
export const universalLeadEditAdmissionRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: uuid,
    scope: universalLeadScopeSchema,
    leadId: uuid,
    purpose: universalLeadEditAdmissionPurposeSchema,
  })
  .strict();
export type UniversalLeadEditAdmission = z.infer<
  typeof universalLeadEditAdmissionHttpSchema
>;
export type UniversalLeadEditAdmissionRequest = z.infer<
  typeof universalLeadEditAdmissionRequestSchema
>;
export type UniversalLeadEditAdmissionPurpose = z.infer<
  typeof universalLeadEditAdmissionPurposeSchema
>;

function invalid(): never {
  throw new TypeError('Invalid scoped lead edit admission');
}
function sameScope(
  left: UniversalLeadEditAdmission['scope'],
  right: UniversalLeadEditAdmission['scope'],
) {
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}

/** Checks the response contract only. The caller still owns verified I/O,
 * foreground/account retirement and a monotonic, non-renewable deadline. */
export function decodeUniversalLeadEditAdmission(
  raw: unknown,
  expected: UniversalLeadEditAdmissionRequest,
): UniversalLeadEditAdmission {
  const input = universalLeadEditAdmissionRequestSchema.safeParse(expected);
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(raw);
  } catch {
    return invalid();
  }
  if (
    !input.success ||
    encoded === undefined ||
    new TextEncoder().encode(encoded).byteLength >
      UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_BYTES
  )
    return invalid();
  const parsed = universalLeadEditAdmissionHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const value = parsed.data;
  const grant = value.authority;
  const target = grant.target;
  const allowed = grant.capabilities[0];
  const read = decodeUniversalLeadReadV2Authority(
    grant.readAuthority,
    input.data.scope,
  );
  const observed = Date.parse(grant.observedAt);
  const expires = Date.parse(grant.expiresAt);
  if (
    value.requestId !== input.data.requestId ||
    value.purpose !== input.data.purpose ||
    !sameScope(value.scope, input.data.scope) ||
    !sameScope(grant.scope, input.data.scope) ||
    target.leadId !== input.data.leadId ||
    allowed.scope.id !== target.leadId ||
    allowed.scope.branchId !== target.branchId ||
    grant.observedAt !== read.observedAt ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    !Number.isSafeInteger(expires) ||
    expires <= observed ||
    expires - observed > UNIVERSAL_LEAD_EDIT_ADMISSION_MAX_SECONDS * 1000 ||
    expires > Date.parse(read.expiresAt) ||
    expires > Date.parse(grant.editEnrollment.reviewedUntil)
  )
    return invalid();
  if (value.purpose === 'command') {
    if (
      value.baseline.leadId !== target.leadId ||
      value.baseline.baseVersion !== target.currentVersion ||
      value.authority.capabilities[0].baseVersion !== target.currentVersion ||
      target.lifecycle === 'archived' ||
      !read.context.grants.some(
        (item) =>
          item.permission === 'lead.manage' &&
          item.scope.kind === 'organization',
      )
    )
      return invalid();
  }
  return value;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(object)
        .filter((key) => object[key] !== undefined)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(object[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
function issuanceIdentity(value: UniversalLeadEditAdmission) {
  return {
    ...value,
    requestId: undefined,
    authority: {
      ...value.authority,
      observedAt: undefined,
      expiresAt: undefined,
      readAuthority: {
        ...value.authority.readAuthority,
        observedAt: undefined,
        expiresAt: undefined,
      },
    },
  };
}

/** Freshness/expiry are checked separately. This comparison binds every other
 * issuance field, including the raw command baseline and enrollment epoch. */
export function sameUniversalLeadEditAdmissionIdentity(
  original: UniversalLeadEditAdmission,
  latest: UniversalLeadEditAdmission,
): boolean {
  return (
    canonical(issuanceIdentity(original)) ===
    canonical(issuanceIdentity(latest))
  );
}
