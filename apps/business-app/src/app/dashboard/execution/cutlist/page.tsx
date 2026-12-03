import { interiorWorkspaceData } from './data';
import { InteriorWorkspaceHome } from '../interior-workspace-home';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function InteriorCutlistPage({
  searchParams = Promise.resolve({}),
}: {
  searchParams?: Promise<{ project?: string }>;
} = {}) {
  const query = await searchParams;
  if (query.project) {
    redirect(
      `/dashboard/execution/cutlist/new?source=${encodeURIComponent(query.project)}`,
    );
  }
  const data = await interiorWorkspaceData();
  return (
    <InteriorWorkspaceHome
      projects={data.projects}
      canCreate={data.canCreate}
    />
  );
}
