import { catalogPage } from '../../catalog/access';
import { pageServices } from '@business-os/auth/server';
import { createConstructionRatesRepository } from '@business-os/database/construction-rates';
export async function loadRates() {
  const { org, userId, canManagePrice } = await catalogPage(true);
  const { client } = await pageServices();
  const rates = await createConstructionRatesRepository(client).list(org);
  return { org, userId, rates, canManagePrice };
}
