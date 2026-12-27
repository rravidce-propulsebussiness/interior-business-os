import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  inspectionContext,
  inspectionIds,
} from '../app/dashboard/operations/operation-inspection.test-fixtures';
const mock = vi.hoisted(() => ({
  account: vi.fn(),
  fresh: vi.fn(),
  source: vi.fn(),
  navigation: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: vi.fn(),
}));
vi.mock('../app/dashboard/operations/access', () => ({
  canUseOperations: mock.navigation,
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.account,
  serverServices: async () => ({
    authorization: { requireOrganizationMembership: mock.fresh },
  }),
}));
vi.mock('../app/dashboard/operations/operation-inspection-data', () => ({
  loadOperationInspectionContext: mock.source,
}));
import { loadOperationInspectionWorkspace } from '../app/dashboard/operations/mobile-operation-inspection-workspace';
function account() {
  return {
    userId: String(inspectionIds.actor),
    organizationId: String(inspectionIds.organization),
    membershipId: String(inspectionIds.template),
    membershipStatus: 'active',
    roles: [
      { id: String(inspectionIds.package), name: 'Inspector', branchId: null },
    ],
    grants: [
      { permission: 'inspection.view', scope: { kind: 'organization' } },
      { permission: 'inspection.approve', scope: { kind: 'organization' } },
    ],
    entitlements: ['projects', 'quality'],
  };
}
const load = () =>
  loadOperationInspectionWorkspace(
    inspectionIds.actor,
    inspectionIds.organization,
    inspectionIds.project,
  );
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockImplementation(async () => inspectionContext());
});
describe('independent inspection workspace authority', () => {
  it('retains the canonical scoped source without requiring execution navigation', async () => {
    expect(await load()).toEqual(inspectionContext());
    expect(mock.source).toHaveBeenCalledExactlyOnceWith(
      inspectionIds.organization,
      inspectionIds.project,
    );
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(
      inspectionIds.organization,
    );
    expect(mock.navigation).not.toHaveBeenCalled();
  });
  it('preserves independent current read when the complete authoring inventory is unavailable', async () => {
    const context = {
      ...inspectionContext(),
      access: { schemaVersion: 1, view: true, complete: false, submit: false },
      creation: null,
      records: [],
      choices: {
        templates: null,
        predecessors: null,
        areas: null,
        packages: null,
        inspectors: null,
      },
      reason: 'Complete current authoring inventory unavailable.',
    };
    mock.source.mockResolvedValue(context);
    expect(await load()).toEqual(context);
    mock.source.mockResolvedValue({
      ...context,
      access: { ...context.access, view: false },
    });
    expect(await load()).toBeNull();
  });
  it.each(['user', 'organization', 'missing'])(
    'rejects %s before requesting private inspection data',
    async (change) => {
      const current = account();
      if (change === 'user') current.userId = inspectionIds.preparation;
      if (change === 'organization')
        current.organizationId = inspectionIds.preparation;
      mock.account.mockResolvedValue(change === 'missing' ? null : current);
      expect(await load()).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );
  it.each(['actorId', 'organizationId', 'projectId'] as const)(
    'rejects a changed canonical %s boundary',
    async (key) => {
      const context = inspectionContext();
      context[key] = inspectionIds.preparation;
      mock.source.mockResolvedValue(context);
      expect(await load()).toBeNull();
    },
  );
  it.each([
    'invalid',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    inspectionIds.project + ':inspection',
  ])('rejects noncanonical project %s before membership lookup', async (id) => {
    expect(
      await loadOperationInspectionWorkspace(
        inspectionIds.actor,
        inspectionIds.organization,
        id,
      ),
    ).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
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
  ])('holds a %s change during canonical source loading', async (change) => {
    const next = account();
    if (change === 'user') next.userId = inspectionIds.preparation;
    if (change === 'organization')
      next.organizationId = inspectionIds.preparation;
    if (change === 'membership') next.membershipId = inspectionIds.preparation;
    if (change === 'status') next.membershipStatus = 'suspended';
    if (change === 'roles') next.roles = [];
    if (change === 'grants') next.grants = [];
    if (change === 'entitlements') next.entitlements = [];
    mock.fresh.mockResolvedValue(change === 'signed-out' ? null : next);
    expect(await load()).toBeNull();
  });
  it('accepts reordered equivalent authority without changing captured inspection context', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValue(next);
    expect(await load()).toEqual(inspectionContext());
  });
  it('does not manufacture a new read grant after a failed source fetch', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(load()).rejects.toThrow('Source unavailable');
  });
});
