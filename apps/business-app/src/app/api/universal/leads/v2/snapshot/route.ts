import { universalLeadReadV2Snapshot } from '../../../../../../lib/universal-lead-read-v2';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return universalLeadReadV2Snapshot(request);
}
