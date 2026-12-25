import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  service: vi.fn(),
  fresh: vi.fn(),
  read: vi.fn(),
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
import { loadSiteNoteCommand } from '../app/dashboard/operations/site-note-command-data';
import { loadOperationWorkspace } from '../app/dashboard/operations/mobile-operation-workspace';
import { loadRegister } from '../app/dashboard/operations/workspace-data';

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
  can_submit: true,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue(context());
  mock.fresh.mockResolvedValue(context());
  mock.read.mockResolvedValue(row());
  mock.search.mockResolvedValue({
    rows: [row()],
    total: 1,
    page: 1,
    page_size: 25,
  });
  mock.service.mockResolvedValue({
    context: context(),
    authorization: { requireOrganizationMembership: mock.fresh },
    operations: {
      taskNote: mock.read,
      search: mock.search,
      command: mock.command,
    },
  });
});

describe('independent task-note form grant', () => {
  it('reads the small task projection twice without execution.view, plan data, initial note or mutation', async () => {
    const result = await loadOperationWorkspace(
      userId,
      organizationId,
      'site_note',
      id,
    );
    const access = {
      schemaVersion: 1,
      action: 'site_note',
      sourceEntity: 'project_tasks',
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
            initial: { id, version: 7, note: '' },
            choices: {},
          },
        },
      ],
    });
    expect(mock.service).toHaveBeenCalledExactlyOnceWith('task.view', false);
    expect(mock.read.mock.calls).toEqual([[id], [id]]);
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(mock.search).not.toHaveBeenCalled();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it.each(['done', 'cancelled'])(
    'keeps %s task notes writable when the parent remains open',
    async (status) => {
      mock.read.mockResolvedValue({ ...row(), status });
      expect(
        (await loadSiteNoteCommand(id, projectId, true))?.data.access,
      ).toMatchObject({
        sourceStatus: status,
        permissions: { view: true, submit: true },
      });
      expect(mock.service).toHaveBeenCalledWith('task.view', true);
    },
  );

  it('keeps a closed-plan task readable but blocks submit, even at the unchanged version', async () => {
    mock.read.mockResolvedValue({ ...row(), can_submit: false });
    expect((await loadSiteNoteCommand(id))?.data.access).toMatchObject({
      sourceVersion: 7,
      permissions: { view: true, submit: false },
    });
    mock.read.mockResolvedValue(row());
    mock.fresh.mockResolvedValue(context(['task.view']));
    expect((await loadSiteNoteCommand(id))?.data.access.permissions).toEqual({
      view: true,
      submit: false,
    });
  });

  it.each([
    { can_submit: false },
    { version: 8 },
    { project_id: other },
    { plan_id: id },
    { title: 'Updated task' },
    { status: 'done' },
  ])(
    'does not issue a grant when the source or parent eligibility changed during the read: %j',
    async (change) => {
      mock.read
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce({ ...row(), ...change });
      expect(await loadSiteNoteCommand(id)).toBeNull();
      expect(mock.command).not.toHaveBeenCalled();
    },
  );

  it.each([
    { id: other },
    { organization_id: other },
    { project_id: '' },
    { plan_id: '' },
    { version: 0 },
    { version: '7' },
    { version: 2.5 },
    { version: Number.MAX_SAFE_INTEGER },
    { status: 'completed' },
    { can_submit: 'true' },
    { can_submit: undefined },
    { title: null },
    { plan_status: 'in_progress' },
  ])('rejects malformed or expanded task projections: %#', async (change) => {
    mock.read.mockResolvedValue({ ...row(), ...change });
    expect(await loadSiteNoteCommand(id)).toBeNull();
  });

  it('validates caller, target and optional project without changing the source scope', async () => {
    expect(
      await loadOperationWorkspace(other, organizationId, 'site_note', id),
    ).toBeNull();
    expect(
      await loadOperationWorkspace(userId, other, 'site_note', id),
    ).toBeNull();
    expect(await loadSiteNoteCommand('../task')).toBeNull();
    expect(await loadSiteNoteCommand(id, 'invalid')).toBeNull();
    expect(mock.service).not.toHaveBeenCalled();
    expect(await loadSiteNoteCommand(id, other)).toBeNull();
    expect(mock.fresh).not.toHaveBeenCalled();
  });

  it('rejects fresh view, membership, owner, company or entitlement revocation', async () => {
    for (const fresh of [
      context([]),
      context(['task.manage']),
      { ...context(), entitlements: [] },
      { ...context(), membershipStatus: 'suspended' },
      { ...context(), userId: other },
      { ...context(), organizationId: other },
    ]) {
      mock.fresh.mockResolvedValue(fresh);
      expect(await loadSiteNoteCommand(id)).toBeNull();
    }
  });

  it('does not disguise read or authorization outages as a fresh empty form', async () => {
    mock.read.mockRejectedValue(new Error('Read interrupted'));
    await expect(loadSiteNoteCommand(id)).rejects.toThrow('Read interrupted');
    mock.read.mockResolvedValue(row());
    mock.fresh.mockRejectedValue(new Error('Authorization interrupted'));
    await expect(loadSiteNoteCommand(id)).rejects.toThrow(
      'Authorization interrupted',
    );
  });
});

it('adds task-note navigation only to a complete register with fresh manage permission', async () => {
  expect(
    await loadRegister('project_tasks', userId, organizationId),
  ).toMatchObject({
    directoryComplete: true,
    actions: { siteNote: true, taskProgress: true },
  });
  mock.fresh.mockResolvedValue(context(['task.view']));
  const restricted = await loadRegister(
    'project_tasks',
    userId,
    organizationId,
  );
  expect(
    restricted && 'actions' in restricted ? restricted.actions : undefined,
  ).toEqual({ siteNote: false, taskProgress: false });
  mock.search.mockResolvedValue({
    rows: [row()],
    total: 2,
    page: 1,
    page_size: 25,
  });
  await expect(
    loadRegister('project_tasks', userId, organizationId),
  ).rejects.toThrow();
});
