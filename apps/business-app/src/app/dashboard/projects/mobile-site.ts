import { orderedBatches } from '../../../lib/mobile-pages';
import { projectIndex } from './project-v2-data';
import { serverServices } from '@business-os/auth/server';
import { projectSiteRows } from './site-projection';

// Never invoke projectWorkspace here. Its interactive opening can initialize
// timeline records, which a read-only background refresh must not do.
export async function loadSites(userId: string, org: string) {
  const { s, user, list } = await projectIndex();
  if (s.org !== org || user.id !== userId || s.context.userId !== userId)
    return null;
  const { client } = await serverServices();
  const sites = await orderedBatches(list, async (project) => {
    const { data, error } = await client.rpc('project_site_read', {
      p_organization_id: org,
      p_project_id: project.id,
    });
    if (error?.code === '42501') return null;
    if (error) throw Error('Site refresh unavailable');
    return projectSiteRows(project.id, data);
  });
  const projects = [],
    reports = [],
    checks = [];
  for (const site of sites) {
    if (!site) continue;
    projects.push(site.project);
    reports.push(...site.reports);
    checks.push(...site.checks);
  }
  return { projects, reports, checks };
}
