import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationRequestContext } from '../app/dashboard/operations/operation-request-types';
import {
  inputFor,
  org,
  project,
  request,
  user,
  sourceLocation,
  destinationLocation,
  variant,
  item,
} from './mobile-operation-request-fixtures';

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
vi.mock('../app/dashboard/operations/operation-request-data', () => ({
  loadOperationRequestContext: mock.source,
}));
import { loadOperationRequestWorkspace } from '../app/dashboard/operations/mobile-operation-request-workspace';

function account() {
  return {
    userId: user,
    organizationId: org,
    membershipId: item,
    membershipStatus: 'active',
    roles: [{ id: request, name: 'Site supervisor', branchId: null }],
    grants: [
      'material_issue.view',
      'material_issue.request',
      'material_issue.approve',
    ].map((permission) => ({ permission, scope: { kind: 'organization' } })),
    entitlements: ['projects', 'inventory'],
  };
}
function context(): OperationRequestContext {
  return {
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    creation: {
      target: inputFor('request_create').target,
      requestNumber: null,
      status: 'new',
      sourceLocationId: null,
      destinationLocationId: null,
      reason: '',
      items: [],
      actions: ['request_create'],
      blockers: [],
    },
    sources: [
      {
        target: inputFor('request_approve').target,
        requestNumber: 'MIR-0004',
        status: 'submitted',
        sourceLocationId: sourceLocation,
        destinationLocationId: destinationLocation,
        reason: '  Original material request\n',
        items: [
          {
            id: item,
            variantId: variant,
            unit: 'bag',
            quantity: '2.500000',
            approvedQuantity: null,
          },
        ],
        actions: ['request_approve', 'request_reject', 'request_cancel'],
        blockers: [],
      },
    ],
    choices: {
      stores: [
        {
          id: sourceLocation,
          label: 'Central store',
          version: 1,
          kind: 'central_store',
          projectId: null,
        },
      ],
      sites: [
        {
          id: destinationLocation,
          label: 'Project site',
          version: 2,
          kind: 'project_site',
          projectId: project,
        },
      ],
      materials: [
        {
          id: variant,
          label: 'Material',
          version: 3,
          conversionId: item,
          unit: 'bag',
        },
      ],
    },
    reason: null,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockResolvedValue(context());
});

describe('current project material issue request workspace', () => {
  it('retains the complete canonical source and raw quantities under the exact authenticated project identity', async () => {
    const expected = context();
    expect(await loadOperationRequestWorkspace(user, org, project)).toEqual({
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
    source.creation!.actions = [];
    source.sources.forEach((row) => {
      row.actions = [];
    });
    mock.source.mockResolvedValue(source);
    const result = await loadOperationRequestWorkspace(user, org, project);
    expect(result?.access).toEqual({
      schemaVersion: 1,
      complete: true,
      view: true,
      submit: false,
    });
    expect(result?.sources).toEqual(source.sources);
    expect(result?.choices).toEqual(source.choices);
  });

  it('keeps independently authorized original review possible when a complete new submission inventory is unavailable', async () => {
    const source: OperationRequestContext = {
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creation: null,
      sources: [],
      choices: { stores: [], sites: [], materials: [] },
      reason: 'The complete current inventory is unavailable.',
    };
    mock.source.mockResolvedValue(source);
    expect(await loadOperationRequestWorkspace(user, org, project)).toEqual({
      organizationId: org,
      projectId: project,
      ...source,
    });
  });

  it.each(['user', 'organization', 'missing'])(
    'rejects %s scope before reading request data',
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
        await loadOperationRequestWorkspace(user, org, project),
      ).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it.each([
    'bad',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    project + ':request',
  ])('rejects malformed or noncanonical project identity %s', async (id) => {
    expect(await loadOperationRequestWorkspace(user, org, id)).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
    expect(mock.source).not.toHaveBeenCalled();
  });

  it('does not turn revoked current read access into a fresh retained-data grant', async () => {
    mock.source.mockResolvedValue({
      ...context(),
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
    });
    expect(await loadOperationRequestWorkspace(user, org, project)).toBeNull();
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
        await loadOperationRequestWorkspace(user, org, project),
      ).toBeNull();
    },
  );

  it('accepts reordered equivalent grants without rewriting the request source', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValueOnce(next);
    expect(
      (await loadOperationRequestWorkspace(user, org, project))?.sources,
    ).toEqual(context().sources);
  });

  it('does not issue an empty fresh grant when canonical source transport fails', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(
      loadOperationRequestWorkspace(user, org, project),
    ).rejects.toThrow('Source unavailable');
  });
});
