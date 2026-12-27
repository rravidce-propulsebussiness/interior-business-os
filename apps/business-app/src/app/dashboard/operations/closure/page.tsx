import { operationsServices } from '../service';
import { ProjectRequired } from '../project-required';
import { ClosureView } from './closure-view';

export default async function Closure({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const { project } = await searchParams;
  const s = await operationsServices('execution.view', true);
  if (!project) return <ProjectRequired view="Project completion review" />;
  const report = await s.operations.closure(project);
  return <ClosureView project={project} report={report} />;
}
