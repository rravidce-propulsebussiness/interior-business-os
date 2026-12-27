import { z } from 'zod';
import {
  OPERATION_INSPECTION_ACTIONS,
  OPERATION_INSPECTION_DECISIONS,
  OPERATION_INSPECTION_FIELD_POLICY,
  OPERATION_INSPECTION_MAX_CHOICES,
  OPERATION_INSPECTION_MAX_CONTEXT_BYTES,
  OPERATION_INSPECTION_MAX_ITEMS,
  OPERATION_INSPECTION_MAX_RECORDS,
  OPERATION_INSPECTION_MAX_VERSION,
  OPERATION_INSPECTION_RESULTS,
} from './operation-inspection-types';

export const operationInspectionUuidSchema = z
  .uuid()
  .refine((value) => value === value.toLowerCase());
export const operationInspectionVersionSchema = z
  .number()
  .int()
  .positive()
  .max(2147483647);
export const operationInspectionContextTokenSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$/,
  );
export const operationInspectionHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const operationInspectionActionSchema = z.enum(
  OPERATION_INSPECTION_ACTIONS,
);
export const operationInspectionDecisionSchema = z.enum(
  OPERATION_INSPECTION_DECISIONS,
);
export const operationInspectionStatusSchema = z.enum([
  'draft',
  'in_progress',
  ...OPERATION_INSPECTION_DECISIONS,
]);
const uuid = operationInspectionUuidSchema;
const version = operationInspectionVersionSchema;
const token = operationInspectionContextTokenSchema;
export const operationInspectionScopeSchema = z
  .object({ organizationId: uuid, projectId: uuid, actorId: uuid })
  .strict();
export const operationInspectionIdentitySchema = z.discriminatedUnion('mode', [
  z
    .object({
      operation: z.literal('inspection_create'),
      projectId: uuid,
      mode: z.literal('creation'),
      recordId: uuid,
    })
    .strict(),
  z
    .object({
      operation: z.enum(['inspection_save', 'inspection_approve']),
      projectId: uuid,
      mode: z.literal('record'),
      recordId: uuid,
    })
    .strict(),
]);
export function operationInspectionBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
export function operationInspectionStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationInspectionStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(
          ([key, part]) =>
            JSON.stringify(key) + ':' + operationInspectionStable(part),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationInspectionScalar(value: string): boolean {
  return Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
  });
}
export function operationInspectionDateValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
  );
}
export const operationInspectionDateSchema = z
  .string()
  .refine(operationInspectionDateValid);
const timestamp = z.iso.datetime({ offset: true });
const text = z.string().max(OPERATION_INSPECTION_MAX_CONTEXT_BYTES);
const exact = (a: unknown, b: unknown) =>
  operationInspectionStable(a) === operationInspectionStable(b);
const unique = <T>(rows: readonly T[], key: (row: T) => string) =>
  new Set(rows.map(key)).size === rows.length;
const title = (limit: number) =>
  text.refine((value) => {
    const count = Array.from(value.replace(/^ +| +$/g, '')).length;
    return count >= 1 && count <= limit;
  });
const characters = (limit: number) =>
  z
    .string()
    .max(limit * 2)
    .refine((value) => Array.from(value).length <= limit);
export const operationInspectionFieldPolicySchema = z
  .object({
    blankCreateNotes: z.literal(
      OPERATION_INSPECTION_FIELD_POLICY.blankCreateNotes,
    ),
    blankSavedNotes: z.literal(
      OPERATION_INSPECTION_FIELD_POLICY.blankSavedNotes,
    ),
    blankCreateDate: z.literal(
      OPERATION_INSPECTION_FIELD_POLICY.blankCreateDate,
    ),
    blankChecklistNote: z.literal(
      OPERATION_INSPECTION_FIELD_POLICY.blankChecklistNote,
    ),
    canClearSavedNotes: z.literal(false),
    canEditSavedDate: z.literal(false),
    canEditSavedReferences: z.literal(false),
  })
  .strict();
export const operationInspectionChecklistDefinitionSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    label: title(300),
    required: z.boolean(),
  })
  .strict();
