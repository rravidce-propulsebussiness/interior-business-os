import { universalProjectGate } from '../../../../../lib/universal-project-gate';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  return universalProjectGate(request, 'receipt');
}
