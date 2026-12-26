import { loadOperationSnagWorkspace } from '../mobile-operation-snag-workspace';
import { PremiumIcon } from '../../premium-page';
import { RegisterView } from '../register-view';
import { notFound } from 'next/navigation';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canUseOperations } from '../access';
import { createOperationsRepository } from '@business-os/database/operations';
import { operationsEntitySchema } from '@business-os/core/operations';
import { SiteForm } from '../site-form';
import { operationDefinitions } from '@business-os/core/operations-command';
export default async function OperationsList({
  params,
  searchParams,
}: {
  params: Promise<{ entity: string }>;
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { entity } = await params,
    { project, page } = await searchParams;
  const parsed = operationsEntitySchema.safeParse(entity);
  if (!parsed.success) notFound();

  // Keep the active membership check server-side, then let the tenant-scoped
  // operations_search RPC make the authoritative permission/entitlement
  // decision. This avoids a false-negative UI preflight turning every record
  // list into the generic app error page; the RPC and table RLS still protect
  // the rows and reject callers without access.
  const { client } = await pageServices();
  const context = await activeOrganization();
  if (!context) notFound();
  const allowed = (permission: string) => canUseOperations(context, permission);
  const operations = createOperationsRepository(client, context.organizationId);
  const result = await operations.search(
    parsed.data,
    project &&
      ![
        'inventory_locations',
        'inventory_lots',
        'inventory_lot_costs',
        'inventory_counts',
        'vendor_execution_profiles',
        'inspection_templates',
        'handover_templates',
      ].includes(parsed.data)
      ? { project_id: project }
      : {},
    Number(page) || 1,
  );
  const createActions = Object.entries(operationDefinitions).filter(
    ([action, d]) =>
      (action !== 'snag_create' || !project) &&
      d.entity === entity &&
      !d.fields.some((f) => f.key === 'id') &&
      allowed(d.permission),
  );
  const snagWorkspace =
    entity === 'project_snags' && project && allowed('snag.create')
      ? await loadOperationSnagWorkspace(
          context.userId,
          context.organizationId,
          project,
        )
      : null;
  return (
    <RegisterView
      entity={entity}
      project={project}
      result={result}
      createActions={createActions}
    >
      {entity === 'project_snags' && project && allowed('snag.create') && (
        <details className="bos-add">
          <summary>
            <PremiumIcon name="plus" size={16} />
            Create snag
          </summary>
          <SiteForm
            kind="snag"
            project={project}
            snagWorkspace={snagWorkspace}
          />
        </details>
      )}
    </RegisterView>
  );
}