export const operationInspectionChecklistItemSchema =
  operationInspectionChecklistDefinitionSchema
    .extend({
      result: z.enum(OPERATION_INSPECTION_RESULTS),
      note: characters(3000),
    })
    .strict();
const definitions = z
  .array(operationInspectionChecklistDefinitionSchema)
  .min(1)
  .max(OPERATION_INSPECTION_MAX_ITEMS)
  .refine((rows) => unique(rows, (row) => row.key));
export const operationInspectionChecklistSchema = z
  .array(operationInspectionChecklistItemSchema)
  .min(1)
  .max(OPERATION_INSPECTION_MAX_ITEMS)
  .refine((rows) => unique(rows, (row) => row.key));
export const operationInspectionTemplateSnapshotSchema = z
  .object({
    id: uuid,
    name: title(200),
    kind: text,
    is_final: z.boolean(),
    mandatory: z.boolean(),
    active: z.boolean(),
    checklist: definitions,
    version,
    created_at: timestamp,
    updated_at: timestamp,
  })
  .strict();
export const operationInspectionDocumentHeaderSchema = z
  .object({
    business: z
      .object({
        name: text,
        legal_name: text,
        address: z.json(),
        phone: text,
        email: text,
        tax_identifier: text,
        logo_data_uri: text.nullable(),
      })
      .strict(),
    project: z
      .object({ name: text, code: text, site_address: z.json() })
      .strict(),
  })
  .strict();
export const operationInspectionDocumentInputsSchema = z
  .object({
    header: operationInspectionDocumentHeaderSchema,
    area: text.nullable(),
    inspector: text.nullable(),
  })
  .strict();
export const operationInspectionDocumentSchema =
  operationInspectionDocumentHeaderSchema
    .extend({
      kind: z.literal('inspection'),
      number: text.min(1),
      date: operationInspectionDateSchema,
      type: title(200),
      area: text.nullable(),
      inspector: text.nullable(),
      checklist: operationInspectionChecklistSchema,
      result: operationInspectionDecisionSchema,
      notes: characters(10000),
    })
    .strict();
export const operationInspectionRecordSchema = z
  .object({
    id: uuid,
    organization_id: uuid,
    project_id: uuid,
    template_id: uuid,
    area_id: uuid.nullable(),
    work_package_id: uuid.nullable(),
    predecessor_id: uuid.nullable(),
    number: text.min(1),
    inspector_id: uuid,
    status: operationInspectionStatusSchema,
    inspection_date: operationInspectionDateSchema,
    is_final: z.boolean(),
    mandatory: z.boolean(),
    template_snapshot: operationInspectionTemplateSnapshotSchema,
    checklist: operationInspectionChecklistSchema,
    notes: characters(10000),
    approved_at: timestamp.nullable(),
    approved_by: uuid.nullable(),
    document_snapshot: operationInspectionDocumentSchema.nullable(),
    version,
    created_by: uuid.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .strict()
  .refine((row) => {
    const final = !['draft', 'in_progress'].includes(row.status);
    if (
      row.template_snapshot.id !== row.template_id ||
      row.is_final !== row.template_snapshot.is_final ||
      row.mandatory !== row.template_snapshot.mandatory ||
      !exact(
        row.checklist.map(({ key, label, required }) => ({
          key,
          label,
          required,
        })),
        row.template_snapshot.checklist,
      ) ||
      (final
        ? !row.approved_at || !row.approved_by || !row.document_snapshot
        : row.approved_at !== null ||
          row.approved_by !== null ||
          row.document_snapshot !== null)
    )
      return false;
    const document = row.document_snapshot;
    return (
      !document ||
      (document.number === row.number &&
        document.date === row.inspection_date &&
        document.type === row.template_snapshot.name &&
        document.result === row.status &&
        document.notes === row.notes &&
        exact(document.checklist, row.checklist))
    );
  });
const proof = <K extends 'template' | 'predecessor' | 'area' | 'package'>(
  kind: K,
) =>
  z
    .object({ kind: z.literal(kind), id: uuid, version, context: token })
    .strict();
export const operationInspectionTemplateProofSchema = proof('template');
export const operationInspectionPredecessorProofSchema = proof('predecessor');
export const operationInspectionAreaProofSchema = proof('area');
export const operationInspectionPackageProofSchema = proof('package');
export const operationInspectionInspectorProofSchema = z
  .object({
    kind: z.literal('inspector'),
    id: uuid,
    version: z.null(),
    context: token,
  })
  .strict();
export const operationInspectionSelectionSchema = z
  .object({
    template: operationInspectionTemplateProofSchema,
    predecessor: operationInspectionPredecessorProofSchema.nullable(),
    area: operationInspectionAreaProofSchema.nullable(),
    package: operationInspectionPackageProofSchema.nullable(),
    inspector: operationInspectionInspectorProofSchema,
  })
  .strict();
export const operationInspectionCreateTargetSchema = z
  .object({
    inspectionId: z.null(),
    version: z.literal(0),
    context: token,
    selection: operationInspectionSelectionSchema,
  })
  .strict();
export const operationInspectionRecordTargetSchema = z
  .object({ inspectionId: uuid, version, context: token, selection: z.null() })
  .strict();
export const operationInspectionTargetSchema = z.union([
  operationInspectionCreateTargetSchema,
  operationInspectionRecordTargetSchema,
]);
export const operationInspectionTemplateFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationInspectionTemplateProofSchema,
    eligible: z.literal(true),
    body: z
      .object({ snapshot: operationInspectionTemplateSnapshotSchema })
      .strict(),
  })
  .strict()
  .refine(
    (value) =>
      value.body.snapshot.active &&
      value.proof.id === value.body.snapshot.id &&
      value.proof.version === value.body.snapshot.version,
  );
