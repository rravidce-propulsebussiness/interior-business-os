import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => {
  const ids = {
    organization: '11111111-1111-4111-8111-111111111111',
    user: '22222222-2222-4222-8222-222222222222',
    revision: '33333333-3333-4333-8333-333333333333',
    quotation: '44444444-4444-4444-8444-444444444444',
    project: '55555555-5555-4555-8555-555555555555',
    contract: '66666666-6666-4666-8666-666666666666',
    response: '77777777-7777-4777-8777-777777777777',
    other: '88888888-8888-4888-8888-888888888888',
  };
  const context = () => ({
    userId: ids.user,
    organizationId: ids.organization,
    membershipStatus: 'active',
    entitlements: ['quotation', 'billing', 'projects'],
    grants: ['quotation.view', 'contract.view', 'contract.create'].map(
      (permission) => ({ permission, scope: { kind: 'organization' } }),
    ),
  });
  return {
    ids,
    freshContext: context,
    context: context() as ReturnType<typeof context> | null,
    afterContext: undefined as ReturnType<typeof context> | null | undefined,
    contextReads: 0,
    revision: null as Record<string, unknown> | null,
    response: null as Record<string, unknown> | null,
    errors: {} as Record<string, unknown>,
    queries: [] as Array<{
      table: string;
      columns: string;
      filters: Array<[string, unknown]>;
    }>,
    financeOrganizations: [] as string[],
    services: vi.fn(),
    authenticatedUser: vi.fn(),
    freshAuthorization: vi.fn(),
    search: vi.fn(),
    mutate: vi.fn(),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => {
    fixture.contextReads++;
    return fixture.context;
  },
  serverServices: fixture.services,
}));
vi.mock('@business-os/database/finance', () => ({
  createFinanceRepository: (_client: unknown, organizationId: string) => {
    fixture.financeOrganizations.push(organizationId);
    return { search: fixture.search, command: fixture.mutate };
  },
}));

import { loadContractHandoff } from '../app/dashboard/finance/contract-handoff-data';

const { ids } = fixture;
const contract = () => ({
  id: ids.contract,
  organization_id: ids.organization,
  revision_id: ids.revision,
  project_id: ids.project,
  contract_number: 'CT-42',
  source_snapshot: { private: 'not part of the handoff' },
});
const response = (action = 'approved') => ({
  id: ids.response,
  organization_id: ids.organization,
  quotation_id: ids.quotation,
  revision_id: ids.revision,
  action,
  comment: 'not part of the handoff',
});

