import type { PhoneRow } from '../phone-editor';
import { newOperationSnagForm } from './operation-snag-form';
import {
  operationSnagBytes,
  operationSnagContextSchema,
  operationSnagReceiptSchema,
  operationSnagSubmission,
  parseOperationSnagRaw,
  reviewOperationSnag,
  sameOperationSnagReview,
} from './operation-snag-model';
import {
  snagContext,
  snagIds,
  snagReceiptFor,
  snagToken,
} from './operation-snag.test-fixtures';
import {
  snagSubmissionOrNull,
  operationSnagIdentityFrom,
  type OperationSnagView,
} from './operation-snag-native';
import type {
  OperationSnagAction,
  OperationSnagChoiceIndex,
  OperationSnagContext,
  OperationSnagForm,
  OperationSnagIdentity,
  OperationSnagReceipt,
  OperationSnagReview,
  OperationSnagStatus,
} from './operation-snag-types';
export {
  snagIds,
  snagContext,
  snagPreparation,
  snagRecord,
  snagToken,
} from './operation-snag.test-fixtures';
export const snagUiId = (value: number) =>
  '99990000-0000-4000-8000-' + value.toString(16).padStart(12, '0');
export const snagUiHash = (value: number) =>
  value.toString(16).padStart(64, '0');
