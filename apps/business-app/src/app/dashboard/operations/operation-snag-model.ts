import { z } from 'zod';
import {
  operationSnagCanonicalInput,
  operationSnagCommandSchema,
  operationSnagOriginalSchema,
} from './operation-snag-command';
import { parseOperationSnagForm } from './operation-snag-form';
import {
  operationSnagActionSchema,
  operationSnagBytes,
  operationSnagChoiceIndexSchema,
  operationSnagContextSchema,
  operationSnagIdentitySchema,
  operationSnagPostHandoverCommitmentSchema,
  operationSnagPostHandoverInputsSchema,
  operationSnagPostHandoverWitnessSchema,
  operationSnagRecordSchema,
  operationSnagReviewSchema,
  operationSnagSourceSchema,
  operationSnagStable,
  operationSnagStatusSchema,
  operationSnagTargetSchema,
  operationSnagUuidSchema,
  operationSnagVersionSchema,
} from './operation-snag-schema';
import {
  OPERATION_SNAG_MAX_ORIGINAL_BYTES,
  OPERATION_SNAG_MAX_RETAINED_BYTES,
  OPERATION_SNAG_POST_HANDOVER_DOMAIN,
  type OperationSnagAction,
  type OperationSnagChoiceIndex,
  type OperationSnagChoices,
  type OperationSnagCommand,
  type OperationSnagContext,
  type OperationSnagForm,
  type OperationSnagIdentity,
  type OperationSnagPostHandoverWitness,
  type OperationSnagReceipt,
  type OperationSnagReferenceFragment,
  type OperationSnagReview,
  type OperationSnagSource,
  type OperationSnagStatus,
  type OperationSnagTarget,
} from './operation-snag-types';
export * from './operation-snag-schema';
export type OperationSnagRawForm = OperationSnagForm;
export type OperationSnagWorkspaceProps = OperationSnagContext;
export type OperationSnagIndex = OperationSnagContext;
export type OperationSnagOriginalSource = OperationSnagSource;
export const operationSnagOriginalSourceSchema = operationSnagSourceSchema;
export function operationSnagTitle(operation: OperationSnagAction): string {
  const labels: Record<OperationSnagAction, string> = {
    snag_create: 'Create snag',
    snag_assign: 'Assign snag',
    snag_in_progress: 'in progress',
    snag_ready_for_review: 'ready for review',
    snag_verified: 'verified',
    snag_closed: 'closed',
    snag_reopened: 'reopened',
  };
  return labels[operation];
}
export function operationSnagPhase(status: string): string {
  return (
    (
      {
        draft: 'Saved on this phone',
        pending: 'Queued on this phone',
        sending: 'Checking original delivery',
        review: 'Needs review',
        done: 'Acknowledged',
        cancelled: 'Cancelled before dispatch',
      } as Record<string, string>
    )[status] ?? 'Needs review'
  );
}
const same = (a: unknown, b: unknown) =>
  operationSnagStable(a) === operationSnagStable(b);
