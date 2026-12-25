import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../../../dashboard/operations/operation-admin-actions', () => ({
  submitOperationAdmin: mocks.submit,
  lookupOperationAdmin: mocks.lookup,
}));
import { deliverOperationAdmin } from './operation-admin';
const id = '10000000-0000-4000-8000-000000000001',
  input = {
    operation: 'save_handover_templates',
    projectId: null,
    target: { recordId: null, version: 0, source: 'a'.repeat(64) },
    values: {
      name: '',
      active: true,
      checklist: [{ key: '', label: '\ud800', required: false }],
    },
  };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.lookup.mockResolvedValue({ ok: false, message: 'Original held' });
  mocks.submit.mockResolvedValue({ ok: false, message: 'Original held' });
});
it('passes the exact bounded raw original to the selected read-only receipt adapter', async () => {
  expect(await deliverOperationAdmin(input, id, true)).toEqual({
    ok: false,
    message: 'Original held',
  });
  expect(mocks.lookup).toHaveBeenCalledWith(input, id);
  expect(mocks.submit).not.toHaveBeenCalled();
});
it('rejects missing identities, extra tenant scope and invalid read-only aliases without reaching an action', async () => {
  for (const [body, key, read] of [
    [{ ...input, organizationId: id }, id, false],
    [input, 'bad', false],
    [input, id, 'true'],
  ])
    expect(
      await deliverOperationAdmin(body, key as string, read as boolean),
    ).toMatchObject({ ok: false });
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});
