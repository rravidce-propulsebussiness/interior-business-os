import { beforeEach, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const mock = vi.hoisted(() => ({
  service: vi.fn(),
  fresh: vi.fn(),
  command: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: mock.service,
}));
import {
  saveMilestoneProgress,
  operationCommand,
} from '../app/dashboard/operations/actions';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const command = () => ({
  action: 'milestone_progress',
  input: {
    id,
    version: 7,
    status: 'blocked',
    completion_percentage: '25.125000',
    reason: ' Awaiting material ',
  },
});
const context = (permissions = ['milestone.view', 'milestone.manage']) => ({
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
  mock.command.mockResolvedValue({ id, entity: 'project_milestones' });
  mock.service.mockResolvedValue({
    context: context(),
    authorization: { requireOrganizationMembership: mock.fresh },
    operations: { command: mock.command },
  });
});

it('shares the canonical website command and returns the exact committed next version without another read', async () => {
  expect(await operationCommand(command())).toEqual({
    ok: true,
    id,
    entity: 'project_milestones',
    version: 8,
    message: 'Milestone progress saved.',
  });
  expect(mock.command).toHaveBeenCalledExactlyOnceWith(command());
  expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
  expect(mock.revalidate).toHaveBeenCalledExactlyOnceWith(
    '/dashboard',
    'layout',
  );
});

it.each([
  { id: userId, entity: 'project_milestones' },
  { id, entity: 'project_tasks' },
  { id },
  null,
  {},
])(
  'never acknowledges a malformed or unrelated canonical receipt: %j',
  async (result) => {
    mock.command.mockResolvedValue(result);
    expect(await saveMilestoneProgress(command())).toMatchObject({
      ok: false,
      status: 503,
    });
    expect(mock.revalidate).not.toHaveBeenCalled();
  },
);

it('keeps an exact receipt when post-commit cache refresh fails', async () => {
  mock.revalidate.mockImplementation(() => {
    throw new Error('Cache unavailable');
  });
  expect(await saveMilestoneProgress(command())).toMatchObject({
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
] as const)('preserves %s delivery classification', async (code, status) => {
  mock.command.mockRejectedValue(new DomainError(code));
  expect(await saveMilestoneProgress(command())).toMatchObject({
    ok: false,
    status,
  });
});

it('does not mistake a lost response for a known rejection', async () => {
  mock.command.mockRejectedValue(new Error('Connection closed after commit'));
  expect(await saveMilestoneProgress(command())).toMatchObject({
    ok: false,
    status: 503,
  });
});

it('rechecks current view/manage rights and tenant scope before executing', async () => {
  for (const fresh of [
    context(['milestone.view']),
    context(['milestone.manage']),
    { ...context(), entitlements: [] },
    { ...context(), userId: id },
    { ...context(), organizationId: id },
  ]) {
    mock.fresh.mockResolvedValue(fresh);
    expect(await saveMilestoneProgress(command())).toMatchObject({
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
  { status: 'approved' },
  { completion_percentage: 25 },
  { completion_percentage: '-1' },
  { completion_percentage: '100.000001' },
  { completion_percentage: '1.0000001' },
  { reason: '  a  ' },
  { reason: 'x'.repeat(10001) },
  { permission: 'milestone.manage' },
  { project_id: id },
  { organization_id: organizationId },
])(
  'rejects malformed or expanded commands before any permission call: %#',
  async (change) => {
    expect(
      await saveMilestoneProgress({
        ...command(),
        input: { ...command().input, ...change },
      }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(mock.service).not.toHaveBeenCalled();
  },
);
