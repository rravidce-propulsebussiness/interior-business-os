import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationPlanContext } from '../app/dashboard/operations/operation-plan-types';
import { user } from './mobile-operation-plan-fixtures';
import {
  planOrg as org,
  planProject as project,
  planRecord as request,
  planManager as item,
  planWorkspace,
} from '../app/dashboard/operations/operation-plan-ui.test-fixtures';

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
vi.mock('../app/dashboard/operations/operation-plan-data', () => ({
  loadOperationPlanContext: mock.source,
}));
import { loadOperationPlanWorkspace } from '../app/dashboard/operations/mobile-operation-plan-workspace';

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
function context(): OperationPlanContext {
  const workspace = planWorkspace();
  return {
    access: workspace.access,
    creations: workspace.creations,
    sources: workspace.sources,
    managers: workspace.managers,
    readiness: workspace.readiness,
    reason: workspace.reason,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockResolvedValue(context());
});

describe('current project execution plan workspace', () => {
  it('retains the complete canonical plan, current review and frozen approved snapshot under the exact authenticated project identity', async () => {
    const expected = context();
    expect(await loadOperationPlanWorkspace(user, org, project)).toEqual({
      organizationId: org,
      projectId: project,
      ...expected,
    });
    expect(mock.source).toHaveBeenCalledExactlyOnceWith(org, project);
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
    const result = await loadOperationPlanWorkspace(user, org, project);
    expect(result?.access).toEqual({
      schemaVersion: 1,
      complete: true,
      view: true,
      submit: false,
    });
    expect(result?.sources).toEqual(source.sources);
    expect(result?.managers).toEqual(source.managers);
  });

  it('keeps independently authorized original review possible when a complete new submission inventory is unavailable', async () => {
    const source: OperationPlanContext = {
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creations: [],
      sources: [],
      managers: [],
      readiness: null,
      reason: 'The complete current inventory is unavailable.',
    };
    mock.source.mockResolvedValue(source);
    expect(await loadOperationPlanWorkspace(user, org, project)).toEqual({
      organizationId: org,
      projectId: project,
      ...source,
    });
  });

  it.each(['user', 'organization', 'missing'])(
    'rejects %s scope before reading execution plan data',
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
      expect(await loadOperationPlanWorkspace(user, org, project)).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it.each(['bad', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', project + ':plan'])(
    'rejects malformed or noncanonical project identity %s',
    async (id) => {
      expect(await loadOperationPlanWorkspace(user, org, id)).toBeNull();
      expect(mock.account).not.toHaveBeenCalled();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it('does not turn revoked current read access into a fresh retained-data grant', async () => {
    mock.source.mockResolvedValue({
      ...context(),
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
    });
    expect(await loadOperationPlanWorkspace(user, org, project)).toBeNull();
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
      expect(await loadOperationPlanWorkspace(user, org, project)).toBeNull();
    },
  );

  it('accepts reordered equivalent grants without rewriting the execution plan source', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValueOnce(next);
    expect(
      (await loadOperationPlanWorkspace(user, org, project))?.sources,
    ).toEqual(context().sources);
  });

  it('does not issue an empty fresh grant when canonical source transport fails', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(
      loadOperationPlanWorkspace(user, org, project),
    ).rejects.toThrow('Source unavailable');
  });
});
