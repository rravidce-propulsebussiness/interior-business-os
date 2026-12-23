import { beforeEach, expect, it, vi } from 'vitest';
const calls = vi.hoisted(() => ({
  writer: vi.fn(),
  services: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: calls.revalidate }));
vi.mock('../app/dashboard/crm/actions', () => ({ saveCrm: calls.writer }));
vi.mock('../app/dashboard/commercial/actions', () => ({
  saveCommercial: calls.writer,
}));
vi.mock('../app/dashboard/catalog/actions', () => ({
  saveCatalog: calls.writer,
}));
vi.mock('../app/dashboard/operations/actions', () => ({
  operationCommand: calls.writer,
}));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: calls.services,
}));
vi.mock('../app/dashboard/finance/payment-proof-actions', () => ({
  reviewClientPaymentProof: calls.writer,
}));
import { deliverRecord } from '../app/api/mobile/editor/review';
import { parseOperationCommand } from '@business-os/core/operations-command';
import { OPERATION_PLAN_ACTIONS } from '../app/dashboard/operations/operation-plan-types';
import {
  org,
  project,
  plan,
  revision,
  inputFor,
} from './mobile-operation-plan-fixtures';
import { deliverMobileCommand } from './mobile-commands';

beforeEach(() => vi.resetAllMocks());
it.each(OPERATION_PLAN_ACTIONS)(
  'holds the complete old %s operation without manufacturing an original receipt',
  async (action) => {
    const raw = inputFor(action);
    const input =
      action === 'plan_create'
        ? raw.values
        : {
            ...raw.values,
            id:
              action === 'plan_approve' || action === 'plan_refresh'
                ? revision
                : plan,
            version:
              action === 'plan_approve' || action === 'plan_refresh' ? 4 : 8,
          };
    const original = { section: 'operations', values: { action, input } };
    expect(parseOperationCommand(original.values).action).toBe(action);
    const before = structuredClone(original);
    expect(await deliverRecord(original, org)).toMatchObject({ ok: false });
    expect(original).toEqual(before);
    expect(calls.services).not.toHaveBeenCalled();
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.revalidate).not.toHaveBeenCalled();
  },
);
it.each(OPERATION_PLAN_ACTIONS)(
  'does not admit %s through an old global generic command kind',
  async (action) => {
    expect(
      await deliverMobileCommand('cmd_op_' + action, plan, {
        payload: JSON.stringify({ action, input: inputFor(action).values }),
      }),
    ).toBe(false);
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it('does not infer plan creation from a generic creation envelope that never supported that action', async () => {
  expect(
    await deliverRecord(
      {
        section: 'operation_create',
        projectId: project,
        values: {
          action: 'plan_create',
          input: inputFor('plan_create').values,
        },
      },
      org,
    ),
  ).toMatchObject({ ok: false });
  expect(calls.writer).not.toHaveBeenCalled();
  expect(calls.services).not.toHaveBeenCalled();
});
it('preserves unrelated authenticated reviewed operations', async () => {
  calls.writer.mockResolvedValue({ id: project, message: 'Saved.' });
  const values = { action: 'stock_reserve', input: { project_id: project } };
  expect(await deliverRecord({ section: 'operations', values }, org)).toEqual({
    ok: true,
    message: 'Saved.',
  });
  expect(calls.writer).toHaveBeenCalledExactlyOnceWith(values);
});
