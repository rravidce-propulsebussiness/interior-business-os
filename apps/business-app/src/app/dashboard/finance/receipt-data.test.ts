import { beforeEach, expect, it, vi } from 'vitest';
import { loadReceipts } from './receipt-data';

const state = vi.hoisted(() => ({
  grants: new Set<string>(),
  calls: [] as string[],
  unavailable: false,
}));

vi.mock('./service', () => ({
  financeServices: async (permission: string) => {
    expect(permission).toBe('payment.view');
    return {
      org: 'company',
      context: { userId: 'staff' },
      allowed: (key: string) => state.grants.has(key),
      finance: {
        search: async (key: string, filters: unknown, page: number) => {
          expect(filters).toBeDefined();
          state.calls.push(key);
          if (key === 'payment_methods' && state.unavailable)
            throw Error('Unavailable');
          const rows =
            key === 'payment_methods'
              ? [
                  { id: 'x', name: 'Cash', active: true, private: 'secret' },
                  { id: 'y', name: 'Closed', active: false },
                ]
              : [{ id: 'test', notes: 'private' }];
          return { rows, total: rows.length, page };
        },
      },
    };
  },
}));

beforeEach(() => {
  state.grants.clear();
  state.calls.length = 0;
  state.unavailable = false;
});

const read = () => loadReceipts('staff', 'company');

it('denies a different company or user before accessing receipts', async () => {
  expect(await loadReceipts('other', 'company')).toBeNull();
  expect(await loadReceipts('staff', 'other')).toBeNull();
  expect(state.calls).toEqual([]);
});

it('requires both contract visibility and payment recording', async () => {
  expect((await read())?.draftContractIds).toEqual([]);
  state.grants.add('payment.record');
  expect((await read())?.methods).toEqual([]);
  state.grants.clear();
  state.grants.add('contract.view');
  expect((await read())?.methods).toEqual([]);
  expect(state.calls).not.toContain('payment_methods');
});

it('projects active methods only and keeps history on lookup failure', async () => {
  state.grants.add('contract.view');
  state.grants.add('payment.record');
  expect(await read()).toMatchObject({
    draftContractIds: ['test'],
    payments: [{ id: 'test' }],
  });
  expect((await read())?.methods).toEqual([{ id: 'x', name: 'Cash' }]);
  state.unavailable = true;
  const fallback = await read();
  expect(fallback?.draftContractIds).toEqual([]);
  expect(fallback?.payments).toEqual([{ id: 'test' }]);
});
