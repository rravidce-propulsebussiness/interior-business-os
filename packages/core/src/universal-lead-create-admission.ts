import { z } from 'zod';
import {
  canonicalLeadCreateValue,
  universalLeadCreateCatalogSchema,
  universalLeadCreateFingerprintSchema as fingerprint,
  type UniversalLeadCreateExpected,
  type UniversalLeadCreateOrigin,
} from './universal-lead-create';
import {
  decodeUniversalLeadReadV2Authority,
  universalLeadReadV2AuthoritySchema,
} from './universal-lead-read-v2';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema,
} from './universal-lead-snapshot';

export const UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES = 262144;
export const UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_SECONDS = 300;
export const universalLeadCreatePurposeSchema = z.enum([
  'command',
  'receipt-recovery',
  'draft-directory',
  'receipt-directory',
]);
const instant = z.iso.datetime({ offset: true });
const target = z
  .object({ draftId: uuid, branchId: z.null(), assignedTo: z.null() })
  .strict();
const capability = z
  .object({
    domain: z.literal('lead'),
    operation: z.literal('lead_create'),
    scope: z
      .object({ kind: z.literal('capture'), id: uuid, branchId: z.null() })
      .strict(),
  })
  .strict();
const authority = z
  .object({
    issuer: z.literal('business-os/universal-lead-create-admission-v1'),
    scope: universalLeadScopeSchema,
    fingerprint,
    readAuthority: universalLeadReadV2AuthoritySchema,
    createEnrollment: z
      .object({ generation: uuid, reviewedUntil: instant })
      .strict(),
    catalogEpoch: fingerprint,
    observedAt: instant,
    expiresAt: instant,
  })
  .strict();
const command = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('command'),
    authority: authority.extend({
      target,
      capabilities: z.tuple([
        capability.extend({
          actions: z.tuple([
            z.literal('draft:read'),
            z.literal('draft:write'),
            z.literal('command:create'),
          ]),
        }),
      ]),
    }),
    catalog: universalLeadCreateCatalogSchema,
  })
  .strict();
const recovery = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('receipt-recovery'),
    authority: authority.extend({
      target,
      capabilities: z.tuple([
        capability.extend({
          actions: z.tuple([z.literal('receipt:read')]),
        }),
      ]),
    }),
    catalog: z.null(),
  })
  .strict();
const directoryCapability = z
  .object({
    domain: z.literal('lead'),
    operation: z.literal('lead_create'),
    scope: z.object({ kind: z.literal('organization') }).strict(),
  })
  .strict();
const draftDirectory = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('draft-directory'),
    authority: authority.extend({
      capabilities: z.tuple([
        directoryCapability.extend({
          actions: z.tuple([z.literal('draft:discover')]),
        }),
      ]),
    }),
    catalog: z.null(),
  })
  .strict();
const receiptDirectory = z
  .object({
    version: z.literal(1),
    scope: universalLeadScopeSchema,
    purpose: z.literal('receipt-directory'),
    authority: authority.extend({
      capabilities: z.tuple([
        directoryCapability.extend({
          actions: z.tuple([z.literal('receipt:discover')]),
        }),
      ]),
    }),
    catalog: z.null(),
  })
  .strict();
export const universalLeadCreateAdmissionRpcSchema = z.discriminatedUnion(
  'purpose',
  [command, recovery, draftDirectory, receiptDirectory],
);
export const universalLeadCreateAdmissionHttpSchema = z.discriminatedUnion(
  'purpose',
  [
    command.extend({ requestId: uuid }),
    recovery.extend({ requestId: uuid }),
    draftDirectory.extend({ requestId: uuid }),
    receiptDirectory.extend({ requestId: uuid }),
  ],
);
const requestBase = z
  .object({
    version: z.literal(1),
    requestId: uuid,
    scope: universalLeadScopeSchema,
  })
  .strict();
export const universalLeadCreateAdmissionRequestSchema = z.discriminatedUnion(
  'purpose',
  [
    requestBase.extend({ purpose: z.literal('command'), draftId: uuid }),
    requestBase.extend({
      purpose: z.literal('receipt-recovery'),
      draftId: uuid,
    }),
    requestBase.extend({ purpose: z.literal('draft-directory') }),
    requestBase.extend({ purpose: z.literal('receipt-directory') }),
  ],
);
export type UniversalLeadCreateAdmission = z.infer<
  typeof universalLeadCreateAdmissionHttpSchema
