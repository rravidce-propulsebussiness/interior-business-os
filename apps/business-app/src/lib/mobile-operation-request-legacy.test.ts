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
import {
  org,
  project as projectId,
  sourceLocation as sourceLocationId,
  destinationLocation as destinationLocationId,
  variant as variantId,
} from './mobile-operation-request-fixtures';

beforeEach(() => vi.resetAllMocks());
it('holds a valid old generic creation without calling any canonical writer or inventing a new receipt', async () => {
  const command = {
    section: 'operation_create',
    projectId,
    values: {
      action: 'request_create',
      input: {
        project_id: projectId,
        source_location_id: sourceLocationId,
        destination_location_id: destinationLocationId,
        reason: 'Previously queued original',
        items: [{ variant_id: variantId, unit: 'bag', quantity: '2' }],
      },
    },
  };
  // This fixture must reach the new legacy guard, not fail incidental parsing.
  expect(parseOperationCreation(command).values.action).toBe('request_create');
  expect(await deliverRecord(command, org)).toMatchObject({ ok: false });
  expect(calls.services).not.toHaveBeenCalled();
  expect(calls.writer).not.toHaveBeenCalled();
  expect(calls.revalidate).not.toHaveBeenCalled();
});
it.each([
  'request_create',
  'request_submit',
  'request_approve',
  'request_reject',
  'request_cancel',
])(
  'does not replay %s through the generic reviewed-record dispatcher',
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
it('keeps unrelated reviewed operations on their existing authenticated service', async () => {
  calls.writer.mockResolvedValue({ id: projectId, message: 'Saved.' });
  const values = { action: 'stock_reserve', input: { project_id: projectId } };
  expect(await deliverRecord({ section: 'operations', values }, org)).toEqual({
    ok: true,
    message: 'Saved.',
  });
  expect(calls.writer).toHaveBeenCalledExactlyOnceWith(values);
});
