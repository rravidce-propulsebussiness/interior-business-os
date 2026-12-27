import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({
    client: { rpc: mock.rpc },
    user: { id: '11111111-1111-4111-8111-000000000002' },
  }),
}));
import {
  loadOperationWorkOrderContext,
  parseOperationWorkOrderContext,
} from './operation-work-order-data';
import {
  woActor,
  woChoices,
  woId,
  woOrg,
  woProject,
  woSource,
} from './operation-work-order.test-fixtures';
const payload = () => ({
  organization_id: woOrg,
  project_id: woProject,
  actor_id: woActor,
  complete: true,
  can_submit: true,
  creation: woSource('work_order_create'),
  sources: [woSource('work_order_issue')],
  choices: woChoices(),
  reason: null,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.rpc.mockResolvedValue({ data: payload(), error: null });
});
it('pins the complete physical context and private choice inventory to the signed-in actor', async () => {
  const result = await loadOperationWorkOrderContext(woOrg, woProject);
  expect(result.actorId).toBe(woActor);
  expect(result.sources).toEqual(payload().sources);
  expect(result.choices).toEqual(payload().choices);
  expect(result.access).toEqual({
    schemaVersion: 1,
    complete: true,
    view: true,
    submit: true,
  });
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'operation_work_order_context',
    { p_org: woOrg, p_project: woProject },
  );
  mock.rpc.mockResolvedValue({
    data: { ...payload(), actor_id: woId(99) },
    error: null,
  });
  await expect(
    loadOperationWorkOrderContext(woOrg, woProject),
  ).rejects.toThrow();
});
it('accepts closed incomplete sources without inventing editable truncated records or choices', () => {
  const closed = {
    ...payload(),
    complete: false,
    can_submit: false,
    creation: null,
    sources: [],
    choices: { plans: [], vendors: [], areas: [] },
    reason: 'Complete source exceeds capacity.',
  };
  expect(
    parseOperationWorkOrderContext(closed, woOrg, woProject, woActor).access,
  ).toEqual({ schemaVersion: 1, complete: false, view: true, submit: false });
  for (const invalid of [
    { can_submit: true },
    { sources: payload().sources },
    { creation: payload().creation },
    { choices: payload().choices },
    { reason: null },
  ])
    expect(() =>
      parseOperationWorkOrderContext(
        { ...closed, ...invalid },
        woOrg,
        woProject,
        woActor,
      ),
    ).toThrow();
});
it('keeps read authority after write permission loss while rejecting foreign physical parents and duplicated choices', () => {
  const read = payload();
  read.can_submit = false;
  read.creation.actions = [];
  read.sources[0]!.actions = [];
  expect(
    parseOperationWorkOrderContext(read, woOrg, woProject, woActor).access
      .submit,
  ).toBe(false);
  const foreign = payload();
  foreign.sources[0]!.workOrder!.project_id = woId(99);
  for (const invalid of [
    { ...payload(), organization_id: woId(99) },
    { ...payload(), project_id: woId(99) },
    foreign,
    { ...payload(), sources: [...payload().sources, ...payload().sources] },
    {
      ...payload(),
      choices: {
        ...woChoices(),
        vendors: [...woChoices().vendors, ...woChoices().vendors],
      },
    },
    { ...payload(), can_submit: false },
    { ...payload(), reason: 'Only part of the source' },
  ])
    expect(() =>
      parseOperationWorkOrderContext(invalid, woOrg, woProject, woActor),
    ).toThrow();
});
it('turns explicit read revocation into a closed context and leaves missing or transient replies unconfirmed', async () => {
  mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
  expect(await loadOperationWorkOrderContext(woOrg, woProject)).toMatchObject({
    actorId: woActor,
    access: { complete: false, view: false, submit: false },
    creation: null,
    sources: [],
    choices: { plans: [], vendors: [], areas: [] },
  });
  for (const reply of [
    { data: null, error: { code: '08006' } },
    { data: null, error: null },
  ]) {
    mock.rpc.mockResolvedValue(reply);
    await expect(
      loadOperationWorkOrderContext(woOrg, woProject),
    ).rejects.toThrow();
  }
});