>;
export type UniversalLeadCreateAdmissionRequest = z.infer<
  typeof universalLeadCreateAdmissionRequestSchema
>;
export type UniversalLeadCreatePurpose = z.infer<
  typeof universalLeadCreatePurposeSchema
>;

function invalid(): never {
  throw new TypeError('Invalid scoped lead create admission');
}
function sameScope(
  left: UniversalLeadCreateAdmission['scope'],
  right: UniversalLeadCreateAdmission['scope'],
) {
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}
/** Decoder only: authenticated I/O, exact installed parent and its original
 * finite lifetime remain mandatory at the runtime admission boundary. */
export function decodeUniversalLeadCreateAdmission(
  raw: unknown,
  supplied: UniversalLeadCreateAdmissionRequest,
): UniversalLeadCreateAdmission {
  const input = universalLeadCreateAdmissionRequestSchema.safeParse(supplied);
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
      UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_BYTES
  )
    return invalid();
  const parsed = universalLeadCreateAdmissionHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const value = parsed.data,
    grant = value.authority;
  const read = decodeUniversalLeadReadV2Authority(
    grant.readAuthority,
    input.data.scope,
  );
  const observed = Date.parse(grant.observedAt),
    expires = Date.parse(grant.expiresAt);
  if (
    value.requestId !== input.data.requestId ||
    value.purpose !== input.data.purpose ||
    !sameScope(value.scope, input.data.scope) ||
    !sameScope(grant.scope, input.data.scope) ||
    grant.observedAt !== read.observedAt ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    !Number.isSafeInteger(expires) ||
    expires <= observed ||
    expires - observed > UNIVERSAL_LEAD_CREATE_ADMISSION_MAX_SECONDS * 1000 ||
    expires > Date.parse(read.expiresAt) ||
    expires > Date.parse(grant.createEnrollment.reviewedUntil) ||
    ((value.purpose === 'command' || value.purpose === 'draft-directory') &&
      !read.context.grants.some(
        (item) =>
          item.permission === 'lead.create' &&
          item.scope.kind === 'organization',
      ))
  )
    return invalid();
  if (value.purpose === 'command' || value.purpose === 'receipt-recovery') {
    if (
      !('draftId' in input.data) ||
      value.authority.target.draftId !== input.data.draftId ||
      value.authority.capabilities[0].scope.id !==
        value.authority.target.draftId
    )
      return invalid();
  }
  return value;
}
export function sameUniversalLeadCreateAdmissionIdentity(
  left: UniversalLeadCreateAdmission,
  right: UniversalLeadCreateAdmission,
) {
  const identity = (value: UniversalLeadCreateAdmission) => ({
    ...value,
    requestId: null,
    authority: {
      ...value.authority,
      observedAt: null,
      expiresAt: null,
      readAuthority: {
        ...value.authority.readAuthority,
        observedAt: null,
        expiresAt: null,
      },
    },
  });
  return (
    canonicalLeadCreateValue(identity(left)) ===
    canonicalLeadCreateValue(identity(right))
  );
}
export function universalLeadCreateExpected(
  admission: UniversalLeadCreateAdmission,
): UniversalLeadCreateExpected {
  if (
    admission.purpose !== 'command' &&
    admission.purpose !== 'receipt-recovery'
  )
    return invalid();
  const grant = admission.authority;
  return {
    purpose: admission.purpose,
    readFingerprint: grant.readAuthority.fingerprint,
    authorityFingerprint: grant.fingerprint,
    authorizationEpoch: grant.readAuthority.epochs.authorization,
    catalogEpoch: grant.catalogEpoch,
    enrollmentGeneration: grant.createEnrollment.generation,
  };
}
export function universalLeadCreateOrigin(
  admission: UniversalLeadCreateAdmission,
): UniversalLeadCreateOrigin {
  if (admission.purpose !== 'command') return invalid();
  const expected = universalLeadCreateExpected(admission);
  return {
    kind: 'lead-create-v1',
    draftId: admission.authority.target.draftId,
    branchId: null,
    readFingerprint: expected.readFingerprint,
    authorityFingerprint: expected.authorityFingerprint,
    authorizationEpoch: expected.authorizationEpoch,
    catalogEpoch: expected.catalogEpoch,
    enrollmentGeneration: expected.enrollmentGeneration,
  };
}
