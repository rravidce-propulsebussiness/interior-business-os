import { universalAndroidRegistration } from '../../../../../lib/universal-android-registration';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return universalAndroidRegistration(request);
}
