import type { PhoneRow } from '../phone-editor';
import { newOperationInspectionForm } from './operation-inspection-form';
import {
  operationInspectionBytes,
  operationInspectionContextSchema,
  operationInspectionReceiptSchema,
  operationInspectionSubmission,
  reviewOperationInspection,
  sameOperationInspectionReview,
} from './operation-inspection-model';
import {
  inspectionContext,
  inspectionIds,
  inspectionReceiptFor,
  inspectionRecord,
  inspectionToken,
} from './operation-inspection.test-fixtures';
import {
  inspectionSubmissionOrNull,
  operationInspectionIdentityFrom,
  type OperationInspectionView,
} from './operation-inspection-native';
import type {
  OperationInspectionAction,
  OperationInspectionChoiceIndex,
  OperationInspectionContext,
  OperationInspectionForm,
  OperationInspectionIdentity,
  OperationInspectionReview,
  OperationInspectionReceipt,
} from './operation-inspection-types';

export {
  inspectionIds,
  inspectionContext,
  inspectionPreparation,
  inspectionRecord,
  inspectionToken,
} from './operation-inspection.test-fixtures';
export const inspectionUiId = (value: number) =>
  '99990000-0000-4000-8000-' + value.toString(16).padStart(12, '0');
export const inspectionUiToken = (value: number) =>
  inspectionToken('1').split(':')[0] +
  ':' +
  value.toString(16).padStart(32, '0');
export const inspectionUiHash = (value: number) =>
  value.toString(16).padStart(64, '0');

export function inspectionWorkspace(): OperationInspectionContext {
  const context = inspectionContext();
  for (const value of [21, 22, 23, 24, 25]) {
    const original = context.records[0]!,
      record = inspectionRecord({
        id: inspectionUiId(value),
        number: 'INSP-2026-' + String(value).padStart(6, '0'),
        notes: '  Saved original inspection ' + value + '\nSecond line  ',
      });
    context.records.push({
      record,
      save: {
        operation: 'inspection_save',
        target: {
          inspectionId: record.id,
          version: record.version,
          context: inspectionUiToken(value * 2),
          selection: null,
        },
      },
      approve: {
        operation: 'inspection_approve',
        target: {
          inspectionId: record.id,
          version: record.version,
          context: inspectionUiToken(value * 2 + 1),
          selection: null,
        },
        documentCommitment: original.approve!.documentCommitment,
      },
      blockers: [],
    });
  }
  return operationInspectionContextSchema.parse(context);
}

export function inspectionIdentity(
  operation: OperationInspectionAction = 'inspection_create',
  recordId?: string,
): OperationInspectionIdentity {
  return operation === 'inspection_create'
    ? {
        operation,
        projectId: inspectionIds.project,
        mode: 'creation',
        recordId: recordId ?? inspectionIds.preparation,
      }
    : {
        operation,
        projectId: inspectionIds.project,
        mode: 'record',
        recordId: recordId ?? inspectionIds.inspection,
      };
}

export function inspectionValues(
  identity = inspectionIdentity(),
  context = inspectionWorkspace(),
  complete = true,
): OperationInspectionForm {
  const row = context.records.find(
      (entry) => entry.record.id === identity.recordId,
    )?.record,
    values = newOperationInspectionForm(
      identity.operation,
      identity.projectId,
      row ?? null,
    );
  if (complete && 'template_id' in values) {
    values.template_id = inspectionIds.template;
    values.inspector_id = inspectionIds.actor;
  }
  if (complete && 'status' in values) {
    values.status = 'passed';
    values.results = values.results.map((item) => ({
      ...item,
      result: item.key === 'finish' ? 'pass' : 'na',
    }));
  }
  return values;
}

/** Hash/size values are synthetic native metadata. Real storage verifies its own
 * byte fingerprints; UI tests compare the selected full source separately. */
export function inspectionChoiceIndex(
  context: OperationInspectionContext,
): OperationInspectionChoiceIndex {
  const result: OperationInspectionChoiceIndex = {
    templates: null,
    predecessors: null,
    areas: null,
    packages: null,
    inspectors: null,
  };
  for (const category of [
    'templates',
    'predecessors',
    'areas',
    'packages',
    'inspectors',
  ] as const) {
    const rows = context.choices[category];
    if (rows === null) continue;
    const metadata = rows.map((fragment) => {
      const body = fragment.body,
        label =
          'snapshot' in body
            ? body.snapshot.name
            : 'number' in body
              ? body.number
              : 'name' in body
                ? body.name
                : body.label;
      return {
        baseContext: fragment.baseContext,
        proof: fragment.proof,
        eligible: true as const,
        label,
        fragmentHash: inspectionUiHash(operationInspectionBytes(fragment)),
        fragmentBytes: operationInspectionBytes(fragment),
      };
    });
    // Each category is read from and assigned to the same discriminated slot.
    Object.assign(result, { [category]: metadata });
  }
  return result;
}

