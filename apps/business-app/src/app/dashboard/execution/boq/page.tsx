import { BoqWorkspace } from '../boq-workspace';
import { loadBoq } from './workspace-data';

export const dynamic = 'force-dynamic';
export default async function ManualBoqPage(
  request: Parameters<typeof loadBoq>[0],
) {
  const model = await loadBoq(request);

  const { props } = model;

  return <BoqWorkspace {...props} />;
}
