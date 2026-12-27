import { universalProjectGateAdmission } from '../../../../../lib/universal-project-gate-admission';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return universalProjectGateAdmission(request);
}
