import { preferenceSchema } from '@business-os/core/automation';
import {
  recordChanges,
  recordInventory,
  blockDigests,
  currentVersions,
  expandInventory,
} from '../../../../lib/mobile-records';
import {
  loadQuotationDirectory,
  loadQuotations,
} from '../../../dashboard/quotations/workspace-data';
import { createHash } from 'node:crypto';
import {
  beginProjectWorkspaceFeed,
  finishProjectWorkspaceFeed,
  projectWorkspaceCheckpointSchema,
  projectWorkspaceFeedLeaseSeconds,
  type ProjectWorkspaceFeedStart,
} from '../../../../lib/mobile-project-changefeed';
import { DomainError } from '@business-os/shared';
import { canAccess } from '@business-os/auth';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  privateHeaders as headers,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { ownerWorkspaceNavigation } from '../../../dashboard/owner-workspace-navigation';
import { loadDashboard } from '../../../dashboard/workspace-data';
import { loadProjects } from '../../../dashboard/projects/workspace-data';
import { loadLeads } from '../../../dashboard/crm/leads/workspace-data';
import { loadBoq } from '../../../dashboard/execution/boq/workspace-data';
import { interiorWorkspaceData } from '../../../dashboard/execution/cutlist/data';
import { sourceSchema } from '../../../dashboard/settings/source-profile';
import { settingsSections } from '../../../dashboard/settings/sections';
import { workflowSettingsSnapshot } from '../../../dashboard/settings/workflow-snapshot';
import { loadCompanySettingsContext } from '../../../dashboard/settings/company-settings-data';
import { loadFinanceOverview } from '../../../dashboard/finance/workspace-data';
import { loadReportOverview } from '../../../dashboard/reports/workspace-data';
import type { OperationStructureEntity } from '../../../dashboard/operations/operation-structure-types';

