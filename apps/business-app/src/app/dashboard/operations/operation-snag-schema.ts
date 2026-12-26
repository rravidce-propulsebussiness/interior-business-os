import { z } from 'zod';
import {
  OPERATION_SNAG_ACTIONS,
  OPERATION_SNAG_FIELD_POLICY,
  OPERATION_SNAG_MAX_CHOICES,
  OPERATION_SNAG_MAX_CONTEXT_BYTES,
  OPERATION_SNAG_MAX_RECORDS,
  OPERATION_SNAG_MAX_VERSION,
  OPERATION_SNAG_PRIORITIES,
  OPERATION_SNAG_STATUSES,
  type OperationSnagAction,
  type OperationSnagContext,
  type OperationSnagRecord,
  type OperationSnagReview,
  type OperationSnagSource,
  type OperationSnagStatus,
} from './operation-snag-types';

export const operationSnagUuidSchema = z
  .uuid()
  .refine((value) => value === value.toLowerCase());
export const operationSnagVersionSchema = z
  .number()
  .int()
  .positive()
  .max(2147483647);
export const operationSnagContextTokenSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
  );
export const operationSnagHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const operationSnagActionSchema = z.enum(OPERATION_SNAG_ACTIONS);
export const operationSnagRecordActionSchema = z.enum([
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
]);
export const operationSnagTransitionActionSchema = z.enum([
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
]);
export const operationSnagStatusSchema = z.enum(OPERATION_SNAG_STATUSES);
export const operationSnagPrioritySchema = z.enum(OPERATION_SNAG_PRIORITIES);
const uuid = operationSnagUuidSchema,
  version = operationSnagVersionSchema,
  token = operationSnagContextTokenSchema;
export function operationSnagBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
export function operationSnagStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationSnagStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(
          ([key, part]) =>
            JSON.stringify(key) + ':' + operationSnagStable(part),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationSnagScalar(value: string): boolean {
  return Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
  });
}
const exact = (a: unknown, b: unknown) =>
  operationSnagStable(a) === operationSnagStable(b);
const unique = <T>(rows: readonly T[], key: (row: T) => string) =>
  new Set(rows.map(key)).size === rows.length;
const text = z
  .string()
  .max(OPERATION_SNAG_MAX_CONTEXT_BYTES)
  .refine(operationSnagScalar);
const timestamp = z.iso.datetime({ offset: true });
const date = z.iso.date();
export const operationSnagScopeSchema = z
  .object({ organizationId: uuid, projectId: uuid, actorId: uuid })
  .strict();
export const operationSnagIdentitySchema = z.discriminatedUnion('mode', [
  z
    .object({
      operation: z.literal('snag_create'),
      projectId: uuid,
      mode: z.literal('creation'),
      recordId: uuid,
    })
    .strict(),
  z
    .object({
      operation: operationSnagRecordActionSchema,
      projectId: uuid,
      mode: z.literal('record'),
      recordId: uuid,
    })
    .strict(),
]);
export const operationSnagFieldPolicySchema = z
  .object({
    creationTitle: z.literal(OPERATION_SNAG_FIELD_POLICY.creationTitle),
    blankResolution: z.literal(OPERATION_SNAG_FIELD_POLICY.blankResolution),
    blankVerification: z.literal(OPERATION_SNAG_FIELD_POLICY.blankVerification),
    blankAssignment: z.literal(OPERATION_SNAG_FIELD_POLICY.blankAssignment),
    canClearEvidence: z.literal(false),
    canEditCreationReferences: z.literal(false),
  })
  .strict();