export const operationInspectionPredecessorFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationInspectionPredecessorProofSchema,
    eligible: z.literal(true),
    body: z
      .object({
        number: text.min(1),
        status: z.enum(['failed', 'requires_rework']),
        templateId: uuid,
        templateSnapshot: operationInspectionTemplateSnapshotSchema,
        isFinal: z.boolean(),
        mandatory: z.boolean(),
        leaf: z.literal(true),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) =>
      value.body.templateId === value.body.templateSnapshot.id &&
      value.body.isFinal === value.body.templateSnapshot.is_final &&
      value.body.mandatory === value.body.templateSnapshot.mandatory,
  );
export const operationInspectionAreaFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationInspectionAreaProofSchema,
    eligible: z.literal(true),
    body: z.object({ name: title(200) }).strict(),
  })
  .strict();
export const operationInspectionPackageFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationInspectionPackageProofSchema,
    eligible: z.literal(true),
    body: z.object({ name: title(200) }).strict(),
  })
  .strict();
export const operationInspectionInspectorFragmentSchema = z
  .object({
    baseContext: token,
    proof: operationInspectionInspectorProofSchema,
    eligible: z.literal(true),
    body: z.object({ label: text.min(1) }).strict(),
  })
  .strict();
export const operationInspectionFragmentsSchema = z
  .object({
    template: operationInspectionTemplateFragmentSchema,
    predecessor: operationInspectionPredecessorFragmentSchema.nullable(),
    area: operationInspectionAreaFragmentSchema.nullable(),
    package: operationInspectionPackageFragmentSchema.nullable(),
    inspector: operationInspectionInspectorFragmentSchema,
  })
  .strict();
export const operationInspectionPartialFragmentsSchema =
  operationInspectionFragmentsSchema
    .extend({
      template: operationInspectionTemplateFragmentSchema.nullable(),
      inspector: operationInspectionInspectorFragmentSchema.nullable(),
    })
    .strict();
export const operationInspectionChoicesSchema = z
  .object({
    templates: z
      .array(operationInspectionTemplateFragmentSchema)
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    predecessors: z
      .array(operationInspectionPredecessorFragmentSchema)
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    areas: z
      .array(operationInspectionAreaFragmentSchema)
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    packages: z
      .array(operationInspectionPackageFragmentSchema)
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    inspectors: z
      .array(operationInspectionInspectorFragmentSchema)
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
  })
  .strict();
const choiceMetadata = <P extends z.ZodType>(proof: P) =>
  z
    .object({
      baseContext: token,
      proof,
      eligible: z.literal(true),
      label: text.min(1),
      fragmentHash: operationInspectionHashSchema,
      fragmentBytes: z
        .number()
        .int()
        .positive()
        .max(OPERATION_INSPECTION_MAX_CONTEXT_BYTES),
    })
    .strict();
