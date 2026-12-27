import { universalLeadCreate } from '../../../../../../lib/universal-lead-create';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  return universalLeadCreate(request, 'receipt');
}