export function operationSnagActionAllowed(
  status: OperationSnagStatus,
  action: OperationSnagAction,
): boolean {
  switch (action) {
    case 'snag_create':
      return false;
    case 'snag_assign':
      return status !== 'verified' && status !== 'closed';
    case 'snag_in_progress':
      return ['open', 'assigned', 'reopened'].includes(status);
    case 'snag_ready_for_review':
      return status === 'in_progress';
    case 'snag_verified':
      return status === 'ready_for_review';
    case 'snag_closed':
      return status === 'verified';
    case 'snag_reopened':
      return ['ready_for_review', 'verified', 'closed'].includes(status);
  }
}
export const operationSnagRecordSchema = z
  .object({
    id: uuid,
    organization_id: uuid,
    project_id: uuid,
    area_id: uuid.nullable(),
    task_id: uuid.nullable(),
    inspection_id: uuid.nullable(),
    number: text.min(1),
    title: text,
    description: text,
    priority: operationSnagPrioritySchema,
    assigned_to: uuid.nullable(),
    vendor_id: uuid.nullable(),
    due_date: date.nullable(),
    status: operationSnagStatusSchema,
    resolution: text,
    verification: text,
    post_handover: z.boolean(),
    version,
    created_by: uuid.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .strict();
const proofShape = z.object({
  kind: z.enum(['member', 'vendor']),
  id: uuid,
  version: version.nullable(),
  context: token,
});
export const operationSnagReferenceProofSchema = z
  .discriminatedUnion('origin', [
    proofShape
      .extend({
        origin: z.literal('directory'),
        recordId: z.null(),
        recordVersion: z.null(),
      })
      .strict(),
    proofShape
      .extend({
        origin: z.literal('kept'),
        recordId: uuid,
        recordVersion: version,
      })
      .strict(),
  ])
  .refine((proof) =>
    proof.kind === 'member' ? proof.version === null : proof.version !== null,
  );
export const operationSnagReferenceFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationSnagReferenceProofSchema,
    eligible: z.literal(true),
    body: z.object({ label: text.nullable() }).strict(),
  })
  .strict()
  .refine((fragment) =>
    fragment.proof.origin === 'kept'
      ? fragment.body.label === null
      : fragment.body.label !== null,
  );
export const operationSnagFragmentsSchema = z
  .object({
    member: operationSnagReferenceFragmentSchema.nullable(),
    vendor: operationSnagReferenceFragmentSchema.nullable(),
  })
  .strict()
  .refine(
    (value) =>
      (!value.member || value.member.proof.kind === 'member') &&
      (!value.vendor || value.vendor.proof.kind === 'vendor'),
  );
export const operationSnagSelectionSchema = z
  .object({
    member: operationSnagReferenceProofSchema.nullable(),
    vendor: operationSnagReferenceProofSchema.nullable(),
  })
  .strict()
  .refine(
    (value) =>
      !!(value.member || value.vendor) &&
      (!value.member || value.member.kind === 'member') &&
      (!value.vendor || value.vendor.kind === 'vendor'),
  );
export const operationSnagCreateTargetSchema = z
  .object({
    snagId: z.null(),
    version: z.literal(0),
    context: token,
    selection: z.null(),
  })
  .strict();
export const operationSnagRecordTargetSchema = z
  .object({ snagId: uuid, version, context: token, selection: z.null() })
  .strict();
export const operationSnagAssignTargetSchema = z
  .object({
    snagId: uuid,
    version,
    context: token,
    selection: operationSnagSelectionSchema,
  })
  .strict()
  .refine((target) =>
    Object.values(target.selection).every(
      (proof) =>
        !proof ||
        proof.origin !== 'kept' ||
        (proof.recordId === target.snagId &&
          proof.recordVersion === target.version),
    ),
  );
export const operationSnagTargetSchema = z.union([
  operationSnagCreateTargetSchema,
  operationSnagRecordTargetSchema,
  operationSnagAssignTargetSchema,
]);
export const operationSnagPostHandoverCommitmentSchema = z
  .object({ version: z.literal(1), sha256: operationSnagHashSchema })
  .strict();
export const operationSnagPostHandoverInputsSchema = z
  .object({ post_handover: z.boolean() })
  .strict();
export const operationSnagPostHandoverWitnessSchema = z
  .object({
    nonce: operationSnagHashSchema,
    inputsText: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => {
        try {
          return (
            operationSnagScalar(value) &&
            new TextEncoder().encode(value).length <= 128 &&
            operationSnagPostHandoverInputsSchema.safeParse(JSON.parse(value))
              .success
          );
        } catch {
          return false;
        }
      }),
  })
  .strict();
const blockers = z.array(z.string().max(2000)).max(10);
export const operationSnagCreationBaseSchema = z
  .object({
    context: token,
    canCreate: z.boolean(),
    blockers,
    postHandoverCommitment: operationSnagPostHandoverCommitmentSchema,
  })
  .strict();
export const operationSnagAssignAuthoritySchema = z
  .object({
    operation: z.literal('snag_assign'),
    target: operationSnagRecordTargetSchema,
    baseContext: token,
    keptReferences: operationSnagFragmentsSchema,
  })
  .strict()
  .refine((authority) =>
    Object.values(authority.keptReferences).every(
      (fragment) =>
        !fragment ||
        (fragment.baseContext === authority.baseContext &&
          fragment.proof.origin === 'kept' &&
          fragment.proof.recordId === authority.target.snagId &&
          fragment.proof.recordVersion === authority.target.version),
    ),
  );
