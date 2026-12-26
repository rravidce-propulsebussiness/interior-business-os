import type { RequestFilters } from './request-list';
import Link from 'next/link';
import { OrdersView } from './orders-view';
import { loadOrders } from './workspace-data';
export const dynamic = 'force-dynamic';

export default async function MarketplaceOrders({
  searchParams,
}: {
  searchParams: Promise<RequestFilters & { updated?: string }>;
}) {
  const params = await searchParams;
  const data = await loadOrders();
  if (!data)
    return (
      <main id="main-content" className="dashboard-shell">
        <h1>Purchase requests</h1>
        <p>Select a company first.</p>
        <Link href="/dashboard">Go to dashboard →</Link>
      </main>
    );
  return (
    <OrdersView
      orders={data.orders}
      params={params}
      updated={Boolean(params.updated)}
    />
  );
}
