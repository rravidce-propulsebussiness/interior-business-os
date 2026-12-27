import { universalLeadSnapshot } from '../../../../../lib/universal-lead-snapshot';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return universalLeadSnapshot(request);
}
