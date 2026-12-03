import { redirect } from 'next/navigation';
import { executionServices } from '../service';
import { boqWorkflowVisibility } from '../../owner-workspace-navigation';
import { InteriorBoqHome } from '../interior-boq-home';

export const dynamic = 'force-dynamic';

export default async function InteriorBoqHomePage() {
  const s = await executionServices('estimate.view', true);
  const workflow = boqWorkflowVisibility(s.context);
  if (!workflow.showInterior && workflow.showConstruction)
    redirect('/dashboard/execution/boq');

  const projectsResult = await s.client
    .from('projects')
    .select('id,name,customer_id,updated_at')
    .eq('organization_id', s.org)
    .eq('removed_from_workspace', false)
    .order('updated_at', { ascending: false })
    .limit(8);
  if (projectsResult.error)
    throw new Error('Interior projects are temporarily unavailable.');

  const projects = projectsResult.data || [];
  const customerIds = [
    ...new Set(projects.map((project) => project.customer_id).filter(Boolean)),
  ];
  const customersResult = customerIds.length
    ? await s.client
        .from('customers')
        .select('id,display_name')
        .eq('organization_id', s.org)
        .in('id', customerIds)
    : { data: [], error: null };
  const customers = new Map(
    (customersResult.data || []).map((customer) => [
      customer.id,
      customer.display_name,
    ]),
  );

  return (
    <InteriorBoqHome
      recentProjects={projects.map((project) => ({
        id: project.id,
        name: project.name,
        customer: project.customer_id
          ? customers.get(project.customer_id) || ''
          : '',
        updatedAt: project.updated_at,
      }))}
    />
  );
}
