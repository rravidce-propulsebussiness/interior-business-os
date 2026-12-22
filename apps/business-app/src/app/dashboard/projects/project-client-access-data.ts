import 'server-only';

import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import type { ProjectClientAccessData } from './project-client-access-view';

/** Sharing belongs to this existing active client project, not a second
 * project-creation screen. The database enforces verified-email, invitation,
 * tenant and project scope; physical construction retains separate gates.
 */
export async function loadProjectClientAccess({
  projectId,
  customerId,
  organizationId,
}: {
  projectId: string;
  customerId: string | null;
  organizationId?: string;
}): Promise<ProjectClientAccessData | null> {
  if (!customerId) return null;
  const context = await activeOrganization();
  if (!context || (organizationId && context.organizationId !== organizationId))
    return null;
  const authorized = (permission: string, moduleKey: string) =>
    canAccess(context, {
      organizationId: context.organizationId,
      permission,
      moduleKey,
    });
  if (
    !authorized('project.view', 'projects') ||
    !(
      authorized('customer.manage', 'customers') ||
      authorized('customer.manage', 'crm') ||
      authorized('customer.manage', 'quotation')
    )
  )
    return null;
  const { client } = await pageServices();
  const scope = await client
    .from('projects')
    .select('id,name,customer_id,status,is_sales_prospect')
    .eq('organization_id', context.organizationId)
    .eq('id', projectId)
    .eq('customer_id', customerId)
    .eq('removed_from_workspace', false)
    .eq('is_sales_prospect', false)
    .eq('status', 'active')
    .maybeSingle();
  const project = scope.data;
  if (
    scope.error ||
    !project ||
    project.id !== projectId ||
    project.customer_id !== customerId ||
    project.status !== 'active' ||
    project.is_sales_prospect !== false
  )
    return null;
  const [customer, access] = await Promise.all([
    client
      .from('customers')
      .select('id,email,status,is_sales_prospect')
      .eq('organization_id', context.organizationId)
      .eq('id', customerId)
      .maybeSingle(),
    client.rpc('client_portal_access_list', {
      p_organization_id: context.organizationId,
      p_customer_id: customerId,
    }),
  ]);
  if (customer.data && customer.data.id !== customerId) return null;
  // Project identity and active status are checked here. client_portal_manage
  // rechecks them inside a security-definer RPC before granting any access.
  const canShare =
    !customer.error &&
    customer.data?.status === 'active' &&
    customer.data?.is_sales_prospect === false;
  const rows = (
    !access.error && Array.isArray(access.data) ? access.data : []
  ).flatMap((value) => {
    if (!value || typeof value !== 'object') return [];
    const item = value as Record<string, unknown>;
    if (item.project_id !== projectId || typeof item.email !== 'string')
      return [];
    return [
      {
        project_id: projectId,
        project_name: project.name,
        email: item.email,
        active: item.active === true,
        created_at: typeof item.created_at === 'string' ? item.created_at : '',
      },
    ];
  });
  return {
    customerId,
    customerEmail: customer.data?.email ?? '',
    projects: canShare ? [{ id: projectId, name: project.name }] : [],
    existing: rows,
    lockedProject: true,
  };
}
