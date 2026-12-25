import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  input,
  cashInput,
  submissionId,
} from './mobile-project-procurement-fixtures';
const mock = vi.hoisted(() => ({
  permissionSave: vi.fn(),
  permissionRead: vi.fn(),
  cashSave: vi.fn(),
  cashRead: vi.fn(),
}));
vi.mock(
  '../app/dashboard/projects/[id]/site/material-order-permission-actions',
  () => ({
    submitProjectMaterialOrderPermission: mock.permissionSave,
    lookupProjectMaterialOrderPermission: mock.permissionRead,
  }),
);
vi.mock('../app/dashboard/projects/[id]/site/material-cash-actions', () => ({
  submitProjectMaterialCash: mock.cashSave,
  lookupProjectMaterialCash: mock.cashRead,
}));
import { deliverProjectProcurement } from '../app/api/mobile/editor/project-procurement';
beforeEach(() => {
  vi.resetAllMocks();
  for (const fn of Object.values(mock))
    fn.mockResolvedValue({ ok: false, message: 'Original request held.' });
});
describe.each(['permission', 'cash'] as const)(
  'distinct %s command delivery',
  (kind) => {
    const command = () =>
      structuredClone(kind === 'permission' ? input : cashInput);
    const save = () =>
      kind === 'permission' ? mock.permissionSave : mock.cashSave;
    const read = () =>
      kind === 'permission' ? mock.permissionRead : mock.cashRead;
    const other = () =>
      kind === 'permission'
        ? [mock.cashSave, mock.cashRead]
        : [mock.permissionSave, mock.permissionRead];
    it('dispatches the immutable original body once without rewriting raw values', async () => {
      const c = command();
      const original = structuredClone(c);
      expect(await deliverProjectProcurement(c, submissionId)).toEqual({
        ok: false,
        message: 'Original request held.',
      });
      expect(save()).toHaveBeenCalledExactlyOnceWith(original, submissionId);
      expect(read()).not.toHaveBeenCalled();
      for (const fn of other()) expect(fn).not.toHaveBeenCalled();
      expect(c).toEqual(original);
    });
    it('performs receipt recovery without a mutation or a new submission', async () => {
      const c = command();
      await deliverProjectProcurement(c, submissionId, true);
      expect(read()).toHaveBeenCalledExactlyOnceWith(c, submissionId);
      expect(save()).not.toHaveBeenCalled();
      for (const fn of other()) expect(fn).not.toHaveBeenCalled();
    });
    it('holds unavailable receipt transport without falling back to a mutation', async () => {
      read().mockRejectedValue(Error('Lost original lookup'));
      expect(
        await deliverProjectProcurement(command(), submissionId, true),
      ).toMatchObject({ ok: false });
      expect(read()).toHaveBeenCalledOnce();
      expect(save()).not.toHaveBeenCalled();
    });
    it.each([
      ['bad', false],
      [submissionId, 'true'],
      [submissionId, null],
    ])('rejects invalid identity or selector %#', async (id, lookup) => {
      expect(
        await deliverProjectProcurement(
          command(),
          id as string,
          lookup as boolean,
        ),
      ).toMatchObject({ ok: false });
      for (const fn of Object.values(mock)) expect(fn).not.toHaveBeenCalled();
    });
    it('rejects a cross-workflow target or raw values', async () => {
      const c = command();
      const wrong = kind === 'permission' ? cashInput : input;
      for (const candidate of [
        { ...c, target: wrong.target },
        { ...c, values: wrong.values },
        { ...c, operation: 'material_transition' },
      ])
        expect(
          await deliverProjectProcurement(candidate, submissionId),
        ).toMatchObject({ ok: false });
      for (const fn of Object.values(mock)) expect(fn).not.toHaveBeenCalled();
    });
  },
);
it.each(['1e2', '-1', '0', '100000000.01', '1.001'])(
  'never turns invalid cash amount %s into a recorded payment',
  async (amount) => {
    const c = structuredClone(cashInput);
    c.values.amount = amount;
    expect(await deliverProjectProcurement(c, submissionId)).toMatchObject({
      ok: false,
    });
    expect(mock.cashSave).not.toHaveBeenCalled();
  },
);
it.each(['0000-01-01', '2026-02-30', '2026-'])(
  'rejects invalid cash date %s',
  async (date) => {
    const c = structuredClone(cashInput);
    c.values.paid_date = date;
    expect(await deliverProjectProcurement(c, submissionId)).toMatchObject({
      ok: false,
    });
    expect(mock.cashSave).not.toHaveBeenCalled();
  },
);
it('recovers an old cash receipt without applying a new current date policy', async () => {
  const c = structuredClone(cashInput);
  c.values.paid_date = '2020-01-01';
  await deliverProjectProcurement(c, submissionId, true);
  expect(mock.cashRead).toHaveBeenCalledExactlyOnceWith(c, submissionId);
  expect(mock.cashSave).not.toHaveBeenCalled();
});

it('keeps an attempted short Unicode cash supplier available only to original receipt lookup', async () => {
  const c = structuredClone(cashInput);
  c.values.supplier = '😀';
  expect((await deliverProjectProcurement(c, submissionId)).ok).toBe(false);
  expect(mock.cashSave).not.toHaveBeenCalled();
  expect(mock.cashRead).not.toHaveBeenCalled();
  await deliverProjectProcurement(c, submissionId, true);
  expect(mock.cashRead).toHaveBeenCalledExactlyOnceWith(c, submissionId);
  expect(mock.cashSave).not.toHaveBeenCalled();
});
