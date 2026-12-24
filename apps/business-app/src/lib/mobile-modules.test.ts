vi.mock('../app/dashboard/quotations/workspace-data', () => ({
  loadQuotations: mock.quotations,
  loadQuotationDirectory: mock.quotationDirectory,
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ProjectFeed from './mobile-project-changefeed';
import { DomainError } from '@business-os/shared';
import { GET, POST } from '../app/api/mobile/modules/route';
const mock = vi.hoisted(() => ({
  nav: vi.fn(),
  bill: vi.fn(),
  requirePermission: vi.fn(),
  finance: vi.fn(),
  settingsOrg: vi.fn(),
  workflows: vi.fn(),
  settingsContext: vi.fn(),
  profile: vi.fn(),
  reference: vi.fn(),
  lead: vi.fn(),
  auth: vi.fn(),
  access: vi.fn(),
  permission: vi.fn(),
  cutlist: vi.fn(),
  project: vi.fn(),
  leadDetail: vi.fn(),
  fresh: vi.fn(),
  quotations: vi.fn(),
  quotationDirectory: vi.fn(),
  quotationDetail: vi.fn(),
  operationDetail: vi.fn(),
  operationRequestDetail: vi.fn(),
  operationRequestProjects: vi.fn(),
  operationHandoverDetail: vi.fn(),
  operationHandoverProjects: vi.fn(),
  operationPlanDetail: vi.fn(),
  operationPlanProjects: vi.fn(),
  operationStructureDetail: vi.fn(),
  operationStructureProjects: vi.fn(),
  operationInspectionDetail: vi.fn(),
  operationInspectionProjects: vi.fn(),
  operationSnagDetail: vi.fn(),
  operationSnagScopes: vi.fn(),
  operationStockDetail: vi.fn(),
  operationStockScopes: vi.fn(),
  operationStockBalances: vi.fn(),
  feedBegin: vi.fn(),
  feedFinish: vi.fn(),
  feedLease: vi.fn(),
  industryLinks: vi.fn(),
  industries: vi.fn(),
  company: vi.fn(),
  user: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('./mobile-project-changefeed', async (importOriginal) => ({
  ...(await importOriginal<typeof ProjectFeed>()),
  beginProjectWorkspaceFeed: mock.feedBegin,
  finishProjectWorkspaceFeed: mock.feedFinish,
  projectWorkspaceFeedLeaseSeconds: mock.feedLease,
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.auth,
  serverServices: async () => ({
    repository: {
      organization: mock.settingsOrg,
      propulseCompanyProfile: mock.profile,
    },
    authorization: {
      requireOrganizationMembership: mock.fresh,
      requirePermission: mock.requirePermission,
    },
    client: {
      auth: { getUser: mock.user },
      rpc: mock.workflows,
      from: (table: string) =>
        table === 'notification_preferences'
          ? {
              select: () => ({
                eq: (key: string, org: string) => ({
                  eq: (key2: string, user: string) => ({
                    maybeSingle: async () => ({
                      data:
                        key === 'organization_id' &&
                        org === 'org' &&
                        key2 === 'user_id' &&
                        user === 'user'
                          ? { configuration: { email: true }, version: 7 }
                          : null,
                      error: null,
                    }),
                  }),
                }),
              }),
            }
          : table === 'organization_industries'
            ? {
                select: () => ({ eq: mock.industryLinks }),
              }
            : table === 'industries'
              ? {
                  select: () => ({ in: () => ({ eq: mock.industries }) }),
                }
              : {
                  select: () => ({
                    eq: () => ({ single: mock.company }),
                  }),
                },
    },
  }),
}));
vi.mock('@business-os/auth', () => ({ canAccess: mock.permission }));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  validSameOrigin: (r: Request) =>
    r.headers.get('origin') === 'https://local.test',
  whatsappContext: mock.access,
}));
vi.mock('../app/dashboard/owner-workspace-navigation', () => ({
  ownerWorkspaceNavigation: mock.nav,
}));
vi.mock('../app/dashboard/workspace-data', () => ({ loadDashboard: vi.fn() }));
vi.mock('../app/dashboard/projects/workspace-data', () => ({
  loadProjects: vi.fn(),
}));
vi.mock('../app/dashboard/projects/mobile-project-workspace', () => ({
  loadProjectWorkspace: mock.project,
}));
vi.mock('../app/dashboard/crm/leads/workspace-data', () => ({
  loadLeads: mock.lead,
}));
vi.mock('../app/dashboard/crm/leads/mobile-lead-workspace', () => ({
  loadLeadWorkspace: mock.leadDetail,
}));
vi.mock('../app/dashboard/quotations/mobile-quotation-workspace', () => ({
  loadQuotationWorkspace: mock.quotationDetail,
}));
vi.mock('../app/dashboard/operations/mobile-operation-workspace', () => ({
  loadOperationWorkspace: mock.operationDetail,
}));
vi.mock(
  '../app/dashboard/operations/mobile-operation-request-workspace',
  () => ({
    loadOperationRequestWorkspace: mock.operationRequestDetail,
    loadOperationRequestProjects: mock.operationRequestProjects,
  }),
);
vi.mock(
  '../app/dashboard/operations/mobile-operation-handover-workspace',
  () => ({
    loadOperationHandoverWorkspace: mock.operationHandoverDetail,
    loadOperationHandoverProjects: mock.operationHandoverProjects,
  }),
);
vi.mock('../app/dashboard/operations/mobile-operation-plan-workspace', () => ({
  loadOperationPlanWorkspace: mock.operationPlanDetail,
  loadOperationPlanProjects: mock.operationPlanProjects,
}));
vi.mock(
  '../app/dashboard/operations/mobile-operation-structure-workspace',
  () => ({
    loadOperationStructureWorkspace: mock.operationStructureDetail,
    loadOperationStructureProjects: mock.operationStructureProjects,
  }),
);
vi.mock(
  '../app/dashboard/operations/mobile-operation-inspection-workspace',
  () => ({
    loadOperationInspectionWorkspace: mock.operationInspectionDetail,
    loadOperationInspectionProjects: mock.operationInspectionProjects,
  }),
);
vi.mock('../app/dashboard/operations/mobile-operation-snag-workspace', () => ({
  loadOperationSnagWorkspace: mock.operationSnagDetail,
  loadOperationSnagScopes: mock.operationSnagScopes,
}));
vi.mock('../app/dashboard/operations/mobile-operation-stock-workspace', () => ({
  loadOperationStockWorkspace: mock.operationStockDetail,
  loadOperationStockScopes: mock.operationStockScopes,
  loadOperationStockBalances: mock.operationStockBalances,
}));
vi.mock('../app/dashboard/execution/boq/workspace-data', () => ({
  loadBoq: vi.fn(),
}));
vi.mock('../app/dashboard/execution/cutlist/data', () => ({
  interiorWorkspaceData: mock.cutlist,
}));
vi.mock('../app/dashboard/settings/sections', () => ({
  settingsSections: vi.fn(),
}));
vi.mock('../app/dashboard/settings/company-settings-data', () => ({
  loadCompanySettingsContext: mock.settingsContext,
}));
vi.mock('../app/dashboard/finance/workspace-data', () => ({
  loadFinanceOverview: mock.finance,
}));
vi.mock('../app/dashboard/reports/workspace-data', () => ({
  loadReportOverview: vi.fn(),
}));
vi.mock('../app/dashboard/marketplace/workspace-data', () => ({
  loadMarketplace: mock.reference,
}));
vi.mock('../app/dashboard/quotations/packages/workspace-data', () => ({
  loadPackageLibrary: mock.reference,
}));
vi.mock('../app/dashboard/pricing/construction/workspace-data', () => ({
  loadRates: mock.reference,
}));
vi.mock('../app/dashboard/execution/boq/pricing/workspace-data', () => ({
  loadRateCard: mock.reference,
}));
vi.mock('@business-os/database/gst', () => ({
  createGstRepository: () => ({
    document: mock.bill,
    profile: async () => null,
  }),
}));
vi.mock('@business-os/database/gst-templates', () => ({
  createGstTemplatesRepository: () => ({ documentLayout: async () => null }),
}));
function request(
  name: string,
  owner = 'user:org',
  origin = 'https://local.test',
) {
  return GET(
    new Request('https://local.test/api/mobile/modules?module=' + name, {
      headers: { origin, 'X-Workspace-Scope': owner },
    }),
  );
}
beforeEach(() => {
  mock.settingsContext.mockReset().mockResolvedValue({
    access: {
      schemaVersion: 1,
      complete: false,
      submit: false,
      readSections: [],
    },
    sources: [],
    templates: [],
    reason: 'Current settings sources are unavailable.',
  });
  mock.fresh.mockReset().mockImplementation(async () => mock.auth());
  mock.user
    .mockReset()
    .mockResolvedValue({ data: { user: { id: 'user' } }, error: null });
  mock.workflows.mockReset().mockResolvedValue({ data: {}, error: null });
  mock.company
    .mockReset()
    .mockResolvedValue({ data: { name: 'Company' }, error: null });
  mock.industryLinks
    .mockReset()
    .mockResolvedValue({ data: [], count: 0, error: null });
  mock.industries
    .mockReset()
    .mockResolvedValue({ data: [], count: 0, error: null });
  mock.feedBegin.mockReset().mockResolvedValue({ state: 'load', reset: false });
  mock.feedFinish.mockReset().mockResolvedValue(null);
  mock.feedLease.mockReset().mockReturnValue(86400);
});
describe('APK module data', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.permission.mockReset().mockReturnValue(false);
    mock.auth.mockResolvedValue({ userId: 'user', organizationId: 'org' });
    mock.nav.mockReturnValue([
      { href: '/dashboard/crm/leads' },
      { href: '/dashboard/whatsapp' },
    ]);
    mock.lead.mockResolvedValue({
      shell: {},
      props: { rows: [], asOf: 'today' },
      s: { secret: 'internal' },
    });
  });
  it('limits saved preferences to the active company defaults and a connection flag', async () => {
    mock.nav.mockReturnValue([{ href: '/dashboard/settings' }]);
    const load = () =>
      GET(
        new Request('https://local.test/api/mobile/modules?module=settings', {
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'X-Device-Directory': '1',
          },
        }),
      );
    expect((await load()).status).toBe(403);
    expect(mock.settingsOrg).not.toHaveBeenCalled();
    mock.permission.mockReturnValue(true);
    mock.settingsOrg.mockResolvedValue({
      id: 'org',
      default_currency: 'INR',
      default_timezone: 'Asia/Kolkata',
      status: 'active',
      privateNote: 'private',
    });
    mock.profile.mockResolvedValue({ syncedAt: 'today', phone: 'private' });
    const result = await load();
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.options.props.notificationSettings).toMatchObject({
      owner: 'user:org',
      version: 7,
      configuration: { email: true },
    });
    expect(body.options.props.preferences).toEqual({
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      status: 'active',
      connected: true,
    });
    expect(JSON.stringify(body)).not.toContain('private');
    expect(mock.profile).toHaveBeenCalledWith('org');
    expect(mock.workflows).toHaveBeenCalledWith(
      'organization_industry_workflows_read',
      { p_org: 'org' },
    );
    expect(body.options.props.workflowSettings).toMatchObject({
      canEdit: true,
      initial: {},
      sourceVersions: {},
      industries: [
        { key: 'construction', name: 'Construction' },
        { key: 'interior', name: 'Interior' },
      ],
    });
    mock.permission.mockImplementation(
      (_context, request) => request.permission === 'organization.view',
    );
    const viewer = await (await load()).json();
    expect(viewer.options.props.workflowSettings.canEdit).toBe(false);
    mock.workflows.mockResolvedValueOnce({
      data: { construction: 'invalid template' },
      error: null,
    });
    const invalid = await (await load()).json();
    expect(invalid.options.props.workflowSettings).toBeUndefined();
    mock.settingsOrg.mockResolvedValueOnce({ id: 'other' });
    expect((await load()).status).toBe(403);
  });
  it('checks billing role, exact document, organization and active membership', async () => {
    const id = '11111111-1111-4111-8111-111111111111',
      name = 'billing-workspaces:' + id;
    const doc = {
      id,
      kind: 'sales_invoice',
      version: 3,
      status: 'issued',
      isOwner: true,
      lines: [{ description: 'Test', private: 'secret' }],
      snapshot: {
        issuer: { name: 'Business', private: 'secret' },
        private: 'secret',
      },
    };
    mock.nav.mockReturnValue([{ href: '/dashboard/finance' }]);
    expect((await request(name + '&module=finance')).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    mock.requirePermission.mockRejectedValueOnce(new DomainError('FORBIDDEN'));
    expect((await request(name)).status).toBe(403);
    expect(mock.bill).not.toHaveBeenCalled();
    mock.bill.mockResolvedValue(doc);
    const body = await (await request(name)).json();
    expect(mock.requirePermission).toHaveBeenCalledWith('org', 'invoice.view');
    expect(mock.bill).toHaveBeenCalledWith('org', id);
    expect(body.options.props.doc).toMatchObject({
      id,
      status: 'issued',
      lines: [{ description: 'Test' }],
    });
    expect(JSON.stringify(body)).not.toContain('secret');
    for (const change of [
      { isOwner: false },
      { id: 'different' },
      { status: 'recorded' },
      { version: -1 },
    ]) {
      mock.bill.mockResolvedValueOnce({ ...doc, ...change });
      expect((await request(name)).status).toBe(403);
    }
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'removed' }],
    });
    expect((await request(name)).status).toBe(403);
  });
  it('indexes only company GST rows and keeps legacy finance payloads unchanged', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mock.nav.mockReturnValue([{ href: '/dashboard/finance' }]);
    const row = {
      id,
      organizationId: 'org',
      kind: 'purchase_bill',
      version: 2,
      status: 'recorded',
    };
    mock.finance.mockResolvedValue({
      orgId: 'org',
      userId: 'user',
      props: { tab: 'invoices' },
      billingRows: [
        row,
        {
          ...row,
          id: '22222222-2222-4222-8222-222222222222',
          organizationId: 'other',
        },
      ],
    });
    const body = JSON.stringify({ versions: [] });
    const res = await POST(
      new Request('https://local.test/api/mobile/modules?module=finance', {
        method: 'POST',
        body,
        headers: {
          origin: 'https://local.test',
          'X-Workspace-Scope': 'user:org',
          'Content-Length': String(body.length),
        },
      }),
    );
    const result = await res.json();
    expect(result.options.props.billingIndex).toEqual({
      [id]: 'purchase_bill:recorded:2',
    });
    expect(result.offlineSeconds).toBe(86400);
    expect((await (await request('finance')).json()).options.props).toEqual({
      tab: 'invoices',
    });
  });
  it('requires both CRM and project grants and an exact cutlist owner', async () => {
    mock.nav.mockReturnValue([{ href: '/dashboard/execution/interior' }]);
    mock.permission.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect((await request('cutlist')).status).toBe(403);
    expect(mock.cutlist).not.toHaveBeenCalled();
    mock.permission.mockReturnValue(true);
    for (const [org, userId] of [
      ['org', 'another'],
      ['another', 'user'],
    ]) {
      mock.cutlist.mockResolvedValueOnce({ org, userId, projects: [] });
      expect((await request('cutlist')).status).toBe(403);
    }
    mock.cutlist.mockResolvedValueOnce({
      org: 'org',
      userId: 'user',
      projects: [],
    });
    expect((await request('cutlist')).status).toBe(200);
  });
  it.each([
    ['rates', '/dashboard/pricing/construction', 'canManagePrice'],
    ['ratecard', '/dashboard/execution/boq/pricing', 'canEdit'],
    ['marketplace', '/dashboard/marketplace', 'canOrder'],
    ['packages', '/dashboard/quotations/packages', 'canManage'],
  ] as const)(
    'bounds read-only offline access to %s',
    async (name, href, action) => {
      mock.nav.mockReturnValue([{ href }]);
      const row = {
        userId: 'user',
        org: 'org',
        organizationId: 'org',
        rates: [],
        [action]: true,
        props: { [action]: true },
      };
      mock.reference.mockResolvedValue(row);
      const post = (version = '') => {
        const body = JSON.stringify(
          version ? { probe: true } : { versions: [] },
        );
        return POST(
          new Request(
            'https://local.test/api/mobile/modules?module=' +
              name +
              '&version=' +
              version,
            {
              method: 'POST',
              body,
              headers: {
                origin: 'https://local.test',
                'X-Workspace-Scope': 'user:org',
                'Content-Length': String(body.length),
              },
            },
          ),
        );
      };
      const initial = await (await post()).json();
      expect(initial.offlineSeconds).toBe(604800);
      expect(initial.options.props[action]).toBe(false);
      const renewal = await (await post(initial.version)).json();
      expect(renewal).toMatchObject({
        version: initial.version,
        offlineSeconds: 604800,
      });
      expect(renewal.options).toBeUndefined();
      expect(
        (await (await request(name)).json()).offlineSeconds,
      ).toBeUndefined();
      mock.reference.mockResolvedValue({ ...row, userId: 'other' });
      expect((await post(initial.version)).status).toBe(403);
      mock.reference.mockResolvedValue({
        ...row,
        org: 'other',
        organizationId: 'other',
      });
      expect((await post(initial.version)).status).toBe(403);
      mock.reference.mockResolvedValue(row);
      mock.fresh.mockResolvedValueOnce({
        userId: 'user',
        organizationId: 'org',
        roles: [{ id: 'changed' }],
      });
      expect((await post(initial.version)).status).toBe(403);
    },
  );
  it('does not run loaders for a foreign company, foreign origin or revoked route', async () => {
    expect((await request('leads', 'user:other')).status).toBe(403);
    expect(
      (await request('leads', 'user:org', 'https://other.test')).status,
    ).toBe(403);
    mock.nav.mockReturnValue([]);
    expect((await request('leads')).status).toBe(403);
    expect(mock.lead).not.toHaveBeenCalled();
  });
  it('loads the exact project request inventory through its independently scoped module', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-request-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/material_issue_requests' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: false },
      creation: null,
      sources: [
        {
          target: { requestId: id, version: 4 },
          actions: [],
          reason: '  Original reason\n',
        },
      ],
      choices: { stores: [], sites: [], materials: [] },
      reason: null,
    };
    mock.operationRequestDetail.mockResolvedValue(props);
    const response = await request(name);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect((await response.json()).options).toMatchObject({
      module: name,
      props,
      shell: { currentHref: '/dashboard/operations/material_issue_requests' },
    });
    expect(mock.operationRequestDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect(mock.operationDetail).not.toHaveBeenCalled();
    mock.operationRequestDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it.each([
    '/dashboard/operations/material_issue_requests',
    '/dashboard/operations',
  ])(
    'exposes only the independently checked request project chooser under %s navigation',
    async (href) => {
      mock.nav.mockReturnValue([{ href }]);
      const props = {
        organizationId: 'org',
        access: { schemaVersion: 1, complete: true, view: true },
        projects: [
          { id: '11111111-1111-4111-8111-111111111111', label: 'Site' },
        ],
      };
      mock.operationRequestProjects.mockResolvedValue(props);
      const result = await request('operation-request-projects');
      expect(result.status).toBe(200);
      expect((await result.json()).options.props).toEqual(props);
      expect(mock.operationRequestProjects).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
      );
      expect((await request('projects')).status).toBe(403);
      expect(mock.operationRequestDetail).not.toHaveBeenCalled();
      mock.operationRequestProjects.mockResolvedValue(null);
      expect((await request('operation-request-projects')).status).toBe(403);
    },
  );
  it('rejects ambiguous directory queries and revoked chooser navigation before listing projects', async () => {
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/material_issue_requests' },
    ]);
    for (const suffix of [
      '&module=operation-request-projects',
      '&version=bad',
      '&version=&version=',
      '&project=anything',
      '&format=quotation-directory-v1',
    ])
      expect(
        (await request('operation-request-projects' + suffix)).status,
      ).toBe(400);
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request('operation-request-projects')).status).toBe(403);
    expect(mock.operationRequestProjects).not.toHaveBeenCalled();
  });
  it('rejects ambiguous request-module aliases and foreign scope before loading a source', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-request-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/material_issue_requests' },
    ]);
    for (const invalid of [
      'operation-request-workspaces',
      'operation-request-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':request_approve',
      name + '&module=' + name,
      name + '&project=' + id,
      name + '&version=one',
      name + '&version=&version=',
      name + '&action=request_create',
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request(name)).status).toBe(403);
    expect(mock.operationRequestDetail).not.toHaveBeenCalled();
  });
  it('allows an Operations parent to reach only its independently authorized request source without exposing Projects', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-request-workspaces:' + id;
    mock.nav.mockReturnValue([{ href: '/dashboard/operations' }]);
    mock.operationRequestDetail.mockResolvedValue({
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: false },
      creation: null,
      sources: [],
      choices: { stores: [], sites: [], materials: [] },
      reason: null,
    });
    expect((await request(name)).status).toBe(200);
    expect(mock.operationRequestDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect((await request('projects')).status).toBe(403);
    mock.operationRequestDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it('renews request read access only after a fresh membership check and changes the version with action authority', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-request-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/material_issue_requests' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      sources: [],
    };
    mock.operationRequestDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    const readOnly = { ...props, access: { ...props.access, submit: false } };
    mock.operationRequestDetail.mockResolvedValue(readOnly);
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it('loads the exact project handover inventory through its independently scoped module', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-handover-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/handover_records' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: false },
      creation: null,
      sources: [
        {
          target: { requestId: id, version: 4 },
          actions: [],
          reason: '  Original reason\n',
        },
      ],
      choices: { stores: [], sites: [], materials: [] },
      reason: null,
    };
    mock.operationHandoverDetail.mockResolvedValue(props);
    const response = await request(name);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect((await response.json()).options).toMatchObject({
      module: name,
      props,
      shell: { currentHref: '/dashboard/operations/handover_records' },
    });
    expect(mock.operationHandoverDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect(mock.operationDetail).not.toHaveBeenCalled();
    mock.operationHandoverDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it.each(['/dashboard/operations/handover_records', '/dashboard/operations'])(
    'exposes only the independently checked handover project chooser under %s navigation',
    async (href) => {
      mock.nav.mockReturnValue([{ href }]);
      const props = {
        organizationId: 'org',
        access: { schemaVersion: 1, complete: true, view: true },
        projects: [
          { id: '11111111-1111-4111-8111-111111111111', label: 'Site' },
        ],
      };
      mock.operationHandoverProjects.mockResolvedValue(props);
      const result = await request('operation-handover-projects');
      expect(result.status).toBe(200);
      expect((await result.json()).options.props).toEqual(props);
      expect(mock.operationHandoverProjects).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
      );
      expect((await request('projects')).status).toBe(403);
      expect(mock.operationHandoverDetail).not.toHaveBeenCalled();
      mock.operationHandoverProjects.mockResolvedValue(null);
      expect((await request('operation-handover-projects')).status).toBe(403);
    },
  );
  it('rejects ambiguous directory queries and revoked chooser navigation before listing projects', async () => {
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/handover_records' },
    ]);
    for (const suffix of [
      '&module=operation-handover-projects',
      '&version=bad',
      '&version=&version=',
      '&project=anything',
      '&format=quotation-directory-v1',
    ])
      expect(
        (await request('operation-handover-projects' + suffix)).status,
      ).toBe(400);
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request('operation-handover-projects')).status).toBe(403);
    expect(mock.operationHandoverProjects).not.toHaveBeenCalled();
  });
  it('rejects ambiguous handover-module aliases and foreign scope before loading a source', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-handover-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/handover_records' },
    ]);
    for (const invalid of [
      'operation-handover-workspaces',
      'operation-handover-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':request_approve',
      name + '&module=' + name,
      name + '&project=' + id,
      name + '&version=one',
      name + '&version=&version=',
      name + '&action=handover_create',
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request(name)).status).toBe(403);
    expect(mock.operationHandoverDetail).not.toHaveBeenCalled();
  });
  it('allows an Operations parent to reach only its independently authorized handover source without exposing Projects', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-handover-workspaces:' + id;
    mock.nav.mockReturnValue([{ href: '/dashboard/operations' }]);
    mock.operationHandoverDetail.mockResolvedValue({
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: false },
      creation: null,
      sources: [],
      choices: { stores: [], sites: [], materials: [] },
      reason: null,
    });
    expect((await request(name)).status).toBe(200);
    expect(mock.operationHandoverDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect((await request('projects')).status).toBe(403);
    mock.operationHandoverDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it('renews handover read access only after a fresh membership check and changes the version with action authority', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-handover-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/handover_records' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      sources: [],
    };
    mock.operationHandoverDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    const readOnly = { ...props, access: { ...props.access, submit: false } };
    mock.operationHandoverDetail.mockResolvedValue(readOnly);
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it.each(['11111111-1111-4111-8111-111111111111', 'company'])(
    'reads scoped stock %s with independent source permission',
    async (scope) => {
      mock.nav.mockReturnValue([]);
      const name = 'operation-stock-workspaces:' + scope,
        projectId = scope === 'company' ? null : scope;
      const props = {
        organizationId: 'org',
        actorId: 'user',
        projectId,
        scope: { kind: projectId ? 'project' : 'company', projectId },
        access: {
          schemaVersion: 1,
          complete: false,
          view: true,
          submit: false,
        },
        bases: [],
        choices: {},
        reason: 'Current authoring sources unavailable.',
      };
      mock.operationStockDetail.mockResolvedValue(props);
      const response = await request(name);
      expect(response.status).toBe(200);
      expect((await response.json()).options).toMatchObject({
        module: name,
        props,
        shell: { currentHref: '/dashboard/operations/inventory_transactions' },
      });
      expect(mock.operationStockDetail).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        projectId,
      );
      expect((await request('projects')).status).toBe(403);
      expect(mock.operationDetail).not.toHaveBeenCalled();
      mock.operationStockDetail.mockResolvedValue(null);
      expect((await request(name)).status).toBe(403);
    },
  );
  it('keeps explicit stock scope navigation behind its own current loader', async () => {
    mock.nav.mockReturnValue([]);
    const props = {
      organizationId: 'org',
      actorId: 'user',
      access: { schemaVersion: 1, complete: true, view: true },
      scopes: [
        { scope: { kind: 'company', projectId: null }, label: 'Company stock' },
      ],
    };
    mock.operationStockScopes.mockResolvedValue(props);
    const response = await request('operation-stock-scopes');
    expect(response.status).toBe(200);
    expect((await response.json()).options.props).toEqual(props);
    expect(mock.operationStockScopes).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
    );
    expect(mock.operationStockDetail).not.toHaveBeenCalled();
    mock.operationStockScopes.mockResolvedValue(null);
    expect((await request('operation-stock-scopes')).status).toBe(403);
  });
  it.each([
    ['all', 1],
    ['11111111-1111-4111-8111-111111111111', 10000],
  ] as const)(
    'reads canonical stock balances %s page %s without converting the page to a source grant',
    async (scope, page) => {
      mock.nav.mockReturnValue([]);
      const name = 'operation-stock-balances:' + scope + ':' + page,
        projectId = scope === 'all' ? null : scope;
      const props = {
        organizationId: 'org',
        actorId: 'user',
        projectId,
        access: { schemaVersion: 1, complete: true, view: true },
        result: { rows: [], total: 0, page },
        canConsume: false,
      };
      mock.operationStockBalances.mockResolvedValue(props);
      const response = await request(name);
      expect(response.status).toBe(200);
      expect((await response.json()).options).toMatchObject({
        module: name,
        props,
        shell: { currentHref: '/dashboard/operations/stock' },
      });
      expect(mock.operationStockBalances).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        projectId,
        page,
      );
      expect(mock.operationStockDetail).not.toHaveBeenCalled();
      mock.operationStockBalances.mockResolvedValue(null);
      expect((await request(name)).status).toBe(403);
    },
  );
  it('rejects ambiguous stock module selectors, malformed pagination and foreign owners before any loader', async () => {
    const name =
      'operation-stock-workspaces:11111111-1111-4111-8111-111111111111';
    for (const invalid of [
      'operation-stock-workspaces',
      'operation-stock-workspaces:all',
      'operation-stock-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':stock_transfer',
      name + '&scope=company',
      name + '&project=anything',
      name + '&module=' + name,
      name + '&version=bad',
      name + '&version=&version=',
      'operation-stock-scopes&project=anything',
      'operation-stock-scopes&module=operation-stock-scopes',
      'operation-stock-balances',
      'operation-stock-balances:company:1',
      'operation-stock-balances:all:0',
      'operation-stock-balances:all:01',
      'operation-stock-balances:all:10001',
      'operation-stock-balances:all:1&page=2',
      'operation-stock-balances:all:1&module=' + name,
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    expect(mock.operationStockDetail).not.toHaveBeenCalled();
    expect(mock.operationStockScopes).not.toHaveBeenCalled();
    expect(mock.operationStockBalances).not.toHaveBeenCalled();
  });
  it('fingerprints independent stock source authority and closes after membership changes', async () => {
    mock.nav.mockReturnValue([]);
    const name = 'operation-stock-workspaces:company',
      props = {
        organizationId: 'org',
        actorId: 'user',
        projectId: null,
        access: { schemaVersion: 1, complete: true, view: true, submit: true },
        bases: [],
      };
    mock.operationStockDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    mock.operationStockDetail.mockResolvedValue({
      ...props,
      access: { ...props.access, submit: false },
    });
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it('uses independent inspection read authority without granting broader project or execution navigation', async () => {
    mock.nav.mockReturnValue([]);
    const id = '11111111-1111-4111-8111-111111111111',
      name = 'operation-inspection-workspaces:' + id;
    const props = {
      organizationId: 'org',
      projectId: id,
      actorId: 'user',
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creation: null,
      records: [],
      choices: {
        templates: null,
        predecessors: null,
        areas: null,
        packages: null,
        inspectors: null,
      },
      reason: 'Current authoring inventory unavailable.',
    };
    mock.operationInspectionDetail.mockResolvedValue(props);
    const response = await request(name);
    expect(response.status).toBe(200);
    expect((await response.json()).options).toMatchObject({
      module: name,
      props,
      shell: { currentHref: '/dashboard/operations/project_inspections' },
    });
    expect(mock.operationInspectionDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect((await request('projects')).status).toBe(403);
    expect(mock.operationDetail).not.toHaveBeenCalled();
    mock.operationInspectionDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it('keeps the inspection project directory behind its own current loader without inheriting a broad navigation grant', async () => {
    mock.nav.mockReturnValue([]);
    const props = {
      organizationId: 'org',
      access: { schemaVersion: 1, complete: true, view: true },
      projects: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          label: 'Current project',
        },
      ],
    };
    mock.operationInspectionProjects.mockResolvedValue(props);
    expect(
      (await (await request('operation-inspection-projects')).json()).options
        .props,
    ).toEqual(props);
    expect(mock.operationInspectionProjects).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
    );
    mock.operationInspectionProjects.mockResolvedValue(null);
    expect((await request('operation-inspection-projects')).status).toBe(403);
  });
  it('rejects ambiguous inspection modules and foreign owners before either independent loader', async () => {
    const name =
      'operation-inspection-workspaces:11111111-1111-4111-8111-111111111111';
    for (const invalid of [
      'operation-inspection-workspaces',
      'operation-inspection-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':inspection_save',
      name + '&project=anything',
      name + '&module=' + name,
      name + '&version=bad',
      name + '&version=&version=',
      'operation-inspection-projects&project=anything',
      'operation-inspection-projects&module=operation-inspection-projects',
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    expect(mock.operationInspectionDetail).not.toHaveBeenCalled();
    expect(mock.operationInspectionProjects).not.toHaveBeenCalled();
  });
  it('does not renew inspection read after membership changes and fingerprints current action authority', async () => {
    mock.nav.mockReturnValue([]);
    const name =
      'operation-inspection-workspaces:11111111-1111-4111-8111-111111111111';
    const props = {
      organizationId: 'org',
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      records: [],
    };
    mock.operationInspectionDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    mock.operationInspectionDetail.mockResolvedValue({
      ...props,
      access: { ...props.access, submit: false },
    });
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it('uses independent snag read authority without granting broader project or execution navigation', async () => {
    mock.nav.mockReturnValue([]);
    const id = '11111111-1111-4111-8111-111111111111',
      name = 'operation-snag-workspaces:' + id;
    const props = {
      organizationId: 'org',
      projectId: id,
      actorId: 'user',
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: {
        members: null,
        vendors: null,
      },
      reason: 'Current authoring inventory unavailable.',
    };
    mock.operationSnagDetail.mockResolvedValue(props);
    const response = await request(name);
    expect(response.status).toBe(200);
    expect((await response.json()).options).toMatchObject({
      module: name,
      props,
      shell: { currentHref: '/dashboard/operations/project_snags' },
    });
    expect(mock.operationSnagDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect((await request('projects')).status).toBe(403);
    expect(mock.operationDetail).not.toHaveBeenCalled();
    mock.operationSnagDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it('keeps the snag project directory behind its own current loader without inheriting a broad navigation grant', async () => {
    mock.nav.mockReturnValue([]);
    const props = {
      organizationId: 'org',
      access: { schemaVersion: 1, complete: true, view: true },
      projects: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          label: 'Current project',
        },
      ],
    };
    mock.operationSnagScopes.mockResolvedValue(props);
    expect(
      (await (await request('operation-snag-scopes')).json()).options.props,
    ).toEqual(props);
    expect(mock.operationSnagScopes).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
    );
    mock.operationSnagScopes.mockResolvedValue(null);
    expect((await request('operation-snag-scopes')).status).toBe(403);
  });
  it('rejects ambiguous snag modules and foreign owners before either independent loader', async () => {
    const name =
      'operation-snag-workspaces:11111111-1111-4111-8111-111111111111';
    for (const invalid of [
      'operation-snag-workspaces',
      'operation-snag-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':snag_assign',
      name + '&project=anything',
      name + '&module=' + name,
      name + '&version=bad',
      name + '&version=&version=',
      'operation-snag-scopes&project=anything',
      'operation-snag-scopes&module=operation-snag-scopes',
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    expect(mock.operationSnagDetail).not.toHaveBeenCalled();
    expect(mock.operationSnagScopes).not.toHaveBeenCalled();
  });
  it('does not renew snag read after membership changes and fingerprints current action authority', async () => {
    mock.nav.mockReturnValue([]);
    const name =
      'operation-snag-workspaces:11111111-1111-4111-8111-111111111111';
    const props = {
      organizationId: 'org',
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      records: [],
    };
    mock.operationSnagDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    mock.operationSnagDetail.mockResolvedValue({
      ...props,
      access: { ...props.access, submit: false },
    });
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it.each(['work_packages', 'project_milestones', 'project_tasks'])(
    'loads only independent %s structure authority without a broader navigation grant',
    async (entity) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const name = 'operation-structure-workspaces:' + entity + ':' + id;
      mock.nav.mockReturnValue([]);
      const props = {
        organizationId: 'org',
        projectId: id,
        entity,
        access: {
          schemaVersion: 1,
          complete: true,
          view: true,
          executionView: entity === 'work_packages',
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
        reason: null,
      };
      mock.operationStructureDetail.mockResolvedValue(props);
      const response = await request(name);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect((await response.json()).options).toMatchObject({
        module: name,
        props,
        shell: { currentHref: '/dashboard/operations/' + entity },
      });
      expect(mock.operationStructureDetail).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        entity,
        id,
      );
      expect(mock.operationPlanDetail).not.toHaveBeenCalled();
      expect(mock.operationStructureProjects).not.toHaveBeenCalled();
      expect((await request('projects')).status).toBe(403);
      mock.operationStructureDetail.mockResolvedValue(null);
      expect((await request(name)).status).toBe(403);
    },
  );
  it.each(['work_packages', 'project_milestones', 'project_tasks'])(
    'keeps the %s creation directory separate from the scoped structure grant',
    async (entity) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const name = 'operation-structure-projects:' + entity;
      mock.nav.mockReturnValue([]);
      const props = {
        organizationId: 'org',
        entity,
        access: { schemaVersion: 1, complete: true, view: true },
        projects: [{ id, label: 'Site' }],
      };
      mock.operationStructureProjects.mockResolvedValue(props);
      const response = await request(name);
      expect(response.status).toBe(200);
      expect((await response.json()).options.props).toEqual(props);
      expect(mock.operationStructureProjects).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        entity,
      );
      expect(mock.operationStructureDetail).not.toHaveBeenCalled();
      mock.operationStructureProjects.mockResolvedValue(null);
      expect((await request(name)).status).toBe(403);
    },
  );
  it('refuses ambiguous structure entity/project queries and foreign owner/origin before loading any source', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-structure-workspaces:project_tasks:' + id;
    const directory = 'operation-structure-projects:project_tasks';
    mock.nav.mockReturnValue([]);
    for (const invalid of [
      'operation-structure-workspaces',
      'operation-structure-projects',
      'operation-structure-workspaces:execution_plans:' + id,
      'operation-structure-workspaces:project_tasks:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':dependency_add',
      name + '&module=' + name,
      name + '&project=' + id,
      name + '&version=bad',
      name + '&version=&version=',
      name + '&entity=work_packages',
      directory + '&module=' + directory,
      directory + '&project=' + id,
      'operation-structure-projects:execution_plans',
      directory + ':' + id,
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    expect(mock.operationStructureDetail).not.toHaveBeenCalled();
    expect(mock.operationStructureProjects).not.toHaveBeenCalled();
  });
  it('does not renew an unchanged independent structure read after membership is revoked', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-structure-workspaces:project_tasks:' + id;
    mock.nav.mockReturnValue([]);
    mock.operationStructureDetail.mockResolvedValue({
      organizationId: 'org',
      projectId: id,
      entity: 'project_tasks',
      access: {
        schemaVersion: 1,
        complete: true,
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
      reason: null,
    });
    const first = await (await request(name)).json();
    mock.fresh.mockRejectedValueOnce(new DomainError('FORBIDDEN'));
    expect((await request(name + '&version=' + first.version)).status).toBe(
      403,
    );
  });
  it('loads the exact project plan inventory through its independently scoped module', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-plan-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/execution_plans' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: false },
      creations: [],
      sources: [
        {
          target: {
            contractId: id,
            planId: id,
            revisionId: null,
            planVersion: 4,
            revisionVersion: 0,
            context: 'opaque-source-stamp',
          },
          actions: [],
          reason: '  Original reason\n',
        },
      ],
      managers: [],
      readiness: null,
      reason: null,
    };
    mock.operationPlanDetail.mockResolvedValue(props);
    const response = await request(name);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect((await response.json()).options).toMatchObject({
      module: name,
      props,
      shell: { currentHref: '/dashboard/operations/execution_plans' },
    });
    expect(mock.operationPlanDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect(mock.operationDetail).not.toHaveBeenCalled();
    mock.operationPlanDetail.mockResolvedValue(null);
    expect((await request(name)).status).toBe(403);
  });
  it.each([
    '/dashboard/operations/execution_plans',
    '/dashboard/operations/execution_plan_revisions',
    '/dashboard/operations',
  ])(
    'exposes only the independently checked plan project chooser under %s navigation',
    async (href) => {
      mock.nav.mockReturnValue([{ href }]);
      const props = {
        organizationId: 'org',
        access: { schemaVersion: 1, complete: true, view: true },
        projects: [
          { id: '11111111-1111-4111-8111-111111111111', label: 'Site' },
        ],
      };
      mock.operationPlanProjects.mockResolvedValue(props);
      const result = await request('operation-plan-projects');
      expect(result.status).toBe(200);
      expect((await result.json()).options.props).toEqual(props);
      expect(mock.operationPlanProjects).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
      );
      expect((await request('projects')).status).toBe(403);
      expect(mock.operationPlanDetail).not.toHaveBeenCalled();
      mock.operationPlanProjects.mockResolvedValue(null);
      expect((await request('operation-plan-projects')).status).toBe(403);
    },
  );
  it('rejects ambiguous directory queries and revoked chooser navigation before listing projects', async () => {
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/execution_plans' },
    ]);
    for (const suffix of [
      '&module=operation-plan-projects',
      '&version=bad',
      '&version=&version=',
      '&project=anything',
      '&format=quotation-directory-v1',
    ])
      expect((await request('operation-plan-projects' + suffix)).status).toBe(
        400,
      );
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request('operation-plan-projects')).status).toBe(403);
    expect(mock.operationPlanProjects).not.toHaveBeenCalled();
  });
  it('rejects ambiguous plan-module aliases and foreign scope before loading a source', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-plan-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/execution_plans' },
    ]);
    for (const invalid of [
      'operation-plan-workspaces',
      'operation-plan-workspaces:AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name + ':plan_approve',
      name + '&module=' + name,
      name + '&project=' + id,
      name + '&version=one',
      name + '&version=&version=',
      name + '&action=plan_create',
    ])
      expect((await request(invalid)).status).toBe(400);
    expect((await request(name, 'user:other')).status).toBe(403);
    expect(
      (await request(name, 'user:org', 'https://foreign.test')).status,
    ).toBe(403);
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    expect((await request(name)).status).toBe(403);
    expect(mock.operationPlanDetail).not.toHaveBeenCalled();
  });
  it.each([
    '/dashboard/operations',
    '/dashboard/operations/execution_plan_revisions',
  ])(
    'allows %s navigation to reach only its independently authorized plan source without exposing Projects',
    async (href) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const name = 'operation-plan-workspaces:' + id;
      mock.nav.mockReturnValue([{ href }]);
      mock.operationPlanDetail.mockResolvedValue({
        organizationId: 'org',
        projectId: id,
        access: { schemaVersion: 1, complete: true, view: true, submit: false },
        creations: [],
        sources: [],
        managers: [],
        readiness: null,
        reason: null,
      });
      expect((await request(name)).status).toBe(200);
      expect(mock.operationPlanDetail).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        id,
      );
      expect((await request('projects')).status).toBe(403);
      mock.operationPlanDetail.mockResolvedValue(null);
      expect((await request(name)).status).toBe(403);
    },
  );
  it('renews plan read access only after a fresh membership check and changes the version with action authority', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const name = 'operation-plan-workspaces:' + id;
    mock.nav.mockReturnValue([
      { href: '/dashboard/operations/execution_plans' },
    ]);
    const props = {
      organizationId: 'org',
      projectId: id,
      access: { schemaVersion: 1, complete: true, view: true, submit: true },
      sources: [],
    };
    mock.operationPlanDetail.mockResolvedValue(props);
    const first = await (await request(name)).json();
    const readOnly = { ...props, access: { ...props.access, submit: false } };
    mock.operationPlanDetail.mockResolvedValue(readOnly);
    const second = await (
      await request(name + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access.submit).toBe(false);
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role' }],
    });
    expect((await request(name + '&version=' + second.version)).status).toBe(
      403,
    );
  });
  it.each(['milestone_progress', 'site_note', 'task_progress'])(
    'authorizes the exact %s form module independently of the register',
    async (action) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const moduleName = 'operation-workspaces:' + action + ':' + id;
      mock.nav.mockReturnValue([{ href: '/dashboard/projects' }]);
      const props = {
        access: { action, sourceId: id },
        details: [],
      };
      mock.operationDetail.mockResolvedValue(props);
      const response = await request(moduleName);
      expect(response.status).toBe(200);
      expect((await response.json()).options).toMatchObject({
        module: moduleName,
        props,
        shell: { currentHref: '/dashboard/operations/command/' + action },
      });
      expect(mock.operationDetail).toHaveBeenCalledExactlyOnceWith(
        'user',
        'org',
        action,
        id,
      );
      mock.operationDetail.mockResolvedValue(null);
      expect((await request(moduleName)).status).toBe(403);
      mock.operationDetail.mockClear();
      for (const invalid of [
        'operation-workspaces',
        'operation-workspaces:plan_status:' + id,
        moduleName + '&module=' + moduleName,
        moduleName + '&project=' + id,
        moduleName + '&version=one&version=two',
      ])
        expect((await request(invalid)).status).toBe(400);
      expect(mock.operationDetail).not.toHaveBeenCalled();
      mock.nav.mockReturnValue([]);
      expect((await request(moduleName)).status).toBe(403);
      expect(mock.operationDetail).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['site_note', 'project_tasks', 'project_milestones'],
    ['task_progress', 'project_tasks', 'project_milestones'],
    ['milestone_progress', 'project_milestones', 'project_tasks'],
  ])(
    'allows %s from its exact restricted register navigation without unrelated plan access',
    async (action, entity, otherEntity) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const moduleName = 'operation-workspaces:' + action + ':' + id;
      mock.operationDetail.mockResolvedValue({
        access: { action, sourceId: id },
        details: [],
      });
      for (const navigation of [
        [{ href: '/dashboard/operations/' + entity }],
        [
          {
            href: '/dashboard/site-projects',
            children: [{ href: '/dashboard/operations/' + entity }],
          },
        ],
      ]) {
        mock.nav.mockReturnValue(navigation);
        expect((await request(moduleName)).status).toBe(200);
      }
      mock.operationDetail.mockClear();
      mock.nav.mockReturnValue([
        { href: '/dashboard/operations/' + otherEntity },
      ]);
      expect((await request(moduleName)).status).toBe(403);
      expect(mock.operationDetail).not.toHaveBeenCalled();
    },
  );

  it('changes a task-note module version when parent eligibility changes at the same task version', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const moduleName = 'operation-workspaces:site_note:' + id;
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    const access = {
      action: 'site_note',
      sourceId: id,
      sourceVersion: 7,
      permissions: { view: true, submit: true },
    };
    mock.operationDetail.mockResolvedValue({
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
    const first = await (await request(moduleName)).json();
    const held = { ...access, permissions: { view: true, submit: false } };
    mock.operationDetail.mockResolvedValue({
      access: held,
      details: [
        {
          id,
          data: { ...held, initial: { id, version: 7, note: '' }, choices: {} },
        },
      ],
    });
    const second = await (
      await request(moduleName + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access).toMatchObject({
      sourceVersion: 7,
      permissions: { submit: false },
    });
  });

  it('changes the task-progress module grant when predecessor eligibility changes without a task version change', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const moduleName = 'operation-workspaces:task_progress:' + id;
    mock.nav.mockReturnValue([{ href: '/dashboard/operations/project_tasks' }]);
    const access = {
      action: 'task_progress',
      sourceId: id,
      sourceVersion: 7,
      permissions: { view: true, submit: true, complete: true },
    };
    const initial = {
      id,
      version: 7,
      status: 'in_progress',
      completion_percentage: '25',
      reason: '',
    };
    mock.operationDetail.mockResolvedValue({
      access,
      details: [{ id, data: { ...access, initial, choices: {} } }],
    });
    const first = await (await request(moduleName)).json();
    const held = {
      ...access,
      permissions: { view: true, submit: true, complete: false },
    };
    mock.operationDetail.mockResolvedValue({
      access: held,
      details: [{ id, data: { ...held, initial, choices: {} } }],
    });
    const second = await (
      await request(moduleName + '&version=' + first.version)
    ).json();
    expect(second.version).not.toBe(first.version);
    expect(second.options.props.access).toMatchObject({
      sourceVersion: 7,
      permissions: { submit: true, complete: false },
    });
  });

  it('rechecks current membership after loading before granting or renewing a module', async () => {
    const first = await (await request('leads')).json();
    mock.fresh.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      grants: [
        {
          permission: 'lead.view',
          scope: { kind: 'branch', branchId: 'restricted' },
        },
      ],
    });
    const response = await request('leads');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({});
    const body = JSON.stringify({ probe: true });
    const renewal = await POST(
      new Request(
        'https://local.test/api/mobile/modules?module=leads&version=' +
          first.version,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
    expect(renewal.status).toBe(403);
    expect(await renewal.json()).toEqual({});
    mock.fresh.mockRejectedValue(new DomainError('FORBIDDEN'));
    expect((await request('leads')).status).toBe(403);
    mock.fresh.mockRejectedValue(
      new Error('Authorization service unavailable'),
    );
    expect((await request('leads')).status).toBe(503);
  });
  it('compares membership content without treating grant ordering as a permission change', async () => {
    const context = {
      userId: 'user',
      organizationId: 'org',
      membershipId: 'member',
      membershipStatus: 'active',
      roles: [
        { id: 'one', name: 'Sales', branchId: null },
        { id: 'two', name: 'Viewer', branchId: null },
      ],
      grants: [
        { permission: 'lead.view', scope: { kind: 'organization' } },
        { permission: 'project.view', scope: { kind: 'organization' } },
      ],
      entitlements: ['crm', 'projects'],
    };
    mock.auth.mockResolvedValue(context);
    mock.fresh.mockResolvedValue({
      ...context,
      roles: [...context.roles].reverse(),
      grants: [...context.grants].reverse(),
      entitlements: [...context.entitlements].reverse(),
    });
    expect((await request('leads')).status).toBe(200);
  });
  it('negotiates the complete quotation directory while preserving the installed APK payload', async () => {
    mock.nav.mockReturnValue([{ href: '/dashboard/quotations' }]);
    const legacy = { organization: { name: 'Company' }, props: { quotes: [] } };
    mock.quotations.mockResolvedValue(legacy);
    const data = {
      organizationId: 'org',
      organization: { name: 'Company', default_currency: 'INR' },
      directoryComplete: true,
      records: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          quotationNumber: 'Q-1',
          latest: { row: { status: 'draft' } },
        },
      ],
      finalEntries: [['customer', 'another-quotation']],
    };
    mock.quotationDirectory.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      data,
    });
    const oldResponse = await (await request('quotations')).json();
    expect(oldResponse.options.props).toEqual(legacy);
    expect(mock.quotationDirectory).not.toHaveBeenCalled();
    const body = JSON.stringify({ versions: [] });
    const response = await POST(
      new Request(
        'https://local.test/api/mobile/modules?module=quotations&format=quotation-directory-v1',
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
    const next = await response.json();
    expect(response.status).toBe(200);
    expect(mock.quotationDirectory).toHaveBeenCalledOnce();
    expect(next.offlineSeconds).toBe(604800);
    expect(next.options.props.directoryComplete).toBe(true);
    expect(next.options.props.finalEntries).toEqual(data.finalEntries);
    expect(
      next.batches.map((batch: { path: string[] }) => batch.path),
    ).toContainEqual(['props', 'records']);
    expect(next.version).not.toBe(oldResponse.version);
    expect((await request('quotations&format=other')).status).toBe(400);
    expect((await request('leads&format=quotation-directory-v1')).status).toBe(
      400,
    );
    expect(
      (
        await request(
          'quotations&format=quotation-directory-v1&format=quotation-directory-v1',
        )
      ).status,
    ).toBe(400);
    for (const result of [
      { userId: 'other', organizationId: 'org', data },
      { userId: 'user', organizationId: 'other', data },
      {
        userId: 'user',
        organizationId: 'org',
        data: { ...data, organizationId: 'other' },
      },
      {
        userId: 'user',
        organizationId: 'org',
        data: { ...data, directoryComplete: false },
      },
    ]) {
      mock.quotationDirectory.mockResolvedValue(result);
      expect(
        (await request('quotations&format=quotation-directory-v1')).status,
      ).toBe(403);
    }
  });
  it('grants a saved quotation revision independently from its directory', async () => {
    mock.nav.mockReturnValue([{ href: '/dashboard/quotations' }]);
    const id = '11111111-1111-4111-8111-111111111111';
    mock.quotationDetail.mockResolvedValue({
      access: { revisionId: id, organizationId: 'org', revisionVersion: 3 },
      details: [{ id, data: { revisionId: id } }],
    });
    expect((await request('quotation-workspaces')).status).toBe(400);
    expect((await request('quotation-workspaces:wrong')).status).toBe(400);
    expect(
      (await request('quotation-workspaces:' + id, 'user:other')).status,
    ).toBe(403);
    expect(mock.quotationDetail).not.toHaveBeenCalled();
    const body = JSON.stringify({ versions: [] });
    const response = await POST(
      new Request(
        'https://local.test/api/mobile/modules?module=quotation-workspaces:' +
          id,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(mock.quotationDetail).toHaveBeenCalledExactlyOnceWith(
      'user',
      'org',
      id,
    );
    expect(result.offlineSeconds).toBe(86400);
    expect(
      result.batches.map((batch: { path: string[] }) => batch.path),
    ).toContainEqual(['props', 'details']);
    mock.quotationDetail.mockResolvedValue(null);
    expect((await request('quotation-workspaces:' + id)).status).toBe(403);
  });
  it('serves one authorized lead history with its own 24-hour grant', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mock.leadDetail.mockResolvedValue({
      access: {
        leadId: id,
        organizationId: 'org',
        permissions: { view: true, manage: false },
      },
      details: [
        { id, data: { lead: { id, organization_id: 'org' }, historyTotal: 1 } },
      ],
      activities: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          body: 'Authorized history',
        },
      ],
    });
    expect((await request('lead-workspaces')).status).toBe(400);
    expect((await request('lead-workspaces:invalid')).status).toBe(400);
    expect((await request('lead-workspaces:' + id, 'user:other')).status).toBe(
      403,
    );
    expect(mock.leadDetail).not.toHaveBeenCalled();
    const body = JSON.stringify({ versions: [] });
    const response = await POST(
      new Request(
        'https://local.test/api/mobile/modules?module=lead-workspaces:' + id,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(mock.leadDetail).toHaveBeenCalledExactlyOnceWith('user', 'org', id);
    expect(result.options.module).toBe('lead-workspaces:' + id);
    expect(result.offlineSeconds).toBe(86400);
    expect(
      result.batches.map((batch: { path: string[] }) => batch.path),
    ).toContainEqual(['props', 'activities']);
    mock.leadDetail.mockResolvedValue(null);
    expect((await request('lead-workspaces:' + id)).status).toBe(403);
  });
  it('versions each authorized project separately and keeps its grant at 24 hours', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mock.nav.mockReturnValue([{ href: '/dashboard/site-projects' }]);
    mock.project.mockResolvedValue({
      access: { projectId: id, organizationId: 'org', payments: false },
      details: [{ id, data: { project: { id } } }],
    });
    expect((await request('project-workspaces')).status).toBe(400);
    expect((await request('project-workspaces:bad')).status).toBe(400);
    expect(
      (await request('project-workspaces:' + id, 'user:other')).status,
    ).toBe(403);
    expect(mock.project).not.toHaveBeenCalled();
    const body = JSON.stringify({ versions: [] });
    const response = await POST(
      new Request(
        'https://local.test/api/mobile/modules?module=project-workspaces:' + id,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(mock.project).toHaveBeenCalledExactlyOnceWith('user', 'org', id);
    expect(result.options.module).toBe('project-workspaces:' + id);
    expect(result.offlineSeconds).toBe(86400);
    expect(result.options.props.access.payments).toBe(false);
    mock.project.mockResolvedValue(null);
    expect((await request('project-workspaces:' + id)).status).toBe(403);
  });
  it('requires authorized inventory requests and retires deleted IDs', async () => {
    const post = (versions: string[], scope = 'user:org') => {
      const body = JSON.stringify({ versions });
      return POST(
        new Request('https://local.test/api/mobile/modules?module=leads', {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': scope,
            'Content-Length': String(body.length),
          },
        }),
      );
    };
    expect((await post([], 'user:other')).status).toBe(403);
    expect((await post(['invalid'])).status).toBe(400);
    expect(mock.lead).not.toHaveBeenCalled();
    mock.lead.mockResolvedValue({
      props: { rows: [{ id: 'a' }, { id: 'b' }] },
      shell: {},
    });
    const initial = await (await post([])).json();
    expect(initial.offlineSeconds).toBe(604800);
    const keys = initial.batches[0].order;
    expect(Object.keys(initial.changes)).toHaveLength(2);
    mock.lead.mockResolvedValue({ props: { rows: [{ id: 'b' }] }, shell: {} });
    const delta = await (await post(keys)).json();
    expect(delta.changes).toEqual({});
    expect(delta.removed).toEqual([0]);
    expect(delta.batches[0].order).toEqual([1]);
  });
  it('checks current scope before confirming or invalidating a persisted cursor', async () => {
    const first = await (await request('leads')).json();
    const probe = (scope: string, version: string) => {
      const body = JSON.stringify({ probe: true });
      return POST(
        new Request(
          'https://local.test/api/mobile/modules?module=leads&version=' +
            version,
          {
            method: 'POST',
            body,
            headers: {
              origin: 'https://local.test',
              'X-Workspace-Scope': scope,
              'Content-Length': String(body.length),
            },
          },
        ),
      );
    };
    expect((await probe('other:org', first.version)).status).toBe(403);
    expect((await probe('user:org', 'bad')).status).toBe(400);
    const cursor = {
      mobileScope: 'user:org',
      version: first.version,
      offlineSeconds: 604800,
    };
    expect(await (await probe('user:org', first.version)).json()).toEqual(
      cursor,
    );
    expect(await (await probe('user:org', 'a'.repeat(64))).json()).toEqual({
      ...cursor,
      changed: true,
    });
    mock.nav.mockReturnValue([]);
    expect((await probe('user:org', first.version)).status).toBe(403);
  });
  it('refuses unsupported names including inherited keys', async () => {
    expect((await request('constructor')).status).toBe(400);
  });
  it('only returns view data and suppresses unchanged payloads', async () => {
    const first = await request('leads');
    expect(first.headers.get('cache-control')).toContain('no-store');
    const value = await first.json();
    expect(value.options.props).toEqual({ rows: [] });
    expect(JSON.stringify(value)).not.toContain('internal');
    mock.lead.mockResolvedValue({
      shell: {},
      props: { rows: [], asOf: 'later' },
    });
    expect(
      await (await request('leads&version=' + value.version)).json(),
    ).toEqual({ mobileScope: 'user:org', version: value.version });
  });
  it('restricts employees to the assigned WhatsApp connection', async () => {
    const lines = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
    };
    lines.eq.mockImplementation((field: string) =>
      field === 'id'
        ? { data: [{ id: 'one', status: 'connected', token: 'private' }] }
        : lines,
    );
    mock.access.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      access: { manager: false, line: 'one' },
      client: { from: () => lines },
    });
    const result = await (await request('whatsapp')).json();
    expect(lines.eq).toHaveBeenCalledWith('organization_id', 'org');
    expect(lines.eq).toHaveBeenCalledWith('id', 'one');
    expect(result.options.props.canManageAccounts).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private');
  });
  it('denies an unassigned phone line', async () => {
    mock.access.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      access: { manager: false, line: null },
    });
    expect((await request('whatsapp')).status).toBe(403);
  });
});