export const sameOperationSnagForm = (
  a: OperationSnagForm | null,
  b: OperationSnagForm | null,
) => same(a, b);
export const sameOperationSnagTarget = (
  a: OperationSnagTarget | null,
  b: OperationSnagTarget | null,
) => same(a, b);
export const sameOperationSnagSource = (
  a: OperationSnagSource | null,
  b: OperationSnagSource | null,
) => same(a, b);
export const sameOperationSnagReview = (
  a: OperationSnagReview | null,
  b: OperationSnagReview | null,
) => same(a, b);
export const sameOperationSnagChoices = (
  a: OperationSnagChoices,
  b: OperationSnagChoices,
) => same(a, b);
export const sameOperationSnagOriginalSource = sameOperationSnagSource;
export function operationSnagOriginalSource(
  source: OperationSnagSource,
): OperationSnagSource {
  return operationSnagSourceSchema.parse(source);
}
export function operationSnagKey(identity: OperationSnagIdentity): string {
  const value = operationSnagIdentitySchema.parse(identity);
  return [value.operation, value.projectId, value.mode, value.recordId].join(
    ':',
  );
}
export function operationSnagTargetBelongs(
  identity: OperationSnagIdentity,
  target: OperationSnagTarget,
): boolean {
  return (
    operationSnagIdentitySchema.safeParse(identity).success &&
    operationSnagTargetSchema.safeParse(target).success &&
    (identity.mode === 'creation'
      ? target.snagId === null && target.version === 0
      : target.snagId === identity.recordId && target.version > 0) &&
    (identity.operation === 'snag_assign'
      ? target.selection !== null
      : target.selection === null)
  );
}
export function operationSnagReviewBelongs(
  identity: OperationSnagIdentity,
  review: OperationSnagReview | null,
): boolean {
  const parsed = operationSnagReviewSchema.safeParse(review);
  if (
    !parsed.success ||
    !operationSnagIdentitySchema.safeParse(identity).success ||
    parsed.data.operation !== identity.operation ||
    parsed.data.projectId !== identity.projectId
  )
    return false;
  return identity.mode === 'creation'
    ? parsed.data.operation === 'snag_create'
    : parsed.data.operation !== 'snag_create' &&
        parsed.data.record.id === identity.recordId;
}
export function operationSnagOriginalSourceBelongs(
  source: OperationSnagSource,
  target: OperationSnagTarget,
  projectId: string,
  operation: OperationSnagAction,
): boolean {
  return (
    operationSnagSourceSchema.safeParse(source).success &&
    source.operation === operation &&
    source.projectId === projectId &&
    sameOperationSnagTarget(source.target, target)
  );
}
export function parseOperationSnagRaw(
  operation: OperationSnagAction,
  value: unknown,
): OperationSnagForm | null {
  const parsed = parseOperationSnagForm(operation, value);
  return parsed &&
    operationSnagBytes(parsed) <= OPERATION_SNAG_MAX_ORIGINAL_BYTES
    ? parsed
    : null;
}
export function operationSnagEmptyChoices(): OperationSnagChoices {
  return { members: null, vendors: null };
}
export function operationSnagIndex(
  value: unknown,
): OperationSnagContext | null {
  const parsed = operationSnagContextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
export function operationSnagChoiceLabel(
  fragment: OperationSnagReferenceFragment,
): string {
  return (
    fragment.body.label ??
    (fragment.proof.kind === 'member' ? 'Selected member' : 'Selected vendor')
  );
}
const find = (rows: OperationSnagReferenceFragment[] | null, raw: string) =>
  operationSnagUuidSchema.safeParse(raw.toLowerCase()).success
    ? (rows?.find((row) => row.proof.id === raw.toLowerCase()) ?? null)
    : null;
/** Only explicit review captures fresh authority. Raw edits preserve the original review. */
export function reviewOperationSnag(
  context: OperationSnagContext,
  identity: OperationSnagIdentity,
  values: OperationSnagForm,
): OperationSnagReview | null {
  const scope = operationSnagIndex(context),
    raw = parseOperationSnagRaw(identity.operation, values);
  if (
    !scope ||
    !scope.access.view ||
    !scope.access.complete ||
    !operationSnagIdentitySchema.safeParse(identity).success ||
    scope.projectId !== identity.projectId ||
    !raw
  )
    return null;
  const common = {
    organizationId: scope.organizationId,
    projectId: scope.projectId,
    actorId: scope.actorId,
    fieldPolicy: scope.fieldPolicy,
  };
  if (identity.mode === 'creation') {
    if (!scope.creation) return null;
    return operationSnagReviewSchema.parse({
      ...common,
      operation: 'snag_create',
      base: scope.creation,
      target: {
        snagId: null,
        version: 0,
        context: scope.creation.context,
        selection: null,
      },
    });
  }
  const entry = scope.records.find(
      (row) => row.record.id === identity.recordId,
    ),
    authority = entry?.actions.find(
      (action) => action.operation === identity.operation,
    );
  if (!entry || !authority) return null;
  if (authority.operation === 'snag_assign') {
    if (!('assigned_to' in raw)) return null;
    const select = (kind: 'member' | 'vendor', value: string) =>
      find(
        kind === 'member' ? scope.choices.members : scope.choices.vendors,
        value,
      ) ??
      (value !== '' &&
      authority.keptReferences[kind]?.proof.id === value.toLowerCase()
        ? authority.keptReferences[kind]
        : null);
    return operationSnagReviewSchema.parse({
      ...common,
      operation: 'snag_assign',
      record: entry.record,
      base: authority,
      fragments: {
        member: select('member', raw.assigned_to),
        vendor: select('vendor', raw.vendor_id),
      },
    });
  }
  return operationSnagReviewSchema.parse({
    ...common,
    operation: authority.operation,
    target: authority.target,
    record: entry.record,
  });
}
const selectionMatches = (
  raw: string,
  fragment: OperationSnagReferenceFragment | null,
) =>
  raw === ''
    ? fragment === null
    : operationSnagUuidSchema.safeParse(raw.toLowerCase()).success &&
      fragment?.proof.id === raw.toLowerCase();
export function composeOperationSnagSource(
  review: OperationSnagReview | null,
  values: OperationSnagForm,
): OperationSnagSource | null {
  const parsed = operationSnagReviewSchema.safeParse(review);
  if (!parsed.success) return null;
  const reviewed = parsed.data;
  if (reviewed.operation !== 'snag_assign') {
    const result = operationSnagSourceSchema.safeParse(reviewed);
    return result.success ? result.data : null;
  }
  if (
    !('assigned_to' in values) ||
    !selectionMatches(values.assigned_to, reviewed.fragments.member) ||
    !selectionMatches(values.vendor_id, reviewed.fragments.vendor)
  )
    return null;
  const result = operationSnagSourceSchema.safeParse({
    ...reviewed,
    target: {
      ...reviewed.base.target,
      selection: {
        member: reviewed.fragments.member?.proof ?? null,
        vendor: reviewed.fragments.vendor?.proof ?? null,
      },
    },
  });
  return result.success ? result.data : null;
}
export function validateOperationSnagSubmission(
  command: OperationSnagCommand,
  source: OperationSnagSource,
): OperationSnagCommand {
  const original = operationSnagCommandSchema.parse(command),
    reviewed = operationSnagSourceSchema.parse(source);
  if (
    !operationSnagOriginalSourceBelongs(
      reviewed,
      original.target,
      original.projectId,
      original.operation,
    )
  )
    throw Error('Review the exact original snag source.');
  if (reviewed.operation === 'snag_assign') {
    const review = {
      organizationId: reviewed.organizationId,
      projectId: reviewed.projectId,
      actorId: reviewed.actorId,
      operation: reviewed.operation,
      fieldPolicy: reviewed.fieldPolicy,
      record: reviewed.record,
      base: reviewed.base,
      fragments: reviewed.fragments,
    };
    if (
      !sameOperationSnagSource(
        composeOperationSnagSource(review, original.values),
        reviewed,
      )
    )
      throw Error('Review the exact selected snag references.');
  }
  return original;
}
export function operationSnagSubmission(
  identity: OperationSnagIdentity,
  values: OperationSnagForm,
  review: OperationSnagReview | null,
): { command: OperationSnagCommand; source: OperationSnagSource } {
  operationSnagIdentitySchema.parse(identity);
  const source = composeOperationSnagSource(review, values);
  if (
    !source ||
    source.operation !== identity.operation ||
    source.projectId !== identity.projectId ||
    !operationSnagTargetBelongs(identity, source.target)
  )
    throw Error(
      'Review the current snag source and selected references before queueing.',
    );
  const command = operationSnagOriginalSchema.parse({
    operation: identity.operation,
    projectId: identity.projectId,
    target: source.target,
    values,
  });
  return { command: validateOperationSnagSubmission(command, source), source };
}
export function operationSnagCommand(
  operation: OperationSnagAction,
  projectId: string,
  target: OperationSnagTarget,
  values: OperationSnagForm,
): OperationSnagCommand {
  return operationSnagOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  });
}
export function operationSnagChoiceIndexMatches(
  index: OperationSnagChoiceIndex,
  choices: OperationSnagChoices,
): boolean {
  if (!operationSnagChoiceIndexSchema.safeParse(index).success) return false;
  for (const category of ['members', 'vendors'] as const) {
    const metadata = index[category],
      bodies = choices[category];
    if (metadata === null || bodies === null) {
      if (metadata !== null || bodies !== null) return false;
      continue;
    }
    if (metadata.length !== bodies.length) return false;
    for (const item of metadata) {
      const fragment = bodies.find((row) => row.proof.id === item.proof.id);
      if (
        !fragment ||
        item.baseContext !== fragment.baseContext ||
        item.eligible !== fragment.eligible ||
        !same(item.proof, fragment.proof) ||
        item.label !== operationSnagChoiceLabel(fragment)
      )
        return false;
    }
  }
  return true;
}
const receiptShape = z
  .object({
    ok: z.literal(true),
    operation: operationSnagActionSchema,
    projectId: operationSnagUuidSchema,
    submissionId: operationSnagUuidSchema,
    target: operationSnagTargetSchema,
    values: z.unknown(),
    result: z
      .object({
        entity: z.literal('project_snags'),
        id: operationSnagUuidSchema,
        version: operationSnagVersionSchema,
        status: operationSnagStatusSchema,
        record: operationSnagRecordSchema,
        postHandoverCommitment:
          operationSnagPostHandoverCommitmentSchema.nullable(),
        postHandoverWitness: operationSnagPostHandoverWitnessSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine((receipt) => {
    if (
      operationSnagBytes(receipt) > OPERATION_SNAG_MAX_RETAINED_BYTES ||
      !operationSnagOriginalSchema.safeParse({
        operation: receipt.operation,
        projectId: receipt.projectId,
        target: receipt.target,
        values: receipt.values,
      }).success
    )
      return false;
    const row = receipt.result.record,
      result = receipt.result;
    return (
      row.id === result.id &&
      row.version === result.version &&
      row.status === result.status &&
      row.project_id === receipt.projectId &&
      result.version === receipt.target.version + 1 &&
      (receipt.operation === 'snag_create'
        ? result.status === 'open' &&
          result.postHandoverCommitment !== null &&
          result.postHandoverWitness !== null
        : result.id === receipt.target.snagId &&
          result.postHandoverCommitment === null &&
          result.postHandoverWitness === null)
    );
  });
/** Shape alone is not an acknowledgment. Await exact receipt matching. */
export const operationSnagReceiptSchema = receiptShape.transform(
  (receipt): OperationSnagReceipt => ({
    ...operationSnagOriginalSchema.parse({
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
export async function operationSnagPostHandoverDigest(
  witness: OperationSnagPostHandoverWitness,
): Promise<string> {
  const value = operationSnagPostHandoverWitnessSchema.parse(witness),
    bytes = new TextEncoder().encode(
      OPERATION_SNAG_POST_HANDOVER_DOMAIN +
        value.nonce +
        '\n' +
        value.inputsText,
    );
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
export async function operationSnagReceiptMatches(
  value: unknown,
  original: OperationSnagCommand,
  submissionId: string,
  originalSource?: OperationSnagSource,
): Promise<boolean> {
  try {
    const receipt = operationSnagReceiptSchema.parse(value),
      command = operationSnagOriginalSchema.parse(original),
      input = operationSnagCanonicalInput(command);
    if (
      receipt.submissionId !== submissionId ||
      receipt.operation !== command.operation ||
      receipt.projectId !== command.projectId ||
      !same(receipt.target, command.target) ||
      !same(receipt.values, command.values)
    )
      return false;
    const source = originalSource
      ? operationSnagSourceSchema.parse(originalSource)
      : undefined;
    if (
      source &&
      !operationSnagOriginalSourceBelongs(
        source,
        command.target,
        command.projectId,
        command.operation,
      )
    )
      return false;
    const row = receipt.result.record;
    if (source && row.organization_id !== source.organizationId) return false;
    if (command.operation === 'snag_create') {
      if (source && source.operation !== 'snag_create') return false;
      const witness = receipt.result.postHandoverWitness,
        commitment = receipt.result.postHandoverCommitment;
      if (
        !witness ||
        !commitment ||
        (await operationSnagPostHandoverDigest(witness)) !==
          commitment.sha256 ||
        (source?.operation === 'snag_create' &&
          !same(commitment, source.base.postHandoverCommitment))
      )
        return false;
      const inputs = operationSnagPostHandoverInputsSchema.parse(
        JSON.parse(witness.inputsText),
      );
      return (
        row.title === input.title &&
        row.description === input.description &&
        row.priority === input.priority &&
        row.post_handover === inputs.post_handover &&
        row.area_id === null &&
        row.task_id === null &&
        row.inspection_id === null &&
        row.assigned_to === null &&
        row.vendor_id === null &&
        row.due_date === null &&
        row.resolution === '' &&
        row.verification === '' &&
        row.created_at === row.updated_at &&
        (!source || row.created_by === source.actorId)
      );
    }
    if (source?.operation === 'snag_create') return false;
    const expectedStatus = (
      command.operation === 'snag_assign'
        ? 'assigned'
        : command.operation.slice(5)
    ) as OperationSnagStatus;
    if (row.status !== expectedStatus) return false;
    const changed =
      command.operation === 'snag_assign'
        ? {
            assigned_to: command.values.assigned_to.toLowerCase() || null,
            vendor_id: command.values.vendor_id.toLowerCase() || null,
          }
        : {
            resolution:
              command.values.resolution === ''
                ? (source?.record.resolution ?? row.resolution)
                : command.values.resolution,
            verification:
              command.values.verification === ''
                ? (source?.record.verification ?? row.verification)
                : command.values.verification,
          };
    if (
      !Object.entries(changed).every(
        ([key, part]) => row[key as keyof typeof row] === part,
      )
    )
      return false;
    return (
      !source ||
      same(row, {
        ...source.record,
        ...changed,
        status: expectedStatus,
        version: source.record.version + 1,
        updated_at: row.updated_at,
      })
    );
  } catch {
    return false;
  }
}
