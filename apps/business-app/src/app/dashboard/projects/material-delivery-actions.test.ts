import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  }),
  serverServices: async () => ({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: async () => ({ id: 'actor' }) },
  }),
}));
import {
  saveMaterialDelivery,
  saveMaterialOrderAmount,
  saveMaterialOrderPermission,
} from './[id]/site/material-delivery-actions';

const project = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function form(action = 'place_outside_order') {
  const data = new FormData();
  data.set('material_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  data.set('action_type', action);
  data.set('reference', 'Supplier order 123');
  data.set('delivery_date', '2026-12-24');
  data.set('delivery_window', 'morning');
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.rpc.mockResolvedValue({ data: { saved: true }, error: null });
});

describe('material delivery mutation boundaries', () => {
  it.each(['-1', '1.001', '1e2', '100000000.01', '0x10'])(
    'rejects invalid order amount %s before writing',
    async (amount) => {
      const data = form();
      data.set('order_amount', amount);
      expect(await saveMaterialDelivery(project, data)).toMatchObject({
        saved: false,
      });
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(['0', '-1', '0.0001', '1e2', '100000000.001'])(
    'rejects invalid receipt quantity %s before writing',
    async (quantity) => {
      const data = form('confirm_received');
      data.set('received_quantity', quantity);
      expect(await saveMaterialDelivery(project, data)).toMatchObject({
        saved: false,
      });
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it('rejects an impossible calendar date before writing', async () => {
    const data = form();
    data.set('delivery_date', '2026-02-30');
    expect(await saveMaterialDelivery(project, data)).toMatchObject({
      saved: false,
    });
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('preserves the accepted result when cache invalidation fails', async () => {
    mock.revalidate.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(await saveMaterialDelivery(project, form())).toMatchObject({
      saved: true,
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('reports an acknowledged status with unconfirmed details distinctly', async () => {
    const data = form();
    data.set('order_amount', '100.25');
    mock.rpc
      .mockResolvedValueOnce({ data: { saved: true }, error: null })
      .mockResolvedValueOnce({ error: { message: 'Unavailable' } });
    const result = await saveMaterialDelivery(project, data);
    expect(result.saved).toBe(false);
    expect(result.message).toContain('Delivery status was recorded');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });

  it('does not retry an uncertain first mutation', async () => {
    mock.rpc.mockRejectedValueOnce(Error('Lost response'));
    const result = await saveMaterialDelivery(project, form());
    expect(result.saved).toBe(false);
    expect(result.message).toContain('outcome could not be confirmed');
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, { saved: false }, true, { saved: true, extra: true }])(
    'holds an unconfirmed delivery and never sends its details %#',
    async (data) => {
      const order = form();
      order.set('order_amount', '120.50');
      mock.rpc.mockResolvedValueOnce({ data, error: null });
      const result = await saveMaterialDelivery(project, order);
      expect(result.saved).toBe(false);
      expect(result.message).toContain('outcome could not be confirmed');
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it('holds missing details acknowledgment after a confirmed delivery', async () => {
    const order = form();
    order.set('order_amount', '120.50');
    mock.rpc.mockResolvedValueOnce({ data: { saved: true }, error: null });
    mock.rpc.mockResolvedValueOnce({ data: null, error: null });
    const result = await saveMaterialDelivery(project, order);
    expect(result.saved).toBe(false);
    expect(result.message).toContain('Delivery status was recorded');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it('reports a confirmed database refusal without treating it as committed', async () => {
    mock.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Material-order permission required' },
    });
    expect(await saveMaterialDelivery(project, form())).toEqual({
      saved: false,
      message: 'Material-order permission required',
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('holds an unknown gateway error without automatically repeating delivery', async () => {
    mock.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST000', message: 'Connection lost' },
    });
    const result = await saveMaterialDelivery(project, form());
    expect(result.saved).toBe(false);
    expect(result.message).toContain('outcome could not be confirmed');
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('requires positive acknowledgments for amount and permission updates', async () => {
    const amount = form();
    amount.set('order_amount', '120.50');
    const permission = new FormData();
    permission.set('user_id', project);
    permission.set('allowed', 'false');
    mock.rpc.mockResolvedValueOnce({ data: null, error: null });
    mock.rpc.mockResolvedValueOnce({ data: { saved: false }, error: null });
    for (const result of [
      await saveMaterialOrderAmount(project, amount),
      await saveMaterialOrderPermission(project, permission),
    ]) {
      expect(result.saved).toBe(false);
      expect(result.message).toContain('outcome could not be confirmed');
    }
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mock.revalidate).not.toHaveBeenCalled();
    expect(await saveMaterialOrderAmount(project, amount)).toMatchObject({
      saved: true,
    });
    expect(
      await saveMaterialOrderPermission(project, permission),
    ).toMatchObject({ saved: true });
  });

});
