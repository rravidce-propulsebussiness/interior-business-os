import { describe, expect, it } from 'vitest';
import {
  canEditOperationInspection,
  canSubmitOperationInspection,
  decodeOperationInspectionHistory,
  decodeOperationInspectionView,
  sameOperationInspectionCurrent,
} from './operation-inspection-native';
import {
  operationInspectionEmptyChoices,
  operationInspectionBytes,
  reviewOperationInspection,
} from './operation-inspection-model';
import {
  inspectionIdentity,
  inspectionIds,
  inspectionReadyView,
  inspectionReceipt,
  inspectionUiHash,
  inspectionValues,
  inspectionView,
  inspectionWorkspace,
  inspectionCapacityFixture,
} from './operation-inspection-ui.test-fixtures';

describe('strict retained inspection native replies', () => {
  it('accepts unfinished raw drafts and explicit partial reviews without manufacturing a queue target', async () => {
    const context = inspectionWorkspace(),
      identity = inspectionIdentity(),
      values = inspectionValues(identity, context, false),
      blank = inspectionView(identity, context, { values });
    expect((await decodeOperationInspectionView(blank, identity)).canSave).toBe(
      true,
    );
    expect(blank.target).toBeNull();
    expect(blank.review).toBeNull();
    const review = reviewOperationInspection(context, identity, values),
      captured = inspectionView(identity, context, { values, review });
    expect(
      (await decodeOperationInspectionView(captured, identity)).review,
    ).toEqual(review);
    expect(captured.target).toBeNull();
    expect(captured.canSubmit).toBe(false);
  });
  it('retains a complete selected review while unfinished canonical date text keeps submission unavailable', async () => {
    const context = inspectionWorkspace(),
      identity = inspectionIdentity(),
      values = inspectionValues(identity, context);
    if (!('inspection_date' in values)) throw Error('Expected creation.');
    values.inspection_date = '2026-02-';
    const view = inspectionView(identity, context, {
      values,
      review: reviewOperationInspection(context, identity, values),
    });
    expect((await decodeOperationInspectionView(view, identity)).canSave).toBe(
      true,
    );
    expect(view.target).toBeNull();
    expect(view.source).toBeNull();
    expect(view.review).not.toBeNull();
  });
  it('keeps raw saving available under an independently readable incomplete context without granting capture or queue', async () => {
    const identity = inspectionIdentity('inspection_save'),
      context = inspectionWorkspace(),
      ready = inspectionReadyView(identity, context),
      incomplete = {
        ...context,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        creation: null,
        records: [],
        choices: operationInspectionEmptyChoices(),
        reason: 'Source is currently incomplete.',
      },
      view = inspectionView(identity, incomplete, {
        values: ready.values,
        review: ready.review,
      });
    const decoded = await decodeOperationInspectionView(view, identity);
    expect(decoded.canSave).toBe(true);
    expect(canEditOperationInspection(decoded, incomplete)).toBe(true);
    expect(decoded.currentValues).toBeNull();
    expect(decoded.currentReview).toBeNull();
    expect(decoded.canReview).toBe(false);
    expect(
      canSubmitOperationInspection(decoded, incomplete, decoded.values!),
    ).toBe(false);
    expect(decoded.review).toEqual(ready.review);
  });
  it('keeps a 450 KiB historical original editable and readable when the current projection cannot fit', async () => {
    const { context, identity, original, view } = inspectionCapacityFixture();
    expect(operationInspectionBytes(context)).toBeLessThan(1048576);
    expect(operationInspectionBytes(original)).toBeGreaterThan(2097152);
    expect(operationInspectionBytes(view)).toBeLessThan(2097152);
    const decoded = await decodeOperationInspectionView(view, identity);
    expect(decoded.values).toEqual(original.values);
    expect(decoded.review).toEqual(original.review);
    expect(decoded.source).toEqual(original.source);
    expect(decoded.target).toEqual(original.target);
    expect(sameOperationInspectionCurrent(decoded, context)).toBe(false);
    expect(canEditOperationInspection(decoded, context)).toBe(true);
    expect(decoded.canReview).toBe(false);
    expect(decoded.canStartCurrent).toBe(false);
    expect(
      canSubmitOperationInspection(decoded, context, decoded.values!),
    ).toBe(false);
    expect(
      Object.values(decoded.currentChoices).every((choice) => choice === null),
    ).toBe(true);
    await expect(
      decodeOperationInspectionView({ ...view, canSubmit: true }, identity),
    ).rejects.toThrow();
  });
  it.each([
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ] as const)(
    'requires an exact full original receipt for %s',
    async (operation) => {
      const identity = inspectionIdentity(operation),
        context = inspectionWorkspace(),
        ready = inspectionReadyView(identity, context),
        receipt = inspectionReceipt(identity, ready.values!, ready.review!),
        done = inspectionView(identity, context, {
          values: ready.values,
          review: ready.review,
          status: 'done',
          submissionId: inspectionIds.submission,
          receipt,
        });
      expect(
        (await decodeOperationInspectionView(done, identity)).receipt,
      ).toEqual(receipt);
      const forged = structuredClone(done);
      forged.receipt!.result.record.notes += 'changed';
      await expect(
        decodeOperationInspectionView(forged, identity),
      ).rejects.toThrow();
    },
  );
  it('rejects a matching-looking approved document whose revealed inputs fail its captured commitment', async () => {
    const identity = inspectionIdentity('inspection_approve'),
      context = inspectionWorkspace(),
      ready = inspectionReadyView(identity, context),
      receipt = inspectionReceipt(identity, ready.values!, ready.review!);
    const inputs = JSON.parse(receipt.result.documentWitness!.inputsText) as {
      inspector: string;
    };
    inputs.inspector = 'Substituted inspector';
    receipt.result.documentWitness!.inputsText = JSON.stringify(inputs);
    receipt.result.record.document_snapshot!.inspector = inputs.inspector;
    await expect(
      decodeOperationInspectionView(
        inspectionView(identity, context, {
          values: ready.values,
          review: ready.review,
          status: 'done',
          submissionId: inspectionIds.submission,
          receipt,
        }),
        identity,
      ),
    ).rejects.toThrow();
  });
  it('rejects raw-selection rebinding and invalid write flags before exposing a view', async () => {
    const identity = inspectionIdentity(),
      context = inspectionWorkspace(),
      ready = inspectionReadyView(identity, context),
      changed = structuredClone(ready);
    if (!changed.values || !('inspector_id' in changed.values))
      throw Error('Expected creation.');
    changed.values.inspector_id = '';
    await expect(
      decodeOperationInspectionView(changed, identity),
    ).rejects.toThrow();
    const missing = inspectionView(identity, context, {
      values: inspectionValues(identity, context, false),
      canSubmit: true,
    });
    await expect(
      decodeOperationInspectionView(missing, identity),
    ).rejects.toThrow();
  });
  it('reads archived partial originals without injecting current targets or receipts', async () => {
    const identity = inspectionIdentity(),
      context = inspectionWorkspace(),
      values = inspectionValues(identity, context, false),
      view = inspectionView(identity, context, { values }),
      item = {
        id: inspectionUiHash(99),
        status: 'draft' as const,
        values,
        review: null,
        source: null,
        target: null,
        submissionId: null,
        receipt: null,
      },
      reply = {
        ...identity,
        supported: true,
        history: { items: [item], nextCursor: null },
      };
    expect(
      (await decodeOperationInspectionHistory(reply, identity)).items[0]!
        .values,
    ).toEqual(view.values);
    await expect(
      decodeOperationInspectionHistory(
        { ...reply, history: { items: [item, item], nextCursor: null } },
        identity,
      ),
    ).rejects.toThrow();
  });
});
