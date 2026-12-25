import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  user,
  org,
  project,
  plan as request,
  revision as item,
} from './mobile-operation-structure-fixtures';

const mock = vi.hoisted(() => ({
  account: vi.fn(),
  fresh: vi.fn(),
  allowed: vi.fn(),
  options: vi.fn(),
  repository: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.account,
  serverServices: async () => ({
    client: {},
    authorization: { requireOrganizationMembership: mock.fresh },
  }),
}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: mock.repository,
}));
vi.mock('../app/dashboard/operations/access', () => ({
  canUseOperations: mock.allowed,
}));
vi.mock('../app/dashboard/operations/operation-structure-data', () => ({
  loadOperationStructureContext: vi.fn(),
}));
import { loadOperationStructureProjects } from '../app/dashboard/operations/mobile-operation-structure-workspace';

function account() {
  return {
    userId: user,
    organizationId: org,
    membershipId: item,
    membershipStatus: 'active',
    roles: [],
    grants: [{ permission: 'execution.view', scope: { kind: 'organization' } }],
    entitlements: ['projects', 'purchasing'],
  };
}
const first = { id: project, label: 'Site one' };
const second = { id: request, label: 'Site two' };
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.allowed.mockReturnValue(true);
  mock.repository.mockReturnValue({ options: mock.options });
  mock.options.mockResolvedValue({ rows: [first], page: 1, has_more: false });
});

describe('minimal physical structure project navigation', () => {
  it('loads every canonical choices page and emits only project identities and labels', async () => {
    mock.options
      .mockResolvedValueOnce({ rows: [first], page: 1, has_more: true })
      .mockResolvedValueOnce({ rows: [second], page: 2, has_more: false });
    expect(
      await loadOperationStructureProjects(user, org, 'project_tasks'),
    ).toEqual({
      organizationId: org,
      entity: 'project_tasks',
      access: { schemaVersion: 1, complete: true, view: true },
      projects: [first, second],
    });
    expect(mock.options.mock.calls).toEqual([
      ['projects', undefined, '', 1],
      ['projects', undefined, '', 2],
    ]);
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(org);
    expect(mock.allowed.mock.calls.map((call) => call[1])).toEqual([
      'task.view',
      'execution.view',
    ]);
  });
  it.each(['task.view', 'execution.view'])(
    'requires the existing %s permission without requiring write access',
    async (denied) => {
      mock.allowed.mockImplementation(
        (_context, permission) => permission !== denied,
      );
      expect(
        await loadOperationStructureProjects(user, org, 'project_tasks'),
      ).toBeNull();
      expect(mock.repository).not.toHaveBeenCalled();
    },
  );
  it.each(['user', 'organization', 'signed-out'])(
    'rejects changed %s scope before listing projects',
    async (changed) => {
      const context = account();
      if (changed === 'user') context.userId = request;
      if (changed === 'organization') context.organizationId = request;
      mock.account.mockResolvedValue(changed === 'signed-out' ? null : context);
      expect(
        await loadOperationStructureProjects(user, org, 'project_tasks'),
      ).toBeNull();
      expect(mock.repository).not.toHaveBeenCalled();
    },
  );
  it('rejects noncanonical owner identifiers before consulting a cached account', async () => {
    expect(
      await loadOperationStructureProjects(
        user.toUpperCase(),
        'invalid',
        'project_tasks',
      ),
    ).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
  });
  it.each([
    'duplicate',
    'wrong-page',
    'empty-next',
    'invalid-id',
    'empty-label',
    'extra-fields',
    'too-many-rows',
  ])(
    'holds a %s directory instead of presenting incomplete current choices',
    async (kind) => {
      let page: unknown = { rows: [first], page: 1, has_more: false };
      if (kind === 'duplicate')
        page = { rows: [first, first], page: 1, has_more: false };
      if (kind === 'wrong-page')
        page = { rows: [first], page: 2, has_more: false };
      if (kind === 'empty-next') page = { rows: [], page: 1, has_more: true };
      if (kind === 'invalid-id')
        page = {
          rows: [{ ...first, id: 'unknown' }],
          page: 1,
          has_more: false,
        };
      if (kind === 'empty-label')
        page = { rows: [{ ...first, label: '' }], page: 1, has_more: false };
      if (kind === 'extra-fields')
        page = {
          rows: [{ ...first, customer: 'Private' }],
          page: 1,
          has_more: false,
        };
      if (kind === 'too-many-rows')
        page = {
          rows: Array.from({ length: 26 }, () => first),
          page: 1,
          has_more: false,
        };
      mock.options.mockResolvedValue(page);
      await expect(
        loadOperationStructureProjects(user, org, 'project_tasks'),
      ).rejects.toThrow();
      expect(mock.fresh).not.toHaveBeenCalled();
    },
  );
  it('rejects duplicates across pages rather than renewing an apparently complete snapshot', async () => {
    mock.options
      .mockResolvedValueOnce({ rows: [first], page: 1, has_more: true })
      .mockResolvedValueOnce({ rows: [first], page: 2, has_more: false });
    await expect(
      loadOperationStructureProjects(user, org, 'project_tasks'),
    ).rejects.toThrow('complete structure project directory');
  });
  it('holds directories above the supported native capacity without silently dropping members', async () => {
    mock.options.mockImplementation(
      async (_kind, _project, _query, page: number) => ({
        rows: Array.from({ length: 25 }, (_, i) => ({
          id:
            '00000000-0000-4000-8000-' +
            String((page - 1) * 25 + i).padStart(12, '0'),
          label: 'Project',
        })),
        page,
        has_more: true,
      }),
    );
    await expect(
      loadOperationStructureProjects(user, org, 'project_tasks'),
    ).rejects.toThrow('complete structure project directory');
    expect(mock.options).toHaveBeenCalledTimes(11);
  });
  it('keeps an authorized empty directory distinct from revoked access', async () => {
    mock.options.mockResolvedValue({ rows: [], page: 1, has_more: false });
    expect(
      (await loadOperationStructureProjects(user, org, 'project_tasks'))
        ?.projects,
    ).toEqual([]);
  });
  it.each(['grants', 'membership', 'signed-out'])(
    'closes the directory after a fresh %s change',
    async (changed) => {
      const next = account();
      if (changed === 'grants') next.grants = [];
      if (changed === 'membership') next.membershipId = request;
      mock.fresh.mockResolvedValue(changed === 'signed-out' ? null : next);
      expect(
        await loadOperationStructureProjects(user, org, 'project_tasks'),
      ).toBeNull();
    },
  );
  it.each([
    ['work_packages', 'execution.view'],
    ['project_milestones', 'milestone.view'],
    ['project_tasks', 'task.view'],
  ] as const)(
    'uses the %s entity read boundary %s without requiring management access',
    async (entity, permission) => {
      await loadOperationStructureProjects(user, org, entity);
      expect(mock.allowed.mock.calls.map((call) => call[1])).toEqual([
        permission,
        'execution.view',
      ]);
    },
  );
  it('refuses an unknown directory entity before resolving membership', async () => {
    expect(
      // @ts-expect-error invalid external entity
      await loadOperationStructureProjects(user, org, 'execution_plans'),
    ).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
  });
  it('does not mask a failed scoped choices read as an empty current directory', async () => {
    mock.options.mockRejectedValue(Error('Choices unavailable'));
    await expect(
      loadOperationStructureProjects(user, org, 'project_tasks'),
    ).rejects.toThrow('Choices unavailable');
  });
});
