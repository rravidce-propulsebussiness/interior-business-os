import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  service: vi.fn(),
  fresh: vi.fn(),
  search: vi.fn(),
  command: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: mock.service,
}));
import { loadMilestoneCommand } from '../app/dashboard/operations/milestone-command-data';
import { loadOperationWorkspace } from '../app/dashboard/operations/mobile-operation-workspace';
import { loadRegister } from '../app/dashboard/operations/workspace-data';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';
const context = (permissions = ['milestone.view', 'milestone.manage']) => ({
  userId,
  organizationId,
  membershipId: other,
  membershipStatus: 'active' as const,
  roles: [],
  entitlements: ['projects'],
  grants: permissions.map((permission) => ({
    permission,
    scope: { kind: 'organization' as const },
  })),
});
const row = () => ({
  id,
  organization_id: organizationId,
  project_id: projectId,
  version: 7,
  status: 'in_progress',
  completion_percentage: '25.125000',
  name: 'Installation',
  notes: 'Private notes omitted from this command',
  plan_id: other,
});
const page = (value = row()) => ({
  rows: [value],
  total: 1,
  page: 1,
  page_size: 25,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue(context());
  mock.fresh.mockResolvedValue(context());
  mock.search.mockImplementation(async () => page());
  mock.service.mockResolvedValue({
    context: context(),
    authorization: { requireOrganizationMembership: mock.fresh },
    operations: { search: mock.search, command: mock.command },
  });
});

describe('exact saved milestone command workspace', () => {
  it('uses the canonical scoped register twice and emits only the fixed form and exact grant', async () => {
    const result = await loadOperationWorkspace(
      userId,
      organizationId,
      'milestone_progress',
      id,
    );
    const access = {
      schemaVersion: 1,
      action: 'milestone_progress',
      sourceEntity: 'project_milestones',
      sourceId: id,
      sourceVersion: 7,
      sourceStatus: 'in_progress',
      organizationId,
      projectId,
      permissions: { view: true, submit: true },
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
    expect(mock.search.mock.calls).toEqual([
      ['project_milestones', { id }],
      ['project_milestones', { id }],
    ]);
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(mock.command).not.toHaveBeenCalled();
  });

  it('rejects unsupported actions, malformed IDs and a foreign caller before loading', async () => {
    for (const [user, org, action, target] of [
      [other, organizationId, 'milestone_progress', id],
      [userId, other, 'milestone_progress', id],
      [userId, organizationId, 'task_progress', id],
      [userId, organizationId, 'milestone_progress', '../bad'],
    ])
      expect(
        await loadOperationWorkspace(user!, org!, action!, target!),
      ).toBeNull();
    expect(await loadMilestoneCommand(id, 'invalid-project')).toBeNull();
    expect(mock.service).not.toHaveBeenCalled();
  });

  it.each([
    { id: other },
    { organization_id: other },
    { project_id: '' },
    { version: 0 },
    { version: -1 },
    { version: 2.5 },
    { version: '7' },
    { version: Number.MAX_SAFE_INTEGER },
    { status: 'approved' },
    { completion_percentage: 25 },
    { completion_percentage: '-1' },
    { completion_percentage: '100.000001' },
    { completion_percentage: '1.0000001' },
  ])(
    'does not relabel malformed or foreign raw row values: %j',
    async (change) => {
      mock.search.mockResolvedValue(
        page({ ...row(), ...change } as ReturnType<typeof row>),
      );
      expect(await loadMilestoneCommand(id)).toBeNull();
      expect(mock.command).not.toHaveBeenCalled();
    },
  );

  it('does not accept a supplied project that differs from the source register', async () => {
    expect(await loadMilestoneCommand(id, other)).toBeNull();
    expect(mock.fresh).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [], total: 0, page: 1 },
    { rows: [row(), row()], total: 2, page: 1 },
    { rows: [row()], total: 2, page: 1 },
    { rows: [row()], total: 1, page: 2 },
  ])('requires one complete exact-source RPC result: %j', async (result) => {
    mock.search.mockResolvedValue(result);
    expect(await loadMilestoneCommand(id)).toBeNull();
  });

  it.each([
    { version: 8 },
    { status: 'completed' },
    { project_id: other },
    { completion_percentage: '26' },
  ])(
    'does not grant a target that changed while loading: %j',
    async (change) => {
      mock.search
        .mockResolvedValueOnce(page())
        .mockResolvedValueOnce(page({ ...row(), ...change }));
      expect(await loadMilestoneCommand(id)).toBeNull();
    },
  );

  it('uses fresh grants and entitlements instead of the cached page permission', async () => {
    mock.fresh.mockResolvedValue(context(['milestone.view']));
    expect((await loadMilestoneCommand(id))?.data.access.permissions).toEqual({
      view: true,
      submit: false,
    });
    for (const fresh of [
      context([]),
      { ...context(), entitlements: [] },
      { ...context(), userId: other },
      { ...context(), organizationId: other },
      { ...context(), membershipStatus: 'suspended' },
    ]) {
      mock.fresh.mockResolvedValue(fresh);
      expect(await loadMilestoneCommand(id)).toBeNull();
    }
  });

  it.each(['completed', 'cancelled'])(
    'keeps %s milestones readable without granting another save',
    async (status) => {
      mock.search.mockResolvedValue(page({ ...row(), status }));
      expect(
        (await loadMilestoneCommand(id, projectId, true))?.data.access
          .permissions,
      ).toEqual({ view: true, submit: false });
      expect(mock.service).toHaveBeenCalledWith('milestone.view', true);
    },
  );

  it('preserves service failures instead of disguising them as an empty record', async () => {
    mock.search.mockRejectedValue(new Error('Transient read'));
    await expect(loadMilestoneCommand(id)).rejects.toThrow('Transient read');
    mock.search.mockResolvedValue(page());
    mock.fresh.mockRejectedValue(new Error('Transient authorization'));
    await expect(loadMilestoneCommand(id)).rejects.toThrow(
      'Transient authorization',
    );
  });
});

describe('authoritative milestone register inventory', () => {
  it('marks a fully collected register and derives action navigation from fresh rights', async () => {
    const result = await loadRegister(
      'project_milestones',
      userId,
      organizationId,
    );
    expect(result).toMatchObject({
      directoryComplete: true,
      actions: { milestoneProgress: true },
    });
    expect(result?.records[0]).toMatchObject({
      id,
      project_id: projectId,
      version: 7,
      status: 'in_progress',
    });
    mock.fresh.mockResolvedValue(context(['milestone.view']));
    const restricted = await loadRegister(
      'project_milestones',
      userId,
      organizationId,
    );
    expect(
      restricted && 'actions' in restricted ? restricted.actions : undefined,
    ).toEqual({ milestoneProgress: false });
  });
  it('never marks a partial register complete or grants revoked register access', async () => {
    mock.search.mockResolvedValue({ ...page(), total: 2 });
    await expect(
      loadRegister('project_milestones', userId, organizationId),
    ).rejects.toThrow();
    mock.search.mockResolvedValue(page());
    mock.fresh.mockResolvedValue(context([]));
    expect(
      await loadRegister('project_milestones', userId, organizationId),
    ).toBeNull();
  });
});
