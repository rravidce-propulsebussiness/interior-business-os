import { interiorWorkspaceData } from '../data';
import { InteriorWorkspaceHome } from '../../interior-workspace-home';
import { notFound } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function InteriorToolProjectsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId: tool } = await params;
  if (!['cutlist', 'hardware', 'boards', 'labels'].includes(tool)) notFound();
  const data = await interiorWorkspaceData();
  return (
    <InteriorWorkspaceHome
      projects={data.projects}
      canCreate={data.canCreate}
      tool={tool}
    />
  );
}
