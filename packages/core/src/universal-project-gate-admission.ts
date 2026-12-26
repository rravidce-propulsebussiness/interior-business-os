import { z } from 'zod';
import {
  PROJECT_GATE_KINDS,
  PROJECT_GATE_ORIGINAL_MAX_UNITS,
  PROJECT_GATE_REQUEST_MAX_BYTES,
  PROJECT_GATE_RESPONSE_MAX_BYTES,
  projectGateDescriptionLength,
  projectGateInputFits,
} from './project-gate';
import {
  universalLeadContextSchema as contextSchema,
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema as scopeSchema,
} from './universal-lead-snapshot';

// Portable validation only. Neither a parsed object nor an opaque correlation
// is a credential, a persisted lease, or evidence of server issuance time.
export const UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_SECONDS = 300;
export const UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES = 262144;
export const UNIVERSAL_PROJECT_GATE_HEADER_MAX_BYTES = 16384;
export const UNIVERSAL_PROJECT_GATE_PROJECTION = 'project-gate-header-v1';
export const UNIVERSAL_PROJECT_GATE_PROJECTS_LIMIT = 50;
export const universalProjectGatePurposeSchema = z.enum([
  'command',
  'receipt-recovery',
]);
const instant = z.iso.datetime({ offset: true });
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const stage = z.enum([
  'not_started',
  'design',
  'client_approved',
  'execution',
  'handover',
]);
const projectScope = z
  .object({
    kind: z.literal('project'),
    projectId: uuid,
    branchId: uuid.nullable(),
  })
  .strict();
const target = z
  .object({
    projectId: uuid,
    branchId: uuid.nullable(),
    projectIncarnation: uuid,
    status: z.literal('active'),
    siteStage: stage,
  })
  .strict();
const header = z
  .object({
    id: uuid,
    organization_id: uuid,
    branch_id: uuid.nullable(),
    name: z.string(),
    code: z.string().nullable(),
    status: z.literal('active'),
    site_stage: stage,
  })
  .strict();
const readCapability = z
  .object({
    domain: z.literal('project'),
    projection: z.literal(UNIVERSAL_PROJECT_GATE_PROJECTION),
    scope: projectScope,
    actions: z.tuple([
      z.literal('record:read'),
      z.literal('projection:replace'),
    ]),
  })
  .strict();
export const universalProjectGateReadAuthoritySchema = z
  .object({
    issuer: z.literal('business-os/universal-project-gate-header-read-v1'),
    scope: scopeSchema,
    context: contextSchema,
    fingerprint,
    target,
    epochs: z.object({ authorization: fingerprint, staging: uuid }).strict(),
    enrollment: z
      .object({
        generation: uuid,
        reviewedUntil: instant,
        leaseSeconds: z
          .number()
          .int()
          .min(1)
          .max(UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_SECONDS),
      })
      .strict(),
    observedAt: instant,
    expiresAt: instant,
    nextEntitlementTransitionAt: instant.nullable(),
    capabilities: z.tuple([readCapability]),
  })
  .strict();
const gateCapability = z
  .object({
    domain: z.literal('project'),
    operation: z.literal('gate_add'),
    scope: projectScope,
  })
  .strict();
const authority = z
  .object({
    issuer: z.literal('business-os/universal-project-gate-admission-v1'),
    scope: scopeSchema,
    fingerprint,
    readAuthority: universalProjectGateReadAuthoritySchema,
    target,
    access: z.object({ read: z.literal(true), submit: z.boolean() }).strict(),
    observedAt: instant,
    expiresAt: instant,
  })
  .strict();
const snapshot = z
  .object({
    kind: z.literal('snapshot'),
    domain: z.literal('project'),
    projection: z.literal(UNIVERSAL_PROJECT_GATE_PROJECTION),
    scope: projectScope,
    // Completeness applies ONLY to this exact-project header projection.
    complete: z.literal(true),
    deletionsAuthoritative: z.literal(true),
    cursor: z.object({ generation: uuid, revision }).strict(),
    floorRevision: revision,
    recordCount: z.literal(1),
    records: z.tuple([header]),
  })
  .strict();
