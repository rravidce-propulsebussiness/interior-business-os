import { universalProjectGateProjects } from '../../../../../lib/universal-project-gate-projects';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return universalProjectGateProjects(request);
}
