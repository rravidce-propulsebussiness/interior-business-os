import { z } from 'zod';
import {
  operationInspectionCanonicalInput,
  operationInspectionCommandSchema,
  operationInspectionOriginalSchema,
} from './operation-inspection-command';
import {
  operationInspectionEffectiveNotes,
  parseOperationInspectionForm,
} from './operation-inspection-form';
import {
  operationInspectionActionSchema,
  operationInspectionBytes,
  operationInspectionChoiceIndexSchema,
  operationInspectionContextSchema,
  operationInspectionDocumentCommitmentSchema,
  operationInspectionDocumentInputsSchema,
  operationInspectionDocumentWitnessSchema,
  operationInspectionIdentitySchema,
  operationInspectionRecordSchema,
  operationInspectionReviewSchema,
  operationInspectionSourceSchema,
  operationInspectionStable,
  operationInspectionStatusSchema,
  operationInspectionTargetSchema,
  operationInspectionUuidSchema,
  operationInspectionVersionSchema,
} from './operation-inspection-schema';
import {
  OPERATION_INSPECTION_DOCUMENT_DOMAIN,
  OPERATION_INSPECTION_MAX_ORIGINAL_BYTES,
  OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  type OperationInspectionAction,
  type OperationInspectionChoiceIndex,
  type OperationInspectionChoices,
  type OperationInspectionChecklistDefinition,
  type OperationInspectionChecklistItem,
  type OperationInspectionCommand,
  type OperationInspectionContext,
  type OperationInspectionDocument,
  type OperationInspectionDocumentWitness,
  type OperationInspectionForm,
  type OperationInspectionIdentity,
  type OperationInspectionRecord,
  type OperationInspectionReceipt,
  type OperationInspectionReview,
  type OperationInspectionSource,
  type OperationInspectionTarget,
} from './operation-inspection-types';

export * from './operation-inspection-schema';
export type OperationInspectionRawForm = OperationInspectionForm;
export type OperationInspectionWorkspaceProps = OperationInspectionContext;
export type OperationInspectionIndex = OperationInspectionContext;
export type OperationInspectionOriginalSource = OperationInspectionSource;
export const operationInspectionOriginalSourceSchema =
  operationInspectionSourceSchema;
export function operationInspectionTitle(
  operation: OperationInspectionAction,
): string {
  return operation === 'inspection_create'
    ? 'Start inspection'
    : operation === 'inspection_save'
      ? 'Save inspection'
      : 'Approve inspection';
}
export function operationInspectionPhase(status: string): string {
  const labels: Record<string, string> = {
    draft: 'Saved on this phone',
    pending: 'Queued on this phone',
    sending: 'Checking original delivery',
    review: 'Needs review',
    done: 'Acknowledged',
  };
  return labels[status] ?? 'Needs review';
}
export const sameOperationInspectionForm = (
  a: OperationInspectionForm | null,
  b: OperationInspectionForm | null,
) => operationInspectionStable(a) === operationInspectionStable(b);
export const sameOperationInspectionTarget = (
  a: OperationInspectionTarget | null,
  b: OperationInspectionTarget | null,
) => operationInspectionStable(a) === operationInspectionStable(b);
export const sameOperationInspectionSource = (
  a: OperationInspectionSource | null,
  b: OperationInspectionSource | null,
) => operationInspectionStable(a) === operationInspectionStable(b);
export const sameOperationInspectionReview = (
  a: OperationInspectionReview | null,
  b: OperationInspectionReview | null,
) => operationInspectionStable(a) === operationInspectionStable(b);
export const sameOperationInspectionChoices = (
  a: OperationInspectionChoices,
  b: OperationInspectionChoices,
) => operationInspectionStable(a) === operationInspectionStable(b);
export const sameOperationInspectionOriginalSource =
  sameOperationInspectionSource;
