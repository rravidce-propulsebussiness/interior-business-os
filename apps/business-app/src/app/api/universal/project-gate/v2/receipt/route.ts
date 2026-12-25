import { universalProjectGateV2 } from '../../../../../../lib/universal-project-gate-v2';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  return universalProjectGateV2(request, 'receipt');
}