describe('read-only, scoped contract handoff data', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.context = fixture.freshContext();
    fixture.afterContext = undefined;
    fixture.contextReads = 0;
    fixture.revision = {
      id: ids.revision,
      organization_id: ids.organization,
      quotation_id: ids.quotation,
      project_id: ids.project,
      version: 7,
    };
    fixture.response = null;
    fixture.errors = {};
    fixture.queries = [];
    fixture.financeOrganizations = [];
    fixture.search.mockResolvedValue({ rows: [], total: 0, page: 1 });
    fixture.authenticatedUser.mockResolvedValue({ id: ids.user });
    fixture.freshAuthorization.mockImplementation(async () =>
      fixture.afterContext === undefined
        ? fixture.context
        : fixture.afterContext,
    );
    fixture.services.mockResolvedValue({
      authorization: {
        requireAuthenticatedUser: fixture.authenticatedUser,
        requirePermission: fixture.freshAuthorization,
      },
      client: {
        from(table: string) {
          if (
            table !== 'quotation_revisions' &&
            table !== 'quotation_customer_responses'
          )
            throw new Error('Unexpected data read');
          const query = {
            table,
            columns: '',
            filters: [] as Array<[string, unknown]>,
          };
          fixture.queries.push(query);
          const builder = {
            select(columns: string) {
              query.columns = columns;
              return builder;
            },
            eq(field: string, value: unknown) {
              query.filters.push([field, value]);
              return builder;
            },
            maybeSingle: async () => ({
              data:
                table === 'quotation_revisions'
                  ? fixture.revision
                  : fixture.response,
              error: fixture.errors[table] ?? null,
            }),
            insert: fixture.mutate,
            update: fixture.mutate,
            delete: fixture.mutate,
          };
          return builder;
        },
        rpc: fixture.mutate,
      },
    });
  });

  it.each([
    'missing context',
    'suspended membership',
    'quotation entitlement',
    'billing entitlement',
    'projects entitlement',
    'quotation view',
    'contract grants',
    'branch grants',
  ])('does not read data without current %s', async (denial) => {
    const context = fixture.context!;
    if (denial === 'missing context') fixture.context = null;
    else if (denial === 'suspended membership')
      context.membershipStatus = 'suspended';
    else if (denial.endsWith(' entitlement'))
      context.entitlements = context.entitlements.filter(
        (value) => value !== denial.split(' ')[0],
      );
    else if (denial === 'quotation view')
      context.grants = context.grants.filter(
        (grant) => grant.permission !== 'quotation.view',
      );
    else if (denial === 'contract grants')
      context.grants = context.grants.filter(
        (grant) => !grant.permission.startsWith('contract.'),
      );
    else context.grants.forEach((grant) => (grant.scope.kind = 'branch'));
    expect(await loadContractHandoff(ids.revision)).toBeNull();
    expect(fixture.services).not.toHaveBeenCalled();
    expect(fixture.queries).toEqual([]);
  });

  it('verifies the authenticated user before reading revision or finance data', async () => {
    fixture.authenticatedUser.mockResolvedValue({ id: ids.other });
    await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(fixture.queries).toEqual([]);
    expect(fixture.search).not.toHaveBeenCalled();
  });

  it('returns null only for a successfully read, absent revision', async () => {
    fixture.revision = null;
    expect(await loadContractHandoff(ids.revision)).toBeNull();
    expect(fixture.search).not.toHaveBeenCalled();
    expect(fixture.queries).toEqual([
      {
        table: 'quotation_revisions',
        columns: 'id,organization_id,quotation_id,project_id,version',
        filters: [
          ['organization_id', ids.organization],
          ['id', ids.revision],
        ],
      },
    ]);
  });

  it.each(['id', 'organization_id', 'version'])(
    'rejects a revision with mismatched %s before reading its related records',
    async (field) => {
      fixture.revision![field] = field === 'version' ? 0 : ids.other;
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(fixture.search).not.toHaveBeenCalled();
      expect(fixture.queries).toHaveLength(1);
    },
  );

  it('projects an existing exact contract without leaking its financial snapshot', async () => {
    fixture.context!.grants = fixture.context!.grants.filter(
      (grant) => grant.permission !== 'contract.create',
    );
    fixture.search.mockResolvedValue({
      rows: [contract()],
      total: 1,
      page: 1,
    });
    const value = await loadContractHandoff(ids.revision);
    expect(value).toEqual({
      kind: 'contract',
      contract: { id: ids.contract, number: 'CT-42' },
      scope: {
        userId: ids.user,
        organizationId: ids.organization,
        revisionId: ids.revision,
        quotationId: ids.quotation,
        projectId: ids.project,
        revisionVersion: 7,
        permissions: { view: true, create: false },
      },
    });
    expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    expect(fixture.financeOrganizations).toEqual([ids.organization]);
    expect(fixture.search).toHaveBeenCalledExactlyOnceWith('contracts', {
      revision_id: ids.revision,
    });
    expect(fixture.queries).toHaveLength(1);
    expect(fixture.freshAuthorization).toHaveBeenCalledExactlyOnceWith(
      ids.organization,
      'quotation.view',
      { moduleKey: 'quotation' },
    );
    expect(fixture.mutate).not.toHaveBeenCalled();
  });

  it.each(['organization_id', 'revision_id', 'project_id'])(
    'rejects an existing contract with a foreign %s',
    async (field) => {
      fixture.search.mockResolvedValue({
        rows: [{ ...contract(), [field]: ids.other }],
        total: 1,
        page: 1,
      });
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(fixture.queries).toHaveLength(1);
    },
  );

  it('rejects a partial or duplicated contract inventory', async () => {
    for (const value of [
      { rows: [], total: 1, page: 1 },
      { rows: [contract(), contract()], total: 2, page: 1 },
      { rows: [contract()], total: 1, page: 2 },
    ]) {
      fixture.search.mockResolvedValue(value);
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    }
  });

  it('does not expose response data to a view-only member without a contract', async () => {
    fixture.context!.grants = fixture.context!.grants.filter(
      (grant) => grant.permission !== 'contract.create',
    );
    fixture.response = response();
    expect(await loadContractHandoff(ids.revision)).toBeNull();
    expect(fixture.queries).toHaveLength(1);
  });

  it('allows the existing create-only path without searching unreadable contracts', async () => {
    fixture.context!.grants = fixture.context!.grants.filter(
      (grant) => grant.permission !== 'contract.view',
    );
    fixture.response = response();
    const value = await loadContractHandoff(ids.revision);
    expect(value).toMatchObject({
      kind: 'accepted',
      responseId: ids.response,
      scope: { permissions: { view: false, create: true } },
    });
    expect(value).not.toHaveProperty('comment');
    expect(fixture.search).not.toHaveBeenCalled();
    expect(fixture.queries[1]).toEqual({
      table: 'quotation_customer_responses',
      columns: 'id,organization_id,quotation_id,revision_id,action',
      filters: [
        ['organization_id', ids.organization],
        ['quotation_id', ids.quotation],
        ['revision_id', ids.revision],
      ],
    });
    expect(fixture.mutate).not.toHaveBeenCalled();
  });

  it.each([null, 'changes_requested', 'declined'])(
    'preserves project-agreement guidance for response %s',
    async (action) => {
      fixture.response = action === null ? null : response(action);
      expect(await loadContractHandoff(ids.revision)).toMatchObject({
        kind: 'prepare-in-project',
      });
      expect(fixture.mutate).not.toHaveBeenCalled();
    },
  );

  it.each(['organization_id', 'quotation_id', 'revision_id'])(
    'rejects a customer response with a foreign %s',
    async (field) => {
      fixture.response = { ...response(), [field]: ids.other };
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
  );

  it.each(['quotation_revisions', 'quotation_customer_responses'])(
    'throws transient %s failures rather than returning false absence',
    async (table) => {
      fixture.errors[table] = { code: '57014', message: 'read timeout' };
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'INTERNAL_ERROR',
      });
    },
  );

  it('propagates a contract read failure instead of offering duplicate creation', async () => {
    const error = new Error('finance read unavailable');
    fixture.search.mockRejectedValue(error);
    await expect(loadContractHandoff(ids.revision)).rejects.toBe(error);
    expect(fixture.queries).toHaveLength(1);
    expect(fixture.mutate).not.toHaveBeenCalled();
  });

  it.each(['user', 'organization', 'permission', 'entitlement'])(
    'rejects a changed %s before returning a saved handoff',
    async (changed) => {
      fixture.afterContext = fixture.freshContext();
      if (changed === 'user') fixture.afterContext.userId = ids.other;
      if (changed === 'organization')
        fixture.afterContext.organizationId = ids.other;
      if (changed === 'permission')
        fixture.afterContext.grants = fixture.afterContext.grants.filter(
          (grant) => grant.permission !== 'contract.create',
        );
      if (changed === 'entitlement')
        fixture.afterContext.entitlements = ['quotation', 'billing'];
      await expect(loadContractHandoff(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      // The selected organization remains cached; fresh authorization alone
      // supplies the changed membership or grants at the end of the read.
      expect(fixture.contextReads).toBe(1);
      expect(fixture.freshAuthorization).toHaveBeenCalledExactlyOnceWith(
        ids.organization,
        'quotation.view',
        { moduleKey: 'quotation' },
      );
      expect(fixture.mutate).not.toHaveBeenCalled();
    },
  );

  it('propagates fresh authorization failures without returning a saved permission snapshot', async () => {
    const error = new Error('membership read unavailable');
    fixture.freshAuthorization.mockRejectedValue(error);
    await expect(loadContractHandoff(ids.revision)).rejects.toBe(error);
    expect(fixture.contextReads).toBe(1);
    expect(fixture.mutate).not.toHaveBeenCalled();
  });
});