export const operationInspectionChoiceIndexSchema = z
  .object({
    templates: z
      .array(choiceMetadata(operationInspectionTemplateProofSchema))
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    predecessors: z
      .array(choiceMetadata(operationInspectionPredecessorProofSchema))
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    areas: z
      .array(choiceMetadata(operationInspectionAreaProofSchema))
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    packages: z
      .array(choiceMetadata(operationInspectionPackageProofSchema))
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
    inspectors: z
      .array(choiceMetadata(operationInspectionInspectorProofSchema))
      .max(OPERATION_INSPECTION_MAX_CHOICES)
      .nullable(),
  })
  .strict()
  .refine((index) =>
    Object.values(index).every(
      (rows) =>
        !rows || new Set(rows.map((row) => row.proof.id)).size === rows.length,
    ),
  );
const blockers = z.array(z.string().min(1).max(1000)).max(20);
export const operationInspectionCreationBaseSchema = z
  .object({ context: token, canCreate: z.boolean(), blockers })
  .strict();
export const operationInspectionDocumentCommitmentSchema = z
  .object({ version: z.literal(1), sha256: operationInspectionHashSchema })
  .strict();
export const operationInspectionSaveAuthoritySchema = z
  .object({
    operation: z.literal('inspection_save'),
    target: operationInspectionRecordTargetSchema,
  })
  .strict();
export const operationInspectionApproveAuthoritySchema = z
  .object({
    operation: z.literal('inspection_approve'),
    target: operationInspectionRecordTargetSchema,
    documentCommitment: operationInspectionDocumentCommitmentSchema,
  })
  .strict();
export const operationInspectionRecordEntrySchema = z
  .object({
    record: operationInspectionRecordSchema,
    save: operationInspectionSaveAuthoritySchema.nullable(),
    approve: operationInspectionApproveAuthoritySchema.nullable(),
    blockers,
  })
  .strict()
  .refine((value) =>
    [value.save, value.approve].every(
      (authority) =>
        !authority ||
        (['draft', 'in_progress'].includes(value.record.status) &&
          value.record.version <= OPERATION_INSPECTION_MAX_VERSION &&
          authority.target.inspectionId === value.record.id &&
          authority.target.version === value.record.version),
    ),
  );
const commonSource = {
  ...operationInspectionScopeSchema.shape,
  fieldPolicy: operationInspectionFieldPolicySchema,
};
export const operationInspectionCreateSourceSchema = z
  .object({
    ...commonSource,
    operation: z.literal('inspection_create'),
    target: operationInspectionCreateTargetSchema,
    base: operationInspectionCreationBaseSchema,
    fragments: operationInspectionFragmentsSchema,
  })
  .strict();
export const operationInspectionSaveSourceSchema = z
  .object({
    ...commonSource,
    operation: z.literal('inspection_save'),
    target: operationInspectionRecordTargetSchema,
    record: operationInspectionRecordSchema,
    documentCommitment: z.null(),
  })
  .strict();
export const operationInspectionApproveSourceSchema = z
  .object({
    ...commonSource,
    operation: z.literal('inspection_approve'),
    target: operationInspectionRecordTargetSchema,
    record: operationInspectionRecordSchema,
    documentCommitment: operationInspectionDocumentCommitmentSchema,
  })
  .strict();
export const operationInspectionSourceSchema = z
  .discriminatedUnion('operation', [
    operationInspectionCreateSourceSchema,
    operationInspectionSaveSourceSchema,
    operationInspectionApproveSourceSchema,
  ])
  .refine((source) => {
    if (source.operation !== 'inspection_create')
      return (
        source.record.organization_id === source.organizationId &&
        source.record.project_id === source.projectId &&
        source.target.inspectionId === source.record.id &&
        source.target.version === source.record.version &&
        source.record.version <= OPERATION_INSPECTION_MAX_VERSION &&
        ['draft', 'in_progress'].includes(source.record.status)
      );
    return (
      source.base.canCreate &&
      source.target.context === source.base.context &&
      Object.values(source.fragments).every(
        (fragment) => !fragment || fragment.baseContext === source.base.context,
      ) &&
      Object.entries(source.fragments).every(([key, fragment]) =>
        exact(
          fragment?.proof ?? null,
          source.target.selection[key as keyof typeof source.target.selection],
        ),
      ) &&
      (!source.fragments.predecessor ||
        source.fragments.predecessor.body.templateId ===
          source.fragments.template.proof.id)
    );
  });
