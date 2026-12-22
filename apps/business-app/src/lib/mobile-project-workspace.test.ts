import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  context: vi.fn(),
  workspace: vi.fn(),
  access: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/projects/project-v2-data', () => ({
  projectWorkspace: mock.workspace,
}));
vi.mock('../app/dashboard/projects/project-client-access-data', () => ({
  loadProjectClientAccess: mock.access,
}));
import { loadProjectWorkspace } from '../app/dashboard/projects/mobile-project-workspace';
const id = '11111111-1111-4111-8111-111111111111';
describe('authorized per-project background workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.context.mockResolvedValue({ userId: 'user', organizationId: 'org' });
    mock.workspace.mockResolvedValue({
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
    });
    mock.access.mockResolvedValue(null);
  });
  it('requests one read-only project and keeps its route grants separate from its records', async () => {
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(mock.workspace).toHaveBeenCalledExactlyOnceWith(id, false, {
      readOnly: true,
    });
    expect(mock.access).toHaveBeenCalledExactlyOnceWith({
      projectId: id,
      customerId: 'customer',
      organizationId: 'org',
    });
    expect(value?.details).toHaveLength(1);
    expect(value?.details[0]?.id).toBe(id);
    expect(value?.access).toMatchObject({
      projectId: id,
      organizationId: 'org',
      payments: false,
    });
  });
  it('does not query another company, user or invalid project identifier', async () => {
    for (const [user, org, target] of [
      ['other', 'org', id],
      ['user', 'other', id],
      ['user', 'org', 'bad'],
    ])
      expect(await loadProjectWorkspace(user!, org!, target!)).toBeNull();
    expect(mock.workspace).not.toHaveBeenCalled();
    expect(mock.access).not.toHaveBeenCalled();
  });
  it('rejects a mismatched authorized data result before loading sharing metadata', async () => {
    mock.workspace
      .mockResolvedValueOnce({ org: 'other', project: { id } })
      .mockResolvedValueOnce({ org: 'org', project: { id: 'other' } });
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
    expect(mock.access).not.toHaveBeenCalled();
  });
  it('does not return data if the active workspace changes during the read', async () => {
    mock.context
      .mockResolvedValueOnce({ userId: 'user', organizationId: 'org' })
      .mockResolvedValueOnce({ userId: 'user', organizationId: 'other' });
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
  });
});
