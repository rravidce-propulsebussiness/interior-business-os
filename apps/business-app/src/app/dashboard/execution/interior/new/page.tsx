import { redirect } from 'next/navigation';
import { executionServices } from '../../service';
import { boqWorkflowVisibility } from '../../../owner-workspace-navigation';
import { InteriorProjectPicker } from '../../interior-project-picker';
import type { InteriorProjectChoice } from '../../interior-cutlist-workspace';

export const dynamic = 'force-dynamic';

export default async function NewInteriorProjectPage() {
  const s = await executionServices('estimate.view', true);
  const workflow = boqWorkflowVisibility(s.context);
  if (!workflow.showInterior && workflow.showConstruction)
    redirect('/dashboard/execution/boq');

  const [
    projectsResult,
    leadsResult,
    companyIndustriesResult,
    industriesResult,
  ] = await Promise.all([
    s.client
      .from('projects')
      .select('id,name,code,customer_id,industry_id')
      .eq('organization_id', s.org)
      .eq('removed_from_workspace', false)
      .order('updated_at', { ascending: false })
      .limit(300),
    s.client
      .from('leads')
      .select('id,name,lead_number,phone,location,industry_id')
      .eq('organization_id', s.org)
      .order('updated_at', { ascending: false })
      .limit(300),
    s.client
      .from('organization_industries')
      .select('industry_id')
      .eq('organization_id', s.org),
    s.client.from('industries').select('id,key'),
  ]);
  const assigned = new Set(
    (companyIndustriesResult.data || []).map((row) => row.industry_id),
  );
  const interiorIds = new Set(
    (industriesResult.data || [])
      .filter(
        (row) =>
          assigned.has(row.id) &&
          (row.key === 'interior' || row.key === 'interior_design'),
      )
      .map((row) => row.id),
  );
  const allow = (industryId: string | null) =>
    assigned.size === 0 || interiorIds.has(industryId || '');
  const projects = (projectsResult.data || []).filter((row) =>
    allow(row.industry_id),
  );
  const customersResult = projects.length
    ? await s.client
        .from('customers')
        .select('id,display_name,phone')
        .eq('organization_id', s.org)
        .in('id', [
          ...new Set(projects.map((row) => row.customer_id).filter(Boolean)),
        ])
    : { data: [], error: null };
  const customers = new Map(
    (customersResult.data || []).map((row) => [row.id, row.display_name]),
  );
  const phones = new Map(
    (customersResult.data || []).map((row) => [row.id, row.phone || '']),
  );
  const choices: InteriorProjectChoice[] = [
    ...projects.map((row) => ({
      id: row.id,
      kind: 'project' as const,
      label: `${row.name}${row.code ? ` · ${row.code}` : ''}`,
      projectName: row.name,
      customerName: customers.get(row.customer_id) || '',
      leadName: '',
      code: row.code || '',
      phone: phones.get(row.customer_id) || '',
      address: '',
    })),
    ...(leadsResult.data || [])
      .filter((row) => allow(row.industry_id))
      .map((row) => ({
        id: `lead:${row.id}`,
        kind: 'lead' as const,
        label: `Lead · ${row.name}${row.lead_number ? ` · ${row.lead_number}` : ''}`,
        projectName: row.name,
        customerName: '',
        leadName: row.name,
        code: row.lead_number || '',
        phone: row.phone || '',
        address: row.location || '',
      })),
  ];

  return <InteriorProjectPicker choices={choices} />;
}
