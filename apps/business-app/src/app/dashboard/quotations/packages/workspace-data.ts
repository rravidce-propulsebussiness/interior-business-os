import { catalogPage } from '../../catalog/access';
import { pageServices } from '@business-os/auth/server';
import { createConstructionRatesRepository } from '@business-os/database/construction-rates';
import { createConstructionPackagesRepository } from '@business-os/database/construction-packages';
import { createQuotationPackagesRepository } from '@business-os/database/quotation-packages';
export async function loadPackageLibrary(
  ratesRepository = createConstructionRatesRepository,
) {
  const { org, canManagePrice } = await catalogPage(true);
  const { client, repository, authorization } = await pageServices();
  const [organization, user, industries, construction, rates, configurable] =
    await Promise.all([
      repository.organization(org),
      authorization.requireAuthenticatedUser(),
      repository.industries(),
      createConstructionPackagesRepository(client).list(org),
      ratesRepository(client).list(org),
      createQuotationPackagesRepository(client)
        .list(org)
        .catch(() => null),
    ]);
  if (!organization) throw new Error('Company workspace unavailable');
  return {
    org,
    userId: user.id,
    companyName: organization.name,
    accountEmail: user.email ?? '',
    props: {
      construction,
      rates,
      other: configurable,
      industries: industries
        .filter((i) => i.status === 'active' && i.key !== 'construction')
        .map(({ key, name }) => ({ key, name })),
      canManage: canManagePrice,
      currency: organization.default_currency || 'INR',
    },
  };
}