const command = z
  .object({
    version: z.literal(1),
    scope: scopeSchema,
    purpose: z.literal('command'),
    authority: authority.extend({
      capabilities: z.tuple([
        gateCapability.extend({
          actions: z.tuple([
            z.literal('draft:read'),
            z.literal('draft:write'),
            z.literal('command:create'),
          ]),
          fields: z.tuple([
            z.literal('kind'),
            z.literal('description'),
            z.literal('notes'),
          ]),
        }),
      ]),
    }),
    snapshot,
  })
  .strict();
const recovery = z
  .object({
    version: z.literal(1),
    scope: scopeSchema,
    purpose: z.literal('receipt-recovery'),
    authority: authority.extend({
      capabilities: z.tuple([
        gateCapability.extend({
          actions: z.tuple([z.literal('receipt:read')]),
        }),
      ]),
    }),
    snapshot,
  })
  .strict();
export const universalProjectGateAdmissionRpcSchema = z.discriminatedUnion(
  'purpose',
  [command, recovery],
);
export const universalProjectGateAdmissionHttpSchema = z.discriminatedUnion(
  'purpose',
  [command.extend({ requestId: uuid }), recovery.extend({ requestId: uuid })],
);
export const universalProjectGateAdmissionRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: uuid,
    scope: scopeSchema,
    projectId: uuid,
    purpose: universalProjectGatePurposeSchema,
  })
  .strict();
export type UniversalProjectGateAdmission = z.infer<
  typeof universalProjectGateAdmissionHttpSchema
>;
export type UniversalProjectGateAdmissionRequest = z.infer<
  typeof universalProjectGateAdmissionRequestSchema
>;
export type UniversalProjectGatePurpose = z.infer<
  typeof universalProjectGatePurposeSchema
>;
export type UniversalProjectGateReadAuthority = z.infer<
  typeof universalProjectGateReadAuthoritySchema
>;

