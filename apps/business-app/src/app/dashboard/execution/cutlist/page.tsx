import { interiorWorkspaceData } from './data';
import { InteriorWorkspaceHome } from '../interior-workspace-home';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistPage() {
  const data = await interiorWorkspaceData();
  return (
    <InteriorWorkspaceHome
      projects={data.projects}
      canCreate={data.canCreate}
    />
  );
}
