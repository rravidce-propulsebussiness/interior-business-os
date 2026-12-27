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
  saveSiteNote,
  operationCommand,
} from '../app/dashboard/operations/actions';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const command = () => ({
  action: 'site_note',
  input: { id, version: 7, note: '  Cabinet measurements checked.  ' },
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
    operations: { command: mock.command },
  });
});

it('shares the website note transaction and returns only its exact target and next version', async () => {
  expect(await operationCommand(command())).toEqual({
    ok: true,
    id,
    entity: 'project_tasks',
    version: 8,
    message: 'Site note saved.',
  });
  expect(mock.service).toHaveBeenCalledExactlyOnceWith('task.manage');
  expect(mock.command).toHaveBeenCalledExactlyOnceWith(command());
  expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
  expect(mock.revalidate).toHaveBeenCalledExactlyOnceWith(
    '/dashboard',
    'layout',
  );
});

it.each([
  { id: userId, entity: 'project_tasks' },
  { id, entity: 'project_milestones' },
  { id },
  null,
  {},
])(
  'holds malformed or cross-action receipts without acknowledging a note: %j',
  async (result) => {
    mock.command.mockResolvedValue(result);
    expect(await saveSiteNote(command())).toMatchObject({
      ok: false,
      status: 503,
    });
    expect(mock.revalidate).not.toHaveBeenCalled();
  },
);

it('does not lose the receipt if revalidation fails after the commit', async () => {
  mock.revalidate.mockImplementation(() => {
    throw new Error('Cache unavailable');
  });
  expect(await saveSiteNote(command())).toMatchObject({
    ok: true,
    id,
    entity: 'project_tasks',
    version: 8,
  });
});

it.each([
  ['UNAUTHENTICATED', 401],
  ['FORBIDDEN', 403],
  ['CONFLICT', 409],
  ['VALIDATION_FAILED', 422],
  ['INTERNAL_ERROR', 503],
] as const)('preserves canonical note failure %s', async (code, status) => {
  mock.command.mockRejectedValue(new DomainError(code));
  expect(await saveSiteNote(command())).toMatchObject({ ok: false, status });
});

it('holds an interrupted response without claiming rejection or retrying', async () => {
  mock.command.mockRejectedValue(new Error('Response lost after commit'));
  expect(await saveSiteNote(command())).toMatchObject({
    ok: false,
    status: 503,
  });
  expect(mock.command).toHaveBeenCalledTimes(1);
});

it('checks fresh view/manage, membership, owner, company and entitlement', async () => {
  for (const fresh of [
    context(['task.view']),
    context(['task.manage']),
    { ...context(), membershipStatus: 'suspended' },
    { ...context(), entitlements: [] },
    { ...context(), userId: id },
    { ...context(), organizationId: id },
  ]) {
    mock.fresh.mockResolvedValue(fresh);
    expect(await saveSiteNote(command())).toMatchObject({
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
  { note: '' },
  { note: ' \n\t ' },
  { note: 'x'.repeat(10001) },
  { note: 'క'.repeat(5000) },
  { note: 2 },
  { status: 'done' },
  { project_id: id },
  { organization_id: organizationId },
])(
  'rejects unfinished or expanded note commands before authorization: %#',
  async (input) => {
    expect(
      await saveSiteNote({
        ...command(),
        input: { ...command().input, ...input },
      }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(mock.service).not.toHaveBeenCalled();
  },
);
