import { describe, expect, it, vi } from 'vitest';
import {
  decodeOperationStructureCancellation,
  openOperationStructureCancellation,
  openOperationStructureCancellationHistory,
  operationStructureCancellationIdentity,
} from './operation-structure-cancellation';
import {
  structureIdentity,
  structureView,
} from './operation-structure-ui.test-fixtures';
import {
  structureSubmission,
  structureProject,
} from './operation-structure-ui.test-fixtures';
import type { PhoneRow } from '../phone-editor';

const identity = () => ({ ...structureIdentity(), key: structureSubmission });
const view = () => {
  const v = structureView();
  return {
    supported: true as const,
    ...identity(),
    target: v.target,
    values: v.values!,
    source: v.source,
    archive: null,
    cancellation: null,
    status: 'pending' as const,
    token: 'a'.repeat(64),
    canCancel: true,
    reason: 'Exact native preclaim proof',
  };
};
describe('never dispatched structure cancellation', () => {
  it('uses row metadata only as an original locator and never infers cancellation proof', () => {
    const original = structureView();
    const row = {
      key: structureSubmission,
      kind: 'site',
      state: 'review',
      label: 'Request',
      input: {
        operation: original.operation,
        projectId: original.projectId,
        target: original.target,
        values: original.values,
      },
      operationStructure: {
        format: 1,
        sourceId: [
          original.operation,
          original.planId,
          original.mode,
          original.recordId,
        ].join(':'),
        planId: original.planId,
        mode: original.mode,
        recordId: original.recordId,
        epoch: structureProject,
      },
    } as PhoneRow;
    expect(operationStructureCancellationIdentity(row)).toEqual(identity());
    const withoutMarker = { ...row };
    delete withoutMarker.operationStructure;
    expect(operationStructureCancellationIdentity(withoutMarker)).toBeNull();
    expect(() =>
      decodeOperationStructureCancellation(
        { ...view(), status: 'sending' },
        identity(),
      ),
    ).toThrow();
    expect(
      decodeOperationStructureCancellation(
        { ...view(), status: 'sending', canCancel: false },
        identity(),
      ).canCancel,
    ).toBe(false);
  });
  it('retries only the exact cancellation UUID and token after its archive response is lost', async () => {
    const exchange =
      vi.fn<(request: Record<string, unknown>) => Promise<unknown>>();
    exchange
      .mockResolvedValueOnce(view())
      .mockRejectedValueOnce(Error('archive response lost'))
      .mockImplementationOnce(async (request) => ({
        ...view(),
        status: 'cancelled',
        canCancel: false,
        archive: 'b'.repeat(64),
        cancellation: request.request,
      }));
    const session = await openOperationStructureCancellation(identity(), {
      exchange,
    });
    await expect(session.cancel()).rejects.toThrow('archive response lost');
    expect(session.unconfirmed).toBe(true);
    await session.cancel();
    expect(exchange.mock.calls[1]![0]).toEqual(exchange.mock.calls[2]![0]);
    expect(exchange.mock.calls[1]![0]).toMatchObject({
      action: 'cancel',
      confirm: 'cancel_without_dispatch',
      token: 'a'.repeat(64),
    });
    expect(session.view.status).toBe('cancelled');
    expect(session.unconfirmed).toBe(false);
    expect(session.view.values).toEqual(view().values);
  });
  it('refuses falsely terminal archives, changed originals and attempted review cancellation', async () => {
    expect(() =>
      decodeOperationStructureCancellation(
        { ...view(), status: 'cancelled', canCancel: false },
        identity(),
      ),
    ).toThrow();
    const exchange = vi
      .fn<(request: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValue({
        ...view(),
        status: 'review',
        canCancel: false,
        reason: 'Already attempted',
      });
    const held = await openOperationStructureCancellation(identity(), {
      exchange,
    });
    await expect(held.cancel()).rejects.toThrow('Already attempted');
    expect(exchange).toHaveBeenCalledTimes(1);
    exchange.mockResolvedValueOnce({
      ...view(),
      source: {
        ...view().source,
        fieldPolicy: { ...view().source.fieldPolicy, canClearDates: true },
      },
    });
    await expect(held.reinspect()).rejects.toThrow();
    expect(() => held.view).toThrow();
  });
  it('rejects live entries in cancellation-only history and undeclared cursors', async () => {
    const exchange = vi
      .fn<(request: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValue({
        supported: true,
        history: { items: [view()], nextCursor: null },
      });
    const reader = openOperationStructureCancellationHistory({ exchange });
    await expect(reader.read('4')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    await expect(reader.read()).rejects.toThrow();
  });
});
