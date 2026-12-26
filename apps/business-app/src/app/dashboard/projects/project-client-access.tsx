import 'server-only';
import { loadProjectClientAccess } from './project-client-access-data';
import { ProjectClientAccessView } from './project-client-access-view';

export async function ProjectClientAccess({
  projectId,
  customerId,
}: {
  projectId: string;
  customerId: string | null;
}) {
  const data = await loadProjectClientAccess({ projectId, customerId });
  return <ProjectClientAccessView data={data} />;
}
