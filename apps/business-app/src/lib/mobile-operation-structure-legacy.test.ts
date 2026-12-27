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
import { parseOperationCreation } from '../app/dashboard/operations/operation-create';
import {
  OPERATION_STRUCTURE_ACTIONS,
  type OperationStructureAction,
} from '../app/dashboard/operations/operation-structure-types';
import { deliverMobileCommand } from './mobile-commands';

const org = '22222222-2222-4222-8222-222222222222';
const project = '33333333-3333-4333-8333-333333333333';
const plan = '44444444-4444-4444-8444-444444444444';
const record = '55555555-5555-4555-8555-555555555555';
const predecessor = '66666666-6666-4666-8666-666666666666';
const saves = [
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
] as const;
function input(action: OperationStructureAction) {
  const parent = { project_id: project, plan_id: plan };
  if (action === 'save_work_packages')
    return {
      ...parent,
      name: '  Original package  ',
      source_type: 'manual',
      scope_state: 'in_execution',
      weight: '1.000000',
      notes: '  Kept original\n',
    };
  if (action === 'save_project_milestones')
    return {
      ...parent,
      name: 'Original milestone',
      sequence: 42,
      notes: '  Kept original\n',
    };
  if (action === 'save_project_tasks')
    return {
      ...parent,
      title: 'Original task',
      priority: 'normal',
      weight: '0.000001',
      notes: '  Kept original\n',
    };
  return { id: record, version: 7, predecessor_id: predecessor };
}
beforeEach(() => vi.resetAllMocks());
it.each(OPERATION_STRUCTURE_ACTIONS)(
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
it.each(saves)(
  'preserves a previously supported marked %s creation as held original evidence',
  async (action) => {
    const original = {
      section: 'operation_create',
      projectId: project,
      values: { action, input: input(action) },
    };
    expect(parseOperationCreation(original).values.action).toBe(action);
    const before = structuredClone(original);
    expect(await deliverRecord(original, org)).toMatchObject({ ok: false });
    expect(original).toEqual(before);
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it.each(saves)(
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
    for (const action of OPERATION_STRUCTURE_ACTIONS)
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
