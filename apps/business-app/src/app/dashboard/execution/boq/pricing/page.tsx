import { loadRateCard } from './workspace-data';
import { BoqRateCard } from '../../boq-rate-card';

export const dynamic = 'force-dynamic';

export default async function BoqPricingPage() {
  const { props } = await loadRateCard();
  return <BoqRateCard {...props} />;
}
