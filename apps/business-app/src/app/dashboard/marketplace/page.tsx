import { loadMarketplace } from './workspace-data';
import { CatalogView } from './catalog-view';
import Link from 'next/link';
import { placeMarketplaceOrder } from './actions';

export const dynamic = 'force-dynamic';

export default async function Marketplace({
  searchParams,
}: {
  searchParams: Promise<{ industry?: string; q?: string; error?: string }>;
}) {
  const params = await searchParams;
  const data = await loadMarketplace(params);
  if (!data) {
    return (
      <main className="dashboard-shell" id="main-content">
        <h1>Material marketplace</h1>
        <p>Select a company workspace to browse business supplier rates.</p>
        <Link className="premium-link-secondary" href="/dashboard">
          Select company →
        </Link>
      </main>
    );
  }
  return (
    <CatalogView {...data} error={params.error} order={placeMarketplaceOrder} />
  );
}
