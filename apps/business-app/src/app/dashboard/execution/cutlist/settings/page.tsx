import { executionServices } from '../../service';
import { InteriorCutlistSettings } from '../../interior-cutlist-settings';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistSettingsPage() {
  await executionServices('estimate.view', true);
  return <InteriorCutlistSettings />;
}
