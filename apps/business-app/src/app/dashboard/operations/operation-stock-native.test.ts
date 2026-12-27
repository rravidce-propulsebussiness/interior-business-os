import { describe, expect, it } from 'vitest';
import {
  canEditOperationStock,
  canSubmitOperationStock,
  decodeOperationStockHistory,
  decodeOperationStockView,
  operationStockSavedSchema,
  sameOperationStockCurrent,
} from './operation-stock-native';
import {
  operationStockEmptyChoices,
  operationStockBytes,
  reviewOperationStock,
} from './operation-stock-model';
import {
  stockIdentity,
  stockIds,
  stockReadyView,
  stockReceipt,
  stockUiHash,
  stockValues,
  stockView,
  stockWorkspace,
  stockCapacityFixture,
} from './operation-stock-ui.test-fixtures';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
} from './operation-stock-types';

describe('strict retained stock native replies', () => {
  it('retains incomplete and non-scalar raw edits with explicit partial review and no queue target', async () => {
    const context = stockWorkspace(),
      identity = stockIdentity(),
      values = stockValues(identity, context, false);
    values.reason = '\ud800 unfinished \udc00 😀 \u0000';
    const blank = stockView(identity, context, { values });
    expect((await decodeOperationStockView(blank, identity)).values).toEqual(
      values,
    );
    expect(blank.target).toBeNull();
    const review = reviewOperationStock(context, identity, values),
      captured = stockView(identity, context, { values, review });
    expect((await decodeOperationStockView(captured, identity)).review).toEqual(
      review,
    );
    expect(captured.target).toBeNull();
    expect(captured.canSubmit).toBe(false);
  });
  it('preserves full selected proofs while incomplete decimal/date text remains unqueueable', async () => {
    const context = stockWorkspace(),
      identity = stockIdentity(),
      values = stockValues(identity, context);
    if (!('quantity' in values)) throw Error('Expected stock quantity');
    values.quantity = '2.';
    values.movement_date = '2026-02-';
    const view = stockView(identity, context, {
      values,
      review: reviewOperationStock(context, identity, values),
    });
    expect((await decodeOperationStockView(view, identity)).canSave).toBe(true);
    expect(view.target).toBeNull();
    expect(view.source).toBeNull();
    expect(view.review?.fragments.lot).not.toBeNull();
  });
  it('preserves raw saving under independent current read while authoring is incomplete', async () => {
    const identity = stockIdentity(),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      incomplete = {
        ...context,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        authorityContext: null,
        bases: [],
        choices: operationStockEmptyChoices(),
        reason: 'Current source incomplete.',
      },
      view = stockView(identity, incomplete, {
        values: ready.values,
        review: ready.review,
      }),
      decoded = await decodeOperationStockView(view, identity);
    expect(canEditOperationStock(decoded, incomplete)).toBe(true);
    expect(decoded.currentValues).not.toBeNull();
    expect(decoded.currentReview).toBeNull();
    expect(decoded.canReview).toBe(false);
    expect(canSubmitOperationStock(decoded, incomplete, decoded.values!)).toBe(
      false,
    );
    expect(decoded.review).toEqual(ready.review);
  });
  it('keeps exact large originals readable while dropping only the current authoring projection', async () => {
    const { context, identity, original, view } = stockCapacityFixture();
    expect(operationStockBytes(context)).toBeLessThan(1048576);
    expect(operationStockBytes(original)).toBeGreaterThan(2097152);
    expect(operationStockBytes(view)).toBeLessThan(2097152);
    const decoded = await decodeOperationStockView(view, identity);
    expect(decoded.values).toEqual(original.values);
    expect(decoded.review).toEqual(original.review);
    expect(decoded.source).toEqual(original.source);
    expect(decoded.target).toEqual(original.target);
    expect(sameOperationStockCurrent(decoded, context)).toBe(false);
    expect(canEditOperationStock(decoded, context)).toBe(true);
    expect(decoded.canReview).toBe(false);
    expect(decoded.canSubmit).toBe(false);
    await expect(
      decodeOperationStockView({ ...view, canSubmit: true }, identity),
    ).rejects.toThrow();
  });
  it.each(OPERATION_STOCK_ACTIONS)(
    'requires the exact complete public receipt for %s',
    async (operation) => {
      const identity = stockIdentity(operation),
        context = stockWorkspace(),
        ready = stockReadyView(identity, context),
        receipt = stockReceipt(identity, ready.values!, ready.review!),
        done = stockView(identity, context, {
          values: ready.values,
          review: ready.review,
          status: 'done',
          submissionId: stockIds.submission,
          receipt,
        });
      expect((await decodeOperationStockView(done, identity)).receipt).toEqual(
        receipt,
      );
      const forged = structuredClone(done);
      forged.receipt!.result.record.reason += 'changed';
      await expect(
        decodeOperationStockView(forged, identity),
      ).rejects.toThrow();
      expect(done.canStartCurrent).toBe(false);
      await expect(
        decodeOperationStockView({ ...done, canStartCurrent: true }, identity),
      ).rejects.toThrow();
    },
  );
  it.each(OPERATION_STOCK_COMPANY_ACTIONS)(
    'retains explicit company null scope for %s',
    async (operation) => {
      const identity = stockIdentity(operation, stockIds.preparation, null),
        context = stockWorkspace(null),
        ready = stockReadyView(identity, context);
      expect(
        (await decodeOperationStockView(ready, identity)).projectId,
      ).toBeNull();
      expect(ready.values!.project_id).toBe('');
      await expect(
        decodeOperationStockView(
          { ...ready, projectId: stockIds.project },
          identity,
        ),
      ).rejects.toThrow();
    },
  );
  it('rejects a matching-looking public document with an altered exact-text witness', async () => {
    const identity = stockIdentity(),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      receipt = stockReceipt(identity, ready.values!, ready.review!);
    const inputs = JSON.parse(receipt.result.documentWitness!.inputsText) as {
      issuedBy: string;
    };
    inputs.issuedBy = 'Substituted issuer';
    receipt.result.documentWitness!.inputsText = JSON.stringify(inputs);
    receipt.result.record.document_snapshot.issued_by = inputs.issuedBy;
    await expect(
      decodeOperationStockView(
        stockView(identity, context, {
          values: ready.values,
          review: ready.review,
          status: 'done',
          submissionId: stockIds.submission,
          receipt,
        }),
        identity,
      ),
    ).rejects.toThrow();
  });
  it('accepts conservative blank-receiver form holding without rejecting an existing canonical original', async () => {
    const identity = stockIdentity('stock_issue_to_site'),
      context = stockWorkspace(),
      values = stockValues(identity, context);
    if (!('received_by' in values)) throw Error('Expected receiver');
    values.received_by = '';
    const review = reviewOperationStock(context, identity, values),
      view = stockView(identity, context, { values, review });
    expect((await decodeOperationStockView(view, identity)).canSubmit).toBe(
      false,
    );
    await expect(
      decodeOperationStockView({ ...view, canSubmit: true }, identity),
    ).rejects.toThrow();
    expect(view.source).not.toBeNull();
    const receipt = stockReceipt(identity, values, review!);
    expect(
      (
        await decodeOperationStockView(
          stockView(identity, context, {
            values,
            review,
            status: 'done',
            submissionId: stockIds.submission,
            receipt,
          }),
          identity,
        )
      ).receipt,
    ).toEqual(receipt);
  });
  it('rejects silent selected-reference rebinding and duplicate histories', async () => {
    const identity = stockIdentity(),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      changed = structuredClone(ready);
    if (!changed.values || !('lot_id' in changed.values))
      throw Error('Expected lot');
    changed.values.lot_id = '';
    await expect(decodeOperationStockView(changed, identity)).rejects.toThrow();
    const values = stockValues(identity, context, false),
      item = {
        id: stockUiHash(99),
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
      (await decodeOperationStockHistory(reply, identity)).items[0]!.values,
    ).toEqual(values);
    await expect(
      decodeOperationStockHistory(
        { ...reply, history: { items: [item, item], nextCursor: null } },
        identity,
      ),
    ).rejects.toThrow();
  });
  it('limits saved row hints to authorized usage identities without treating a hint as editable fields', () => {
    const usage = { lotId: stockIds.lot, sourceLocationId: stockIds.site },
      identity = stockIdentity('stock_consumption'),
      reply = {
        supported: true,
        saved: {
          items: [{ ...identity, title: 'Usage', usage }],
          nextCursor: null,
        },
      };
    expect(operationStockSavedSchema.safeParse(reply).success).toBe(true);
    expect(
      operationStockSavedSchema.safeParse({
        ...reply,
        saved: {
          ...reply.saved,
          items: [{ ...reply.saved.items[0], operation: 'stock_transfer' }],
        },
      }).success,
    ).toBe(false);
  });
});
