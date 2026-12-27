import { beforeEach, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const mock = vi.hoisted(() => ({
  service: vi.fn(),
  fresh: vi.fn(),
  command: vi.fn(),
  legacy: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: mock.service,
}));
import {
  saveTaskProgress,
  operationCommand,
  siteCommand,
} from '../app/dashboard/operations/actions';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const command = () => ({
  action: 'task_progress',
  input: {
    id,
    version: 7,
    status: 'in_progress',
    completion_percentage: '025.125000',
    reason: '  Exact reason  ',
  },
});
const context = (permissions = ['task.view', 'task.manage']) => ({
  userId,
  organizationId,
  membershipStatus: 'active',
  roles: [],
  entitlements: ['projects'],
  grants: permissions.map((permission) => ({
    permission,
    scope: { kind: 'organization' },
  })),
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.fresh.mockResolvedValue(context());
  mock.command.mockResolvedValue({ id, entity: 'project_tasks' });
  mock.service.mockResolvedValue({
    context: context(),
    authorization: { requireOrganizationMembership: mock.fresh },
    operations: { command: mock.command, siteCommand: mock.legacy },
  });
});

it('returns the exact canonical task receipt without normalizing its submitted strings', async () => {
  expect(await operationCommand(command())).toEqual({
    ok: true,
    id,
    entity: 'project_tasks',
    version: 8,
    message: 'Task progress saved.',
  });
  expect(mock.command).toHaveBeenCalledExactlyOnceWith(command());
  expect(mock.service).toHaveBeenCalledExactlyOnceWith('task.manage');
  expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
  expect(mock.legacy).not.toHaveBeenCalled();
});

it('uses the same checked receipt for the existing inline website task form', async () => {
  expect(await siteCommand({ kind: 'task', ...command().input })).toEqual({
    saved: true,
    message: 'Task progress saved.',
  });
  expect(mock.command).toHaveBeenCalledExactlyOnceWith(command());
  expect(mock.legacy).not.toHaveBeenCalled();
  mock.command.mockResolvedValue({ id: userId, entity: 'project_tasks' });
  expect(await siteCommand({ kind: 'task', ...command().input })).toMatchObject(
    { saved: false },
  );
});

it.each([
  { status: 'done', completion_percentage: '25', reason: '' },
  { status: 'in_progress', completion_percentage: '000100.000000', reason: '' },
  { status: 'blocked', completion_percentage: '100', reason: '' },
])(
  'leaves canonical done/100 normalization to the transaction: %j',
  async (change) => {
    const value = { ...command(), input: { ...command().input, ...change } };
    expect(await saveTaskProgress(value)).toMatchObject({
      ok: true,
      version: 8,
    });
    expect(mock.command).toHaveBeenCalledExactlyOnceWith(value);
  },
);

it.each([
  { id: userId, entity: 'project_tasks' },
  { id, entity: 'project_milestones' },
  { id },
  null,
  {},
])('holds malformed task receipts: %j', async (result) => {
  mock.command.mockResolvedValue(result);
  expect(await saveTaskProgress(command())).toMatchObject({
    ok: false,
    status: 503,
  });
  expect(mock.revalidate).not.toHaveBeenCalled();
});

it('preserves a committed receipt when cache refresh fails', async () => {
  mock.revalidate.mockImplementation(() => {
    throw new Error('Cache unavailable');
  });
  expect(await saveTaskProgress(command())).toMatchObject({
    ok: true,
    id,
    version: 8,
  });
});

it.each([
  ['UNAUTHENTICATED', 401],
  ['FORBIDDEN', 403],
  ['CONFLICT', 409],
  ['VALIDATION_FAILED', 422],
  ['INTERNAL_ERROR', 503],
] as const)(
  'preserves current canonical task failure %s',
  async (code, status) => {
    mock.command.mockRejectedValue(new DomainError(code));
    expect(await saveTaskProgress(command())).toMatchObject({
      ok: false,
      status,
    });
  },
);

it('holds a lost response without sending another update', async () => {
  mock.command.mockRejectedValue(new Error('Connection lost after commit'));
  expect(await saveTaskProgress(command())).toMatchObject({
    ok: false,
    status: 503,
  });
  expect(mock.command).toHaveBeenCalledTimes(1);
});

it('rechecks current view, manage, organization, membership and entitlement', async () => {
  for (const fresh of [
    context(['task.view']),
    context(['task.manage']),
    { ...context(), entitlements: [] },
    { ...context(), membershipStatus: 'suspended' },
    { ...context(), userId: id },
    { ...context(), organizationId: id },
  ]) {
    mock.fresh.mockResolvedValue(fresh);
    expect(await saveTaskProgress(command())).toMatchObject({
      ok: false,
      status: 403,
    });
  }
  expect(mock.command).not.toHaveBeenCalled();
});

it.each([
  { version: 0 },
  { version: '7' },
  { version: Number.MAX_SAFE_INTEGER },
  { status: 'completed' },
  { completion_percentage: '' },
  { completion_percentage: '-1' },
  { completion_percentage: 25 },
  { completion_percentage: '100.000001' },
  { completion_percentage: '1.0000001' },
  { status: 'cancelled', completion_percentage: '100' },
  { status: 'blocked', reason: ' a ' },
  { reason: 'x'.repeat(3001) },
  { reason: '\u0001'.repeat(3000) },
  { organization_id: organizationId },
  { complete: true },
])(
  'rejects invalid or expanded progress input before any permission call: %#',
  async (change) => {
    expect(
      await saveTaskProgress({
        ...command(),
        input: { ...command().input, ...change },
      }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(mock.service).not.toHaveBeenCalled();
  },
);

it('retains existing independent snag dispatch', async () => {
  const snag = {
    kind: 'snag',
    project_id: id,
    title: 'Site snag',
    description: '',
    priority: 'normal',
  };
  // The schema's known priorities remain authoritative for the older branch.
  expect(await siteCommand({ ...snag, priority: 'medium' })).toMatchObject({
    saved: true,
  });
  expect(mock.legacy).toHaveBeenCalledExactlyOnceWith({
    ...snag,
    priority: 'medium',
  });
  expect(mock.command).not.toHaveBeenCalled();
});
