import { RatesView } from './rates-view';
import { loadRates } from './workspace-data';
export const dynamic = 'force-dynamic';
export default async function ConstructionPricing() {
  const { rates, canManagePrice } = await loadRates();
  return <RatesView rates={rates} canManagePrice={canManagePrice} />;
}
