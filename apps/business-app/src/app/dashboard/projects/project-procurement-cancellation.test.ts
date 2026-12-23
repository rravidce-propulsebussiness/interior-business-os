import { describe, it, expect, vi } from 'vitest';
import {
  openProjectProcurementCancellation,
  openProjectProcurementCancellationHistory,
  projectProcurementCancellationIdentity,
  type ProjectProcurementCancellationReview,
} from './project-procurement-cancellation';
import {
  identity,
  nativeView,
  input,
  cashInput,
  submissionId,
  other,
} from './project-procurement.test-fixtures';
vi.mock('../phone-editor', () => ({
  openProjectProcurementCancellationChannel: () => {
    throw Error('No native cancellation transport');
  },
}));
describe.each([
  'material_order_permission',
  'material_homeowner_cash',
] as const)('exact procurement cancellation %s', (operation) => {
  const id = { ...identity(operation), key: submissionId };
  const view = (): ProjectProcurementCancellationReview => ({
    supported: true,
    ...id,
    target: nativeView(operation).target,
    values: structuredClone(
      operation === 'material_order_permission'
        ? input.values
        : cashInput.values,
    ),
    status: 'pending',
    token: 'a'.repeat(64),
    canCancel: true,
    reason: 'Never dispatched',
  });
  function native() {
    let current = view();
    const exchange = vi.fn(
      async (request: Record<string, unknown>): Promise<unknown> => {
        if (request.action === 'cancel')
          current = {
            ...current,
            status: 'cancelled',
            canCancel: false,
            archive: 'b'.repeat(64),
            cancellation: String(request.request),
          };
        return structuredClone(current);
      },
    );
    return {
      exchange,
      get current() {
        return current;
      },
      set current(v: ProjectProcurementCancellationReview) {
        current = v;
      },
    };
  }
  it('uses only exact row identity while cancellation depends on native proof', async () => {
    const original = view();
    expect(
      projectProcurementCancellationIdentity({
        key: submissionId,
        kind: 'site',
        state: 'review',
        label: 'Never sent',
        input: {
          operation,
          projectId: id.projectId,
          target: original.target,
          values: original.values,
        },
      }),
    ).toEqual(id);
    const channel = native();
    channel.current = { ...view(), canCancel: false };
    const session = await openProjectProcurementCancellation(id, channel);
    await expect(session.cancel()).rejects.toThrow('Never dispatched');
    expect(channel.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'inspect',
      ...id,
    });
  });
  it('retries the same cancellation request after a lost durable acknowledgement', async () => {
    const channel = native(),
      run = channel.exchange.getMockImplementation()!;
    let lost = true;
    channel.exchange.mockImplementation(async (request) => {
      const reply = await run(request);
      if (request.action === 'cancel' && lost) {
        lost = false;
        throw Error('lost archive reply');
      }
      return reply;
    });
    const session = await openProjectProcurementCancellation(id, channel);
    await expect(session.cancel()).rejects.toThrow('lost');
    expect(session.unconfirmed).toBe(true);
    await session.cancel();
    const requests = channel.exchange.mock.calls
      .filter(([r]) => r.action === 'cancel')
      .map(([r]) => r);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[0]).toHaveProperty('request');
    expect(requests[0]).not.toHaveProperty('cancellation');
    expect(session.view.status).toBe('cancelled');
    expect(session.view.values).toEqual(view().values);
  });
  it.each(['target', 'raw', 'key', 'token', 'operation'] as const)(
    'holds a mismatched %s archive response',
    async (part) => {
      const channel = native(),
        run = channel.exchange.getMockImplementation()!;
      channel.exchange.mockImplementation(async (request) => {
        const reply = (await run(
          request,
        )) as ProjectProcurementCancellationReview;
        if (request.action === 'cancel') {
          if (part === 'target') reply.target.version++;
          if (part === 'raw')
            Object.assign(
              reply.values,
              operation === 'material_order_permission'
                ? { allowed: 'true' }
                : { note: 'Changed original' },
            );
          if (part === 'key') reply.key = other;
          if (part === 'token') reply.token = 'c'.repeat(64);
          if (part === 'operation')
            reply.operation =
              operation === 'material_order_permission'
                ? 'material_homeowner_cash'
                : 'material_order_permission';
        }
        return reply;
      });
      const session = await openProjectProcurementCancellation(id, channel);
      await expect(session.cancel()).rejects.toThrow();
      expect(session.unconfirmed).toBe(true);
    },
  );
  it('loads terminal history only and recovers an archive by explicit inspect', async () => {
    const channel = native(),
      session = await openProjectProcurementCancellation(id, channel);
    await session.cancel();
    await session.reinspect();
    expect(session.view.status).toBe('cancelled');
    const history = {
      exchange: vi.fn(async () => ({
        supported: true,
        history: { items: [session.view], nextCursor: null },
      })),
    };
    expect(
      (await openProjectProcurementCancellationHistory(history).read()).items,
    ).toHaveLength(1);
    expect(history.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'list',
    });
  });
});