export const operationInspectionCreationReviewSchema = z
  .object({
    ...commonSource,
    operation: z.literal('inspection_create'),
    base: operationInspectionCreationBaseSchema,
    fragments: operationInspectionPartialFragmentsSchema,
  })
  .strict()
  .refine((review) =>
    Object.values(review.fragments).every(
      (fragment) => !fragment || fragment.baseContext === review.base.context,
    ),
  );
export const operationInspectionReviewSchema = z.union([
  operationInspectionCreationReviewSchema,
  z
    .discriminatedUnion('operation', [
      operationInspectionSaveSourceSchema,
      operationInspectionApproveSourceSchema,
    ])
    .refine(
      (source) => operationInspectionSourceSchema.safeParse(source).success,
    ),
]);
export const operationInspectionContextSchema = z
  .object({
    ...operationInspectionScopeSchema.shape,
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    fieldPolicy: operationInspectionFieldPolicySchema,
    creation: operationInspectionCreationBaseSchema.nullable(),
    records: z
      .array(operationInspectionRecordEntrySchema)
      .max(OPERATION_INSPECTION_MAX_RECORDS),
    choices: operationInspectionChoicesSchema,
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((context) => {
    if (
      operationInspectionBytes(context) > OPERATION_INSPECTION_MAX_CONTEXT_BYTES
    )
      return false;
    if (!context.access.complete || !context.access.view)
      return (
        !context.access.submit &&
        context.creation === null &&
        !context.records.length &&
        Object.values(context.choices).every((rows) => rows === null) &&
        context.reason !== null
      );
    if (
      !context.creation ||
      !unique(context.records, (entry) => entry.record.id)
    )
      return false;
    if (
      context.records.some(
        (entry) =>
          entry.record.organization_id !== context.organizationId ||
          entry.record.project_id !== context.projectId,
      )
    )
      return false;
    if (
      Object.values(context.choices).some(
        (rows) =>
          rows &&
          (new Set(rows.map((fragment) => fragment.proof.id)).size !==
            rows.length ||
            rows.some(
              (fragment) => fragment.baseContext !== context.creation!.context,
            )),
      )
    )
      return false;
    for (const predecessor of context.choices.predecessors ?? []) {
      const row = context.records.find(
        (entry) => entry.record.id === predecessor.proof.id,
      )?.record;
      if (
        !row ||
        row.version !== predecessor.proof.version ||
        row.status !== predecessor.body.status ||
        row.number !== predecessor.body.number ||
        row.template_id !== predecessor.body.templateId ||
        row.is_final !== predecessor.body.isFinal ||
        row.mandatory !== predecessor.body.mandatory ||
        !exact(row.template_snapshot, predecessor.body.templateSnapshot) ||
        context.records.some((entry) => entry.record.predecessor_id === row.id)
      )
        return false;
    }
    const canCreate =
      context.creation.canCreate &&
      !!context.choices.templates?.length &&
      !!context.choices.inspectors?.length;
    return (
      context.access.submit ===
      (canCreate ||
        context.records.some(
          (entry) => entry.save !== null || entry.approve !== null,
        ))
    );
  });
export const operationInspectionDocumentWitnessSchema = z
  .object({
    nonce: operationInspectionHashSchema,
    inputsText: z
      .string()
      .min(1)
      .max(OPERATION_INSPECTION_MAX_CONTEXT_BYTES)
      .refine(
        (value) =>
          new TextEncoder().encode(value).length <=
            OPERATION_INSPECTION_MAX_CONTEXT_BYTES &&
          (() => {
            try {
              return operationInspectionDocumentInputsSchema.safeParse(
                JSON.parse(value),
              ).success;
            } catch {
              return false;
            }
          })(),
      ),
  })
  .strict();
