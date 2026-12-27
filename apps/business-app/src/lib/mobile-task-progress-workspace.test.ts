import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  service: vi.fn(),
  fresh: vi.fn(),
  read: vi.fn(),
  command: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: mock.service,
}));
import { loadTaskProgressCommand } from '../app/dashboard/operations/task-progress-command-data';
import { loadOperationWorkspace } from '../app/dashboard/operations/mobile-operation-workspace';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';
const context = (permissions = ['task.view', 'task.manage']) => ({
  userId,
  organizationId,
  membershipId: other,
  membershipStatus: 'active',
  roles: [],
  entitlements: ['projects'],
  grants: permissions.map((permission) => ({
    permission,
    scope: { kind: 'organization' },
  })),
});
const row = () => ({
  id,
  organization_id: organizationId,
  project_id: projectId,
  plan_id: other,
  version: 7,
  status: 'in_progress',
  title: 'Install cabinets',
  completion_percentage: '25.125000',
  can_submit: true,
  completion_allowed: true,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue(context());
  mock.fresh.mockResolvedValue(context());
  mock.read.mockResolvedValue(row());
  mock.service.mockResolvedValue({
    context: context(),
    authorization: { requireOrganizationMembership: mock.fresh },
    operations: { taskProgress: mock.read, command: mock.command },
  });
});

it('reads the exact narrow task projection twice and binds completion eligibility without plan-view permission', async () => {
  const result = await loadOperationWorkspace(
    userId,
    organizationId,
    'task_progress',
    id,
  );
  const access = {
    schemaVersion: 1,
    action: 'task_progress',
    sourceEntity: 'project_tasks',
    sourceId: id,
    sourceVersion: 7,
    sourceStatus: 'in_progress',
    organizationId,
    projectId,
    permissions: { view: true, submit: true, complete: true },
  };
  expect(result).toEqual({
    access,
    details: [
      {
        id,
        data: {
          ...access,
          initial: {
            id,
            version: 7,
            status: 'in_progress',
            completion_percentage: '25.125000',
            reason: '',
          },
          choices: {},
        },
      },
    ],
  });
  expect(mock.service).toHaveBeenCalledExactlyOnceWith('task.view', false);
  expect(mock.read.mock.calls).toEqual([[id], [id]]);
  expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
  expect(mock.command).not.toHaveBeenCalled();
});

it('allows nonfinal updates while an unfinished predecessor blocks completion at the same version', async () => {
  mock.read.mockResolvedValue({ ...row(), completion_allowed: false });
  expect((await loadTaskProgressCommand(id))?.data.access).toMatchObject({
    sourceVersion: 7,
    permissions: { view: true, submit: true, complete: false },
  });
});

it.each([
  { can_submit: false },
  { completion_allowed: false },
  { version: 8 },
  { project_id: other },
  { plan_id: id },
  { completion_percentage: '26' },
  { title: 'Updated task' },
])(
  'holds a task when its source or independent eligibility changes during loading: %j',
  async (change) => {
    mock.read
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce({ ...row(), ...change });
    expect(await loadTaskProgressCommand(id)).toBeNull();
  },
);

it.each([
  ['done', '100'],
  ['cancelled', '25.125000'],
])(
  'keeps final %s task progress read-only even if a malformed producer claims submit',
  async (status, completion_percentage) => {
    mock.read.mockResolvedValue({ ...row(), status, completion_percentage });
    expect(
      (await loadTaskProgressCommand(id, projectId, true))?.data.access
        .permissions,
    ).toEqual({ view: true, submit: false, complete: false });
    expect(mock.service).toHaveBeenCalledWith('task.view', true);
  },
);

it('keeps a closed-plan or newly view-only task readable without either mutation capability', async () => {
  mock.read.mockResolvedValue({ ...row(), can_submit: false });
  expect((await loadTaskProgressCommand(id))?.data.access.permissions).toEqual({
    view: true,
    submit: false,
    complete: false,
  });
  mock.read.mockResolvedValue(row());
  mock.fresh.mockResolvedValue(context(['task.view']));
  expect((await loadTaskProgressCommand(id))?.data.access.permissions).toEqual({
    view: true,
    submit: false,
    complete: false,
  });
});

it.each([
  { id: other },
  { organization_id: other },
  { project_id: '' },
  { plan_id: '' },
  { version: 0 },
  { version: '7' },
  { version: Number.MAX_SAFE_INTEGER },
  { status: 'completed' },
  { status: 'done' },
  { completion_percentage: '100' },
  { completion_percentage: 25 },
  { completion_percentage: '100.000001' },
  { completion_percentage: '25.0000001' },
  { completion_allowed: 'true' },
  { completion_allowed: undefined },
  { can_submit: 1 },
  { predecessor_title: 'Private predecessor' },
])(
  'rejects malformed, foreign or expanded task progress metadata: %#',
  async (change) => {
    mock.read.mockResolvedValue({ ...row(), ...change });
    expect(await loadTaskProgressCommand(id)).toBeNull();
  },
);

it('requires the original owner, company, source and optional exact project', async () => {
  expect(
    await loadOperationWorkspace(other, organizationId, 'task_progress', id),
  ).toBeNull();
  expect(
    await loadOperationWorkspace(userId, other, 'task_progress', id),
  ).toBeNull();
  expect(await loadTaskProgressCommand('../task')).toBeNull();
  expect(await loadTaskProgressCommand(id, 'bad-project')).toBeNull();
  expect(mock.service).not.toHaveBeenCalled();
  expect(await loadTaskProgressCommand(id, other)).toBeNull();
});

it('does not use an earlier view grant after current membership, owner or entitlement changed', async () => {
  for (const fresh of [
    context([]),
    context(['task.manage']),
    { ...context(), entitlements: [] },
    { ...context(), membershipStatus: 'suspended' },
    { ...context(), userId: other },
    { ...context(), organizationId: other },
  ]) {
    mock.fresh.mockResolvedValue(fresh);
    expect(await loadTaskProgressCommand(id)).toBeNull();
  }
});

it('propagates read failures without granting an empty new task form', async () => {
  mock.read.mockRejectedValue(new Error('Read unavailable'));
  await expect(loadTaskProgressCommand(id)).rejects.toThrow('Read unavailable');
  mock.read.mockResolvedValue(row());
  mock.fresh.mockRejectedValue(new Error('Membership unavailable'));
  await expect(loadTaskProgressCommand(id)).rejects.toThrow(
    'Membership unavailable',
  );
});
