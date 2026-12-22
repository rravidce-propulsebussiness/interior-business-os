import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createMarketplaceRepository } from '@business-os/database/marketplace';
export async function loadMarketplace(params: {
  industry?: string;
  q?: string;
}) {
  const { authorization, repository, client } = await pageServices();
  const context = await activeOrganization();
  const industries = await repository.industries();
  if (!context) return null;
  await authorization.requirePermission(
    context.organizationId,
    'purchase.view',
  );
  const industryId = industries.some((item) => item.id === params.industry)
    ? params.industry
    : undefined;
  const query = params.q?.trim().slice(0, 80) || '';
  const marketplace = createMarketplaceRepository(client);
  const products = await marketplace.catalog(
    context.organizationId,
    industryId,
    query,
  );
  const canOrder = context.grants.some(
    (grant) =>
      grant.permission === 'purchase.manage' &&
      grant.scope.kind === 'organization',
  );
  const currency = (await repository.organization(context.organizationId))
    .default_currency;

  return {
    organizationId: context.organizationId,
    userId: context.userId,
    industries: industries.map(({ id, name }) => ({ id, name })),
    products,
    query,
    industryId,
    currency,
    canOrder,
  };
}