export function operationInspectionOriginalSource(
  source: OperationInspectionSource,
): OperationInspectionOriginalSource {
  return operationInspectionSourceSchema.parse(source);
}
export function operationInspectionKey(
  identity: OperationInspectionIdentity,
): string {
  const id = operationInspectionIdentitySchema.parse(identity);
  return [id.operation, id.projectId, id.mode, id.recordId].join(':');
}
export function operationInspectionTargetBelongs(
  identity: OperationInspectionIdentity,
  target: OperationInspectionTarget,
): boolean {
  return (
    operationInspectionIdentitySchema.safeParse(identity).success &&
    operationInspectionTargetSchema.safeParse(target).success &&
    (identity.mode === 'creation'
      ? target.inspectionId === null && target.version === 0
      : target.inspectionId === identity.recordId && target.version > 0)
  );
}
export function operationInspectionOriginalSourceBelongs(
  source: OperationInspectionSource,
  target: OperationInspectionTarget,
  projectId: string,
  operation: OperationInspectionAction,
): boolean {
  return (
    operationInspectionSourceSchema.safeParse(source).success &&
    source.operation === operation &&
    source.projectId === projectId &&
    sameOperationInspectionTarget(source.target, target)
  );
}
export function parseOperationInspectionRaw(
  operation: OperationInspectionAction,
  value: unknown,
): OperationInspectionForm | null {
  const parsed = parseOperationInspectionForm(operation, value);
  return parsed &&
    operationInspectionBytes(parsed) <= OPERATION_INSPECTION_MAX_ORIGINAL_BYTES
    ? parsed
    : null;
}
export function operationInspectionEmptyChoices(): OperationInspectionChoices {
  return {
    templates: null,
    predecessors: null,
    areas: null,
    packages: null,
    inspectors: null,
  };
}
export function operationInspectionIndex(
  value: unknown,
): OperationInspectionContext | null {
  const parsed = operationInspectionContextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
const find = <T extends { proof: { id: string } }>(
  rows: T[] | null,
  raw: string,
): T | null => {
  const id = operationInspectionUuidSchema.safeParse(raw.toLowerCase());
  return id.success
    ? (rows?.find((row) => row.proof.id === id.data) ?? null)
    : null;
};
/** Explicit review only. Saving raw fields never calls this to replace prior evidence. */
export function reviewOperationInspection(
  context: OperationInspectionContext,
  identity: OperationInspectionIdentity,
  values: OperationInspectionForm,
): OperationInspectionReview | null {
  const scope = operationInspectionIndex(context);
  if (
    !scope ||
    !scope.access.view ||
    !scope.access.complete ||
    !operationInspectionIdentitySchema.safeParse(identity).success ||
    scope.projectId !== identity.projectId
  )
    return null;
  const raw = parseOperationInspectionRaw(identity.operation, values);
  if (!raw) return null;
  const common = {
    organizationId: scope.organizationId,
    projectId: scope.projectId,
    actorId: scope.actorId,
    fieldPolicy: scope.fieldPolicy,
  };
  if (identity.mode === 'creation') {
    if (!scope.creation || !('template_id' in raw)) return null;
    return operationInspectionReviewSchema.parse({
      ...common,
      operation: 'inspection_create',
      base: scope.creation,
      fragments: {
        template: find(scope.choices.templates, raw.template_id),
        predecessor: find(scope.choices.predecessors, raw.predecessor_id),
        area: find(scope.choices.areas, raw.area_id),
        package: find(scope.choices.packages, raw.work_package_id),
        inspector: find(scope.choices.inspectors, raw.inspector_id),
      },
    });
  }
  const entry = scope.records.find(
    (row) => row.record.id === identity.recordId,
  );
  const authority =
    identity.operation === 'inspection_save' ? entry?.save : entry?.approve;
  if (!entry || !authority) return null;
  return operationInspectionReviewSchema.parse({
    ...common,
    operation: authority.operation,
    target: authority.target,
    record: entry.record,
    documentCommitment:
      authority.operation === 'inspection_approve'
        ? authority.documentCommitment
        : null,
  });
}
const selectionMatches = (
  raw: string,
  fragment: { proof: { id: string } } | null,
): boolean =>
  raw === ''
    ? fragment === null
    : operationInspectionUuidSchema.safeParse(raw.toLowerCase()).success &&
      fragment?.proof.id === raw.toLowerCase();
/** A complete selected source can exist while other raw fields still need correction. */
export function composeOperationInspectionSource(
  review: OperationInspectionReview | null,
  values: OperationInspectionForm,
): OperationInspectionSource | null {
  const parsed = operationInspectionReviewSchema.safeParse(review);
  if (!parsed.success) return null;
  const source = parsed.data;
  if (source.operation !== 'inspection_create')
    return operationInspectionSourceSchema.parse(source);
  if (
    !('template_id' in values) ||
    !source.base.canCreate ||
    !source.fragments.template ||
    !source.fragments.inspector ||
    values.project_id.toLowerCase() !== source.projectId
  )
    return null;
  const fields = [
    ['template_id', source.fragments.template],
    ['predecessor_id', source.fragments.predecessor],
    ['area_id', source.fragments.area],
    ['work_package_id', source.fragments.package],
    ['inspector_id', source.fragments.inspector],
  ] as const;
  if (
    !fields.every(([key, fragment]) => selectionMatches(values[key], fragment))
  )
    return null;
  const candidate = operationInspectionSourceSchema.safeParse({
    ...source,
    target: {
      inspectionId: null,
      version: 0,
      context: source.base.context,
      selection: {
        template: source.fragments.template.proof,
        predecessor: source.fragments.predecessor?.proof ?? null,
        area: source.fragments.area?.proof ?? null,
        package: source.fragments.package?.proof ?? null,
        inspector: source.fragments.inspector.proof,
      },
    },
  });
  return candidate.success ? candidate.data : null;
}
export function operationInspectionChecklist(
  definitions: OperationInspectionChecklistDefinition[],
  command: Exclude<
    OperationInspectionCommand,
    { operation: 'inspection_create' }
  >,
): OperationInspectionChecklistItem[] {
  const rows = command.values.results;
  if (
    rows.length !== definitions.length ||
    new Set(rows.map((row) => row.key)).size !== definitions.length
  )
    throw Error('Keep every frozen checklist item exactly once.');
  return definitions.map((item) => {
    const answer = rows.find((row) => row.key === item.key);
    if (!answer) throw Error('Keep every frozen checklist item exactly once.');
    if (
      command.operation === 'inspection_approve' &&
      item.required &&
      !['pass', 'fail'].includes(answer.result)
    )
      throw Error(
        'Complete every required checklist item before deciding the inspection.',
      );
    if (
      command.operation === 'inspection_approve' &&
      command.values.status === 'passed' &&
      (answer.result === 'fail' || (item.required && answer.result !== 'pass'))
    )
      throw Error('Failed or unchecked requirements cannot pass.');
    return {
      ...item,
      result: answer.result as OperationInspectionChecklistItem['result'],
      note: answer.note,
    };
  });
}
export function validateOperationInspectionSubmission(
  command: OperationInspectionCommand,
  source: OperationInspectionSource,
): OperationInspectionCommand {
  const original = operationInspectionCommandSchema.parse(command);
  const reviewed = operationInspectionSourceSchema.parse(source);
  if (
    !operationInspectionOriginalSourceBelongs(
      reviewed,
      original.target,
      original.projectId,
      original.operation,
    )
  )
    throw Error('Review the exact original inspection source.');
  if (
    original.operation !== 'inspection_create' &&
    reviewed.operation !== 'inspection_create'
  )
    operationInspectionChecklist(
      reviewed.record.template_snapshot.checklist,
      original,
    );
  return original;
}
export function operationInspectionSubmission(
  identity: OperationInspectionIdentity,
  values: OperationInspectionForm,
  review: OperationInspectionReview | null,
): { command: OperationInspectionCommand; source: OperationInspectionSource } {
  operationInspectionIdentitySchema.parse(identity);
  const source = composeOperationInspectionSource(review, values);
  if (
    !source ||
    source.operation !== identity.operation ||
    source.projectId !== identity.projectId ||
    !operationInspectionTargetBelongs(identity, source.target)
  )
    throw Error(
      'Review the selected inspection references and current source before queueing.',
    );
  const command = operationInspectionOriginalSchema.parse({
    operation: identity.operation,
    projectId: identity.projectId,
    target: source.target,
    values,
  });
  return {
    command: validateOperationInspectionSubmission(command, source),
    source,
  };
}
export function operationInspectionCommand(
  operation: OperationInspectionAction,
  projectId: string,
  target: OperationInspectionTarget,
  values: OperationInspectionForm,
): OperationInspectionCommand {
  return operationInspectionOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  });
}
/** Native hashes/byte counts stay opaque; the selected native reader verifies their bodies. */
export function operationInspectionChoiceIndexMatches(
  index: OperationInspectionChoiceIndex,
  choices: OperationInspectionChoices,
): boolean {
  if (!operationInspectionChoiceIndexSchema.safeParse(index).success)
    return false;
  for (const category of [
    'templates',
    'predecessors',
    'areas',
    'packages',
    'inspectors',
  ] as const) {
    const metadata = index[category],
      bodies = choices[category];
    if (metadata === null || bodies === null) {
      if (metadata !== null || bodies !== null) return false;
      continue;
    }
    if (metadata.length !== bodies.length) return false;
    for (const item of metadata) {
      const fragment = bodies.find((body) => body.proof.id === item.proof.id);
      if (
        !fragment ||
        item.baseContext !== fragment.baseContext ||
        item.eligible !== fragment.eligible ||
        operationInspectionStable(item.proof) !==
          operationInspectionStable(fragment.proof)
      )
        return false;
      const body = fragment.body;
      const label =
        'snapshot' in body
          ? body.snapshot.name
          : 'number' in body
            ? body.number
            : 'name' in body
              ? body.name
              : body.label;
      if (item.label !== label) return false;
    }
  }
  return true;
}

