import { executionServices } from '../service';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { executionModules } from '@business-os/core/execution';
import { redirect } from 'next/navigation';
import { boqWorkflowVisibility } from '../../owner-workspace-navigation';
import {
  InteriorCutlistWorkspace,
  type InteriorProjectChoice,
} from '../interior-cutlist-workspace';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; saved?: string }>;
}) {
  const query = await searchParams;
  let s: Awaited<ReturnType<typeof executionServices>>;
  try {
    s = await executionServices('estimate.view', true);
    const workflow = boqWorkflowVisibility(s.context);
    if (workflow.showConstruction && !workflow.showInterior)
      redirect('/dashboard/execution/boq');
  } catch (error) {
    // Cutlist generation is browser-local. If only the shared execution
    // metadata setup is unavailable, reopen the workspace after independently
    // verifying the signed-in user and the same estimate/projects access.
    await pageServices();
    const context = await activeOrganization();
    const workflow = boqWorkflowVisibility(context);
    if (workflow.showConstruction && !workflow.showInterior)
      redirect('/dashboard/execution/boq');
    const canView = Boolean(
      context &&
      canAccess(context, {
        organizationId: context.organizationId,
        permission: 'estimate.view',
        moduleKey: 'projects',
      }) &&
      executionModules('estimate.view').every((module) =>
        context.entitlements.includes(module),
      ),
    );
    if (!context || !canView) throw error;
    return (
      <InteriorCutlistWorkspace
        canCreate={canAccess(context, {
          organizationId: context.organizationId,
          permission: 'estimate.create',
          moduleKey: 'projects',
        })}
        projectChoices={[]}
        initialProjectId={query.project || ''}
        initialSavedKey={query.saved || ''}
      />
    );
  }
  const db = s.client;
  const [
    projectsResult,
    leadsResult,
    companyIndustriesResult,
    industriesResult,
  ] = await Promise.all([
    db
      .from('projects')
      .select('id,name,code,customer_id,industry_id')
      .eq('organization_id', s.org)
      .eq('removed_from_workspace', false)
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('leads')
      .select(
        'id,name,lead_number,phone,location,converted_project_id,industry_id',
      )
      .eq('organization_id', s.org)
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('organization_industries')
      .select('industry_id')
      .eq('organization_id', s.org),
    db.from('industries').select('id,key'),
  ]);
  const assignedIndustryIds = new Set(
    (companyIndustriesResult.data || []).map((entry) => entry.industry_id),
  );
  const interiorIndustryIds = new Set(
    (industriesResult.data || [])
      .filter(
        (industry) =>
          assignedIndustryIds.has(industry.id) &&
          (industry.key === 'interior' || industry.key === 'interior_design'),
      )
      .map((industry) => industry.id),
  );
  const legacyUnconfigured = assignedIndustryIds.size === 0;
  const isInteriorRecord = (industryId: string | null) =>
    legacyUnconfigured || interiorIndustryIds.has(industryId || '');
  const projects = (
    projectsResult.error ? [] : projectsResult.data || []
  ).filter((project) => isInteriorRecord(project.industry_id)) as {
    id: string;
    name: string;
    code: string | null;
    customer_id: string | null;
    industry_id: string | null;
  }[];
  const customerIds = projects
    .map((project) => project.customer_id)
    .filter((id): id is string => Boolean(id));
  const customersResult = customerIds.length
    ? await db
        .from('customers')
        .select('id,display_name,phone')
        .eq('organization_id', s.org)
        .in('id', [...new Set(customerIds)])
        .limit(500)
    : { data: [], error: null };
  // Project context is helpful metadata, not a prerequisite for generating a
  // factory cutlist. If RLS or a partially migrated tenant blocks an optional
  // lookup, keep the workspace usable with manual project fields.
  const customers = new Map(
    (
      (customersResult.error ? [] : customersResult.data || []) as {
        id: string;
        display_name: string;
        phone: string | null;
      }[]
    ).map((customer) => [customer.id, customer.display_name]),
  );
  const customerPhones = new Map(
    (
      (customersResult.error ? [] : customersResult.data || []) as {
        id: string;
        phone: string | null;
      }[]
    ).map((customer) => [customer.id, customer.phone || '']),
  );
  const projectChoices: InteriorProjectChoice[] = [
    ...projects.map((project) => ({
      id: project.id,
      kind: 'project' as const,
      label: `${project.name}${project.code ? ` · ${project.code}` : ''}${project.customer_id && customers.get(project.customer_id) ? ` · ${customers.get(project.customer_id)}` : ''}`,
      projectName: project.name,
      customerName: project.customer_id
        ? customers.get(project.customer_id) || ''
        : '',
      leadName: '',
      code: project.code || '',
      phone: project.customer_id
        ? customerPhones.get(project.customer_id) || ''
        : '',
      address: '',
    })),
    ...(
      (leadsResult.data || []).filter((lead) =>
        isInteriorRecord(lead.industry_id),
      ) as {
        id: string;
        name: string;
        lead_number: string | null;
        phone: string | null;
        location: string | null;
        converted_project_id: string | null;
        industry_id: string | null;
      }[]
    ).map((lead) => ({
      id: `lead:${lead.id}`,
      kind: 'lead' as const,
      label: `Lead · ${lead.name}${lead.lead_number ? ` · ${lead.lead_number}` : ''}`,
      projectName: lead.name,
      customerName: '',
      leadName: lead.name,
      code: lead.lead_number || '',
      phone: lead.phone || '',
      address: lead.location || '',
    })),
  ];
  return (
    <InteriorCutlistWorkspace
      canCreate={s.allowed('estimate.create')}
      projectChoices={projectChoices}
      initialProjectId={query.project || ''}
      initialSavedKey={query.saved || ''}
    />
  );
}
