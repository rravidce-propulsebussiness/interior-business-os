import type { PhoneRow } from '../phone-editor';
import { newOperationStockForm } from './operation-stock-form';
import {
  operationStockBytes,
  operationStockChoiceLabel,
  operationStockContextSchema,
  operationStockEmptyChoices,
  operationStockReceiptSchema,
  operationStockSubmission,
  reviewOperationStock,
  sameOperationStockReview,
} from './operation-stock-model';
import {
  stockContext,
  stockIds,
  stockPreparation,
  stockReceiptFor,
  stockToken,
} from './operation-stock.test-fixtures';
import {
  stockSubmissionOrNull,
  operationStockIdentityFrom,
  type OperationStockView,
} from './operation-stock-native';
import type {
  OperationStockAction,
  OperationStockChoiceIndex,
  OperationStockContext,
  OperationStockForm,
  OperationStockIdentity,
  OperationStockReview,
  OperationStockReceipt,
} from './operation-stock-types';

export {
  stockIds,
  stockContext,
  stockPreparation,
  stockToken,
} from './operation-stock.test-fixtures';
export const stockUiId = (value: number) =>
  '99990000-0000-4000-8000-' + value.toString(16).padStart(12, '0');
export const stockUiHash = (value: number) =>
  value.toString(16).padStart(64, '0');
export const stockUiToken = (value: number) =>
  stockToken('1').split(':')[0] + ':' + value.toString(16).padStart(32, '0');
export const stockWorkspace = (projectId: string | null = stockIds.project) =>
  stockContext(projectId);
export function stockIdentity(
  operation: OperationStockAction = 'stock_transfer',
  recordId = stockIds.preparation,
  projectId: string | null = stockIds.project,
): OperationStockIdentity {
  return { operation, projectId, mode: 'creation', recordId };
}
export function stockValues(
  identity = stockIdentity(),
  context = stockWorkspace(identity.projectId),
  complete = true,
): OperationStockForm {
  return complete
    ? stockPreparation(identity.operation, context).values
    : newOperationStockForm(identity.operation, identity.projectId);
}
/** Synthetic native hash metadata. Source proof tests compare exact authorized fragments. */
export function stockChoiceIndex(
  context: OperationStockContext,
): OperationStockChoiceIndex {
  return Object.fromEntries(
    Object.entries(context.choices).map(([category, rows]) => [
      category,
      rows === null
        ? null
        : rows.map((fragment) => ({
            baseContext: fragment.baseContext,
            proof: fragment.proof,
            eligible: true,
            label: operationStockChoiceLabel(fragment),
            fragmentHash: stockUiHash(operationStockBytes(fragment)),
            fragmentBytes: operationStockBytes(fragment),
          })),
    ]),
  ) as OperationStockChoiceIndex;
}
export function stockView(
  identity = stockIdentity(),
  context = stockWorkspace(identity.projectId),
  patch: Partial<OperationStockView> = {},
): OperationStockView {
  const available =
      context.access.complete &&
      context.access.view &&
      !!context.bases.find((base) => base.operation === identity.operation)
        ?.canCreate,
    seed = context.access.view
      ? newOperationStockForm(identity.operation, identity.projectId)
      : null,
    values = patch.values === undefined ? null : structuredClone(patch.values),
    review = patch.review === undefined ? null : structuredClone(patch.review),
    currentReview =
      (values ?? seed)
        ? reviewOperationStock(context, identity, (values ?? seed)!)
        : null,
    original = stockSubmissionOrNull(identity, values, review),
    current = stockSubmissionOrNull(identity, values ?? seed, currentReview),
    same = sameOperationStockReview(review, currentReview),
    status = patch.status ?? 'draft',
    canSave = status === 'draft' && context.access.view,
    formReady =
      identity.operation !== 'stock_issue_to_site' ||
      !!(values && 'received_by' in values && values.received_by !== '');
  return {
    supported: true,
    token: stockUiHash(1),
    values,
    currentValues: seed,
    review,
    currentReview,
    source: original?.source ?? null,
    target: original?.command.target ?? null,
    currentSource: current?.source ?? null,
    currentTarget: current?.command.target ?? null,
    currentChoices: stockChoiceIndex(context),
    status,
    conflict: !same || !available,
    message: '',
    canSave,
    canReview:
      canSave &&
      available &&
      values !== null &&
      currentReview !== null &&
      !same,
    canSubmit: canSave && available && !!original && same && formReady,
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
    ...patch,
    ...identity,
  };
}
export function stockReadyView(
  identity = stockIdentity(),
  context = stockWorkspace(identity.projectId),
): OperationStockView {
  const values = stockValues(identity, context),
    review = reviewOperationStock(context, identity, values);
  return stockView(identity, context, { values, review });
}
export function stockReceipt(
  identity: OperationStockIdentity,
  values: OperationStockForm,
  review: OperationStockReview,
  submissionId = stockIds.submission,
  createdId = stockIds.created,
): OperationStockReceipt {
  const original = operationStockSubmission(identity, values, review),
    receipt = stockReceiptFor(original.command, original.source, submissionId);
  receipt.result.id = createdId;
  receipt.result.record.id = createdId;
  receipt.result.record.number = 'MOV-2026-' + createdId.slice(-6);
  receipt.result.record.document_snapshot.number = receipt.result.record.number;
  receipt.result.movements.forEach((movement, index) => {
    movement.transaction_id = createdId;
    movement.id = stockUiId(
      1000 + Number.parseInt(createdId.slice(-6), 16) * 3 + index,
    );
  });
  return operationStockReceiptSchema.parse(receipt);
}
export function stockQueuedRow(
  view = stockReadyView(),
  key = stockIds.submission,
): PhoneRow {
  if (!view.values || !view.review)
    throw Error('A complete fixture original is required.');
  const original = operationStockSubmission(
    operationStockIdentityFrom(view),
    view.values,
    view.review,
  );
  return {
    key,
    kind: 'site',
    state: 'pending',
    label: 'Retained stock',
    input: original.command,
    operationStock: {
      format: 1,
      sourceId: [view.operation, view.mode, view.recordId].join(':'),
      recordId: view.recordId,
      mode: view.mode,
      epoch: stockUiId(200),
      receiptVersion: 1,
    },
  };
}
export function stockCapacityFixture() {
  const context = stockWorkspace(),
    identity = stockIdentity('stock_adjustment'),
    padded = ' '.repeat(450 * 1024) + 'Original padded stock label';
  context.choices.lots![0]!.body.record.label = padded;
  operationStockContextSchema.parse(context);
  const original = stockReadyView(identity, context),
    view: OperationStockView = {
      ...original,
      currentReview: null,
      currentSource: null,
      currentTarget: null,
      currentChoices: stockChoiceIndex({
        ...context,
        choices: operationStockEmptyChoices(),
      }),
      canReview: false,
      canSubmit: false,
      conflict: true,
      message:
        'This stock movement is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source.',
    };
  return { context, identity, original, view, padded };
}