const receiptShape = z
  .object({
    ok: z.literal(true),
    operation: operationInspectionActionSchema,
    projectId: operationInspectionUuidSchema,
    submissionId: operationInspectionUuidSchema,
    target: operationInspectionTargetSchema,
    values: z.unknown(),
    result: z
      .object({
        entity: z.literal('project_inspections'),
        id: operationInspectionUuidSchema,
        version: operationInspectionVersionSchema,
        status: operationInspectionStatusSchema,
        record: operationInspectionRecordSchema,
        documentCommitment:
          operationInspectionDocumentCommitmentSchema.nullable(),
        documentWitness: operationInspectionDocumentWitnessSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine((receipt) => {
    if (
      operationInspectionBytes(receipt) >
        OPERATION_INSPECTION_MAX_RETAINED_BYTES ||
      !operationInspectionOriginalSchema.safeParse({
        operation: receipt.operation,
        projectId: receipt.projectId,
        target: receipt.target,
        values: receipt.values,
      }).success
    )
      return false;
    const result = receipt.result;
    return (
      result.record.id === result.id &&
      result.record.version === result.version &&
      result.record.status === result.status &&
      result.record.project_id === receipt.projectId &&
      result.version === receipt.target.version + 1 &&
      (receipt.operation === 'inspection_create'
        ? result.status === 'draft'
        : result.id === receipt.target.inspectionId) &&
      (receipt.operation === 'inspection_approve'
        ? result.documentCommitment !== null && result.documentWitness !== null
        : result.documentCommitment === null && result.documentWitness === null)
    );
  });
/** Synchronous shape validation is not an acknowledgment: await receipt matching. */
export const operationInspectionReceiptSchema = receiptShape.transform(
  (receipt): OperationInspectionReceipt => ({
    ...operationInspectionOriginalSchema.parse({
      operation: receipt.operation,
      projectId: receipt.projectId,
      target: receipt.target,
      values: receipt.values,
    }),
    ok: true,
    submissionId: receipt.submissionId,
    result: receipt.result,
  }),
);
export async function operationInspectionDocumentDigest(
  witness: OperationInspectionDocumentWitness,
): Promise<string> {
  const value = operationInspectionDocumentWitnessSchema.parse(witness);
  const bytes = new TextEncoder().encode(
    OPERATION_INSPECTION_DOCUMENT_DOMAIN +
      value.nonce +
      '\n' +
      value.inputsText,
  );
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
export async function operationInspectionReceiptMatches(
  value: unknown,
  original: OperationInspectionCommand,
  submissionId: string,
  originalSource?: OperationInspectionSource,
): Promise<boolean> {
  try {
    const receipt = operationInspectionReceiptSchema.parse(value);
    const command = operationInspectionOriginalSchema.parse(original);
    if (
      receipt.submissionId !== submissionId ||
      receipt.operation !== command.operation ||
      receipt.projectId !== command.projectId ||
      !sameOperationInspectionTarget(receipt.target, command.target) ||
      !sameOperationInspectionForm(receipt.values, command.values)
    )
      return false;
    const source = originalSource
      ? operationInspectionSourceSchema.parse(originalSource)
      : undefined;
    if (
      source &&
      !operationInspectionOriginalSourceBelongs(
        source,
        command.target,
        command.projectId,
        command.operation,
      )
    )
      return false;
    operationInspectionCanonicalInput(command);
    const row = receipt.result.record;
    if (source && row.organization_id !== source.organizationId) return false;
    if (command.operation === 'inspection_create') {
      if (source && source.operation !== 'inspection_create') return false;
      const selected = command.target.selection;
      if (
        row.template_id !== selected.template.id ||
        row.inspector_id !== selected.inspector.id ||
        row.area_id !== (selected.area?.id ?? null) ||
        row.work_package_id !== (selected.package?.id ?? null) ||
        row.predecessor_id !== (selected.predecessor?.id ?? null) ||
        row.notes !== command.values.notes ||
        (command.values.inspection_date !== '' &&
          row.inspection_date !== command.values.inspection_date) ||
        row.created_at !== row.updated_at
      )
        return false;
      if (source?.operation === 'inspection_create') {
        const predecessor = source.fragments.predecessor?.body;
        const snapshot =
          predecessor?.templateSnapshot ??
          source.fragments.template.body.snapshot;
        if (
          row.created_by !== source.actorId ||
          operationInspectionStable(row.template_snapshot) !==
            operationInspectionStable(snapshot) ||
          row.is_final !== (predecessor?.isFinal ?? snapshot.is_final) ||
          row.mandatory !== (predecessor?.mandatory ?? snapshot.mandatory) ||
          operationInspectionStable(row.checklist) !==
            operationInspectionStable(
              snapshot.checklist.map((item) => ({
                ...item,
                result: 'not_checked',
                note: '',
              })),
            )
        )
          return false;
      } else if (
        row.checklist.some(
          (item) => item.result !== 'not_checked' || item.note !== '',
        )
      )
        return false;
      return true;
    }
    if (source?.operation === 'inspection_create') return false;
    const expectedChecklist = operationInspectionChecklist(
      source?.record.template_snapshot.checklist ??
        row.template_snapshot.checklist,
      command,
    );
    const effectiveNotes = operationInspectionEffectiveNotes(
      command.values.notes,
      source?.record.notes ?? row.notes,
    );
    if (
      operationInspectionStable(row.checklist) !==
        operationInspectionStable(expectedChecklist) ||
      row.notes !== effectiveNotes
    )
      return false;
    let document: OperationInspectionDocument | null = null;
    if (command.operation === 'inspection_approve') {
      if (
        row.status !== command.values.status ||
        row.approved_at !== row.updated_at ||
        !receipt.result.documentWitness ||
        !receipt.result.documentCommitment
      )
        return false;
      if (
        source &&
        (source.operation !== 'inspection_approve' ||
          row.approved_by !== source.actorId ||
          operationInspectionStable(source.documentCommitment) !==
            operationInspectionStable(receipt.result.documentCommitment))
      )
        return false;
      if (
        (await operationInspectionDocumentDigest(
          receipt.result.documentWitness,
        )) !== receipt.result.documentCommitment.sha256
      )
        return false;
      const inputs = operationInspectionDocumentInputsSchema.parse(
        JSON.parse(receipt.result.documentWitness.inputsText),
      );
      document = {
        ...inputs.header,
        kind: 'inspection',
        number: row.number,
        date: row.inspection_date,
        type: row.template_snapshot.name,
        area: inputs.area,
        inspector: inputs.inspector,
        checklist: expectedChecklist,
        result: command.values.status as OperationInspectionDocument['result'],
        notes: effectiveNotes,
      };
      if (
        operationInspectionStable(row.document_snapshot) !==
        operationInspectionStable(document)
      )
        return false;
    } else if (row.status !== 'in_progress') return false;
    if (source) {
      const expected: OperationInspectionRecord = {
        ...source.record,
        version: command.target.version + 1,
        status:
          command.operation === 'inspection_save'
            ? 'in_progress'
            : (command.values.status as OperationInspectionRecord['status']),
        checklist: expectedChecklist,
        notes: effectiveNotes,
        updated_at: row.updated_at,
        ...(command.operation === 'inspection_approve'
          ? {
              approved_at: row.approved_at,
              approved_by: source.actorId,
              document_snapshot: document,
            }
          : {}),
      };
      if (
        operationInspectionStable(row) !== operationInspectionStable(expected)
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