export function inspectionView(
  identity = inspectionIdentity(),
  context = inspectionWorkspace(),
  patch: Partial<OperationInspectionView> = {},
): OperationInspectionView {
  const entry = context.records.find(
      (item) => item.record.id === identity.recordId,
    ),
    available =
      context.access.complete &&
      context.access.view &&
      (identity.mode === 'creation'
        ? !!context.creation?.canCreate
        : !!(identity.operation === 'inspection_save'
            ? entry?.save
            : entry?.approve)),
    seed = (identity.mode === 'creation' ? context.access.view : available)
      ? newOperationInspectionForm(
          identity.operation,
          identity.projectId,
          entry?.record ?? null,
        )
      : null,
    values = patch.values === undefined ? null : structuredClone(patch.values),
    review = patch.review === undefined ? null : structuredClone(patch.review),
    currentReview =
      (values ?? seed)
        ? reviewOperationInspection(context, identity, (values ?? seed)!)
        : null,
    source = inspectionSubmissionOrNull(identity, values, review),
    current = inspectionSubmissionOrNull(
      identity,
      values ?? seed,
      currentReview,
    ),
    status = patch.status ?? 'draft',
    same = sameOperationInspectionReview(review, currentReview),
    canSave = status === 'draft' && context.access.view,
    draft: OperationInspectionView = {
      supported: true,
      token: inspectionUiHash(1),
      values,
      currentValues: seed,
      review,
      currentReview,
      source: source?.source ?? null,
      target: source?.command.target ?? null,
      currentSource: current?.source ?? null,
      currentTarget: current?.command.target ?? null,
      currentChoices: inspectionChoiceIndex(context),
      status,
      conflict: !same || !available,
      message: '',
      canSave,
      canReview: canSave && values !== null && currentReview !== null && !same,
      canSubmit: canSave && available && !!source && same,
      canStartCurrent:
        status === 'done' && identity.mode === 'record' && available && !same,
      canStartFresh: false,
      submissionId: null,
      receipt: null,
      ...patch,
      ...identity,
    };
  return draft;
}

export function inspectionReadyView(
  identity = inspectionIdentity(),
  context = inspectionWorkspace(),
): OperationInspectionView {
  const values = inspectionValues(identity, context),
    review = reviewOperationInspection(context, identity, values);
  return inspectionView(identity, context, { values, review });
}

/** A valid historical snapshot can fit its complete context while the repeated
 * original/current native view exceeds the retained reply budget. */
export function inspectionCapacityFixture() {
  const context = inspectionWorkspace(),
    identity = inspectionIdentity('inspection_save'),
    padded = ' '.repeat(450 * 1024) + 'Original padded inspection';
  context.records = [context.records[0]!];
  context.choices.predecessors = [];
  context.records[0]!.record.template_snapshot.name = padded;
  context.choices.templates![0]!.body.snapshot.name = padded;
  operationInspectionContextSchema.parse(context);
  const original = inspectionReadyView(identity, context),
    view: OperationInspectionView = {
      ...original,
      currentValues: null,
      currentReview: null,
      currentSource: null,
      currentTarget: null,
      currentChoices: {
        templates: null,
        predecessors: null,
        areas: null,
        packages: null,
        inspectors: null,
      },
      canReview: false,
      canSubmit: false,
      canStartCurrent: false,
      conflict: true,
      message:
        'This inspection is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source.',
    };
  return { context, identity, original, view, padded };
}

export function inspectionReceipt(
  identity: OperationInspectionIdentity,
  values: OperationInspectionForm,
  review: OperationInspectionReview,
  submissionId: string = inspectionIds.submission,
  createdId: string = inspectionIds.created,
): OperationInspectionReceipt {
  const original = operationInspectionSubmission(identity, values, review),
    receipt = inspectionReceiptFor(original.command, original.source);
  receipt.submissionId = submissionId;
  if (identity.mode === 'creation') {
    receipt.result.id = createdId;
    receipt.result.record.id = createdId;
  }
  return operationInspectionReceiptSchema.parse(receipt);
}

export function inspectionQueuedRow(
  view = inspectionReadyView(),
  key: string = inspectionIds.submission,
): PhoneRow {
  if (!view.values || !view.review)
    throw Error('A complete fixture original is required.');
  const original = operationInspectionSubmission(
    operationInspectionIdentityFrom(view),
    view.values,
    view.review,
  );
  return {
    key,
    kind: 'site',
    state: 'pending',
    label: 'Retained inspection',
    input: original.command,
    operationInspection: {
      format: 1,
      sourceId: [view.operation, view.mode, view.recordId].join(':'),
      recordId: view.recordId,
      mode: view.mode,
      epoch: inspectionUiId(200),
      receiptVersion: 1,
    },
  };
}
