import { describe, expect, it, vi } from 'vitest';
import {
  decodeOperationWorkOrderCancellation,
  openOperationWorkOrderCancellation,
  openOperationWorkOrderCancellationHistory,
  operationWorkOrderCancellationIdentity,
} from './operation-work-order-cancellation';
import {
  OPERATION_WORK_ORDER_ACTIONS,
  type OperationWorkOrderAction,
} from './operation-work-order-types';
import {
  woCommand,
  woId,
  woSubmission,
  woView,
} from './operation-work-order.test-fixtures';
import type { PhoneRow } from '../phone-editor';
const identity = (operation: OperationWorkOrderAction) => {
  const { projectId, recordId } = woView(operation);
  return { operation, projectId, recordId, key: woSubmission };
};
const view = (operation: OperationWorkOrderAction) => {
  const { target, values } = woCommand(operation);
  return {
    supported: true as const,
    ...identity(operation),
    target,
    values,
    status: 'pending' as const,
    token: 'a'.repeat(64),
    canCancel: true,
    reason: 'Exact native preclaim proof',
  };
};
describe.each(OPERATION_WORK_ORDER_ACTIONS)(
  '%s never-dispatched cancellation',
  (operation) => {
    it('uses queue markers only as locators and requires explicit native proof', () => {
      const locator = identity(operation);
      const row = {
        key: woSubmission,
        kind: 'site',
        state: 'review',
        label: 'Work order',
        input: woCommand(operation),
        operationWorkOrder: {
          format: 1,
          sourceId: operation + ':' + locator.recordId,
          recordId: locator.recordId,
          epoch: woId(88),
        },
      } as PhoneRow;
      expect(operationWorkOrderCancellationIdentity(row)).toEqual(locator);
      const without = { ...row };
      delete without.operationWorkOrder;
      expect(operationWorkOrderCancellationIdentity(without)).toBeNull();
      expect(() =>
        decodeOperationWorkOrderCancellation(
          { ...view(operation), status: 'sending' },
          locator,
        ),
      ).toThrow();
      expect(
        decodeOperationWorkOrderCancellation(
          { ...view(operation), status: 'sending', canCancel: false },
          locator,
        ).canCancel,
      ).toBe(false);
    });
    it('reconciles a lost archive response with the same immutable cancellation UUID and token', async () => {
      const exchange = vi
        .fn<(request: Record<string, unknown>) => Promise<unknown>>()
        .mockResolvedValueOnce(view(operation))
        .mockRejectedValueOnce(Error('Archive response lost'))
        .mockImplementationOnce(async (request) => ({
          ...view(operation),
          status: 'cancelled',
          canCancel: false,
          archive: 'b'.repeat(64),
          cancellation: request.request,
        }));
      const session = await openOperationWorkOrderCancellation(
        identity(operation),
        { exchange },
      );
      await expect(session.cancel()).rejects.toThrow('Archive response lost');
      expect(session.unconfirmed).toBe(true);
      await session.cancel();
      expect(exchange.mock.calls[1]![0]).toEqual(exchange.mock.calls[2]![0]);
      expect(exchange.mock.calls[1]![0]).toMatchObject({
        action: 'cancel',
        confirm: 'cancel_without_dispatch',
        token: view(operation).token,
      });
      expect(session.view).toMatchObject({
        status: 'cancelled',
        values: view(operation).values,
        canCancel: false,
      });
      expect(session.unconfirmed).toBe(false);
    });
  },
);
it('retains attempted originals and closes after foreign evidence or falsely terminal archive replies', async () => {
  const operation = 'work_order_cancel';
  expect(() =>
    decodeOperationWorkOrderCancellation(
      { ...view(operation), status: 'cancelled', canCancel: false },
      identity(operation),
    ),
  ).toThrow();
  const exchange = vi
    .fn<(request: Record<string, unknown>) => Promise<unknown>>()
    .mockResolvedValue({
      ...view(operation),
      status: 'review',
      canCancel: false,
      reason: 'Already attempted',
    });
  const session = await openOperationWorkOrderCancellation(
    identity(operation),
    { exchange },
  );
  await expect(session.cancel()).rejects.toThrow('Already attempted');
  expect(exchange).toHaveBeenCalledOnce();
  exchange.mockResolvedValueOnce({
    ...view(operation),
    values: { reason: 'Foreign original' },
  });
  await expect(session.reinspect()).rejects.toThrow();
  expect(() => session.view).toThrow();
});
it('accepts only cancelled immutable originals in paged cancellation history', async () => {
  const exchange = vi
    .fn<(request: Record<string, unknown>) => Promise<unknown>>()
    .mockResolvedValue({
      supported: true,
      history: { items: [view('work_order_create')], nextCursor: null },
    });
  const reader = openOperationWorkOrderCancellationHistory({ exchange });
  await expect(reader.read('4')).rejects.toThrow();
  expect(exchange).not.toHaveBeenCalled();
  await expect(reader.read()).rejects.toThrow();
});
