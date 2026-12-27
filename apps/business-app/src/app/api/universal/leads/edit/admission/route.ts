import { universalLeadEditAdmission } from '../../../../../../lib/universal-lead-edit-admission';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return universalLeadEditAdmission(request);
}
