import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createMarketplaceRepository } from '@business-os/database/marketplace';

export async function loadOrders() {
  const { authorization, client } = await pageServices();
  const context = await activeOrganization();
  if (!context) return null;
  await authorization.requirePermission(
    context.organizationId,
    'purchase.view',
  );
  const orders = await createMarketplaceRepository(client).orders(
    context.organizationId,
    'buyer',
  );

  return {
    organizationId: context.organizationId,
    userId: context.userId,
    orders: orders.map(
      ({
        id,
        createdAt,
        productName,
        sellerName,
        quantity,
        currency,
        unitPrice,
        total,
        status,
      }) => ({
        id,
        createdAt,
        productName,
        sellerName,
        quantity,
        currency,
        unitPrice,
        total,
        status,
      }),
    ),
  };
}
