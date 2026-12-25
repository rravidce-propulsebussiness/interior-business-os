import { universalCallingRead } from '../../../../../lib/universal-calling-read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return universalCallingRead(request);
}
