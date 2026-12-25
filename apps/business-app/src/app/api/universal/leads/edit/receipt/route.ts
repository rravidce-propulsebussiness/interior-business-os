import { universalLeadEdit } from '../../../../../../lib/universal-lead-edit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  return universalLeadEdit(request, 'receipt');
}
