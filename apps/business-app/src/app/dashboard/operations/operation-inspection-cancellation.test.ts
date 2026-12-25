import { describe, expect, it, vi } from 'vitest';
import {
  operationInspectionCancellationIdentity,
  openOperationInspectionCancellation,
  openOperationInspectionCancellationHistory,
} from './operation-inspection-cancellation';
import {
  inspectionIds,
  inspectionQueuedRow,
  inspectionReadyView,
  inspectionUiHash,
  inspectionUiId,
} from './operation-inspection-ui.test-fixtures';
vi.mock('../phone-editor', () => ({
  openOperationInspectionCancellationChannel: vi.fn(),
}));

describe('inspection never-dispatched cancellation', () => {
  it('recognizes only the exact typed operation/mode/local identity marker', () => {
    const row = inspectionQueuedRow();
    expect(operationInspectionCancellationIdentity(row)?.recordId).toBe(
      inspectionIds.preparation,
    );
    expect(
      operationInspectionCancellationIdentity({
        ...row,
        operationInspection: {
          ...row.operationInspection!,
          sourceId: 'inspection_create:record:' + inspectionIds.preparation,
        },
      }),
    ).toBeNull();
    expect(
      operationInspectionCancellationIdentity({ ...row, kind: 'record' }),
    ).toBeNull();
  });
  it('reuses one cancellation request after its reply is lost and preserves the exact source/raw original', async () => {
    const original = inspectionReadyView(),
      row = inspectionQueuedRow(original),
      identity = operationInspectionCancellationIdentity(row)!;
    let lost = true,
      view = {
        ...identity,
        supported: true,
        target: original.target,
        source: original.source,
        values: original.values,
        status: 'pending',
        token: inspectionUiHash(11),
        canCancel: true,
        reason: 'Never dispatched',
        archive: null as string | null,
        cancellation: null as string | null,
      };
    const exchange = vi.fn(async (request: Record<string, unknown>) => {
        expect(Object.keys(request).sort()).toEqual(
          [
            'action',
            ...Object.keys(identity),
            ...(request.action === 'cancel'
              ? ['token', 'request', 'confirm']
              : []),
          ].sort(),
        );
        expect(request).toMatchObject(identity);
        if (request.action === 'inspect') return view;
        expect(request.action).toBe('cancel');
        expect(request.confirm).toBe('cancel_without_dispatch');
        expect(request.token).toBe(view.token);
        view = {
          ...view,
          status: 'cancelled',
          canCancel: false,
          archive: inspectionUiHash(12),
          cancellation: request.request as string,
        };
        if (lost) {
          lost = false;
          throw Error('lost cancellation reply');
        }
        return view;
      }),
      session = await openOperationInspectionCancellation(identity, {
        exchange,
      });
    await expect(session.cancel()).rejects.toThrow('lost');
    expect(session.unconfirmed).toBe(true);
    await session.cancel();
    expect(session.view.status).toBe('cancelled');
    expect(session.view.values).toEqual(original.values);
    expect(session.view.source).toEqual(original.source);
    expect(exchange.mock.calls[1]![0]).toEqual(exchange.mock.calls[2]![0]);
  });
  it('refuses ambiguous or attempted originals and duplicate cancellation-history pages', async () => {
    const original = inspectionReadyView(),
      identity = operationInspectionCancellationIdentity(
        inspectionQueuedRow(original),
      )!,
      base = {
        ...identity,
        supported: true,
        target: original.target,
        source: original.source,
        values: original.values,
        status: 'review',
        token: inspectionUiHash(10),
        canCancel: false,
        reason: 'Delivery was attempted',
        archive: null,
        cancellation: null,
      },
      exchange = vi.fn(async () => base),
      session = await openOperationInspectionCancellation(identity, {
        exchange,
      });
    await expect(session.cancel()).rejects.toThrow('attempted');
    expect(exchange).toHaveBeenCalledTimes(1);
    const cancelled = {
        ...base,
        status: 'cancelled',
        archive: inspectionUiHash(12),
        cancellation: inspectionUiId(400),
      },
      historyExchange = vi.fn(async () => ({
        supported: true,
        history: { items: [cancelled], nextCursor: '1' },
      })),
      history = openOperationInspectionCancellationHistory({
        exchange: historyExchange,
      });
    await history.read();
    await expect(history.read('1')).rejects.toThrow();
    expect(historyExchange).toHaveBeenNthCalledWith(1, { action: 'list' });
    expect(historyExchange).toHaveBeenNthCalledWith(2, {
      action: 'list',
      cursor: '1',
    });
  });
});
