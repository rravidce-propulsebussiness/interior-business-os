import { universalWhatsAppRead } from '../../../../../lib/universal-whatsapp-read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return universalWhatsAppRead(request);
}