it('requires the probed revision and current permission before using compact blocks', async () => {
  mock.auth.mockResolvedValue({ userId: 'user', organizationId: 'org' });
  mock.nav.mockReturnValue([{ href: '/dashboard/crm/leads' }]);
  const rows = Array.from({ length: 140 }, (_, i) => ({
    id: String(i),
    notes: 'Synthetic',
  }));
  mock.lead.mockResolvedValue({ props: { rows }, shell: {} });
  const post = (payload: object, version = 'a'.repeat(64)) => {
    const body = JSON.stringify(payload);
    return POST(
      new Request(
        'https://local.test/api/mobile/modules?module=leads&version=' + version,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(body.length),
          },
        },
      ),
    );
  };
  const first = await (await post({ versions: [] })).json();
  rows[75]!.notes = 'Changed';
  const probe = await (
    await post({ probe: true, blockSize: 64 }, first.version)
  ).json();
  expect(probe.blocks).toHaveLength(3);
  const compact = {
    target: probe.version,
    blocks: [
      probe.blocks[0],
      first.batches[0].order.slice(64, 128),
      probe.blocks[2],
    ],
  };
  const delta = await (await post(compact, first.version)).json();
  expect(delta.removed).toEqual([75]);
  expect(Object.values(delta.changes)).toEqual([rows[75]]);
  rows[1]!.notes = 'Changed again';
  expect((await post(compact, first.version)).status).toBe(409);
  mock.nav.mockReturnValue([]);
  expect((await post(compact, first.version)).status).toBe(403);
});

