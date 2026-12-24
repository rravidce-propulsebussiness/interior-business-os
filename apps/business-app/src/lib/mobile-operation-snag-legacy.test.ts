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
import { deliverMobileCommand } from './mobile-commands';

const org = '22222222-2222-4222-8222-222222222222';
const project = '33333333-3333-4333-8333-333333333333';
const record = '55555555-5555-4555-8555-555555555555';
const actions = [
  'snag_create',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
] as const;
type Action = (typeof actions)[number];
function input(action: Action) {
  if (action === 'snag_create')
    return {
      project_id: project,
      title: '  Original snag  ',
      description: 'Exact description',
      priority: 'low',
    };
  if (action === 'snag_assign')
    return { id: record, version: 7, assigned_to: record };
  return {
    id: record,
    version: 7,
    status: action.slice(5),
    resolution: '  Original resolution  ',
    verification: '  Original verification  ',
  };
}
beforeEach(() => vi.resetAllMocks());
it.each(actions)(
  'holds a complete old %s operation without issuing or borrowing a new receipt',
  async (action) => {
    const original = {
      section: 'operations',
      values: { action, input: input(action) },
    };
    expect(parseOperationCommand(original.values).action).toBe(action);
    const before = structuredClone(original);
    expect(await deliverRecord(original, org)).toMatchObject({ ok: false });
    expect(original).toEqual(before);
    expect(original).not.toHaveProperty('projectId');
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
    expect(calls.revalidate).not.toHaveBeenCalled();
  },
);
it.each(actions)(
  'does not deliver the actual historical global cmd_op_%s payload',
  async (action) => {
    const fields = {
      payload: JSON.stringify({ action, input: input(action) }),
    };
    const before = structuredClone(fields);
    expect(await deliverMobileCommand('cmd_op_' + action, record, fields)).toBe(
      false,
    );
    expect(fields).toEqual(before);
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it.each(['operations', 'operation_create'])(
  'holds conflicting retained aliases in %s without reclassifying the stored evidence',
  async (section) => {
    for (const action of actions)
      for (const known of ['action', 'operation']) {
        const original = {
          section,
          values: {
            action: 'stock_reserve',
            operation: 'unrecognized',
            [known]: action,
            input: input(action),
          },
        };
        const before = structuredClone(original);
        expect(await deliverRecord(original, org)).toMatchObject({ ok: false });
        expect(original).toEqual(before);
      }
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it('preserves unrelated authenticated reviewed operations', async () => {
  calls.writer.mockResolvedValue({ id: project, message: 'Saved.' });
  const values = { action: 'stock_reserve', input: { project_id: project } };
  expect(await deliverRecord({ section: 'operations', values }, org)).toEqual({
    ok: true,
    message: 'Saved.',
  });
  expect(calls.writer).toHaveBeenCalledExactlyOnceWith(values);
});
