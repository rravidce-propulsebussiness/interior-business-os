import 'server-only';
import { canAccess } from '@business-os/auth';
import { activeOrganization } from '@business-os/auth/server';
import { OwnerShell } from '../owner-shell';
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
import { loadProjectClientAccess } from './project-client-access-data';
import { ProjectClientAccessView } from './project-client-access-view';
import { projectWorkspace } from './project-v2-data';
import {
  ProjectWorkspaceView,
  type ProjectPageSlug,
} from './project-workspace-view';
export { projectPages, type ProjectPageSlug } from './project-workspace-view';

export async function ProjectV2Page({
  id,
  view,
}: {
  id: string;
  view: ProjectPageSlug;
}) {
  const data = await projectWorkspace(id);
  const organization = await activeOrganization();
  const nav = organization ? ownerWorkspaceNavigation(organization) : [];
  const clientAccess = await loadProjectClientAccess({
    projectId: data.project.id,
    customerId: data.project.customerId,
    organizationId: data.org,
  });
  return (
    <OwnerShell
      companyName={data.company}
      accountLabel={data.email.split('@')[0] || 'Company member'}
      accountEmail={data.email}
      planLabel="Business workspace"
      currentHref="/dashboard/projects"
      navigation={nav}
      search=""
      notificationsEnabled={
        organization
          ? canAccess(organization, {
              organizationId: organization.organizationId,
              permission: 'notification.view',
            })
          : false
      }
      dashboardBrand
    >
      <ProjectWorkspaceView
        data={data}
        view={view}
        navigation={nav}
        clientAccessAvailable={clientAccess !== null}
        clientAccess={<ProjectClientAccessView data={clientAccess} />}
      />
    </OwnerShell>
  );
}