describe('durable project feed transport', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const name = 'project-workspaces:' + id;
  const token = 'eyJ0IjoxfQ.' + 'a'.repeat(43);
  const nextToken = 'eyJ0IjoyfQ.' + 'b'.repeat(43);
  const version = 'c'.repeat(64);
  const post = (payload: object, previous = version, suffix = '') => {
    const body = JSON.stringify(payload);
    return POST(
      new Request(
        'https://local.test/api/mobile/modules?module=' +
          name +
          '&version=' +
          previous +
          suffix,
        {
          method: 'POST',
          body,
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:org',
            'Content-Length': String(Buffer.byteLength(body)),
          },
        },
      ),
    );
  };
  beforeEach(() => {
    mock.auth.mockReset().mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      industryKeys: [],
    });
    mock.nav.mockReset().mockReturnValue([{ href: '/dashboard/projects' }]);
    mock.project.mockReset().mockResolvedValue({
      access: { projectId: id, organizationId: 'org', payments: false },
      details: [
        { id, data: { project: { id }, raw: 'Original project record' } },
      ],
    });
    mock.feedFinish.mockResolvedValue(nextToken);
  });
  it('bootstraps from a complete projection without reusing claimed old records', async () => {
    const result = await (await post({ versions: [version] }, '')).json();
    expect(result.feedReset).toBe(true);
    expect(result.checkpoint).toBe(nextToken);
    expect(result.options.props.details[0].data.raw).toBe(
      'Original project record',
    );
    expect(result).not.toHaveProperty('batches');
    expect(result).not.toHaveProperty('changes');
    expect(mock.project).toHaveBeenCalledExactlyOnceWith('user', 'org', id);
    expect(mock.feedBegin).toHaveBeenCalledOnce();
    expect(mock.feedFinish).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'load' }),
      expect.objectContaining({ version: result.version, complete: true }),
    );
    const authority = JSON.parse(mock.feedBegin.mock.calls[0]![0].authority);
    expect(authority).toMatchObject({
      company: 'Company',
      email: '',
      industries: [],
      currentHref: '/dashboard/projects',
    });
    expect(JSON.parse(authority.grant)).toMatchObject({
      user: 'user',
      organization: 'org',
    });
  });
  it('rechecks authority while avoiding the rich loader for a proven unchanged checkpoint', async () => {
    mock.feedBegin.mockResolvedValue({
      state: 'unchanged',
      reset: false,
      checkpoint: token,
    });
    mock.feedLease.mockReturnValue(90);
    const response = await post({
      probe: true,
      blockSize: 64,
      checkpoint: token,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      mobileScope: 'user:org',
      version,
      checkpoint: nextToken,
      offlineSeconds: 90,
    });
    expect(mock.project).not.toHaveBeenCalled();
    expect(mock.fresh).toHaveBeenCalledExactlyOnceWith('org');
    expect(mock.feedFinish).toHaveBeenCalledOnce();
    expect(mock.industryLinks).toHaveBeenCalledTimes(2);
  });
  it('never advances a checkpoint or renews an offline grant from a changed-only probe', async () => {
    const result = await (
      await post({ probe: true, blockSize: 64, checkpoint: token })
    ).json();
    expect(result.changed).toBe(true);
    expect(result.version).not.toBe(version);
    for (const field of [
      'checkpoint',
      'offlineSeconds',
      'options',
      'feedReset',
    ])
      expect(result).not.toHaveProperty(field);
    expect(mock.project).toHaveBeenCalledOnce();
    expect(mock.feedFinish).not.toHaveBeenCalled();
  });
  it('includes a new checkpoint only after complete record changes and fresh authority', async () => {
    const result = await (
      await post({ versions: [], checkpoint: token })
    ).json();
    expect(result.checkpoint).toBe(nextToken);
    expect(result.batches.length).toBeGreaterThan(0);
    expect(result.options.module).toBe(name);
    expect(result.offlineSeconds).toBe(86400);
    expect(result).not.toHaveProperty('feedReset');
    expect(mock.feedFinish).toHaveBeenCalledOnce();
  });
  it('answers a reset probe with a full snapshot and ignores obsolete compact references', async () => {
    mock.feedBegin.mockResolvedValue({ state: 'load', reset: true });
    for (const input of [
      { probe: true, blockSize: 64, checkpoint: token },
      { target: version, blocks: [version], checkpoint: token },
    ]) {
      const result = await (await post(input)).json();
      expect(result.feedReset).toBe(true);
      expect(result.checkpoint).toBe(nextToken);
      expect(result.options.props.details).toHaveLength(1);
      for (const field of ['changed', 'batches', 'changes', 'removed'])
        expect(result).not.toHaveProperty(field);
    }
  });
  it('still sends full source and authority when a reset has the same content version', async () => {
    const first = await (await post({ versions: [] })).json();
    mock.feedBegin.mockResolvedValue({ state: 'load', reset: true });
    const result = await (
      await post({ probe: true, checkpoint: token }, first.version)
    ).json();
    expect(result.version).toBe(first.version);
    expect(result.feedReset).toBe(true);
    expect(result.options).toEqual(first.options);
  });
  it('returns only the verified project retirement without a lease, checkpoint or invented empty records', async () => {
    mock.feedBegin.mockResolvedValue({ state: 'retired', reset: true });
    expect(
      await (await post({ probe: true, checkpoint: token })).json(),
    ).toEqual({ mobileScope: 'user:org', module: name, retired: true });
    expect(mock.project).not.toHaveBeenCalled();
    expect(mock.feedFinish).not.toHaveBeenCalled();
  });
  it.each([null, '', true, 42, 'bad', 'a'.repeat(4097), token + '.suffix'])(
    'rejects an invalid optional checkpoint before the project reader: %j',
    async (checkpoint) => {
      expect((await post({ versions: [], checkpoint })).status).toBe(400);
      expect(mock.feedBegin).not.toHaveBeenCalled();
      expect(mock.project).not.toHaveBeenCalled();
    },
  );
  it.each([
    '&module=' + name,
    '&version=' + version,
    '&project=' + id,
    '&unknown=true',
  ])('refuses ambiguous project query identity %s', async (suffix) => {
    expect(
      (await post({ versions: [], checkpoint: token }, version, suffix)).status,
    ).toBe(400);
    expect(mock.feedBegin).not.toHaveBeenCalled();
  });
  it('does not accept a project checkpoint in another module', async () => {
    const body = JSON.stringify({ versions: [], checkpoint: token });
    const response = await POST(
      new Request('https://local.test/api/mobile/modules?module=projects', {
        method: 'POST',
        body,
        headers: {
          origin: 'https://local.test',
          'X-Workspace-Scope': 'user:org',
          'Content-Length': String(body.length),
        },
      }),
    );
    expect(response.status).toBe(400);
    expect(mock.feedBegin).not.toHaveBeenCalled();
  });
  it('refuses a fresh membership/grant change before checkpoint finalization', async () => {
    mock.fresh.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      roles: [{ id: 'new-role', name: 'changed', branchId: null }],
    });
    const response = await post({ versions: [], checkpoint: token });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({});
    expect(mock.feedFinish).not.toHaveBeenCalled();
  });
  it.each([
    { data: [], count: 1, error: null },
    { data: [], count: null, error: null },
    { data: null, count: null, error: { code: 'timeout' } },
    { data: [{ industry_id: id }, { industry_id: id }], count: 2, error: null },
  ])(
    'does not turn incomplete industry data into an unchanged grant: %j',
    async (result) => {
      mock.industryLinks.mockResolvedValue(result);
      expect((await post({ probe: true, checkpoint: token })).status).toBe(503);
      expect(mock.feedBegin).not.toHaveBeenCalled();
      expect(mock.feedFinish).not.toHaveBeenCalled();
    },
  );
  it('holds an industry change during the read instead of preserving the older menu', async () => {
    mock.auth.mockResolvedValue({
      userId: 'user',
      organizationId: 'org',
      industryKeys: ['construction'],
    });
    mock.industryLinks.mockResolvedValue({
      data: [{ industry_id: id }],
      count: 1,
      error: null,
    });
    mock.industries
      .mockResolvedValueOnce({
        data: [{ key: 'construction' }],
        count: 1,
        error: null,
      })
      .mockResolvedValue({
        data: [{ key: 'interior' }],
        count: 1,
        error: null,
      });
    expect((await post({ versions: [], checkpoint: token })).status).toBe(503);
    expect(mock.feedFinish).not.toHaveBeenCalled();
  });
  it.each(['company', 'email'] as const)(
    'holds a changed %s identity rather than checkpointing its older shell',
    async (field) => {
      if (field === 'company')
        mock.company
          .mockResolvedValueOnce({ data: { name: 'Company' }, error: null })
          .mockResolvedValueOnce({ data: { name: 'Company' }, error: null })
          .mockResolvedValue({ data: { name: 'Changed' }, error: null });
      else
        mock.user
          .mockResolvedValueOnce({
            data: { user: { id: 'user' } },
            error: null,
          })
          .mockResolvedValueOnce({
            data: { user: { id: 'user' } },
            error: null,
          })
          .mockResolvedValue({
            data: { user: { id: 'user', email: 'changed@example.test' } },
            error: null,
          });
      expect((await post({ versions: [], checkpoint: token })).status).toBe(
        503,
      );
      expect(mock.feedFinish).not.toHaveBeenCalled();
    },
  );
  it.each(['reader', 'finish'] as const)(
    'does not publish a partial projection after %s failure',
    async (phase) => {
      if (phase === 'reader')
        mock.project.mockRejectedValue(new Error('Incomplete project rows'));
      else
        mock.feedFinish.mockRejectedValue(
          new Error('Committed revision changed'),
        );
      const response = await post({ versions: [], checkpoint: token });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({});
      if (phase === 'reader') expect(mock.feedFinish).not.toHaveBeenCalled();
    },
  );
  it('keeps missing-credential full fallback explicit and does not invent a token', async () => {
    mock.feedFinish.mockResolvedValue(null);
    const result = await (await post({ versions: [] })).json();
    expect(result.feedReset).toBe(true);
    expect(result.options.props.details).toHaveLength(1);
    expect(result).not.toHaveProperty('checkpoint');
  });
  it('preserves an immediate authority expiry instead of defaulting it to a full day', async () => {
    mock.feedBegin.mockResolvedValue({
      state: 'unchanged',
      reset: false,
      checkpoint: token,
    });
    mock.feedLease.mockReturnValue(0);
    expect(
      (await (await post({ probe: true, checkpoint: token })).json())
        .offlineSeconds,
    ).toBe(0);
  });
});

