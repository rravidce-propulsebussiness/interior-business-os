import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  snagContext,
  snagIds,
} from '../app/dashboard/operations/operation-snag.test-fixtures';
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
vi.mock('../app/dashboard/operations/operation-snag-data', () => ({
  loadOperationSnagContext: mock.source,
}));
import { loadOperationSnagWorkspace } from '../app/dashboard/operations/mobile-operation-snag-workspace';
function account() {
  return {
    userId: String(snagIds.actor),
    organizationId: String(snagIds.organization),
    membershipId: String(snagIds.area),
    membershipStatus: 'active',
    roles: [{ id: String(snagIds.record), name: 'Inspector', branchId: null }],
    grants: [
      { permission: 'snag.view', scope: { kind: 'organization' } },
      { permission: 'snag.verify', scope: { kind: 'organization' } },
    ],
    entitlements: ['projects', 'quality'],
  };
}
const load = () =>
  loadOperationSnagWorkspace(
    snagIds.actor,
    snagIds.organization,
    snagIds.project,
  );
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockImplementation(async () => snagContext());
});
describe('independent snag workspace authority', () => {
  it('retains the canonical scoped source without requiring execution navigation', async () => {
    expect(await load()).toEqual(snagContext());
    expect(mock.source).toHaveBeenCalledExactlyOnceWith(
      snagIds.organization,
      snagIds.project,
    );
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(snagIds.organization);
    expect(mock.navigation).not.toHaveBeenCalled();
  });
  it('preserves independent current read when the complete authoring inventory is unavailable', async () => {
    const context = {
      ...snagContext(),
      access: { schemaVersion: 1, view: true, complete: false, submit: false },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: {
        members: null,
        vendors: null,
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
    'rejects %s before requesting private snag data',
    async (change) => {
      const current = account();
      if (change === 'user') current.userId = snagIds.creation;
      if (change === 'organization') current.organizationId = snagIds.creation;
      mock.account.mockResolvedValue(change === 'missing' ? null : current);
      expect(await load()).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );
  it.each(['actorId', 'organizationId', 'projectId'] as const)(
    'rejects a changed canonical %s boundary',
    async (key) => {
      const context = snagContext();
      context[key] = snagIds.creation;
      mock.source.mockResolvedValue(context);
      expect(await load()).toBeNull();
    },
  );
  it.each([
    'invalid',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    snagIds.project + ':snag',
  ])('rejects noncanonical project %s before membership lookup', async (id) => {
    expect(
      await loadOperationSnagWorkspace(snagIds.actor, snagIds.organization, id),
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
    if (change === 'user') next.userId = snagIds.creation;
    if (change === 'organization') next.organizationId = snagIds.creation;
    if (change === 'membership') next.membershipId = snagIds.creation;
    if (change === 'status') next.membershipStatus = 'suspended';
    if (change === 'roles') next.roles = [];
    if (change === 'grants') next.grants = [];
    if (change === 'entitlements') next.entitlements = [];
    mock.fresh.mockResolvedValue(change === 'signed-out' ? null : next);
    expect(await load()).toBeNull();
  });
  it('accepts reordered equivalent authority without changing captured snag context', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValue(next);
    expect(await load()).toEqual(snagContext());
  });
  it('does not manufacture a new read grant after a failed source fetch', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(load()).rejects.toThrow('Source unavailable');
  });
});
