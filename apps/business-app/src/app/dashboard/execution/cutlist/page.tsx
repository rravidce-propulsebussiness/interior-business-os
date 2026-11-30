import { executionServices } from '../service';
import {
  InteriorCutlistWorkspace,
  type InteriorProjectChoice,
} from '../interior-cutlist-workspace';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistPage() {
  const s = await executionServices('estimate.view', true);
  const db = s.client;
  const [projectsResult, leadsResult] = await Promise.all([
    db
      .from('projects')
      .select('id,name,code,customer_id')
      .eq('organization_id', s.org)
      .eq('removed_from_workspace', false)
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('leads')
      .select('id,name,lead_number,phone,location,converted_project_id')
      .eq('organization_id', s.org)
      .order('updated_at', { ascending: false })
      .limit(300),
  ]);
  if (projectsResult.error || leadsResult.error)
    throw new Error('Interior project context could not be loaded.');
  const projects = (projectsResult.data || []) as {
    id: string;
    name: string;
    code: string | null;
    customer_id: string | null;
  }[];
  const customerIds = projects
    .map((project) => project.customer_id)
    .filter((id): id is string => Boolean(id));
  const customersResult = customerIds.length
    ? await db
        .from('customers')
        .select('id,display_name,phone,billing_address')
        .eq('organization_id', s.org)
        .in('id', [...new Set(customerIds)])
        .limit(500)
    : { data: [], error: null };
  if (customersResult.error)
    throw new Error('Interior customer context could not be loaded.');
  const customers = new Map(
    ((customersResult.data || []) as { id: string; display_name: string; phone: string | null; billing_address: unknown }[]).map(
      (customer) => [customer.id, customer.display_name],
    ),
  );
  const projectChoices: InteriorProjectChoice[] = [
    ...projects.map((project) => ({
      id: project.id,
      kind: 'project' as const,
      label: `${project.name}${project.code ? ` · ${project.code}` : ''}${project.customer_id && customers.get(project.customer_id) ? ` · ${customers.get(project.customer_id)}` : ''}`,
      projectName: project.name,
      customerName: project.customer_id ? customers.get(project.customer_id) || '' : '',
      leadName: '',
      code: project.code || '',
      phone: project.customer_id ? String(((customersResult.data || []) as { id: string; phone: string | null }[]).find((customer) => customer.id === project.customer_id)?.phone || '') : '',
      address: '',
    })),
    ...((leadsResult.data || []) as {
      id: string;
      name: string;
      lead_number: string | null;
      phone: string | null;
      location: string | null;
      converted_project_id: string | null;
    }[]).map((lead) => ({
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
    />
  );
}
