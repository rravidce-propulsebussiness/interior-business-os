import { z } from 'zod';
import {
  PROJECT_DAILY_REPORT_FIELDS,
  projectDailyReportPolicySchema,
  projectDailyReportReceiptSchema,
  projectDailyReportTargetSchema,
} from './project-daily-report';
import {
  decodeUniversalSiteReportRequest,
  decodeUniversalSiteReportResponse,
  parseUniversalSiteReportBody,
  universalSiteReportOriginalSchema,
  UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES,
  UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES,
} from './universal-project-site-report';
import { universalProjectGateReadAuthoritySchema } from './universal-project-gate-admission';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema as scope,
} from './universal-lead-snapshot';

export const UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_SECONDS = 300;
export const UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES = 262144;
export const universalProjectSiteReportPurposeSchema = z.enum([
  'command',
  'receipt-recovery',
]);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: true });
const projectScope = z
  .object({
    kind: z.literal('project'),
    projectId: uuid,
    branchId: uuid.nullable(),
  })
  .strict();
const capability = z
  .object({
    domain: z.literal('project'),
    operation: z.literal('site_report'),
    scope: projectScope,
  })
  .strict();
const authority = z
  .object({
    issuer: z.literal('business-os/universal-project-site-report-admission-v1'),
    scope,
    fingerprint,
    readAuthority: universalProjectGateReadAuthoritySchema,
    target: universalProjectGateReadAuthoritySchema.shape.target,
    enrollment: z
      .object({
        generation: uuid,
        reviewedUntil: instant,
        leaseSeconds: z
          .number()
          .int()
          .min(1)
          .max(UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_SECONDS),
      })
      .strict(),
    observedAt: instant,
    expiresAt: instant,
  })
  .strict();
const base = z.object({ version: z.literal(1), scope }).strict();
const command = base.extend({
  purpose: z.literal('command'),
  authority: authority.extend({
    access: z
      .object({ read: z.literal(true), submit: z.literal(true) })
      .strict(),
    reportTarget: projectDailyReportTargetSchema,
    policy: projectDailyReportPolicySchema,
    policyExpiresAt: instant,
    capabilities: z.tuple([
      capability.extend({
        actions: z.tuple([
          z.literal('draft:read'),
          z.literal('draft:write'),
          z.literal('command:create'),
        ]),
        fields: z.tuple([
          z.literal(PROJECT_DAILY_REPORT_FIELDS[0]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[1]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[2]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[3]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[4]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[5]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[6]),
          z.literal(PROJECT_DAILY_REPORT_FIELDS[7]),
        ]),
      }),
    ]),
  }),
});
const recovery = base.extend({
  purpose: z.literal('receipt-recovery'),
  authority: authority.extend({
    access: z
      .object({ read: z.literal(true), submit: z.literal(false) })
      .strict(),
    reportTarget: z.null(),
    policy: z.null(),
    policyExpiresAt: z.null(),
    capabilities: z.tuple([
      capability.extend({ actions: z.tuple([z.literal('receipt:read')]) }),
    ]),
  }),
});
export const universalProjectSiteReportAdmissionRpcSchema =
  z.discriminatedUnion('purpose', [command, recovery]);
export const universalProjectSiteReportAdmissionHttpSchema =
  z.discriminatedUnion('purpose', [
    command.extend({ requestId: uuid }),
    recovery.extend({ requestId: uuid }),
  ]);
export const universalProjectSiteReportAdmissionRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: uuid,
    scope,
    projectId: uuid,
    purpose: universalProjectSiteReportPurposeSchema,
  })
  .strict();
export type UniversalProjectSiteReportAdmission = z.infer<
  typeof universalProjectSiteReportAdmissionHttpSchema
>;
export type UniversalProjectSiteReportAdmissionRequest = z.infer<
  typeof universalProjectSiteReportAdmissionRequestSchema
>;
export type UniversalProjectSiteReportPurpose = z.infer<
  typeof universalProjectSiteReportPurposeSchema
>;