export const operationSnagTransitionAuthoritySchema = z
  .object({
    operation: operationSnagTransitionActionSchema,
    target: operationSnagRecordTargetSchema,
  })
  .strict();
export const operationSnagRecordAuthoritySchema = z.union([
  operationSnagAssignAuthoritySchema,
  operationSnagTransitionAuthoritySchema,
]);
const keptBelongs = (
  record: OperationSnagRecord,
  fragment: z.infer<typeof operationSnagReferenceFragmentSchema>,
) =>
  fragment.proof.origin !== 'kept' ||
  (fragment.proof.recordId === record.id &&
    fragment.proof.recordVersion === record.version &&
    fragment.proof.id ===
      (fragment.proof.kind === 'member'
        ? record.assigned_to
        : record.vendor_id));
export const operationSnagRecordEntrySchema = z
  .object({
    record: operationSnagRecordSchema,
    actions: z.array(operationSnagRecordAuthoritySchema).max(6),
    blockers,
  })
  .strict()
  .refine(
    (entry) =>
      unique(entry.actions, (action) => action.operation) &&
      entry.actions.every(
        (action) =>
          action.target.snagId === entry.record.id &&
          action.target.version === entry.record.version &&
          entry.record.version <= OPERATION_SNAG_MAX_VERSION &&
          operationSnagActionAllowed(entry.record.status, action.operation) &&
          (action.operation !== 'snag_assign' ||
            Object.values(action.keptReferences).every(
              (fragment) => !fragment || keptBelongs(entry.record, fragment),
            )),
      ),
  );
const directories = (kind: 'member' | 'vendor') =>
  z
    .array(operationSnagReferenceFragmentSchema)
    .max(OPERATION_SNAG_MAX_CHOICES)
    .refine(
      (rows) =>
        unique(rows, (row) => row.proof.id) &&
        rows.every(
          (row) => row.proof.kind === kind && row.proof.origin === 'directory',
        ),
    )
    .nullable();
export const operationSnagChoicesSchema = z
  .object({ members: directories('member'), vendors: directories('vendor') })
  .strict();
export const operationSnagChoiceMetadataSchema = z
  .object({
    baseContext: token,
    proof: operationSnagReferenceProofSchema,
    eligible: z.literal(true),
    label: text,
    fragmentHash: operationSnagHashSchema,
    fragmentBytes: z
      .number()
      .int()
      .positive()
      .max(OPERATION_SNAG_MAX_CONTEXT_BYTES),
  })
  .strict();
const metadata = (kind: 'member' | 'vendor') =>
  z
    .array(operationSnagChoiceMetadataSchema)
    .max(OPERATION_SNAG_MAX_CHOICES)
    .refine(
      (rows) =>
        unique(rows, (row) => row.proof.id) &&
        rows.every(
          (row) => row.proof.kind === kind && row.proof.origin === 'directory',
        ),
    )
    .nullable();
export const operationSnagChoiceIndexSchema = z
  .object({ members: metadata('member'), vendors: metadata('vendor') })
  .strict();
const common = operationSnagScopeSchema.extend({
  fieldPolicy: operationSnagFieldPolicySchema,
});
export const operationSnagCreationSourceSchema = common
  .extend({
    operation: z.literal('snag_create'),
    target: operationSnagCreateTargetSchema,
    base: operationSnagCreationBaseSchema,
  })
  .strict()
  .refine((source) => source.target.context === source.base.context);
export const operationSnagAssignmentReviewSchema = common
  .extend({
    operation: z.literal('snag_assign'),
    record: operationSnagRecordSchema,
    base: operationSnagAssignAuthoritySchema,
    fragments: operationSnagFragmentsSchema,
  })
  .strict()
  .refine(
    (review) =>
      review.record.organization_id === review.organizationId &&
      review.record.project_id === review.projectId &&
      review.record.id === review.base.target.snagId &&
      review.record.version === review.base.target.version &&
      review.record.version <= OPERATION_SNAG_MAX_VERSION &&
      operationSnagActionAllowed(review.record.status, 'snag_assign') &&
      Object.values(review.base.keptReferences).every(
        (fragment) => !fragment || keptBelongs(review.record, fragment),
      ) &&
      Object.values(review.fragments).every(
        (fragment) =>
          !fragment ||
          (fragment.baseContext === review.base.baseContext &&
            keptBelongs(review.record, fragment) &&
            (fragment.proof.origin !== 'directory' ||
              fragment.proof.kind !== 'member' ||
              fragment.proof.id === review.actorId) &&
            (fragment.proof.origin !== 'kept' ||
              exact(
                fragment,
                review.base.keptReferences[fragment.proof.kind],
              ))),
      ),
  );
