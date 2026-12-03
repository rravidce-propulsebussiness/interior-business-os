import { interiorWorkspaceData } from '../data';
import { InteriorNewProject } from '../../interior-new-project';
import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function NewInteriorProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>;
}) {
  const data = await interiorWorkspaceData();
  if (!data.canCreate) redirect('/dashboard/execution/cutlist');
  const query = await searchParams;
  return (
    <InteriorNewProject
      choices={data.choices}
      defaults={data.defaults}
      initialChoice={query.source || ''}
    />
  );
}
