import { z } from 'zod';
import {
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request))
      return Response.json({}, { status: 403, headers: privateHeaders });
    const input = z
      .object({
        org: z.uuid(),
        role: z.uuid(),
        line: z.union([z.uuid(), z.literal('')]),
      })
      .strict()
      .safeParse(await request.json().catch(() => null));
    const { client, organizationId } = await whatsappContext('accounts');
    if (!input.success || organizationId !== input.data.org)
      return Response.json({}, { status: 400, headers: privateHeaders });
    const { data, error } = await client.rpc('whatsapp_access_assign', {
      p_org: organizationId,
      p_role: input.data.role,
      p_line: input.data.line,
    });
    if (error || data !== true)
      return Response.json({}, { status: 409, headers: privateHeaders });
    return Response.json({ saved: true }, { headers: privateHeaders });
  } catch (error) {
    const failure = whatsappFailure(error);
    return Response.json(failure.body, {
      status: failure.status,
      headers: privateHeaders,
    });
  }
}