function invalid(): never {
  throw new TypeError('Invalid scoped project gate contract');
}
function bytes(value: unknown) {
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) return invalid();
    return new TextEncoder().encode(encoded).byteLength;
  } catch {
    return invalid();
  }
}
function sameScope(
  left: z.infer<typeof scopeSchema>,
  right: z.infer<typeof scopeSchema>,
) {
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}
function sameProject(
  left: z.infer<typeof projectScope>,
  right: z.infer<typeof target>,
) {
  return left.projectId === right.projectId && left.branchId === right.branchId;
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

/** Only a fresh verified transport may turn this response into a live parent
 * and child handle. The canonical SQL site checks, not flattened CRM/project
 * grants in context, decide access for assigned site staff and all-rounders. */
export function decodeUniversalProjectGateAdmission(
  raw: unknown,
  expected: UniversalProjectGateAdmissionRequest,
): UniversalProjectGateAdmission {
  const input = universalProjectGateAdmissionRequestSchema.safeParse(expected);
  if (!input.success || bytes(raw) > UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES)
    return invalid();
  const parsed = universalProjectGateAdmissionHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const value = parsed.data;
  const grant = value.authority;
  const read = grant.readAuthority;
  const row = value.snapshot.records[0];
  const observed = Date.parse(read.observedAt);
  const expires = Date.parse(read.expiresAt);
  if (
    value.requestId !== expected.requestId ||
    value.purpose !== expected.purpose ||
    ![value.scope, grant.scope, read.scope, read.context].every((scope) =>
      sameScope(scope, expected.scope),
    ) ||
    !read.context.entitlements.includes('projects') ||
    grant.target.projectId !== expected.projectId ||
    canonical(grant.target) !== canonical(read.target) ||
    !sameProject(read.capabilities[0].scope, read.target) ||
    !sameProject(grant.capabilities[0].scope, read.target) ||
    !sameProject(value.snapshot.scope, read.target) ||
    read.epochs.staging !== read.enrollment.generation ||
    grant.observedAt !== read.observedAt ||
    grant.expiresAt !== read.expiresAt ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    !Number.isSafeInteger(expires) ||
    expires <= observed ||
    expires - observed > read.enrollment.leaseSeconds * 1000 ||
    expires > Date.parse(read.enrollment.reviewedUntil) ||
    (read.nextEntitlementTransitionAt !== null &&
      expires > Date.parse(read.nextEntitlementTransitionAt)) ||
    (value.purpose === 'command' &&
      (!grant.access.submit || read.target.siteStage !== 'execution')) ||
    row.id !== expected.projectId ||
    row.organization_id !== expected.scope.organizationId ||
    row.branch_id !== read.target.branchId ||
    row.status !== read.target.status ||
    row.site_stage !== read.target.siteStage ||
    value.snapshot.cursor.generation !== read.target.projectIncarnation ||
    BigInt(value.snapshot.floorRevision) >
      BigInt(value.snapshot.cursor.revision) ||
    bytes(row) > UNIVERSAL_PROJECT_GATE_HEADER_MAX_BYTES
  )
    return invalid();
  return value;
}

export function sameUniversalProjectGateAdmissionIdentity(
  left: UniversalProjectGateAdmission,
  right: UniversalProjectGateAdmission,
) {
  const identity = (value: UniversalProjectGateAdmission) => ({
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
  return canonical(identity(left)) === canonical(identity(right));
}

export const universalProjectGateCorrelationSchema = z
  .object({
    purpose: universalProjectGatePurposeSchema,
    readFingerprint: fingerprint,
    authorityFingerprint: fingerprint,
    authorizationEpoch: fingerprint,
    enrollmentGeneration: uuid,
    projectIncarnation: uuid,
  })
  .strict();
export type UniversalProjectGateCorrelation = z.infer<
  typeof universalProjectGateCorrelationSchema
>;
export function projectGateAdmissionCorrelation(
  value: UniversalProjectGateAdmission,
): UniversalProjectGateCorrelation {
  const read = value.authority.readAuthority;
  return universalProjectGateCorrelationSchema.parse({
    purpose: value.purpose,
    readFingerprint: read.fingerprint,
    authorityFingerprint: value.authority.fingerprint,
    authorizationEpoch: read.epochs.authorization,
    enrollmentGeneration: read.epochs.staging,
    projectIncarnation: read.target.projectIncarnation,
  });
}

const gateBody = z
  .object({
    operation: z.literal('gate_add'),
    projectId: uuid,
    target: z.object({}).strict(),
    values: z
      .object({
        kind: z.enum(PROJECT_GATE_KINDS),
        description: z.string().max(16000),
        notes: z.string().max(16000),
      })
      .strict()
      .refine((form) => {
        const length = projectGateDescriptionLength(form.description);
        return (
          length >= 3 &&
          length <= 1500 &&
          Array.from(form.notes).length <= 3000 &&
          projectGateInputFits(form)
        );
      }),
  })
  .strict();
export function parseUniversalProjectGateBody(body: string) {
  if (
    typeof body !== 'string' ||
    !body.length ||
    body.length > PROJECT_GATE_ORIGINAL_MAX_UNITS
  )
    return invalid();
  return gateBody.parse(JSON.parse(body));
}
const original = z
  .object({
    scope: scopeSchema,
    id: uuid,
    operation: z.literal('gate_add'),
    body: z.string().min(1).max(PROJECT_GATE_ORIGINAL_MAX_UNITS),
  })
  .strict();
const origin = z.object({ projectId: uuid, projectIncarnation: uuid }).strict();
export const universalProjectGateV2RequestSchema = z
  .object({
    version: z.literal(2),
    original,
    origin,
    expected: universalProjectGateCorrelationSchema,
  })
  .strict();
export type UniversalProjectGateV2Request = z.infer<
  typeof universalProjectGateV2RequestSchema
>;
export function decodeUniversalProjectGateV2Request(
  raw: unknown,
  mode: 'commit' | 'receipt',
): UniversalProjectGateV2Request {
  if (bytes(raw) > PROJECT_GATE_REQUEST_MAX_BYTES) return invalid();
  const input = universalProjectGateV2RequestSchema.parse(raw);
  const body = parseUniversalProjectGateBody(input.original.body);
  if (
    input.origin.projectId !== body.projectId ||
    input.origin.projectIncarnation !== input.expected.projectIncarnation ||
    input.expected.purpose !==
      (mode === 'commit' ? 'command' : 'receipt-recovery')
  )
    return invalid();
  return input;
}
export const universalProjectGateReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('gate_add'),
    projectId: uuid,
    entryId: uuid,
    submissionId: uuid,
  })
  .strict();
const response = z
  .object({
    version: z.literal(2),
    original,
    origin,
    expected: universalProjectGateCorrelationSchema,
  })
  .strict();
export const universalProjectGateV2ResponseSchema = z.discriminatedUnion(
  'outcome',
  [
    response.extend({
      outcome: z.literal('confirmed'),
      receipt: universalProjectGateReceiptSchema,
    }),
    response.extend({ outcome: z.literal('unknown'), receipt: z.null() }),
  ],
);
export type UniversalProjectGateV2Response = z.infer<
  typeof universalProjectGateV2ResponseSchema
>;
export function decodeUniversalProjectGateV2Response(
  raw: unknown,
  expected: UniversalProjectGateV2Request,
): UniversalProjectGateV2Response {
  if (bytes(raw) > PROJECT_GATE_RESPONSE_MAX_BYTES) return invalid();
  expected = decodeUniversalProjectGateV2Request(
    expected,
    expected.expected.purpose === 'command' ? 'commit' : 'receipt',
  );
  const value = universalProjectGateV2ResponseSchema.parse(raw);
  if (
    canonical(value.original) !== canonical(expected.original) ||
    canonical(value.origin) !== canonical(expected.origin) ||
    canonical(value.expected) !== canonical(expected.expected) ||
    (value.outcome === 'confirmed' &&
      (value.receipt.projectId !== expected.origin.projectId ||
        value.receipt.submissionId !== expected.original.id))
  )
    return invalid();
  return value;
}

const projectChoice = z
  .object({ id: uuid, name: z.string(), code: z.string().nullable() })
  .strict();
export const universalProjectGateProjectsRpcSchema = z
  .object({
    version: z.literal(1),
    scope: scopeSchema,
    projects: z.array(projectChoice).max(UNIVERSAL_PROJECT_GATE_PROJECTS_LIMIT),
    limit: z.literal(UNIVERSAL_PROJECT_GATE_PROJECTS_LIMIT),
    complete: z.literal(false),
  })
  .strict();
export const universalProjectGateProjectsHttpSchema =
  universalProjectGateProjectsRpcSchema.extend({ requestId: uuid });
export const universalProjectGateProjectsRequestSchema = z
  .object({ version: z.literal(1), requestId: uuid, scope: scopeSchema })
  .strict();
export type UniversalProjectGateProjects = z.infer<
  typeof universalProjectGateProjectsHttpSchema
>;
export type UniversalProjectGateProjectsRequest = z.infer<
  typeof universalProjectGateProjectsRequestSchema
>;

/** Transient selection data only. No authority, checkpoint, complete directory
 * or persistence capability can be derived from these choices. */
export function decodeUniversalProjectGateProjects(
  raw: unknown,
  expected: UniversalProjectGateProjectsRequest,
): UniversalProjectGateProjects {
  const input = universalProjectGateProjectsRequestSchema.safeParse(expected);
  if (!input.success || bytes(raw) > UNIVERSAL_PROJECT_GATE_ADMISSION_MAX_BYTES)
    return invalid();
  const parsed = universalProjectGateProjectsHttpSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const value = parsed.data;
  if (
    value.requestId !== expected.requestId ||
    !sameScope(value.scope, expected.scope)
  )
    return invalid();
  let previous = '';
  for (const project of value.projects) {
    if (
      project.id <= previous ||
      bytes(project) > UNIVERSAL_PROJECT_GATE_HEADER_MAX_BYTES
    )
      return invalid();
    previous = project.id;
  }
  return value;
}
