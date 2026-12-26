import { executionServices } from '../../service';
import type { SupabaseClient } from '@business-os/database';
export async function loadRateCard() {
  const s = await executionServices('estimate.view_cost', true);
  const db = s.client as unknown as SupabaseClient;
  const result = await db
    .from('construction_boq_rate_cards')
    .select('rates')
    .eq('organization_id', s.org)
    .maybeSingle();
  if (result.error) throw new Error('BOQ rates are temporarily unavailable.');
  return {
    org: s.org,
    userId: s.context.userId,
    props: {
      saved: result.data?.rates?.items || [],
      savedStructural: result.data?.rates?.structural ?? null,
      savedLengthUnit:
        result.data?.rates?.preferences?.lengthUnit === 'ft'
          ? ('ft' as const)
          : ('m' as const),
      canEdit: s.allowed('estimate.edit'),
    },
  };
}