export const snagUiToken = snagToken;
const recordIds = {
  snag_assign: snagIds.record,
  snag_in_progress: snagIds.record,
  snag_ready_for_review: snagUiId(21),
  snag_verified: snagUiId(22),
  snag_closed: snagUiId(23),
  snag_reopened: snagUiId(24),
} as const;
export function snagWorkspace(): OperationSnagContext {
  const context = snagContext();
  for (const [number, status] of [
    [21, 'in_progress'],
    [22, 'ready_for_review'],
    [23, 'verified'],
    [24, 'closed'],
    [25, 'open'],
  ] as [number, OperationSnagStatus][]) {
    context.records.push(
      snagContext({
        id: snagUiId(number),
        number: 'SNAG-00' + number,
        status,
        title: 'Saved snag ' + number,
        resolution: '  Saved resolution ' + number + '\nSecond line  ',
        verification: '  Saved verification ' + number + '  ',
      }).records[0]!,
    );
  }
  return operationSnagContextSchema.parse(context);
}
export function snagIdentity(
  operation: OperationSnagAction = 'snag_create',
  recordId?: string,
): OperationSnagIdentity {
  return operation === 'snag_create'
    ? {
        operation,
        projectId: snagIds.project,
        mode: 'creation',
        recordId: recordId ?? snagIds.creation,
      }
    : {
        operation,
        projectId: snagIds.project,
        mode: 'record',
        recordId: recordId ?? recordIds[operation],
      };
}
export function snagValues(
  identity = snagIdentity(),
  context = snagWorkspace(),
  complete = true,
): OperationSnagForm {
  const record = context.records.find(
    (entry) => entry.record.id === identity.recordId,
  )?.record;
  const values = newOperationSnagForm(
    identity.operation,
    identity.projectId,
    record ?? null,
  );
  if (complete && 'title' in values) {
    values.title = '  Door gap\n';
    values.description = ' Exact unfinished detail  ';
  }
  if (complete && 'assigned_to' in values) {
    values.assigned_to = snagIds.actor;
    values.vendor_id = snagIds.vendor;
  }
  return values;
}
/** Synthetic native metadata is opaque; selected full bodies are checked separately. */
export function snagChoiceIndex(
  context: OperationSnagContext,
): OperationSnagChoiceIndex {
  const output: OperationSnagChoiceIndex = { members: null, vendors: null };
  for (const key of ['members', 'vendors'] as const)
    output[key] =
      context.choices[key]?.map((fragment) => ({
        baseContext: fragment.baseContext,
        proof: fragment.proof,
        eligible: true,
        label: fragment.body.label ?? 'Selected record',
        fragmentHash: snagUiHash(operationSnagBytes(fragment)),
        fragmentBytes: operationSnagBytes(fragment),
      })) ?? null;
  return output;
}
export function snagView(
  identity = snagIdentity(),
  context = snagWorkspace(),
  patch: Partial<OperationSnagView> = {},
): OperationSnagView {
  const entry = context.records.find(
      (item) => item.record.id === identity.recordId,
    ),
    available =
      context.access.complete &&
      context.access.view &&
      (identity.mode === 'creation'
        ? !!context.creation?.canCreate
        : !!entry?.actions.some(
            (action) => action.operation === identity.operation,
          )),
    seed =
      context.access.view && (identity.mode === 'creation' || entry)
        ? parseOperationSnagRaw(
            identity.operation,
            newOperationSnagForm(
              identity.operation,
              identity.projectId,
              entry?.record ?? null,
            ),
          )
        : null,
    values = patch.values === undefined ? null : structuredClone(patch.values),
    review = patch.review === undefined ? null : structuredClone(patch.review),
    currentReview =
      (values ?? seed)
        ? reviewOperationSnag(context, identity, (values ?? seed)!)
        : null,
    original = snagSubmissionOrNull(identity, values, review),
    current = snagSubmissionOrNull(identity, values ?? seed, currentReview),
    status = patch.status ?? 'draft',
    same = sameOperationSnagReview(review, currentReview),
    canSave = status === 'draft' && context.access.view;
  return {
    supported: true,
    token: snagUiHash(1),
    values,
    currentValues: seed,
    review,
    currentReview,
    source: original?.source ?? null,
    target: original?.command.target ?? null,
    currentSource: current?.source ?? null,
    currentTarget: current?.command.target ?? null,
    currentChoices: snagChoiceIndex(context),
    status,
    conflict: !same || !available,
    message: '',
    canSave,
    canReview: canSave && values !== null && currentReview !== null && !same,
    canSubmit: canSave && available && !!original && same,
    canStartCurrent:
      status === 'done' && identity.mode === 'record' && !!seed && !same,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
    ...patch,
    ...identity,
  };
}
export function snagReadyView(
  identity = snagIdentity(),
  context = snagWorkspace(),
): OperationSnagView {
  const values = snagValues(identity, context),
    review = reviewOperationSnag(context, identity, values);
  return snagView(identity, context, { values, review });
}
export function snagReceipt(
  identity: OperationSnagIdentity,
  values: OperationSnagForm,
  review: OperationSnagReview,
  submissionId: string = snagIds.submission,
  createdId: string = snagUiId(500),
): OperationSnagReceipt {
  const original = operationSnagSubmission(identity, values, review),
    receipt = snagReceiptFor(
      {
        context: snagWorkspace(),
        identity,
        values,
        review,
        ...original,
      },
      submissionId,
    );
  if (identity.mode === 'creation') {
    receipt.result.id = createdId;
    receipt.result.record.id = createdId;
  }
  return operationSnagReceiptSchema.parse(receipt);
}
export function snagQueuedRow(
  view = snagReadyView(),
  key: string = snagIds.submission,
): PhoneRow {
  if (!view.values || !view.review)
    throw Error('A complete fixture original is required.');
  const original = operationSnagSubmission(
    operationSnagIdentityFrom(view),
    view.values,
    view.review,
  );
  return {
    key,
    kind: 'site',
    state: 'pending',
    label: 'Retained snag',
    input: original.command,
    operationSnag: {
      format: 1,
      sourceId: [view.operation, view.mode, view.recordId].join(':'),
      recordId: view.recordId,
      mode: view.mode,
      epoch: snagUiId(200),
      receiptVersion: 1,
    },
  };
}
export function snagCapacityFixture() {
  const context = snagWorkspace(),
    identity = snagIdentity('snag_assign');
  context.records = [context.records[0]!];
  context.records[0]!.record.description =
    ' '.repeat(560000) + 'Historical snag detail';
  operationSnagContextSchema.parse(context);
  const original = snagReadyView(identity, context),
    view: OperationSnagView = {
      ...original,
      currentValues: null,
      currentReview: null,
      currentSource: null,
      currentTarget: null,
      currentChoices: { members: null, vendors: null },
      canReview: false,
      canSubmit: false,
      canStartCurrent: false,
      conflict: true,
      message:
        'This snag is too large to review here. Your exact saved fields and original evidence remain available.',
    };
  return { context, identity, original, view };
}
