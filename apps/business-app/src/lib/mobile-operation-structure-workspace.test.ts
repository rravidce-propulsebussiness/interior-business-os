import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationStructureContext } from '../app/dashboard/operations/operation-structure-types';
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
  source: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: vi.fn(),
}));
vi.mock('../app/dashboard/operations/access', () => ({
  canUseOperations: vi.fn(),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.account,
  serverServices: async () => ({
    authorization: { requireOrganizationMembership: mock.fresh },
  }),
}));
vi.mock('../app/dashboard/operations/operation-structure-data', () => ({
  loadOperationStructureContext: mock.source,
}));
import { loadOperationStructureWorkspace } from '../app/dashboard/operations/mobile-operation-structure-workspace';

function account() {
  return {
    userId: user,
    organizationId: org,
    membershipId: item,
    membershipStatus: 'active',
    roles: [{ id: request, name: 'Site supervisor', branchId: null }],
    grants: ['execution.view', 'execution.manage', 'execution.approve'].map(
      (permission) => ({ permission, scope: { kind: 'organization' } }),
    ),
    entitlements: ['projects', 'inventory'],
  };
}
function context(): OperationStructureContext {
  return {
    entity: 'project_tasks',
    access: {
      schemaVersion: 1,
      complete: true,
      view: true,
      executionView: true,
      submit: true,
    },
    creations: [],
    sources: [],
    reason: null,
    choices: {
      areas: [],
      scopes: [],
      commercialSources: [],
      members: [],
      workPackages: [],
      milestones: [],
      tasks: [],
      dependencies: [],
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockResolvedValue(context());
});

describe('current entity-scoped physical structure workspace', () => {
  it('retains the canonical entity context and reference visibility under the exact authenticated project identity', async () => {
    const expected = context();
    expect(
      await loadOperationStructureWorkspace(
        user,
        org,
        'project_tasks',
        project,
      ),
    ).toEqual({
      organizationId: org,
      projectId: project,
      ...expected,
    });
    expect(mock.source).toHaveBeenCalledExactlyOnceWith(
      org,
      project,
      'project_tasks',
    );
    expect(mock.account).toHaveBeenCalledOnce();
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(org);
  });

  it('preserves complete read-only source inventories after mutation permissions are removed', async () => {
    const source = context();
    source.access.submit = false;
    source.creations.forEach((row) => {
      row.actions = [];
    });
    source.sources.forEach((row) => {
      row.actions = [];
    });
    mock.source.mockResolvedValue(source);
    const result = await loadOperationStructureWorkspace(
      user,
      org,
      'project_tasks',
      project,
    );
    expect(result?.access).toEqual({
      schemaVersion: 1,
      complete: true,
      view: true,
      executionView: true,
      submit: false,
    });
    expect(result?.sources).toEqual(source.sources);
    expect(result?.choices).toEqual(source.choices);
  });

  it('keeps independently authorized original review possible when a complete new submission inventory is unavailable', async () => {
    const source: OperationStructureContext = {
      entity: 'project_tasks',
      access: {
        schemaVersion: 1,
        complete: false,
        view: true,
        executionView: false,
        submit: false,
      },
      creations: [],
      sources: [],
      choices: {
        areas: null,
        scopes: null,
        commercialSources: null,
        members: null,
        workPackages: null,
        milestones: null,
        tasks: null,
        dependencies: null,
      },
      reason: 'The complete current inventory is unavailable.',
    };
    mock.source.mockResolvedValue(source);
    expect(
      await loadOperationStructureWorkspace(
        user,
        org,
        'project_tasks',
        project,
      ),
    ).toEqual({
      organizationId: org,
      projectId: project,
      ...source,
    });
  });

  it.each(['user', 'organization', 'missing'])(
    'rejects %s scope before reading structure data',
    async (change) => {
      mock.account.mockResolvedValue(
        change === 'missing'
          ? null
          : {
              ...account(),
              ...(change === 'user'
                ? { userId: request }
                : { organizationId: request }),
            },
      );
      expect(
        await loadOperationStructureWorkspace(
          user,
          org,
          'project_tasks',
          project,
        ),
      ).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it.each(['bad', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', project + ':plan'])(
    'rejects malformed or noncanonical project identity %s',
    async (id) => {
      expect(
        await loadOperationStructureWorkspace(user, org, 'project_tasks', id),
      ).toBeNull();
      expect(mock.account).not.toHaveBeenCalled();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it('does not turn revoked current read access into a fresh retained-data grant', async () => {
    mock.source.mockResolvedValue({
      ...context(),
      access: {
        schemaVersion: 1,
        complete: false,
        view: false,
        executionView: false,
        submit: false,
      },
    });
    expect(
      await loadOperationStructureWorkspace(
        user,
        org,
        'project_tasks',
        project,
      ),
    ).toBeNull();
  });

  it.each([
    'user',
    'organization',
    'membership',
    'status',
    'roles',
    'grants',
    'entitlements',
    'signed-out',
  ])(
    'rejects a %s change while the canonical source is being loaded',
    async (change) => {
      const next = account();
      if (change === 'user') next.userId = request;
      if (change === 'organization') next.organizationId = request;
      if (change === 'membership') next.membershipId = request;
      if (change === 'status') next.membershipStatus = 'suspended';
      if (change === 'roles') next.roles = [];
      if (change === 'grants') next.grants = next.grants.slice(0, 1);
      if (change === 'entitlements') next.entitlements = [];
      mock.fresh.mockResolvedValueOnce(change === 'signed-out' ? null : next);
      expect(
        await loadOperationStructureWorkspace(
          user,
          org,
          'project_tasks',
          project,
        ),
      ).toBeNull();
    },
  );

  it('accepts reordered equivalent grants without rewriting the structure source', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValueOnce(next);
    expect(
      (
        await loadOperationStructureWorkspace(
          user,
          org,
          'project_tasks',
          project,
        )
      )?.sources,
    ).toEqual(context().sources);
  });

  it('rejects a canonical source for a different physical entity', async () => {
    mock.source.mockResolvedValue({
      ...context(),
      entity: 'project_milestones',
    });
    expect(
      await loadOperationStructureWorkspace(
        user,
        org,
        'project_tasks',
        project,
      ),
    ).toBeNull();
  });
  it('rejects unknown source entities before resolving membership', async () => {
    expect(
      await loadOperationStructureWorkspace(
        user,
        org,
        // @ts-expect-error invalid external entity
        'execution_plans',
        project,
      ),
    ).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
  });
  it('does not issue an empty fresh grant when canonical source transport fails', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(
      loadOperationStructureWorkspace(user, org, 'project_tasks', project),
    ).rejects.toThrow('Source unavailable');
  });
});
