import { interiorWorkspaceData } from '../data';
import { InteriorNewProject } from '../../interior-new-project';
import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function NewInteriorProjectPage() {
  const data = await interiorWorkspaceData();
  if (!data.canCreate) redirect('/dashboard/execution/cutlist');
  return <InteriorNewProject choices={data.choices} defaults={data.defaults} />;
}