function invalid(): never {
  throw new TypeError('Invalid scoped project report contract');
}
function bound(value: unknown, maximum: number) {
  const encoded = JSON.stringify(value);
  if (
    encoded === undefined ||
    new TextEncoder().encode(encoded).byteLength > maximum
  )
    invalid();
}
export function canonicalProjectSiteReportValue(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(canonicalProjectSiteReportValue).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(object)
        .filter((key) => object[key] !== undefined)
        .sort()
        .map(
          (key) =>
            JSON.stringify(key) +
            ':' +
            canonicalProjectSiteReportValue(object[key]),
        )
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
function sameScope(left: z.infer<typeof scope>, right: z.infer<typeof scope>) {
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}

/** Parsing is not authority. Only the authenticated transport can bind this
 * finite report child to its exact live, installed project read parent. */
export function decodeUniversalProjectSiteReportAdmission(
  raw: unknown,
  expected: UniversalProjectSiteReportAdmissionRequest,
): UniversalProjectSiteReportAdmission {
  expected = universalProjectSiteReportAdmissionRequestSchema.parse(expected);
  bound(raw, UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES);
  const value = universalProjectSiteReportAdmissionHttpSchema.parse(raw);
  const grant = value.authority;
  const read = grant.readAuthority;
  const observed = Date.parse(grant.observedAt);
  const expires = Date.parse(grant.expiresAt);
  const readExpires = Date.parse(read.expiresAt);
  const projectMatches = (target: z.infer<typeof projectScope>) =>
    target.projectId === expected.projectId &&
    target.branchId === read.target.branchId;
  if (
    value.requestId !== expected.requestId ||
    value.purpose !== expected.purpose ||
    ![value.scope, grant.scope, read.scope, read.context].every((item) =>
      sameScope(item, expected.scope),
    ) ||
    !read.context.entitlements.includes('projects') ||
    read.target.projectId !== expected.projectId ||
    canonicalProjectSiteReportValue(grant.target) !==
      canonicalProjectSiteReportValue(read.target) ||
    !projectMatches(read.capabilities[0].scope) ||
    !projectMatches(grant.capabilities[0].scope) ||
    read.epochs.staging !== read.enrollment.generation ||
    grant.observedAt !== read.observedAt ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    !Number.isSafeInteger(expires) ||
    expires <= observed ||
    expires - observed > grant.enrollment.leaseSeconds * 1000 ||
    expires > Date.parse(grant.enrollment.reviewedUntil) ||
    expires > readExpires ||
    !Number.isSafeInteger(readExpires) ||
    readExpires <= observed ||
    readExpires - observed > read.enrollment.leaseSeconds * 1000 ||
    readExpires > Date.parse(read.enrollment.reviewedUntil) ||
    (read.nextEntitlementTransitionAt !== null &&
      readExpires > Date.parse(read.nextEntitlementTransitionAt)) ||
    (value.purpose === 'command' &&
      (read.target.siteStage !== 'execution' ||
        expires > Date.parse(value.authority.policyExpiresAt)))
  )
    invalid();
  return value;
}

export function sameUniversalProjectSiteReportAdmissionIdentity(
  left: UniversalProjectSiteReportAdmission,
  right: UniversalProjectSiteReportAdmission,
) {
  const identity = (value: UniversalProjectSiteReportAdmission) => ({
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
  });
  return (
    canonicalProjectSiteReportValue(identity(left)) ===
    canonicalProjectSiteReportValue(identity(right))
  );
}
export const universalProjectSiteReportCorrelationSchema = z
  .object({
    purpose: universalProjectSiteReportPurposeSchema,
    readFingerprint: fingerprint,
    authorityFingerprint: fingerprint,
    authorizationEpoch: fingerprint,
    enrollmentGeneration: uuid,
    projectIncarnation: uuid,
  })
  .strict();
export type UniversalProjectSiteReportCorrelation = z.infer<
  typeof universalProjectSiteReportCorrelationSchema
>;
export function projectSiteReportAdmissionCorrelation(
  value: UniversalProjectSiteReportAdmission,
): UniversalProjectSiteReportCorrelation {
  const grant = value.authority;
  return universalProjectSiteReportCorrelationSchema.parse({
    purpose: value.purpose,
    readFingerprint: grant.readAuthority.fingerprint,
    authorityFingerprint: grant.fingerprint,
    authorizationEpoch: grant.readAuthority.epochs.authorization,
    enrollmentGeneration: grant.enrollment.generation,
    projectIncarnation: grant.target.projectIncarnation,
  });
}
const origin = z.object({ projectId: uuid, projectIncarnation: uuid }).strict();
export const universalProjectSiteReportV2RequestSchema = z
  .object({
    version: z.literal(2),
    original: universalSiteReportOriginalSchema,
    origin,
    expected: universalProjectSiteReportCorrelationSchema,
  })
  .strict();
export type UniversalProjectSiteReportV2Request = z.infer<
  typeof universalProjectSiteReportV2RequestSchema
>;
export function decodeUniversalProjectSiteReportV2Request(
  raw: unknown,
  mode: 'commit' | 'receipt',
): UniversalProjectSiteReportV2Request {
  bound(raw, UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES);
  const input = universalProjectSiteReportV2RequestSchema.parse(raw);
  decodeUniversalSiteReportRequest({ version: 1, original: input.original });
  const body = parseUniversalSiteReportBody(input.original.body);
  if (
    input.origin.projectId !== body.projectId ||
    input.origin.projectIncarnation !== input.expected.projectIncarnation ||
    input.expected.purpose !==
      (mode === 'commit' ? 'command' : 'receipt-recovery')
  )
    invalid();
  return input;
}
const response = z
  .object({
    version: z.literal(2),
    original: universalSiteReportOriginalSchema,
    origin,
    expected: universalProjectSiteReportCorrelationSchema,
  })
  .strict();
export const universalProjectSiteReportV2ResponseSchema = z.discriminatedUnion(
  'outcome',
  [
    response.extend({
      outcome: z.literal('confirmed'),
      receipt: projectDailyReportReceiptSchema,
    }),
    response.extend({ outcome: z.literal('unknown'), receipt: z.null() }),
  ],
);
export type UniversalProjectSiteReportV2Response = z.infer<
  typeof universalProjectSiteReportV2ResponseSchema
>;
export function decodeUniversalProjectSiteReportV2Response(
  raw: unknown,
  expected: UniversalProjectSiteReportV2Request,
): UniversalProjectSiteReportV2Response {
  bound(raw, UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES);
  expected = decodeUniversalProjectSiteReportV2Request(
    expected,
    expected.expected.purpose === 'command' ? 'commit' : 'receipt',
  );
  const value = universalProjectSiteReportV2ResponseSchema.parse(raw);
  if (
    canonicalProjectSiteReportValue(value.origin) !==
      canonicalProjectSiteReportValue(expected.origin) ||
    canonicalProjectSiteReportValue(value.expected) !==
      canonicalProjectSiteReportValue(expected.expected)
  )
    invalid();
  decodeUniversalSiteReportResponse(
    {
      version: 1,
      original: value.original,
      outcome: value.outcome,
      receipt: value.receipt,
    },
    { version: 1, original: expected.original },
  );
  return value;
}
