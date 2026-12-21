import { z } from 'zod';
import {
  whatsappContext,
  privateHeaders,
  validSameOrigin,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';
const item = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().regex(/^[1-9]\d{7,14}$/),
  })
  .strict();
const input = z.union([
  z.object({ items: z.array(item).max(200) }).strict(),
  z.object({ offset: z.number().int().min(0).max(1000000) }).strict(),
]);
const send = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: privateHeaders });
function fail(error: unknown) {
  const result = whatsappFailure(error);
  return send(result.body, result.status);
}
export async function GET(request: Request) {
  try {
    const { organizationId, client } = await whatsappContext('automation.view');
    const search = (new URL(request.url).searchParams.get('q') ?? '')
      .trim()
      .slice(0, 120);
    const { data, error } = await client.rpc('whatsapp_phonebook', {
      p_org: organizationId,
      p_payload: { search },
    });
    if (error) return send({ message: 'Could not read phone contacts.' }, 503);
    return send(data);
  } catch (error) {
    return fail(error);
  }
}
export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request))
      return send({ message: 'Origin denied.' }, 403);
    const { organizationId, userId, client, access } =
      await whatsappContext('automation.view');
    if (
      request.headers.get('X-Workspace-Scope') !==
      userId + ':' + organizationId
    )
      return send({ message: 'Workspace changed.' }, 403);
    const size = Number(request.headers.get('content-length'));
    if (!Number.isSafeInteger(size) || size <= 0 || size > 200000)
      return send({ message: 'Invalid request size.' }, 413);
    const body = input.safeParse(await request.json());
    if (!body.success) return send({ message: 'Invalid phone contacts.' }, 400);
    if ('items' in body.data) {
      const { data, error } = await client.rpc('whatsapp_phonebook', {
        p_org: organizationId,
        p_payload: { items: body.data.items },
      });
      return error
        ? send({ message: 'Contact sync failed.' }, 503)
        : send(data);
    }
    const offset = body.data.offset;
    const lines = await client
      .from('whatsapp_business_connections')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('status', 'connected');
    if (lines.error) return send({ message: 'Connections unavailable.' }, 503);
    const ids = lines.data
      .map((row) => row.id)
      .filter((id) => access.manager || id === access.line);
    if (!ids.length) return send({ customers: [], more: false });
    const { data, error } = await client
      .from('whatsapp_contacts')
      .select('wa_id,display_name')
      .eq('organization_id', organizationId)
      .in('connection_id', ids)
      .is('opted_out_at', null)
      .not('display_name', 'is', null)
      .order('id')
      .range(offset, offset + 200);
    if (error) return send({ message: 'Could not load customers.' }, 503);
    return send({
      customers: data
        .slice(0, 200)
        .map((row) => ({ name: row.display_name, phone: row.wa_id })),
      more: data.length > 200,
    });
  } catch (error) {
    return fail(error);
  }
}
