import { describe, expect, it, vi } from 'vitest';
import {
  operationStockCancellationIdentity,
  openOperationStockCancellation,
  openOperationStockCancellationHistory,
} from './operation-stock-cancellation';
import {
  stockIds,
  stockIdentity,
  stockQueuedRow,
  stockReadyView,
  stockUiHash,
  stockUiId,
  stockWorkspace,
} from './operation-stock-ui.test-fixtures';
vi.mock('../phone-editor', () => ({
  openOperationStockCancellationChannel: vi.fn(),
}));

describe('stock never-dispatched cancellation', () => {
  it('recognizes only the exact typed operation/mode/local identity marker', () => {
    const row = stockQueuedRow();
    expect(operationStockCancellationIdentity(row)?.recordId).toBe(
      stockIds.preparation,
    );
    expect(
      operationStockCancellationIdentity({
        ...row,
        operationStock: {
          ...row.operationStock!,
          sourceId: 'stock_transfer:record:' + stockIds.preparation,
        },
      }),
    ).toBeNull();
    expect(
      operationStockCancellationIdentity({ ...row, kind: 'record' }),
    ).toBeNull();
  });
  it.each([stockIds.project, null])(
    'reuses one cancellation request after a lost reply in scope %s and preserves the exact original',
    async (projectId) => {
      const original = stockReadyView(
          stockIdentity('stock_transfer', stockIds.preparation, projectId),
          stockWorkspace(projectId),
        ),
        row = stockQueuedRow(original),
        identity = operationStockCancellationIdentity(row)!;
      let lost = true,
        view = {
          ...identity,
          supported: true,
          target: original.target,
          source: original.source,
          values: original.values,
          status: 'pending',
          token: stockUiHash(11),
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
            archive: stockUiHash(12),
            cancellation: request.request as string,
          };
          if (lost) {
            lost = false;
            throw Error('lost cancellation reply');
          }
          return view;
        }),
        session = await openOperationStockCancellation(identity, {
          exchange,
        });
      await expect(session.cancel()).rejects.toThrow('lost');
      expect(session.unconfirmed).toBe(true);
      await session.cancel();
      expect(session.view.status).toBe('cancelled');
      expect(session.view.values).toEqual(original.values);
      expect(session.view.source).toEqual(original.source);
      expect(exchange.mock.calls[1]![0]).toEqual(exchange.mock.calls[2]![0]);
    },
  );
  it('refuses ambiguous or attempted originals and duplicate cancellation-history pages', async () => {
    const original = stockReadyView(),
      identity = operationStockCancellationIdentity(stockQueuedRow(original))!,
      base = {
        ...identity,
        supported: true,
        target: original.target,
        source: original.source,
        values: original.values,
        status: 'review',
        token: stockUiHash(10),
        canCancel: false,
        reason: 'Delivery was attempted',
        archive: null,
        cancellation: null,
      },
      exchange = vi.fn(async () => base),
      session = await openOperationStockCancellation(identity, {
        exchange,
      });
    await expect(session.cancel()).rejects.toThrow('attempted');
    expect(exchange).toHaveBeenCalledTimes(1);
    const cancelled = {
        ...base,
        status: 'cancelled',
        archive: stockUiHash(12),
        cancellation: stockUiId(400),
      },
      historyExchange = vi.fn(async () => ({
        supported: true,
        history: { items: [cancelled], nextCursor: '1' },
      })),
      history = openOperationStockCancellationHistory({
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
