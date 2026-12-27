import { OwnerShell } from '../owner-shell';
import { ProjectsDirectory } from './project-v2-list';
import { loadProjects } from './workspace-data';
import '../owner-dashboard.css';
import './project-v2.css';
export const dynamic = 'force-dynamic';
export default async function ProjectsPage(
  request: Parameters<typeof loadProjects>[0],
) {
  const model = await loadProjects(request);

  const { shell, props } = model;

  return (
    <OwnerShell {...shell}>
      <ProjectsDirectory {...props} />
    </OwnerShell>
  );
}