describe('complete retained company-settings module projection', () => {
  const organizationId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const settingsProjection = () => ({
    access: {
      schemaVersion: 1,
      complete: true,
      submit: true,
      readSections: ['branding'],
    },
    sources: [
      {
        target: {
          section: 'branding',
          key: 'branding',
          title: 'Branding',
          recordId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          context: '11111111-1111-4111-8111-111111111111:' + 'a'.repeat(32),
          version: 7,
        },
        values: {
          prefix: 'Q',
          validityDays: '030',
          defaultTerms: '  Original terms  ',
          defaultCustomerNotes: '',
          showQuantity: true,
          showUnitRate: true,
          showSpecifications: false,
          accent: '#112233',
          logoDataUri: '',
          coverImageDataUri: '',
          detailImageDataUri: '',
          materialsImageDataUri: '',
        },
        submit: true,
        blockers: [],
      },
    ],
    templates: [],
    reason: null,
  });
  const load = (suffix = '', directory = true) =>
    GET(
      new Request(
        'https://local.test/api/mobile/modules?module=settings' + suffix,
        {
          headers: {
            origin: 'https://local.test',
            'X-Workspace-Scope': 'user:' + organizationId,
            ...(directory ? { 'X-Device-Directory': '1' } : {}),
          },
        },
      ),
    );
  beforeEach(() => {
    vi.clearAllMocks();
    mock.permission.mockReset().mockReturnValue(true);
    mock.auth.mockReset().mockResolvedValue({ userId: 'user', organizationId });
    mock.nav.mockReset().mockReturnValue([{ href: '/dashboard/settings' }]);
    mock.settingsOrg.mockReset().mockResolvedValue({
      id: organizationId,
      default_currency: 'INR',
      default_timezone: 'Asia/Kolkata',
      status: 'active',
    });
    mock.profile.mockReset().mockResolvedValue(null);
    mock.settingsContext.mockReset().mockResolvedValue(settingsProjection());
  });
  it('returns exact source values only with the current organization and independent section grant', async () => {
    const response = await load();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mobileScope).toBe('user:' + organizationId);
    expect(body.options.props.organizationId).toBe(organizationId);
    expect(body.options.props.companySettingsAccess).toEqual(
      settingsProjection().access,
    );
    expect(body.options.props.companySettingsSources).toEqual(
      settingsProjection().sources,
    );
    expect(
      body.options.props.companySettingsSources[0].values.validityDays,
    ).toBe('030');
    expect(mock.settingsContext.mock.calls).toEqual([
      [organizationId],
      [organizationId],
    ]);
  });
  it('leaves legacy directory readers without editable values or source grants', async () => {
    const response = await load('', false);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.options.props).not.toHaveProperty('companySettingsSources');
    expect(mock.settingsContext).not.toHaveBeenCalled();
    expect(mock.settingsOrg).not.toHaveBeenCalled();
  });
  it.each([
    'target',
    'values',
    'write',
    'read',
    'complete',
    'templates',
  ] as const)('holds a %s change during Settings loading', async (change) => {
    const before = settingsProjection(),
      after = structuredClone(before);
    if (change === 'target') after.sources[0]!.target.version++;
    if (change === 'values')
      after.sources[0]!.values.defaultTerms = 'A later canonical value';
    if (change === 'write') after.sources[0]!.submit = false;
    if (change === 'read') after.access.readSections = [];
    if (change === 'complete') after.access.complete = false;
    if (change === 'templates')
      Object.assign(after, { templates: [{ id: organizationId }] });
    mock.settingsContext
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(after);
    const response = await load();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({});
  });
  it('does not convert an unavailable second read into an empty successful source inventory', async () => {
    mock.settingsContext
      .mockResolvedValueOnce(settingsProjection())
      .mockRejectedValueOnce(new Error('Source read unavailable'));
    const response = await load();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({});
  });
  it('does not renew a source grant when membership changes during serialization', async () => {
    mock.fresh.mockResolvedValueOnce({
      userId: 'user',
      organizationId,
      roles: [{ id: 'revoked', name: 'Revoked', branchId: null }],
    });
    const response = await load();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({});
  });
  it.each([
    '&module=settings',
    '&other=company',
    '&version=bad',
    '&version=' + '0'.repeat(64) + '&version=' + '0'.repeat(64),
  ])(
    'rejects ambiguous Settings query %s before source access',
    async (suffix) => {
      expect((await load(suffix)).status).toBe(400);
      expect(mock.settingsContext).not.toHaveBeenCalled();
    },
  );
  it('transfers a large authorized source as one exact changed record and keeps reuse identity scoped', async () => {
    const projection = settingsProjection();
    projection.sources[0]!.values.logoDataUri =
      'data:image/png;base64,' + 'A'.repeat(300000);
    mock.settingsContext.mockResolvedValue(projection);
    const payload = JSON.stringify({ versions: [] });
    const response = await POST(
      new Request('https://local.test/api/mobile/modules?module=settings', {
        method: 'POST',
        headers: {
          origin: 'https://local.test',
          'X-Workspace-Scope': 'user:' + organizationId,
          'X-Device-Directory': '1',
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(payload)),
        },
        body: payload,
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    const batch = body.batches.find(
      (entry: { path: string[] }) =>
        entry.path.join('.') === 'props.companySettingsSources',
    );
    expect(batch.order).toHaveLength(1);
    expect(body.changes[batch.order[0]]).toEqual(projection.sources[0]);
    expect(body.options.props.companySettingsSources).toEqual([]);
    expect(body.removed).toEqual([]);
  });
});
