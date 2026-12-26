import { describe, expect, it, vi } from 'vitest';
import {
  decodeOperationPlanCancellation,
  openOperationPlanCancellation,
  openOperationPlanCancellationHistory,
  operationPlanCancellationIdentity,
} from './operation-plan-cancellation';
import {
  planIdentity,
  planSubmittedView,
} from './operation-plan-ui.test-fixtures';
import { planSubmission, planProject } from './operation-plan-ui.test-fixtures';
import type { PhoneRow } from '../phone-editor';

const identity = () => ({ ...planIdentity(), key: planSubmission });
const view = () => {
  const v = planSubmittedView();
  return {
    supported: true as const,
    ...identity(),
    target: v.target,
    values: v.values!,
    status: 'pending' as const,
    token: 'a'.repeat(64),
    canCancel: true,
    reason: 'Exact native preclaim proof',
  };
};
describe('never dispatched execution plan cancellation', () => {
  it('uses row metadata only as an original locator and never infers cancellation proof', () => {
    const original = planSubmittedView();
    const row = {
      key: planSubmission,
      kind: 'site',
      state: 'review',
      label: 'Request',
      input: {
        operation: original.operation,
        projectId: original.projectId,
        target: original.target,
        values: original.values,
      },
      operationPlan: {
        format: 1,
        sourceId: original.operation + ':' + original.recordId,
        recordId: original.recordId,
        epoch: planProject,
      },
    } as PhoneRow;
    expect(operationPlanCancellationIdentity(row)).toEqual(identity());
    const withoutMarker = { ...row };
    delete withoutMarker.operationPlan;
    expect(operationPlanCancellationIdentity(withoutMarker)).toBeNull();
    expect(() =>
      decodeOperationPlanCancellation(
        { ...view(), status: 'sending' },
        identity(),
      ),
    ).toThrow();
    expect(
      decodeOperationPlanCancellation(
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
    const session = await openOperationPlanCancellation(identity(), {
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
      decodeOperationPlanCancellation(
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
    const held = await openOperationPlanCancellation(identity(), {
      exchange,
    });
    await expect(held.cancel()).rejects.toThrow('Already attempted');
    expect(exchange).toHaveBeenCalledTimes(1);
    exchange.mockResolvedValueOnce({
      ...view(),
      values: { ...view().values, reason: 'foreign original' },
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
    const reader = openOperationPlanCancellationHistory({ exchange });
    await expect(reader.read('4')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    await expect(reader.read()).rejects.toThrow();
  });
});
