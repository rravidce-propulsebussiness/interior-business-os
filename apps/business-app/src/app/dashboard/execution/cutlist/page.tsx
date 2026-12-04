import { interiorWorkspaceData } from './data';
import { InteriorBoqHome } from '../interior-boq-home';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const query = await searchParams;
  if (query.project) {
    redirect(
      `/dashboard/execution/cutlist/new?source=${encodeURIComponent(query.project)}`,
    );
  }
  const data = await interiorWorkspaceData();
  return (
    <InteriorBoqHome projects={data.projects} canCreate={data.canCreate} />
  );
}
