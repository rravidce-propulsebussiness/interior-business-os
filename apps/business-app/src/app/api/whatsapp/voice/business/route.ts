import { z } from 'zod';
import { publicAuthOrigin } from '@business-os/auth/origin';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import {
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import {
  credentials,
  exotelRequest,
  indianLine,
  mobile,
  openAccount,
  salesCallBody,
  sealAccount,
} from '@/lib/exotel-sales';

export const runtime = 'nodejs';
const reply = (message: string, status = 400) =>
  Response.json({ message }, { status, headers: privateHeaders });
const input = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('link'),
      account: credentials,
      phone: z
        .string()
        .max(25)
        .transform(indianLine)
        .pipe(z.string().length(12)),
    })
    .strict(),
  z
    .object({
      op: z.literal('team'),
      route: z.uuid(),
      agents: z.record(z.uuid(), mobile),
      enabled: z.boolean(),
    })
    .strict(),
  z.object({ op: z.literal('unlink') }).strict(),
  z.object({ op: z.literal('dial'), to: mobile }).strict(),
]);
const agent = z.object({
  id: z.uuid(),
  name: z.string().nullable(),
  phone: z.string().nullable(),
});
const settings = z.object({
  phone: z.string().nullable(),
  route: z.uuid().nullable(),
  enabled: z.boolean(),
  members: z.array(agent),
});
const routePath = '/api/whatsapp/voice/business/incoming?route=';

async function handle(request: Request, write: boolean) {
  const url = new URL(request.url);
  const line = z.uuid().safeParse(url.searchParams.get('line'));
  if (!line.success) return reply('Choose a connected number.');
  if (
    write &&
    (!validSameOrigin(request) ||
      !request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length') ?? 0) > 32000)
  )
    return reply('Request refused.', 403);
  const body = write
    ? input.safeParse(await request.json().catch(() => null))
    : null;
  if (body && !body.success)
    return reply('Check the account details and Indian phone numbers.');
  const value = body?.data;
  const op =
    value?.op ?? (url.searchParams.has('settings') ? 'settings' : 'status');
  const owner = op !== 'status' && op !== 'dial';
  const team = await whatsappContext(
    owner ? 'accounts' : 'automation.manage',
    line.data,
  );
  if (owner && !team.access.manager)
    return reply('Owner access required.', 403);
  const org = team.organizationId;
  const scope = org + ':' + line.data;
  const origin = publicAuthOrigin(request.url);
  const db = createOwnerProvisioningDatabase();
  const actor = { org, line: line.data, person: team.userId };
  let args;
  if (value?.op === 'link') {
    const sealed = sealAccount(value.account, scope);
    if (!(await exotelRequest(value.account).catch(() => false)))
      return reply(
        'Could not verify Exotel. Check the account SID, region and API credentials.',
        422,
      );
    args = { op, phone: value.phone, sealed };
  } else args = value ?? { op };
  const { data, error } = await db.rpc('exotel_sales', {
    p_request: { ...actor, ...args },
  });
  if (error)
    return reply(
      'Check access, the assigned agent and the customer’s contact preferences.',
      403,
    );
  if (value?.op === 'dial') {
    if (z.object({ busy: z.literal(true) }).safeParse(data).success)
      return reply('Another call was just requested. Wait 15 seconds.', 429);
    const config = z
      .object({
        sealed: z.string(),
        from: mobile,
        phone: z.string(),
        record: z.boolean(),
      })
      .parse(data);
    const account = openAccount(config.sealed, scope);
    if (
      [config.phone, config.from].includes(value.to) ||
      config.from === config.phone
    )
      return reply('Choose a different customer number.');
    const form = salesCallBody(
      config.from,
      value.to,
      config.phone,
      config.record,
      origin,
    );
    const ok = await exotelRequest(account, form).catch(() => false);
    return ok
      ? reply(
          'Answer the business call on your mobile to connect the customer.',
          202,
        )
      : reply(
          'Call not confirmed. Check the Exotel call log before retrying.',
          502,
        );
  }
  if (op === 'status')
    return Response.json(
      z.object({ available: z.boolean(), record: z.boolean() }).parse(data),
      { headers: privateHeaders },
    );
  const saved = settings.parse(data);
  return Response.json(
    {
      ...saved,
      callback: saved.route ? origin + routePath + saved.route : null,
    },
    { headers: privateHeaders },
  );
}
export async function GET(request: Request) {
  return handle(request, false).catch(() =>
    reply('Business calling is unavailable.', 403),
  );
}
export async function POST(request: Request) {
  return handle(request, true).catch(() =>
    reply(
      'Could not confirm this request. Check the business line before retrying.',
      503,
    ),
  );
}
