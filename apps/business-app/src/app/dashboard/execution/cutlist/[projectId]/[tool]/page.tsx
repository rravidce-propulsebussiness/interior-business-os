import { interiorWorkspaceData } from '../../data';
import { InteriorProjectEditor } from '../../../interior-project-editor';
import type { InteriorTool } from '../../../interior-workspace-home';
import { notFound } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function InteriorProjectToolPage({
  params,
}: {
  params: Promise<{ projectId: string; tool: string }>;
}) {
  const { projectId, tool } = await params;
  if (!['cabinets', 'cutlist', 'hardware', 'boards', 'labels'].includes(tool))
    notFound();
  const data = await interiorWorkspaceData();
  const project = data.projects.find((p) => p.id === projectId);
  if (!project) notFound();
  return (
    <InteriorProjectEditor
      key={`${project.id}:${project.version}:${tool}`}
      project={project}
      choices={data.choices}
      companyDefaults={data.defaults}
      org={data.org}
      canEdit={data.canEdit}
      tool={tool as InteriorTool}
    />
  );
}
