import { incomingWhatsAppCall } from '../../../../../lib/whatsapp-calling-read';
import { privateHeaders, whatsappContext } from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { organizationId, access } = await whatsappContext();
    const call = await incomingWhatsAppCall(organizationId, access.line);
    return Response.json({ call }, { headers: privateHeaders });
  } catch (error) {
    const failure = whatsappFailure(error);
    return Response.json(failure.body, {
      status: failure.status,
      headers: privateHeaders,
    });
  }
}
