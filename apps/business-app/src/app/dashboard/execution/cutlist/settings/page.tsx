import { interiorWorkspaceData } from '../data';
import { InteriorCutlistSettings } from '../../interior-cutlist-settings';
export const dynamic = 'force-dynamic';
export default async function InteriorCutlistSettingsPage() {
  const data = await interiorWorkspaceData();
  return (
    <InteriorCutlistSettings
      initialOptions={data.defaults}
      canEdit={data.canEdit}
    />
  );
}