const routes = {
  'billing-workspaces': '/dashboard/finance',
  'lead-workspaces': '/dashboard/crm/leads',
  'project-workspaces': '/dashboard/projects',
  'quotation-workspaces': '/dashboard/quotations',
  'operation-workspaces': '/dashboard/operations/command/milestone_progress',
  'operation-request-workspaces':
    '/dashboard/operations/material_issue_requests',
  'operation-request-projects': '/dashboard/operations/material_issue_requests',
  'operation-work-order-workspaces':
    '/dashboard/operations/subcontractor_work_orders',
  'operation-work-order-projects':
    '/dashboard/operations/subcontractor_work_orders',
  'operation-handover-workspaces': '/dashboard/operations/handover_records',
  'operation-handover-projects': '/dashboard/operations/handover_records',
  'operation-inspection-workspaces':
    '/dashboard/operations/project_inspections',
  'operation-inspection-projects': '/dashboard/operations/project_inspections',
  'operation-admin': '/dashboard/operations',
  'operation-admin-saved': '/dashboard/operations/administration-saved',
  'operation-snag-workspaces': '/dashboard/operations/project_snags',
  'operation-snag-scopes': '/dashboard/operations/project_snags',
  'operation-stock-workspaces': '/dashboard/operations/inventory_transactions',
  'operation-stock-scopes': '/dashboard/operations/inventory_transactions',
  'operation-stock-balances': '/dashboard/operations/stock',
  'operation-plan-workspaces': '/dashboard/operations/execution_plans',
  'operation-plan-projects': '/dashboard/operations/execution_plans',
  'operation-structure-workspaces': '/dashboard/operations',
  'operation-structure-projects': '/dashboard/operations',
  operations: '/dashboard/operations',
  project_execution_members: '/dashboard/operations/project_execution_members',
  execution_plans: '/dashboard/operations/execution_plans',
  work_packages: '/dashboard/operations/work_packages',
  project_milestones: '/dashboard/operations/project_milestones',
  project_tasks: '/dashboard/operations/project_tasks',
  inventory_lots: '/dashboard/operations/inventory_lots',
  inventory_lot_costs: '/dashboard/operations/inventory_lot_costs',
  inventory_movements: '/dashboard/operations/inventory_movements',
  inventory_counts: '/dashboard/operations/inventory_counts',
  material_issue_request_items:
    '/dashboard/operations/material_issue_request_items',
  task_dependencies: '/dashboard/operations/task_dependencies',
  subcontractor_work_order_costs:
    '/dashboard/operations/subcontractor_work_order_costs',
  work_measurement_costs: '/dashboard/operations/work_measurement_costs',
  project_execution_events: '/dashboard/operations/project_execution_events',
  execution_plan_revisions: '/dashboard/operations/execution_plan_revisions',
  inventory_locations: '/dashboard/operations/inventory_locations',
  material_issue_requests: '/dashboard/operations/material_issue_requests',
  inventory_transactions: '/dashboard/operations/inventory_transactions',
  vendor_execution_profiles: '/dashboard/operations/vendor_execution_profiles',
  subcontractor_work_orders: '/dashboard/operations/subcontractor_work_orders',
  work_measurements: '/dashboard/operations/work_measurements',
  inspection_templates: '/dashboard/operations/inspection_templates',
  project_inspections: '/dashboard/operations/project_inspections',
  project_snags: '/dashboard/operations/project_snags',
  handover_templates: '/dashboard/operations/handover_templates',
  handover_records: '/dashboard/operations/handover_records',
  ratecard: '/dashboard/execution/boq/pricing',
  rates: '/dashboard/pricing/construction',
  employees: '/dashboard/employees',
  orders: '/dashboard/marketplace/orders',
  packages: '/dashboard/quotations/packages',
  marketplace: '/dashboard/marketplace',
  quotations: '/dashboard/quotations',
  dashboard: '/dashboard',
  leads: '/dashboard/crm/leads',
  projects: '/dashboard/projects',
  sites: '/dashboard/projects',
  boq: '/dashboard/execution/boq',
  cutlist: '/dashboard/execution/interior',
  settings: '/dashboard/settings',
  finance: '/dashboard/finance',
  salaries: '/dashboard/finance',
  payments: '/dashboard/finance',
  gst: '/dashboard/finance',
  shared: '/dashboard/quotations',
  expenses: '/dashboard/finance',
  reports: '/dashboard/reports',
  whatsapp: '/dashboard/whatsapp',
};
export async function GET(request: Request) {
  return load(request, null);
}
export async function POST(request: Request) {
  if (!validSameOrigin(request))
    return Response.json({}, { status: 403, headers });
  const length = Number(request.headers.get('content-length'));
  if (!Number.isInteger(length) || length < 1 || length > 900000)
    return Response.json({}, { status: 413, headers });
  const body = await request.json().catch(() => null);
  if (
    body?.checkpoint !== undefined &&
    !projectWorkspaceCheckpointSchema.safeParse(body.checkpoint).success
  )
    return Response.json({}, { status: 400, headers });
  const checkpoint = body?.checkpoint as string | undefined;
  if (body?.probe === true) {
    const version = new URL(request.url).searchParams.get('version') ?? '';
    if (!/^[0-9a-f]{64}$/.test(version))
      return Response.json({}, { status: 400, headers });
    return load(
      request,
      [],
      true,
      body.blockSize === 64,
      undefined,
      checkpoint,
    );
  }
  if (Array.isArray(body?.blocks)) {
    if (
      typeof body.target !== 'string' ||
      !/^[0-9a-f]{64}$/.test(body.target) ||
      body.blocks.length > 188
    )
      return Response.json({}, { status: 400, headers });
    return load(
      request,
      [],
      false,
      false,
      {
        target: body.target,
        blocks: body.blocks,
      },
      checkpoint,
    );
  }
  const inventory = recordInventory(body?.versions);
  if (!inventory) return Response.json({}, { status: 400, headers });
  return load(request, inventory, false, false, undefined, checkpoint);
}
async function load(
  request: Request,
  inventory: string[] | null,
  probe = false,
  summarize = false,
  compact?: { target: string; blocks: unknown[] },
  checkpoint?: string,
) {
  const deny = (status: number) => Response.json({}, { status, headers });
  if (!validSameOrigin(request)) return deny(403);
  const q = new URL(request.url).searchParams;
  const requested = q.get('module') ?? '';
  const billing =
    /^billing-workspaces:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.exec(
      requested,
    );
  const project =
    /^project-workspaces:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(
      requested,
    );
  const lead =
    /^lead-workspaces:([0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})$/.exec(
      requested,
    );
  const quotation =
    /^quotation-workspaces:([0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})$/.exec(
      requested,
    );
  const operation =
    /^operation-workspaces:(milestone_progress|site_note|task_progress):([0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})$/.exec(
      requested,
    );
  const operationRequest =
    /^operation-request-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationWorkOrder =
    /^operation-work-order-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationHandover =
    /^operation-handover-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationInspection =
    /^operation-inspection-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationAdmin =
    /^operation-admin:(save_project_execution_members|save_inventory_locations|save_vendor_execution_profiles|save_inspection_templates|save_handover_templates):(new|[a-f0-9-]{36}):(company|[a-f0-9-]{36})$/.exec(
      requested,
    );
  const operationSnag =
    /^operation-snag-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationStock =
    /^operation-stock-workspaces:(company|[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const stockBalances =
    /^operation-stock-balances:(all|[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}):([1-9][0-9]{0,3}|10000)$/.exec(
      requested,
    );
  const operationPlan =
    /^operation-plan-workspaces:([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const operationStructure =
    /^operation-structure-workspaces:(work_packages|project_milestones|project_tasks):([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
      requested,
    );
  const structureProjects =
    /^operation-structure-projects:(work_packages|project_milestones|project_tasks)$/.exec(
      requested,
    );
  const name = (
    operationAdmin
      ? 'operation-admin'
      : operationSnag
        ? 'operation-snag-workspaces'
        : operationStock
          ? 'operation-stock-workspaces'
          : stockBalances
            ? 'operation-stock-balances'
            : billing
              ? 'billing-workspaces'
              : project
                ? 'project-workspaces'
                : lead
                  ? 'lead-workspaces'
                  : quotation
                    ? 'quotation-workspaces'
                    : operation
                      ? 'operation-workspaces'
                      : operationWorkOrder
                        ? 'operation-work-order-workspaces'
                        : operationRequest
                          ? 'operation-request-workspaces'
                          : operationInspection
                            ? 'operation-inspection-workspaces'
                            : operationHandover
                              ? 'operation-handover-workspaces'
                              : operationPlan
                                ? 'operation-plan-workspaces'
                                : operationStructure
                                  ? 'operation-structure-workspaces'
                                  : structureProjects
                                    ? 'operation-structure-projects'
                                    : requested
  ) as keyof typeof routes;
  if (!Object.hasOwn(routes, name)) return deny(400);
  if (
    name === 'billing-workspaces' &&
    (!billing ||
      q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some((key) => key !== 'module' && key !== 'version'))
  )
    return deny(400);
  if (
    name === 'settings' &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[0-9a-f]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'project-workspaces' && !project) return deny(400);
  if (checkpoint !== undefined && !project) return deny(400);
  if (
    project &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[0-9a-f]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'lead-workspaces' && !lead) return deny(400);
  if (name === 'quotation-workspaces' && !quotation) return deny(400);
  if (name === 'operation-workspaces' && !operation) return deny(400);
  if (name === 'operation-request-workspaces' && !operationRequest)
    return deny(400);
  if (
    (operationRequest || name === 'operation-request-projects') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'operation-work-order-workspaces' && !operationWorkOrder)
    return deny(400);
  if (
    (operationWorkOrder || name === 'operation-work-order-projects') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'operation-handover-workspaces' && !operationHandover)
    return deny(400);
  if (
    (operationHandover || name === 'operation-handover-projects') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (
    (name === 'operation-stock-workspaces' && !operationStock) ||
    (name === 'operation-stock-balances' && !stockBalances)
  )
    return deny(400);
  if (
    (operationStock || stockBalances || name === 'operation-stock-scopes') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'operation-inspection-workspaces' && !operationInspection)
    return deny(400);
  if (
    (operationInspection || name === 'operation-inspection-projects') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (
    operation &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some((key) => key !== 'module' && key !== 'version'))
  )
    return deny(400);
  if (name === 'operation-admin' && !operationAdmin) return deny(400);
  if (
    (operationAdmin || name === 'operation-admin-saved') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some((k) => k !== 'module' && k !== 'version') ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (name === 'operation-snag-workspaces' && !operationSnag) return deny(400);
  if (
    (operationSnag || name === 'operation-snag-scopes') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (
    operation &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some((key) => key !== 'module' && key !== 'version'))
  )
    return deny(400);
  if (name === 'operation-plan-workspaces' && !operationPlan) return deny(400);
  if (
    (name === 'operation-structure-workspaces' && !operationStructure) ||
    (name === 'operation-structure-projects' && !structureProjects)
  )
    return deny(400);
  if (
    (operationStructure || structureProjects) &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (
    (operationPlan || name === 'operation-plan-projects') &&
    (q.getAll('module').length !== 1 ||
      q.getAll('version').length > 1 ||
      Array.from(q.keys()).some(
        (key) => key !== 'module' && key !== 'version',
      ) ||
      (q.has('version') &&
        q.get('version') !== '' &&
        !/^[a-f0-9]{64}$/.test(q.get('version')!)))
  )
    return deny(400);
  if (
    q.has('format') &&
    (name !== 'quotations' ||
      q.getAll('format').length !== 1 ||
      q.get('format') !== 'quotation-directory-v1')
  )
    return deny(400);
  try {
    const context = await activeOrganization();
    if (!context) return deny(403);
    const { userId, organizationId } = context;
    const mobileScope = userId + ':' + organizationId;
    if (request.headers.get('X-Workspace-Scope') !== mobileScope)
      return deny(403);
    const navigation = ownerWorkspaceNavigation(context);
    const currentHref = operation
      ? `/dashboard/operations/command/${operation[1]}`
      : operationStructure || structureProjects
        ? `/dashboard/operations/${(operationStructure ?? structureProjects)![1]}`
        : routes[name];
    const operationRegisterHref = operation
      ? `/dashboard/operations/${operation[1] === 'milestone_progress' ? 'project_milestones' : 'project_tasks'}`
      : null;
    if (
      // Scoped structure and inspection reads prove current entity/project
      // access independently of execution or dashboard navigation.
      !operationAdmin &&
      name !== 'operation-admin-saved' &&
      !operationStructure &&
      !structureProjects &&
      !operationInspection &&
      name !== 'operation-inspection-projects' &&
      !operationSnag &&
      name !== 'operation-snag-scopes' &&
      !operationStock &&
      !stockBalances &&
      name !== 'operation-stock-scopes' &&
      !navigation.some(
        (item) =>
          (currentHref === '/dashboard/projects' &&
            item.href === '/dashboard/site-projects') ||
          (operationRegisterHref !== null &&
            (item.href === operationRegisterHref ||
              item.children?.some(
                (child) => child.href === operationRegisterHref,
              ))) ||
          (currentHref.startsWith('/dashboard/operations/') &&
            (item.href === '/dashboard/projects' ||
              item.children?.some(
                (child) => child.href === '/dashboard/operations',
              ))) ||
          ((operationWorkOrder !== null ||
            name === 'operation-work-order-projects' ||
            operationRequest !== null ||
            name === 'operation-request-projects' ||
            operationHandover !== null ||
            name === 'operation-handover-projects' ||
            operationPlan !== null ||
            name === 'operation-plan-projects') &&
            item.href === '/dashboard/operations') ||
          ((operationPlan !== null || name === 'operation-plan-projects') &&
            (item.href === '/dashboard/operations/execution_plan_revisions' ||
              item.children?.some(
                (child) =>
                  child.href ===
                  '/dashboard/operations/execution_plan_revisions',
              ))) ||
          item.href === currentHref ||
          item.children?.some((child) => child.href === currentHref),
      )
    )
      return deny(403);
    const has = (permission: string, moduleKey?: string) =>
      canAccess(context, {
        organizationId,
        permission,
        ...(moduleKey ? { moduleKey } : {}),
      });
    const { client, authorization, repository } = await serverServices();
    const {
      data: { user },
    } = await client.auth.getUser();
    if (!user || user.id !== userId) return deny(403);
    const { data: company, error } = await client
      .from('organizations')
      .select('name')
      .eq('id', organizationId)
      .single();
    if (error) return deny(503);
    if (!company) return deny(403);
    const requestData = { searchParams: Promise.resolve({}) };
    const grantVersion = (
      value: NonNullable<Awaited<ReturnType<typeof activeOrganization>>>,
    ) =>
      JSON.stringify({
        user: value.userId,
        organization: value.organizationId,
        member: value.membershipId,
        status: value.membershipStatus,
        roles: (value.roles ?? [])
          .map((role) => JSON.stringify([role.id, role.name, role.branchId]))
          .sort(),
        grants: (value.grants ?? [])
          .map((grant) =>
            JSON.stringify([
              grant.permission,
              grant.scope.kind,
              grant.scope.kind === 'branch' ? grant.scope.branchId : '',
            ]),
          )
          .sort(),
        entitlements: [...(value.entitlements ?? [])].sort(),
      });
    const before = grantVersion(context);
    let projectFeed: ProjectWorkspaceFeedStart | null = null;
    // activeOrganization's industry fallback is deliberately permissive for
    // hosted navigation. A durable project checkpoint requires complete fresh
    // identity, industry and navigation evidence instead of that fallback.
    const projectAuthority = async (
      fresh: NonNullable<Awaited<ReturnType<typeof activeOrganization>>>,
    ) => {
      const [links, freshCompany, authenticated] = await Promise.all([
        client
          .from('organization_industries')
          .select('industry_id', { count: 'exact' })
          .eq('organization_id', organizationId),
        client
          .from('organizations')
          .select('name')
          .eq('id', organizationId)
          .single(),
        client.auth.getUser(),
      ]);
      if (
        links.error ||
        !links.data ||
        links.count !== links.data.length ||
        freshCompany.error ||
        !freshCompany.data ||
        authenticated.error
      )
        throw new Error(
          'Current project navigation could not be completely read.',
        );
      if (
        authenticated.data.user?.id !== userId ||
        fresh.userId !== userId ||
        fresh.organizationId !== organizationId
      )
        throw new DomainError('FORBIDDEN');
      const ids = links.data.map((link) => link.industry_id);
      if (new Set(ids).size !== ids.length)
        throw new Error('Project industry scope is incomplete.');
      const industries = ids.length
        ? await client
            .from('industries')
            .select('key', { count: 'exact' })
            .in('id', ids)
            .eq('status', 'active')
        : { data: [], error: null, count: 0 };
      if (
        industries.error ||
        !industries.data ||
        industries.count !== industries.data.length
      )
        throw new Error('Current project industry scope could not be read.');
      const keys = industries.data.map((industry) => industry.key).sort();
      const value = JSON.stringify({
        grant: grantVersion(fresh),
        industries: keys,
        company: freshCompany.data.name,
        email: authenticated.data.user.email ?? '',
        navigation: ownerWorkspaceNavigation({ ...fresh, industryKeys: keys }),
        currentHref,
      });
      const original = JSON.stringify({
        grant: before,
        industries: [...(context.industryKeys ?? [])].sort(),
        company: company.name,
        email: user.email ?? '',
        navigation,
        currentHref,
      });
      if (value !== original)
        throw new Error(
          'Project identity or navigation changed during the read. Retry the refresh.',
        );
      return value;
    };
    const serialize = async (props: object, specific: object = {}) => {
      // activeOrganization is request-cached. A separate authorization read
      // prevents a long history/project load from renewing an obsolete grant.
      const fresh =
        await authorization.requireOrganizationMembership(organizationId);
      if (grantVersion(fresh) !== before) return deny(403);
      const authority = projectFeed ? await projectAuthority(fresh) : null;
      const shell = {
        companyName: company.name,
        accountLabel: user.email?.split('@')[0] || 'Account',
        accountEmail: user.email ?? '',
        planLabel: 'Business workspace',
        search: '',
        dashboardBrand: true,
        ...specific,
        navigation,
        currentHref,
        notificationsEnabled: false,
      };
      const options = { module: requested, shell, props };
      const version = createHash('sha256')
        .update(JSON.stringify({ mobileScope, options }))
        .digest('hex');
      const feedReset =
        projectFeed !== null && (projectFeed.reset || !checkpoint);
      if (compact && !feedReset && compact.target !== version) return deny(409);
      const changed = q.get('version') !== version;
      const versions =
        changed && (summarize || compact)
          ? currentVersions(mobileScope, requested, options)
          : [];
      const prior =
        !feedReset && compact && changed
          ? expandInventory(compact.blocks, versions)
          : inventory;
      if (compact && !feedReset && prior === null) return deny(409);
      const changedProbe = probe && changed && !feedReset;
      const nextCheckpoint =
        projectFeed && !changedProbe
          ? await finishProjectWorkspaceFeed(projectFeed, {
              client,
              version,
              authority: authority!,
              complete: true,
            })
          : null;
      return Response.json(
        {
          mobileScope,
          version,
          ...(nextCheckpoint ? { checkpoint: nextCheckpoint } : {}),
          ...(projectFeed && !changedProbe
            ? { offlineSeconds: projectWorkspaceFeedLeaseSeconds(projectFeed) }
            : inventory && !projectFeed
              ? {
                  offlineSeconds: [
                    'dashboard',
                    'projects',
                    'boq',
                    'cutlist',
                    'quotations',
                    'leads',
                    'packages',
                    'rates',
                    'ratecard',
                    'marketplace',
                  ].includes(name)
                    ? 604800
                    : 86400,
                }
              : {}),
          ...(feedReset
            ? { feedReset: true, options }
            : q.get('version') === version
              ? {}
              : probe
                ? {
                    changed: true,
                    ...(summarize && versions.length >= 128
                      ? { blocks: blockDigests(versions) }
                      : {}),
                  }
                : prior
                  ? recordChanges(mobileScope, requested, options, prior)
                  : { options }),
        },
        { headers },
      );
    };
    switch (name) {
      case 'billing-workspaces': {
        const id = billing![1]!;
        await authorization.requirePermission(organizationId, 'invoice.view');
        const { createGstRepository } =
          await import('@business-os/database/gst');
        const { createGstTemplatesRepository } =
          await import('@business-os/database/gst-templates');
        const { billingDocument } =
          await import('../../../dashboard/billing/mobile-document');
        const gst = createGstRepository(client);
        const doc = billingDocument(await gst.document(organizationId, id), id);
        if (!doc) return deny(403);
        const [profile, appearance] = await Promise.all([
          gst.profile(organizationId),
          createGstTemplatesRepository(client).documentLayout(
            organizationId,
            id,
          ),
        ]);
        return await serialize({
          doc,
          profile,
          layout: appearance?.config,
          organizationId,
        });
      }
      case 'operation-workspaces': {
        const { loadOperationWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-workspace');
        const props = await loadOperationWorkspace(
          userId,
          organizationId,
          operation![1]!,
          operation![2]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-request-workspaces': {
        const { loadOperationRequestWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-request-workspace');
        const props = await loadOperationRequestWorkspace(
          userId,
          organizationId,
          operationRequest![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-request-projects': {
        const { loadOperationRequestProjects } =
          await import('../../../dashboard/operations/mobile-operation-request-workspace');
        const props = await loadOperationRequestProjects(
          userId,
          organizationId,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-work-order-workspaces': {
        const { loadOperationWorkOrderWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-work-order-workspace');
        const props = await loadOperationWorkOrderWorkspace(
          userId,
          organizationId,
          operationWorkOrder![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-work-order-projects': {
        const { loadOperationWorkOrderProjects } =
          await import('../../../dashboard/operations/mobile-operation-work-order-workspace');
        const props = await loadOperationWorkOrderProjects(
          userId,
          organizationId,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-handover-workspaces': {
        const { loadOperationHandoverWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-handover-workspace');
        const props = await loadOperationHandoverWorkspace(
          userId,
          organizationId,
          operationHandover![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-handover-projects': {
        const { loadOperationHandoverProjects } =
          await import('../../../dashboard/operations/mobile-operation-handover-workspace');
        const props = await loadOperationHandoverProjects(
          userId,
          organizationId,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-stock-workspaces': {
        const { loadOperationStockWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-stock-workspace');
        const scope = operationStock![1]!;
        const props = await loadOperationStockWorkspace(
          userId,
          organizationId,
          scope === 'company' ? null : scope,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-stock-scopes': {
        const { loadOperationStockScopes } =
          await import('../../../dashboard/operations/mobile-operation-stock-workspace');
        const props = await loadOperationStockScopes(userId, organizationId);
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-stock-balances': {
        const { loadOperationStockBalances } =
          await import('../../../dashboard/operations/mobile-operation-stock-workspace');
        const scope = stockBalances![1]!;
        const props = await loadOperationStockBalances(
          userId,
          organizationId,
          scope === 'all' ? null : scope,
          Number(stockBalances![2]!),
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-inspection-workspaces': {
        const { loadOperationInspectionWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-inspection-workspace');
        const props = await loadOperationInspectionWorkspace(
          userId,
          organizationId,
          operationInspection![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-inspection-projects': {
        const { loadOperationInspectionProjects } =
          await import('../../../dashboard/operations/mobile-operation-inspection-workspace');
        const props = await loadOperationInspectionProjects(
          userId,
          organizationId,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-admin-saved': {
        const { operationAdminAccessSchema } =
          await import('../../../dashboard/operations/operation-admin-model');
        const { data, error } = await client.rpc(
          'operation_admin_access_context',
          { p_org: organizationId },
        );
        const result = operationAdminAccessSchema.safeParse(data);
        if (
          error ||
          !result.success ||
          result.data.actorId !== userId ||
          result.data.organizationId !== organizationId
        )
          return deny(403);
        return await serialize(result.data);
      }
      case 'operation-admin': {
        const { loadOperationAdmin } =
          await import('../../../dashboard/operations/operation-admin-actions');
        const { operationAdminScopeSchema } =
          await import('../../../dashboard/operations/operation-admin-model');
        const scope = operationAdminScopeSchema.safeParse({
          operation: operationAdmin![1],
          recordId: operationAdmin![2] === 'new' ? null : operationAdmin![2],
          projectId:
            operationAdmin![3] === 'company' ? null : operationAdmin![3],
        });
        if (!scope.success) return deny(400);
        const props = await loadOperationAdmin(scope.data);
        if (props.actorId !== userId || props.organizationId !== organizationId)
          return deny(403);
        return await serialize(props);
      }
      case 'operation-snag-workspaces': {
        const { loadOperationSnagWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-snag-workspace');
        const props = await loadOperationSnagWorkspace(
          userId,
          organizationId,
          operationSnag![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-snag-scopes': {
        const { loadOperationSnagScopes } =
          await import('../../../dashboard/operations/mobile-operation-snag-workspace');
        const props = await loadOperationSnagScopes(userId, organizationId);
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-plan-workspaces': {
        const { loadOperationPlanWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-plan-workspace');
        const props = await loadOperationPlanWorkspace(
          userId,
          organizationId,
          operationPlan![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-plan-projects': {
        const { loadOperationPlanProjects } =
          await import('../../../dashboard/operations/mobile-operation-plan-workspace');
        const props = await loadOperationPlanProjects(userId, organizationId);
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-structure-workspaces': {
        const { loadOperationStructureWorkspace } =
          await import('../../../dashboard/operations/mobile-operation-structure-workspace');
        const props = await loadOperationStructureWorkspace(
          userId,
          organizationId,
          operationStructure![1]! as OperationStructureEntity,
          operationStructure![2]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operation-structure-projects': {
        const { loadOperationStructureProjects } =
          await import('../../../dashboard/operations/mobile-operation-structure-workspace');
        const props = await loadOperationStructureProjects(
          userId,
          organizationId,
          structureProjects![1]! as OperationStructureEntity,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'quotation-workspaces': {
        const { loadQuotationWorkspace } =
          await import('../../../dashboard/quotations/mobile-quotation-workspace');
        const props = await loadQuotationWorkspace(
          userId,
          organizationId,
          quotation![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'lead-workspaces': {
        const { loadLeadWorkspace } =
          await import('../../../dashboard/crm/leads/mobile-lead-workspace');
        const props = await loadLeadWorkspace(
          userId,
          organizationId,
          lead![1]!,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'project-workspaces': {
        const projectId = project![1]!;
        if (projectId !== projectId.toLowerCase()) return deny(400);
        const authority = await projectAuthority(context);
        projectFeed = await beginProjectWorkspaceFeed({
          client,
          actorId: userId,
          organizationId,
          projectId,
          module: requested,
          version: q.get('version') ?? '',
          checkpoint,
          authority,
        });
        if (projectFeed.state === 'retired')
          return Response.json(
            { mobileScope, module: requested, retired: true },
            { headers },
          );
        if (projectFeed.state === 'unchanged') {
          const fresh =
            await authorization.requireOrganizationMembership(organizationId);
          if (grantVersion(fresh) !== before) return deny(403);
          const nextCheckpoint = await finishProjectWorkspaceFeed(projectFeed, {
            client,
            version: q.get('version')!,
            authority: await projectAuthority(fresh),
            complete: true,
          });
          return Response.json(
            {
              mobileScope,
              version: q.get('version')!,
              offlineSeconds: projectWorkspaceFeedLeaseSeconds(projectFeed),
              ...(nextCheckpoint ? { checkpoint: nextCheckpoint } : {}),
            },
            { headers },
          );
        }
        const { loadProjectWorkspace } =
          await import('../../../dashboard/projects/mobile-project-workspace');
        const props = await loadProjectWorkspace(
          userId,
          organizationId,
          projectId,
        );
        return props ? await serialize(props) : deny(403);
      }
      case 'operations': {
        const { loadExecution } =
          await import('../../../dashboard/operations/execution-data');
        const data = await loadExecution(userId, organizationId);
        return data ? await serialize(data) : deny(403);
      }
      case 'project_execution_members':
      case 'execution_plans':
      case 'work_packages':
      case 'project_milestones':
      case 'project_tasks':
      case 'inventory_lots':
      case 'inventory_lot_costs':
      case 'inventory_movements':
      case 'inventory_counts':
      case 'material_issue_request_items':
      case 'task_dependencies':
      case 'subcontractor_work_order_costs':
      case 'work_measurement_costs':
      case 'project_execution_events':
      case 'execution_plan_revisions':
      case 'inventory_locations':
      case 'material_issue_requests':
      case 'inventory_transactions':
      case 'vendor_execution_profiles':
      case 'subcontractor_work_orders':
      case 'work_measurements':
      case 'inspection_templates':
      case 'project_inspections':
      case 'project_snags':
      case 'handover_templates':
      case 'handover_records': {
        const { loadRegister } =
          await import('../../../dashboard/operations/workspace-data');
        const result = await loadRegister(name, userId, organizationId);
        if (!result) return deny(403);
        return await serialize(result);
      }
      case 'employees': {
        if (!has('team.manage')) return deny(403);
        const { employeeRepository } =
          await import('../../../dashboard/employees/service');
        const { indiaMonth } =
          await import('../../../dashboard/employees/india-month');
        const payrollMonth = indiaMonth();
        const repo = employeeRepository(client);
        const [staff, attendance] = await Promise.all([
          repo.list(organizationId),
          repo.attendance(organizationId, payrollMonth),
        ]);
        const canViewSalary = has('payment.view');
        const employees = staff.map((person) => ({
          id: person.id,
          code: person.code,
          name: person.name,
          role: person.role,
          department: person.department,
          phone: person.phone,
          email: person.email,
          address: person.address,
          city: person.city,
          workLocation: person.workLocation,
          dateOfBirth: person.dateOfBirth,
          joiningDate: person.joiningDate,
          emergencyName: person.emergencyName,
          emergencyPhone: person.emergencyPhone,
          status: person.status,
          salaryType: person.salaryType,
          salary: canViewSalary ? person.salary : null,
          documents: person.documents.map((doc) => ({
            id: doc.id,
            kind: doc.kind,
            verification: doc.verification,
            uploadedAt: doc.uploadedAt,
            fileName: 'Protected document',
          })),
        }));
        return await serialize({
          employees,
          employeeIds: employees.map((employee) => employee.id),
          attendance,
          payrollMonth,
          canViewSalary,
        });
      }
      case 'orders': {
        const { loadOrders } =
          await import('../../../dashboard/marketplace/orders/workspace-data');
        const data = await loadOrders();
        if (
          !data ||
          data.userId !== userId ||
          data.organizationId !== organizationId
        )
          return deny(403);
        return await serialize({ orders: data.orders });
      }
      case 'rates': {
        const { loadRates } =
          await import('../../../dashboard/pricing/construction/workspace-data');
        const data = await loadRates();
        if (data.org !== organizationId || data.userId !== userId)
          return deny(403);
        return await serialize({ rates: data.rates, canManagePrice: false });
      }
      case 'ratecard': {
        const { loadRateCard } =
          await import('../../../dashboard/execution/boq/pricing/workspace-data');
        const data = await loadRateCard();
        if (data.org !== organizationId || data.userId !== userId)
          return deny(403);
        return await serialize({ ...data.props, canEdit: false });
      }
      case 'packages': {
        const { loadPackageLibrary } =
          await import('../../../dashboard/quotations/packages/workspace-data');
        const data = await loadPackageLibrary();
        if (data.org !== organizationId || data.userId !== userId)
          return deny(403);
        return await serialize({ ...data.props, canManage: false });
      }
      case 'marketplace': {
        const { loadMarketplace } =
          await import('../../../dashboard/marketplace/workspace-data');
        const data = await loadMarketplace({});
        if (
          !data ||
          data.organizationId !== organizationId ||
          data.userId !== userId
        )
          return deny(403);
        return await serialize({ ...data, canOrder: false });
      }
      case 'shared':
      case 'quotations': {
        // Older installed APKs expect the page-shaped payload. The packaged
        // indexed directory explicitly negotiates its complete-record format.
        if (
          name === 'quotations' &&
          q.get('format') === 'quotation-directory-v1'
        ) {
          const result = await loadQuotationDirectory();
          if (
            !result ||
            result.userId !== userId ||
            result.organizationId !== organizationId ||
            result.data.organizationId !== organizationId ||
            !result.data.directoryComplete
          )
            return deny(403);
          return await serialize(result.data, {
            searchAction: '/dashboard/quotations',
            searchPlaceholder: 'Search quotations...',
          });
        }
        const { organization, props } = await loadQuotations(
          name === 'shared'
            ? { searchParams: Promise.resolve({ status: 'shared' }) }
            : requestData,
        );
        return await serialize(
          { organization, props },
          {
            searchAction: '/dashboard/quotations',
            searchPlaceholder: 'Search quotations...',
          },
        );
      }
      case 'dashboard': {
        const data = await loadDashboard(requestData);
        return data ? await serialize(data.props, data.shell) : deny(403);
      }
      case 'sites': {
        const { loadSites } =
          await import('../../../dashboard/projects/mobile-site');
        const props = await loadSites(userId, organizationId);
        return props ? await serialize(props) : deny(403);
      }
      case 'projects': {
        const data = await loadProjects(requestData);
        return await serialize(data.props, data.shell);
      }
      case 'leads': {
        const { props, shell } = await loadLeads(
          request.headers.get('X-Device-Directory') === '1'
            ? {
                ...requestData,
                mobileScope,
                ...(request.headers.get('X-Device-Activities') === '1'
                  ? { includeActivities: true }
                  : {}),
              }
            : requestData,
        );
        return await serialize({ ...props, asOf: undefined }, shell);
      }
      case 'boq': {
        const { props } = await loadBoq(requestData);
        return props.canViewCost ? await serialize(props) : deny(403);
      }
      case 'cutlist': {
        if (!has('lead.view', 'crm') || !has('project.view', 'projects'))
          return deny(403);
        const data = await interiorWorkspaceData();
        if (data.org !== organizationId || data.userId !== userId)
          return deny(403);
        return await serialize(data);
      }
      case 'finance':
      case 'gst':
      case 'salaries':
      case 'payments':
      case 'expenses': {
        const tab = name === 'finance' ? 'invoices' : name;
        const data = await loadFinanceOverview({
          ...(tab === 'gst' &&
          request.headers.get('X-Device-GST-History') === '1'
            ? { saveGstHistory: true }
            : {}),
          searchParams: Promise.resolve({ tab }),
        });
        if (
          !data.props ||
          data.orgId !== organizationId ||
          data.userId !== userId ||
          data.props.tab !== tab
        )
          return deny(403);
        if (tab === 'salaries') {
          if (!data.props.canPayments || !has('payment.view')) return deny(403);
          const { salaryLedger } =
            await import('../../../dashboard/finance/salary-service');
          const { salarySnapshot, salaryMonth } =
            await import('../../../dashboard/finance/salary-snapshot');
          const selected = salaryMonth();
          const rows = await salaryLedger(client).list(
            organizationId,
            selected + '-01',
          );
          const { bottomNav, period, canPayments } = data.props;
          return await serialize({
            tab,
            bottomNav,
            period,
            canPayments,
            ledger: salarySnapshot(rows, selected),
          });
        }
        if (tab === 'payments') {
          if (!data.props.canPayments) return deny(403);
          const { loadReceipts } =
            await import('../../../dashboard/finance/receipt-data');
          const ledger = await loadReceipts(userId, organizationId);
          if (!ledger) return deny(403);
          const { bottomNav, period, canPayments } = data.props;
          return await serialize({
            tab,
            bottomNav,
            period,
            canPayments,
            ledger,
          });
        }
        if (tab === 'gst') {
          if (!data.props.gstReports) return deny(503);
          const { bottomNav, period, gstReports, gstFrom, gstTo, gstInvalid } =
            data.props;
          return await serialize({
            tab,
            bottomNav,
            period,
            gstReports,
            ...(data.props.gstSavedFrom
              ? { gstSavedFrom: data.props.gstSavedFrom }
              : {}),
            gstFrom,
            gstTo,
            gstInvalid,
          });
        }
        const register =
          tab === 'invoices' && inventory
            ? {
                ...data.props,
                billingIndex: (
                  await import('../../../dashboard/billing/mobile-document')
                ).billingIndex(data.billingRows, organizationId),
              }
            : data.props;
        if (data.props.canCreate && has('invoice.create')) {
          await authorization.requirePermission(
            organizationId,
            'invoice.create',
          );
          const { createGstRepository } =
            await import('@business-os/database/gst');
          const { createGstTemplatesRepository } =
            await import('@business-os/database/gst-templates');
          const gst = createGstRepository(client);
          const profile = await gst.profile(organizationId);
          if (profile) {
            const standard =
              await createGstTemplatesRepository(client).standard(
                organizationId,
              );
            const sale = tab === 'invoices';
            const stages =
              sale &&
              has('lead.view') &&
              has('lead.convert') &&
              has('project.view');
            const { invoiceStageChoices } =
              await import('../../../dashboard/billing/stage-choices');
            const { invoiceCustomerChoices } =
              await import('../../../dashboard/billing/customer-choices');
            const choices = invoiceStageChoices(
              stages ? await gst.stageOptions(organizationId) : [],
              profile.stateCode,
            );
            const customers = sale
              ? invoiceCustomerChoices(
                  await gst.invoiceCustomers(organizationId),
                  choices,
                  profile.stateCode,
                )
              : [];
            const { stateCode, legalName, address, gstin } = profile;
            const { layout, blankRows } = standard.config;
            return await serialize({
              ...register,
              billEditor: {
                profile: { stateCode, legalName, address, gstin },
                standard: {
                  name: standard.name,
                  config: { layout, blankRows },
                },
                choices,
                customers,
              },
            });
          }
        }
        return await serialize(register);
      }
      case 'reports': {
        const data = await loadReportOverview(requestData);
        if (!data.props || data.scope !== mobileScope) return deny(403);
        if (!data.props.canExport || !has('report.export'))
          return await serialize({
            ...data.props,
            canExport: false,
            saved: [],
          });
        await authorization.requirePermission(organizationId, 'report.export');
        const { createReportingRepository } =
          await import('@business-os/database/reporting');
        const { savedReportBodies } =
          await import('../../../dashboard/reports/saved-reports');
        const reporting = createReportingRepository(client, organizationId);
        const saved = await savedReportBodies(
          data.props.saved,
          data.props.allowedKinds,
          data.props.canExport,
          (id) => reporting.snapshot(id),
        );
        return await serialize({ ...data.props, saved });
      }
      case 'settings': {
        if (!has('organization.view')) return deny(403);
        const sections = settingsSections(has);
        if (request.headers.get('X-Device-Directory') !== '1')
          return await serialize({ sections });
        const beforeSettings = await loadCompanySettingsContext(organizationId);
        const [org, profile] = await Promise.all([
          repository.organization(organizationId),
          repository.propulseCompanyProfile(organizationId),
        ]);
        if (!org || org.id !== organizationId) return deny(403);
        const workflows = await client.rpc(
          'organization_industry_workflows_read' as never,
          { p_org: organizationId } as never,
        );
        const mayEdit = has('organization.manage');
        const workflowSettings = workflows.error
          ? null
          : workflowSettingsSnapshot(workflows.data, mayEdit);
        const notifications = has('notification.manage_preferences')
          ? await client
              .from('notification_preferences')
              .select('configuration,version')
              .eq('organization_id', organizationId)
              .eq('user_id', userId)
              .maybeSingle()
          : null;
        const configuration = preferenceSchema.safeParse(
          notifications?.data?.configuration ?? {},
        );
        const settings = await loadCompanySettingsContext(organizationId);
        if (JSON.stringify(beforeSettings) !== JSON.stringify(settings))
          throw new Error(
            'Company settings sources or section permissions changed during the read. Retry Settings refresh.',
          );
        return await serialize({
          organizationId,
          ...(notifications && !notifications.error && configuration.success
            ? {
                notificationSettings: {
                  owner: mobileScope,
                  version: notifications.data?.version ?? 0,
                  configuration: configuration.data,
                },
              }
            : {}),
          companySettingsAccess: settings.access,
          companySettingsSources: settings.sources,
          companySettingsTemplates: settings.templates,
          companySettingsReason: settings.reason,
          sections,
          ...(workflowSettings ? { workflowSettings } : {}),
          preferences: {
            currency: org.default_currency,
            timeZone: org.default_timezone,
            status: org.status,
            connected: sourceSchema.safeParse(profile).success,
          },
        });
      }
      case 'whatsapp': {
        const s = await whatsappContext('automation.view');
        if (
          s.userId !== userId ||
          s.organizationId !== organizationId ||
          (!s.access.manager && !s.access.line)
        )
          return deny(403);
        let lines = s.client
          .from('whatsapp_business_connections')
          .select(
            'id,business_name,verified_name,display_phone_number,phone_number_id,status',
          )
          .eq('organization_id', organizationId)
          .eq('status', 'connected')
          .order('created_at', { ascending: false });
        if (!s.access.manager) lines = lines.eq('id', s.access.line!);
        const { data, error } = await lines;
        if (error) return deny(503);
        if (!s.access.manager && !data?.length) return deny(403);
        return await serialize({
          cacheScope: JSON.stringify([organizationId, userId]),
          canManage: true,
          canManageAccounts: s.access.manager,
          connections: data.map((c) => ({
            id: c.id,
            name: c.business_name || c.verified_name || 'WhatsApp Business',
            phone: c.display_phone_number || c.phone_number_id,
            status: c.status,
          })),
        });
      }
    }
  } catch (e) {
    if (e instanceof DomainError && e.code === 'UNAUTHENTICATED')
      return deny(401);
    if (e instanceof DomainError && e.code === 'FORBIDDEN') return deny(403);
    if (
      e instanceof Error &&
      /^(NEXT_REDIRECT|NEXT_HTTP_ERROR_FALLBACK)/.test(e.message)
    )
      return deny(403);
    return deny(503);
  }
}
