import 'server-only';
import { executionServices } from '../service';
import type { SupabaseClient } from '@business-os/database';
import { redirect } from 'next/navigation';
import { boqWorkflowVisibility } from '../../owner-workspace-navigation';
import { belongsToBoqService } from '../boq-service-scope';
import { DEFAULT_CUTLIST_OPTIONS } from '../interior-cutlist';
import type { InteriorSavedProject } from '../interior-project';
import type { InteriorProjectChoice } from '../interior-cutlist-workspace';

export async function interiorWorkspaceData() {
  const s = await executionServices('estimate.view', true);
  const workflow = boqWorkflowVisibility(s.context);
  if (!workflow.showInterior) redirect('/dashboard/execution/boq');
  const db = s.client as unknown as SupabaseClient;
  const [projects, leads, industries, documents, defaults] = await Promise.all([
    db
      .from('projects')
      .select('id,name,code,customer_id,industry_id,project_type')
      .eq('organization_id', s.org)
      .eq('removed_from_workspace', false)
      .eq('is_sales_prospect', false)
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('leads')
      .select(
        'id,name,lead_number,phone,location,service_type,industry_id,lifecycle',
      )
      .eq('organization_id', s.org)
      .neq('lifecycle', 'archived')
      .order('updated_at', { ascending: false })
      .limit(300),
    db.from('industries').select('id,key'),
    db
      .from('interior_cutlist_projects')
      .select('id,title,version,document,updated_at')
      .eq('organization_id', s.org)
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('interior_cutlist_defaults')
      .select('options')
      .eq('organization_id', s.org)
      .maybeSingle(),
  ]);
  if ([projects, leads, industries, documents, defaults].some((r) => r.error))
    throw new Error('Interior workspace could not be loaded. Please retry.');
  const visibleProjects = (projects.data || []).filter((p) =>
    belongsToBoqService(p, 'interior', industries.data || []),
  );
  const ids = [
    ...new Set(visibleProjects.map((p) => p.customer_id).filter(Boolean)),
  ];
  const customers = ids.length
    ? await db
        .from('customers')
        .select('id,display_name,phone')
        .eq('organization_id', s.org)
        .in('id', ids)
    : { data: [], error: null };
  if (customers.error)
    throw new Error('Interior customers could not be loaded.');
  const choices: InteriorProjectChoice[] = [
    ...visibleProjects.map((p) => {
      const customer = customers.data?.find((c) => c.id === p.customer_id);
      return {
        id: p.id,
        kind: 'project' as const,
        label: `${p.name} · ${p.code}`,
        projectName: p.name,
        customerName: customer?.display_name || '',
        leadName: '',
        code: p.code || '',
        phone: customer?.phone || '',
        address: '',
      };
    }),
    ...(leads.data || [])
      .filter((l) => belongsToBoqService(l, 'interior', industries.data || []))
      .map((l) => ({
        id: `lead:${l.id}`,
        kind: 'lead' as const,
        label: `Lead · ${l.name} · ${l.lead_number}`,
        projectName: l.name,
        customerName: '',
        leadName: l.name,
        code: l.lead_number || '',
        phone: l.phone || '',
        address: l.location || '',
      })),
  ];
  return {
    choices,
    projects: (documents.data || []) as InteriorSavedProject[],
    defaults: defaults.data?.options || DEFAULT_CUTLIST_OPTIONS,
    org: s.org,
    userId: s.context.userId,
    canCreate: s.allowed('estimate.create'),
    canEdit: s.allowed('estimate.edit'),
  };
}
