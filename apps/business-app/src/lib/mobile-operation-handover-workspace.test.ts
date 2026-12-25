import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationHandoverContext } from '../app/dashboard/operations/operation-handover-types';
import {
  inputFor,
  org,
  project,
  handover as request,
  user,
  member as item,
  template,
} from './mobile-operation-handover-fixtures';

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
vi.mock('../app/dashboard/operations/operation-handover-data', () => ({
  loadOperationHandoverContext: mock.source,
}));
import { loadOperationHandoverWorkspace } from '../app/dashboard/operations/mobile-operation-handover-workspace';

function account() {
  return {
    userId: user,
    organizationId: org,
    membershipId: item,
    membershipStatus: 'active',
    roles: [{ id: request, name: 'Site supervisor', branchId: null }],
    grants: ['handover.view', 'handover.create', 'handover.approve'].map(
      (permission) => ({ permission, scope: { kind: 'organization' } }),
    ),
    entitlements: ['projects', 'inventory'],
  };
}
function context(): OperationHandoverContext {
  const command = inputFor('handover_save');
  if (command.operation === 'handover_create') throw Error('fixture');
  const readiness = {
    tasks_complete: true,
    snags_resolved: true,
    final_passed: true,
    inspections_passed: true,
    critical_resolved: true,
    ready: true,
  };
  const source = {
    target: command.target,
    number: 'HO-4',
    planNumber: 'PLAN-8',
    planStatus: 'ready_for_handover' as const,
    templateId: template,
    status: 'draft' as const,
    checklist: [
      {
        key: 'finish',
        label: 'Original frozen finish check',
        required: true,
        result: 'pass' as const,
        note: '  Original checklist note\n',
      },
    ],
    values: command.values,
    readiness,
    datePolicy: {
      blankDateBehavior: 'keep_existing' as const,
      canClearDates: false as const,
    },
    actions: ['handover_save', 'handover_approve'] as (
      'handover_save' | 'handover_approve'
    )[],
    blockers: [],
  };
  return {
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    creations: [
      {
        ...source,
        target: inputFor('handover_create').target,
        number: null,
        templateId: null,
        status: 'new',
        checklist: [],
        values: {
          results: [],
          customer_notes: '',
          internal_notes: '',
          acknowledgement: '',
          commercial_review: '',
          materials_review: '',
          handover_date: '',
          warranty_start: '',
          warranty_end: '',
        },
        actions: ['handover_create'],
      },
    ],
    sources: [source],
    templates: [
      {
        id: template,
        label: 'Active template',
        version: 2,
        checklist: [
          { key: 'finish', label: 'New template finish check', required: true },
        ],
      },
    ],
    readiness,
    reason: null,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.source.mockResolvedValue(context());
});

describe('current project handover workspace', () => {
  it('retains the complete canonical source and frozen checklist values under the exact authenticated project identity', async () => {
    const expected = context();
    expect(await loadOperationHandoverWorkspace(user, org, project)).toEqual({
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
    const result = await loadOperationHandoverWorkspace(user, org, project);
    expect(result?.access).toEqual({
      schemaVersion: 1,
      complete: true,
      view: true,
      submit: false,
    });
    expect(result?.sources).toEqual(source.sources);
    expect(result?.templates).toEqual(source.templates);
  });

  it('keeps independently authorized original review possible when a complete new submission inventory is unavailable', async () => {
    const source: OperationHandoverContext = {
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creations: [],
      sources: [],
      templates: [],
      readiness: null,
      reason: 'The complete current inventory is unavailable.',
    };
    mock.source.mockResolvedValue(source);
    expect(await loadOperationHandoverWorkspace(user, org, project)).toEqual({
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
        await loadOperationHandoverWorkspace(user, org, project),
      ).toBeNull();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );

  it.each([
    'bad',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    project + ':request',
  ])('rejects malformed or noncanonical project identity %s', async (id) => {
    expect(await loadOperationHandoverWorkspace(user, org, id)).toBeNull();
    expect(mock.account).not.toHaveBeenCalled();
    expect(mock.source).not.toHaveBeenCalled();
  });

  it('does not turn revoked current read access into a fresh retained-data grant', async () => {
    mock.source.mockResolvedValue({
      ...context(),
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
    });
    expect(await loadOperationHandoverWorkspace(user, org, project)).toBeNull();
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
        await loadOperationHandoverWorkspace(user, org, project),
      ).toBeNull();
    },
  );

  it('accepts reordered equivalent grants without rewriting the request source', async () => {
    const next = account();
    next.grants.reverse();
    next.entitlements.reverse();
    mock.fresh.mockResolvedValueOnce(next);
    expect(
      (await loadOperationHandoverWorkspace(user, org, project))?.sources,
    ).toEqual(context().sources);
  });

  it('does not issue an empty fresh grant when canonical source transport fails', async () => {
    mock.source.mockRejectedValue(Error('Source unavailable'));
    await expect(
      loadOperationHandoverWorkspace(user, org, project),
    ).rejects.toThrow('Source unavailable');
  });
});
