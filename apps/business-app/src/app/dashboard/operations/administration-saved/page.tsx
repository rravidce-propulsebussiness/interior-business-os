import { activeOrganization, pageServices } from '@business-os/auth/server';
import { notFound } from 'next/navigation';
import { operationAdminAccessSchema } from '../operation-admin-model';
import { OperationAdminRecovery } from '../operation-admin-recovery';
export default async function AdministrationSaved() {
  const active = await activeOrganization();
  if (!active) notFound();
  const { client } = await pageServices();
  const { data, error } = await client.rpc('operation_admin_access_context', {
    p_org: active.organizationId,
  });
  const checked = operationAdminAccessSchema.safeParse(data);
  if (
    error ||
    !checked.success ||
    checked.data.actorId !== active.userId ||
    checked.data.organizationId !== active.organizationId
  )
    notFound();
  return (
    <OperationAdminRecovery
      owner={`${active.userId}:${active.organizationId}`}
    />
  );
}
