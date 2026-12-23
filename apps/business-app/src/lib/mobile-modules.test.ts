vi.mock('../app/dashboard/quotations/workspace-data', () => ({
  loadQuotations: mock.quotations,
  loadQuotationDirectory: mock.quotationDirectory,
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import { GET, POST } from '../app/api/mobile/modules/route';
const mock = vi.hoisted(() => ({
  nav: vi.fn(),
  bill: vi.fn(),
  requirePermission: vi.fn(),
  finance: vi.fn(),
  settingsOrg: vi.fn(),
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
      auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
      from: () => ({
        select: () => ({
          eq: () => ({ single: async () => ({ data: { name: 'Company' } }) }),
        }),
      }),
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
vi.mock('../app/dashboard/execution/boq/workspace-data', () => ({
  loadBoq: vi.fn(),
}));
vi.mock('../app/dashboard/execution/cutlist/data', () => ({
  interiorWorkspaceData: mock.cutlist,
}));
vi.mock('../app/dashboard/settings/sections', () => ({
  settingsSections: vi.fn(),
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
  mock.fresh.mockReset().mockImplementation(async () => mock.auth());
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
    expect(body.options.props.preferences).toEqual({
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      status: 'active',
      connected: true,
    });
    expect(JSON.stringify(body)).not.toContain('private');
    expect(mock.profile).toHaveBeenCalledWith('org');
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
