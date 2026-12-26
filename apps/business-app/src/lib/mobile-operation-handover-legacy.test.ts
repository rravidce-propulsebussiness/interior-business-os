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
import { parseOperationCreation } from '../app/dashboard/operations/operation-create';
import { parseHandoverCommand } from '../app/dashboard/operations/handover-command';
import {
  org,
  project as projectId,
  handover,
  plan,
  template,
} from './mobile-operation-handover-fixtures';
beforeEach(() => vi.resetAllMocks());
it('holds valid legacy handover creation without manufacturing a replacement identity', async () => {
  const command = {
    section: 'operation_create',
    projectId,
    values: {
      action: 'handover_create',
      input: { plan_id: plan, template_id: template },
    },
  };
  expect(parseOperationCreation(command).values.action).toBe('handover_create');
  expect(await deliverRecord(command, org)).toMatchObject({ ok: false });
  expect(calls.services).not.toHaveBeenCalled();
  expect(calls.writer).not.toHaveBeenCalled();
  expect(calls.revalidate).not.toHaveBeenCalled();
});
it.each(['handover_save', 'handover_approve'])(
  'keeps a valid old %s original read-only even with a matching legacy source',
  async (action) => {
    const command = {
      section: 'operation_handover',
      projectId,
      values: {
        action,
        input: {
          id: handover,
          version: 3,
          results: [{ key: 'finish', result: 'pass', note: 'Original' }],
          commercial_review: 'Reviewed',
          materials_review: 'Reconciled',
        },
      },
    };
    expect(parseHandoverCommand(command).values.action).toBe(action);
    expect(await deliverRecord(command, org)).toMatchObject({ ok: false });
    expect(calls.services).not.toHaveBeenCalled();
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.revalidate).not.toHaveBeenCalled();
  },
);
it.each(['handover_create', 'handover_save', 'handover_approve'])(
  'refuses the generic %s operation envelope',
  async (action) => {
    expect(
      await deliverRecord(
        {
          section: 'operations',
          values: { action, input: { project_id: projectId } },
        },
        org,
      ),
    ).toMatchObject({ ok: false });
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it('preserves unrelated authenticated reviewed operations', async () => {
  calls.writer.mockResolvedValue({ id: projectId, message: 'Saved.' });
  const values = { action: 'stock_reserve', input: { project_id: projectId } };
  expect(await deliverRecord({ section: 'operations', values }, org)).toEqual({
    ok: true,
    message: 'Saved.',
  });
  expect(calls.writer).toHaveBeenCalledExactlyOnceWith(values);
});
