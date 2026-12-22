import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { loadQuotationStudio } from './[id]/studio/studio-data';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const permissionKeys = [
  'view',
  'edit',
  'price',
  'share',
  'create',
  'discount',
] as const;
const actionKeys = ['customBrand', 'interiorLine', 'interiorPackage'] as const;

/** A directory grant cannot authorize a saved revision's editor. Each revision
 * carries its own exact scope, state, version and current permission mask. */
export async function loadQuotationWorkspace(
  userId: string,
  organizationId: string,
  revisionId: string,
) {
  if (!uuid.test(revisionId)) return null;
  const context = await activeOrganization();
  if (context?.userId !== userId || context.organizationId !== organizationId)
    return null;
  const result = await loadQuotationStudio(revisionId);
  if (
    !result ||
    result.userId !== userId ||
    result.organizationId !== organizationId ||
    result.data.organizationId !== organizationId ||
    result.data.revisionId !== revisionId ||
    !uuid.test(result.data.quotationId) ||
    !Number.isSafeInteger(result.data.revisionVersion) ||
    result.data.revisionVersion < 1 ||
    !['draft', 'issued'].includes(result.data.revisionStatus) ||
    result.data.permissions.view !== true ||
    Object.keys(result.data.permissions).length !== permissionKeys.length ||
    permissionKeys.some(
      (key) => typeof result.data.permissions[key] !== 'boolean',
    ) ||
    !result.data.quotationActions ||
    Object.keys(result.data.quotationActions).length !== actionKeys.length ||
    actionKeys.some(
      (key) => typeof result.data.quotationActions?.[key] !== 'boolean',
    )
  )
    return null;
  const data = { ...result.data, organizationId };
  return {
    access: {
      organizationId,
      revisionId,
      quotationId: data.quotationId,
      revisionVersion: data.revisionVersion,
      revisionStatus: data.revisionStatus,
      permissions: data.permissions,
      quotationActions: data.quotationActions,
    },
    details: [{ id: revisionId, data }],
  };
}
