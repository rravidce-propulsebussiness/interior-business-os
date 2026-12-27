import { describe, expect, it } from 'vitest';
import {
  canEditOperationSnag,
  canSubmitOperationSnag,
  decodeOperationSnagHistory,
  decodeOperationSnagView,
  sameOperationSnagCurrent,
} from './operation-snag-native';
import {
  operationSnagBytes,
  operationSnagEmptyChoices,
  reviewOperationSnag,
} from './operation-snag-model';
import { OPERATION_SNAG_ACTIONS } from './operation-snag-types';
import {
  snagCapacityFixture,
  snagIdentity,
  snagIds,
  snagReadyView,
  snagReceipt,
  snagUiHash,
  snagValues,
  snagView,
  snagWorkspace,
} from './operation-snag-ui.test-fixtures';
describe('strict retained snag native replies', () => {
  it('retains unfinished raw creation without manufacturing a complete queue source', async () => {
    const context = snagWorkspace(),
      identity = snagIdentity(),
      values = snagValues(identity, context, false),
      review = reviewOperationSnag(context, identity, values);
    const view = await decodeOperationSnagView(
      snagView(identity, context, { values, review }),
      identity,
    );
    expect(view.values).toEqual(values);
    expect(view.review).toEqual(review);
    expect(view.target).toBeNull();
    expect(view.canSave).toBe(true);
    expect(view.canSubmit).toBe(false);
  });
  it('preserves partial assignment review when one raw selection is unavailable', async () => {
    const context = snagWorkspace(),
      identity = snagIdentity('snag_assign'),
      values = { assigned_to: snagIds.peer, vendor_id: snagIds.vendor },
      review = reviewOperationSnag(context, identity, values);
    const view = await decodeOperationSnagView(
      snagView(identity, context, { values, review }),
      identity,
    );
    expect(
      review?.operation === 'snag_assign' && review.fragments.member,
    ).toBeNull();
    expect(view.target).toBeNull();
    expect(view.source).toBeNull();
    expect(view.canSave).toBe(true);
  });
  it('keeps raw saving independent of incomplete current authoring', async () => {
    const identity = snagIdentity('snag_assign'),
      context = snagWorkspace(),
      ready = snagReadyView(identity, context),
      incomplete = {
        ...context,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        creation: null,
        assignmentContext: null,
        records: [],
        choices: operationSnagEmptyChoices(),
        reason: 'Current source is incomplete.',
      },
      view = await decodeOperationSnagView(
        snagView(identity, incomplete, {
          values: ready.values,
          review: ready.review,
        }),
        identity,
      );
    expect(canEditOperationSnag(view, incomplete)).toBe(true);
    expect(view.currentReview).toBeNull();
    expect(view.canReview).toBe(false);
    expect(canSubmitOperationSnag(view, incomplete, view.values!)).toBe(false);
    expect(view.review).toEqual(ready.review);
  });
  it('keeps a bounded historical original readable when repeated current projections exceed capacity', async () => {
    const { context, identity, original, view } = snagCapacityFixture();
    expect(operationSnagBytes(context)).toBeLessThan(1048576);
    expect(operationSnagBytes(original)).toBeGreaterThan(2097152);
    expect(operationSnagBytes(view)).toBeLessThan(2097152);
    const decoded = await decodeOperationSnagView(view, identity);
    expect(decoded.review).toEqual(original.review);
    expect(decoded.source).toEqual(original.source);
    expect(decoded.values).toEqual(original.values);
    expect(canEditOperationSnag(decoded, context)).toBe(true);
    expect(sameOperationSnagCurrent(decoded, context)).toBe(false);
    expect(decoded.canReview).toBe(false);
    expect(decoded.canSubmit).toBe(false);
    expect(decoded.canStartCurrent).toBe(false);
  });
  it.each(OPERATION_SNAG_ACTIONS)(
    'requires the complete original row and exact receipt for %s',
    async (operation) => {
      const identity = snagIdentity(operation),
        context = snagWorkspace(),
        ready = snagReadyView(identity, context),
        receipt = snagReceipt(identity, ready.values!, ready.review!);
      const done = snagView(identity, context, {
        values: ready.values,
        review: ready.review,
        status: 'done',
        submissionId: snagIds.submission,
        receipt,
      });
      expect((await decodeOperationSnagView(done, identity)).receipt).toEqual(
        receipt,
      );
      const forged = structuredClone(done);
      forged.receipt!.result.record.description += ' substituted';
      await expect(decodeOperationSnagView(forged, identity)).rejects.toThrow();
    },
  );
  it('rejects a self-consistent-looking creation Boolean with a different committed witness', async () => {
    const identity = snagIdentity(),
      context = snagWorkspace(),
      ready = snagReadyView(identity, context),
      receipt = snagReceipt(identity, ready.values!, ready.review!);
    receipt.result.record.post_handover = true;
    receipt.result.postHandoverWitness!.inputsText = JSON.stringify({
      post_handover: true,
    });
    await expect(
      decodeOperationSnagView(
        snagView(identity, context, {
          values: ready.values,
          review: ready.review,
          status: 'done',
          submissionId: snagIds.submission,
          receipt,
        }),
        identity,
      ),
    ).rejects.toThrow();
  });
  it('does not rebind raw edited references to an earlier full source', async () => {
    const identity = snagIdentity('snag_assign'),
      ready = snagReadyView(identity);
    if (!ready.values || !('assigned_to' in ready.values)) throw Error();
    ready.values.assigned_to = snagIds.peer;
    await expect(decodeOperationSnagView(ready, identity)).rejects.toThrow();
  });
  it('accepts closed cancellation and partial record restart without a queue target', async () => {
    const context = snagWorkspace(),
      identity = snagIdentity('snag_assign');
    context.records[0]!.actions = [];
    const closed = snagView(identity, context, {
      canSave: false,
      canReview: false,
      canSubmit: false,
      canStartCurrent: true,
    });
    expect(
      (await decodeOperationSnagView(closed, identity)).currentReview,
    ).toBeNull();
    expect(closed.currentValues).toEqual({ assigned_to: '', vendor_id: '' });
    const creation = snagIdentity();
    await expect(
      decodeOperationSnagView(
        snagView(creation, context, { canSave: false, canStartCurrent: true }),
        creation,
      ),
    ).rejects.toThrow();
  });
  it('keeps oversized physical historical evidence outside an editable raw seed without truncating its source', async () => {
    const context = snagWorkspace(),
      identity = snagIdentity('snag_ready_for_review'),
      entry = context.records.find(
        (row) => row.record.id === identity.recordId,
      )!;
    entry.record.resolution = 'x'.repeat(32769);
    const view = await decodeOperationSnagView(
      snagView(identity, context),
      identity,
    );
    expect(view.currentValues).toBeNull();
    expect(entry.record.resolution).toHaveLength(32769);
  });
  it('preserves cancelled queued originals with their submission identity and never a receipt', async () => {
    const identity = snagIdentity('snag_assign'),
      ready = snagReadyView(identity),
      item = {
        id: snagUiHash(50),
        status: 'cancelled',
        target: ready.target,
        source: ready.source,
        review: ready.review,
        values: ready.values,
        submissionId: snagIds.submission,
        receipt: null,
      };
    const payload = {
      ...identity,
      supported: true,
      history: { items: [item], nextCursor: null },
    };
    expect(
      (await decodeOperationSnagHistory(payload, identity)).items[0]!
        .submissionId,
    ).toBe(snagIds.submission);
    await expect(
      decodeOperationSnagHistory(
        {
          ...payload,
          history: {
            items: [{ ...item, submissionId: null }],
            nextCursor: null,
          },
        },
        identity,
      ),
    ).rejects.toThrow();
  });
  it('retains partial raw history without adopting any current source', async () => {
    const identity = snagIdentity(),
      values = snagValues(identity, snagWorkspace(), false),
      item = {
        id: snagUiHash(51),
        status: 'draft',
        target: null,
        source: null,
        review: null,
        values,
        submissionId: null,
        receipt: null,
      };
    const page = await decodeOperationSnagHistory(
      {
        ...identity,
        supported: true,
        history: { items: [item], nextCursor: null },
      },
      identity,
    );
    expect(page.items[0]!.values).toEqual(values);
    expect(page.items[0]!.source).toBeNull();
  });
});