export const operationSnagAssignmentSourceSchema =
  operationSnagAssignmentReviewSchema
    .safeExtend({ target: operationSnagAssignTargetSchema })
    .refine(
      (source) =>
        source.target.snagId === source.record.id &&
        source.target.version === source.record.version &&
        source.target.context === source.base.target.context &&
        exact(source.target.selection, {
          member: source.fragments.member?.proof ?? null,
          vendor: source.fragments.vendor?.proof ?? null,
        }),
    );
export const operationSnagTransitionSourceSchema = common
  .extend({
    operation: operationSnagTransitionActionSchema,
    record: operationSnagRecordSchema,
    target: operationSnagRecordTargetSchema,
  })
  .strict()
  .refine(
    (source) =>
      source.record.organization_id === source.organizationId &&
      source.record.project_id === source.projectId &&
      source.record.id === source.target.snagId &&
      source.record.version === source.target.version &&
      source.record.version <= OPERATION_SNAG_MAX_VERSION &&
      operationSnagActionAllowed(source.record.status, source.operation),
  );
export const operationSnagReviewSchema: z.ZodType<OperationSnagReview> = z
  .union([
    operationSnagCreationSourceSchema,
    operationSnagAssignmentReviewSchema,
    operationSnagTransitionSourceSchema,
  ])
  .refine(
    (value) => operationSnagBytes(value) <= OPERATION_SNAG_MAX_CONTEXT_BYTES,
  );
export const operationSnagSourceSchema: z.ZodType<OperationSnagSource> = z
  .union([
    operationSnagCreationSourceSchema.refine((value) => value.base.canCreate),
    operationSnagAssignmentSourceSchema,
    operationSnagTransitionSourceSchema,
  ])
  .refine(
    (value) => operationSnagBytes(value) <= OPERATION_SNAG_MAX_CONTEXT_BYTES,
  );
export const operationSnagContextSchema: z.ZodType<OperationSnagContext> =
  operationSnagScopeSchema
    .extend({
      access: z
        .object({
          schemaVersion: z.literal(1),
          complete: z.boolean(),
          view: z.boolean(),
          submit: z.boolean(),
        })
        .strict(),
      fieldPolicy: operationSnagFieldPolicySchema,
      creation: operationSnagCreationBaseSchema.nullable(),
      assignmentContext: token.nullable(),
      records: z
        .array(operationSnagRecordEntrySchema)
        .max(OPERATION_SNAG_MAX_RECORDS),
      choices: operationSnagChoicesSchema,
      reason: z.string().max(2000).nullable(),
    })
    .strict()
    .refine((context) => {
      if (
        operationSnagBytes(context) > OPERATION_SNAG_MAX_CONTEXT_BYTES ||
        !unique(context.records, (entry) => entry.record.id)
      )
        return false;
      const fragments = [
        ...(context.choices.members ?? []),
        ...(context.choices.vendors ?? []),
      ];
      if (!context.access.complete || !context.access.view)
        return (
          !context.access.submit &&
          context.creation === null &&
          context.assignmentContext === null &&
          context.records.length === 0 &&
          context.choices.members === null &&
          context.choices.vendors === null
        );
      if (
        context.assignmentContext === null &&
        (context.choices.members !== null || context.choices.vendors !== null)
      )
        return false;
      if (
        fragments.some(
          (fragment) =>
            fragment.baseContext !== context.assignmentContext ||
            (fragment.proof.kind === 'member' &&
              fragment.proof.id !== context.actorId),
        )
      )
        return false;
      if (
        !context.records.every(
          (entry) =>
            entry.record.organization_id === context.organizationId &&
            entry.record.project_id === context.projectId &&
            entry.actions.every(
              (action) =>
                action.operation !== 'snag_assign' ||
                action.baseContext === context.assignmentContext,
            ),
        )
      )
        return false;
      return (
        context.access.submit ===
        (!!context.creation?.canCreate ||
          context.records.some((entry) => entry.actions.length > 0))
      );
    });
