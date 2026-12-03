import { redirect } from 'next/navigation';
import { executionServices } from '../service';
import { boqWorkflowVisibility } from '../../owner-workspace-navigation';
import { InteriorBoqHome } from '../interior-boq-home';

export const dynamic = 'force-dynamic';

export default async function InteriorBoqHomePage() {
  const s = await executionServices('estimate.view', true);
  const workflow = boqWorkflowVisibility(s.context);
  if (!workflow.showInterior && workflow.showConstruction)
    redirect('/dashboard/execution/boq');

  return <InteriorBoqHome />;
}
