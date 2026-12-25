import { describe, expect, it, vi } from 'vitest';
import {
  operationSnagCancellationIdentity,
  openOperationSnagCancellation,
  openOperationSnagCancellationHistory,
} from './operation-snag-cancellation';
import {
  snagIds,
  snagQueuedRow,
  snagReadyView,
  snagUiHash,
  snagUiId,
} from './operation-snag-ui.test-fixtures';
vi.mock('../phone-editor', () => ({
  openOperationSnagCancellationChannel: vi.fn(),
}));

describe('snag never-dispatched cancellation', () => {
  it('recognizes only the exact typed operation/mode/local identity marker', () => {
    const row = snagQueuedRow();
    expect(operationSnagCancellationIdentity(row)?.recordId).toBe(
      snagIds.creation,
    );
    expect(
      operationSnagCancellationIdentity({
        ...row,
        operationSnag: {
          ...row.operationSnag!,
          sourceId: 'snag_create:record:' + snagIds.creation,
        },
      }),
    ).toBeNull();
    expect(
      operationSnagCancellationIdentity({ ...row, kind: 'record' }),
    ).toBeNull();
  });
  it('reuses one cancellation request after its reply is lost and preserves the exact source/raw original', async () => {
    const original = snagReadyView(),
      row = snagQueuedRow(original),
      identity = operationSnagCancellationIdentity(row)!;
    let lost = true,
      view = {
        ...identity,
        supported: true,
        target: original.target,
        source: original.source,
        values: original.values,
        status: 'pending',
        token: snagUiHash(11),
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
          archive: snagUiHash(12),
          cancellation: request.request as string,
        };
        if (lost) {
          lost = false;
          throw Error('lost cancellation reply');
        }
        return view;
      }),
      session = await openOperationSnagCancellation(identity, {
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
    const original = snagReadyView(),
      identity = operationSnagCancellationIdentity(snagQueuedRow(original))!,
      base = {
        ...identity,
        supported: true,
        target: original.target,
        source: original.source,
        values: original.values,
        status: 'review',
        token: snagUiHash(10),
        canCancel: false,
        reason: 'Delivery was attempted',
        archive: null,
        cancellation: null,
      },
      exchange = vi.fn(async () => base),
      session = await openOperationSnagCancellation(identity, {
        exchange,
      });
    await expect(session.cancel()).rejects.toThrow('attempted');
    expect(exchange).toHaveBeenCalledTimes(1);
    const cancelled = {
        ...base,
        status: 'cancelled',
        archive: snagUiHash(12),
        cancellation: snagUiId(400),
      },
      historyExchange = vi.fn(async () => ({
        supported: true,
        history: { items: [cancelled], nextCursor: '1' },
      })),
      history = openOperationSnagCancellationHistory({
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
