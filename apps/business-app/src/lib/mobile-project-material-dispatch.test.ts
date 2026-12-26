import { beforeEach, describe, it, expect, vi } from 'vitest';
import type { ProjectMaterialTransitionCommand } from '../app/dashboard/projects/project-material-transition-types';
import { input, submissionId } from './mobile-project-material-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock(
  '../app/dashboard/projects/[id]/site/material-transition-actions',
  () => ({
    submitProjectMaterialTransition: mock.submit,
    lookupProjectMaterialTransition: mock.lookup,
  }),
);
import { deliverProjectMaterial } from '../app/api/mobile/editor/project-material';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({
    ok: false,
    message: 'Original command held.',
  });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
function command(
  action: ProjectMaterialTransitionCommand['values']['action'],
): ProjectMaterialTransitionCommand {
  const c = structuredClone(input);
  c.values.action = action;
  c.values.decision_note = '  Original reason\n\u00a0retain  ';
  c.values.received_quantity =
    action === 'confirm_received' ? ' 0001.250 ' : ' unfinished quantity ';
  if (action === 'approve' || action === 'reject')
    c.target.status = 'requested';
  else if (action !== 'place_outside_order') {
    c.target.status = 'ordered';
    c.target.source = 'outside';
  }
  return c;
}
describe('material dispatch retains exact action-specific inputs', () => {
  it.each([
    'approve',
    'reject',
    'place_outside_order',
    'update_eta',
    'confirm_received',
    'order_amount',
  ] as const)(
    'passes %s through one protected command without rewriting raw spelling',
    async (action) => {
      const c = command(action),
        saved = structuredClone(c);
      expect(await deliverProjectMaterial(c, submissionId)).toEqual({
        ok: false,
        message: 'Original command held.',
      });
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(saved, submissionId);
      expect(mock.lookup).not.toHaveBeenCalled();
      expect(c).toEqual(saved);
    },
  );
  it('preserves irrelevant unfinished amounts and dates during approval', async () => {
    const c = command('approve');
    c.values.order_amount = '1e';
    c.values.delivery_date = '2026-';
    c.values.delivery_window = ' unfinished ';
    c.values.reference = '  Original unused reference  ';
    await deliverProjectMaterial(c, submissionId);
    expect(mock.submit).toHaveBeenCalledExactlyOnceWith(c, submissionId);
  });
  it.each(['not-a-date', '2026-02-31', '0000-01-01'])(
    'holds invalid delivery date %s',
    async (date) => {
      const c = command('place_outside_order');
      c.values.delivery_date = date;
      expect(await deliverProjectMaterial(c, submissionId)).toMatchObject({
        ok: false,
      });
      expect(mock.submit).not.toHaveBeenCalled();
    },
  );
  it.each(['1e', '-1', '12.345', '100000000.01'])(
    'holds unsupported money spelling %s',
    async (value) => {
      const c = command('order_amount');
      c.values.order_amount = value;
      expect(await deliverProjectMaterial(c, submissionId)).toMatchObject({
        ok: false,
      });
      expect(mock.submit).not.toHaveBeenCalled();
    },
  );
  it.each(['0', '1.2345', '-1'])(
    'holds invalid received quantity %s',
    async (value) => {
      const c = command('confirm_received');
      c.values.received_quantity = value;
      expect(await deliverProjectMaterial(c, submissionId)).toMatchObject({
        ok: false,
      });
      expect(mock.submit).not.toHaveBeenCalled();
    },
  );
  it('reads an exact old receipt without current date-window validation or replay', async () => {
    const c = command('place_outside_order');
    c.values.delivery_date = '2020-01-02';
    expect(await deliverProjectMaterial(c, submissionId, true)).toEqual({
      ok: false,
      message: 'Original receipt absent.',
    });
    expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(c, submissionId);
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('holds a lost receipt reply without calling the writer', async () => {
    mock.lookup.mockRejectedValue(new Error('Lost reply'));
    expect(
      await deliverProjectMaterial(command('approve'), submissionId, true),
    ).toMatchObject({ ok: false });
    expect(mock.lookup).toHaveBeenCalledOnce();
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it.each([
    ['bad', false],
    [submissionId, 'true'],
    [submissionId, null],
  ])(
    'rejects malformed submission identity or lookup selector',
    async (id, lookup) => {
      expect(
        await deliverProjectMaterial(
          command('approve'),
          id as string,
          lookup as boolean,
        ),
      ).toMatchObject({ ok: false });
      expect(mock.submit).not.toHaveBeenCalled();
      expect(mock.lookup).not.toHaveBeenCalled();
    },
  );
});

it('keeps an attempted short Unicode material original readable while refusing new dispatch', async () => {
  const c = command('approve');
  c.values.decision_note = '😀😀';
  expect((await deliverProjectMaterial(c, submissionId)).ok).toBe(false);
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
  await deliverProjectMaterial(c, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(c, submissionId);
  expect(mock.submit).not.toHaveBeenCalled();
});
