import { activeOrganization } from '@business-os/auth/server';
import { notFound } from 'next/navigation';
import { StockBalancesView } from '../stock-balance-view';
import {
  loadOperationStockBalances,
  loadOperationStockWorkspace,
} from '../mobile-operation-stock-workspace';

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const query = await searchParams;
  if (
    Object.entries(query).some(
      ([key, value]) =>
        !['project', 'page'].includes(key) || typeof value !== 'string',
    ) ||
    (query.project !== undefined && !uuid.test(query.project)) ||
    (query.page !== undefined &&
      !/^(?:[1-9][0-9]{0,3}|10000)$/.test(query.page))
  )
    notFound();
  const account = await activeOrganization();
  if (!account) notFound();
  const project = query.project ?? null;
  const view = await loadOperationStockBalances(
    account.userId,
    account.organizationId,
    project,
    Number(query.page ?? '1'),
  );
  if (!view) notFound();
  // A failed or unavailable authoring source does not erase an independently
  // authorized balance page. Its controls remain held without source authority.
  const stockWorkspace =
    project === null
      ? null
      : await loadOperationStockWorkspace(
          account.userId,
          account.organizationId,
          project,
        ).catch(() => null);
  return (
    <StockBalancesView
      project={project ?? undefined}
      result={view.result}
      canConsume={view.canConsume}
      stockWorkspace={stockWorkspace}
    />
  );
}
