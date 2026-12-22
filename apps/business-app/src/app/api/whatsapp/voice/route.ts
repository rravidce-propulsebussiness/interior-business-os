import { createHash, randomUUID } from 'node:crypto';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { z } from 'zod';
import {
  privateHeaders,
  whatsappContext,
  validSameOrigin,
} from '@/lib/whatsapp-cloud';
import {
  maxVoiceBytes,
  voiceFeatures,
  voiceSession,
  voiceType,
} from '@/lib/whatsapp-voice';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const runtime = 'nodejs';
const bucket = 'business-os-private-voice';
const fileName = /^(sim|whatsapp)-[0-9]{4}-[0-9a-f-]{36}$/;
const reply = (message: string, status = 400) =>
  Response.json({ message }, { status, headers: privateHeaders });
function failed(error: unknown) {
  const result = whatsappFailure(error);
  return Response.json(result.body, {
    status: result.status,
    headers: privateHeaders,
  });
}
async function scope(request: Request, owner = false) {
  const line = z.uuid().parse(new URL(request.url).searchParams.get('line'));
  const { organizationId, access, userId, client } = await whatsappContext(
    owner ? 'accounts' : 'automation.manage',
    line,
  );
  const check = await client
    .from('whatsapp_business_connections')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', line)
    .eq('status', 'connected')
    .maybeSingle();
  if (!check.data) return null;
  const call = new URL(request.url).searchParams.get('call')?.slice(0, 256);
  const policy = await client.rpc('whatsapp_recording_policy', {
    p_org: organizationId,
    p_line: line,
    p_options: call
      ? { call, notice: new URL(request.url).searchParams.get('notice') ?? '' }
      : {},
  });
  const options = z
    .object({ record: z.boolean(), autoStart: z.boolean() })
    .safeParse(policy.data);
  const settings = options.success
    ? options.data
    : { record: false, autoStart: false };
  const workspace = request.headers.get('x-workspace-scope');
  if (workspace && workspace !== userId + ':' + organizationId) return null;
  return {
    line,
    organizationId,
    owner: access.manager,
    userId,
    client,
    features: {
      ...voiceFeatures(organizationId, line, process.env),
      ...settings,
    },
    path: organizationId + '/' + line + '/',
  };
}
export async function PATCH(request: Request) {
  try {
    if (!validSameOrigin(request)) return reply('Origin denied.', 403);
    const team = await scope(request, true);
    if (!team?.owner) return reply('Owner access required.', 403);
    const body = z
      .object({ enabled: z.boolean() })
      .strict()
      .safeParse(await request.json());
    if (!body.success) return reply('Select a recording preference.');
    const { data, error } = await team.client.rpc('whatsapp_recording_policy', {
      p_org: team.organizationId,
      p_line: team.line,
      p_options: body.data,
    });
    if (error) return reply('Recording preference could not be saved.', 503);
    return Response.json(data, { headers: privateHeaders });
  } catch (error) {
    return failed(error);
  }
}
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const file = url.searchParams.get('file');
    const list = url.searchParams.has('list');
    const team = await scope(request, !!file || list);
    if (!team) return reply('Number unavailable.', 403);
    if (!list && !file)
      return Response.json(team.features, { headers: privateHeaders });
    const storage = createOwnerProvisioningDatabase().storage;
    const info = await storage.getBucket(bucket);
    if (info.data?.public || !info.data)
      return info.error &&
        !file &&
        String(info.error.message).toLowerCase().includes('not found')
        ? Response.json([], { headers: privateHeaders })
        : reply('Private recordings unavailable.', 503);
    const store = storage.from(bucket);
    if (file) {
      if (!fileName.test(file)) return reply('Unknown recording.');
      const { data } = await store.download(team.path + file);
      if (!data || !data.type.startsWith('audio/'))
        return reply('Recording unavailable.', 404);
      return new Response(data, {
        headers: {
          ...privateHeaders,
          'Content-Type': data.type,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    }
    const result = await store.list(team.path.slice(0, -1), {
      limit: 100,
      sortBy: { column: 'created_at', order: 'desc' },
    });
    if (result.error) return reply('Cannot list recordings.', 503);
    return Response.json(
      result.data
        .filter((row) => fileName.test(row.name))
        .map((row) => ({ name: row.name, created: row.created_at })),
      { headers: privateHeaders },
    );
  } catch (error) {
    return failed(error);
  }
}
const outgoing = z
  .object({
    mode: z.literal('followup'),
    consent: z.literal(true),
    phone: z.string().regex(/^91[6-9]\d{9}$/),
  })
  .strict();
const ai = z
  .object({
    mode: z.enum(['agent', 'assist']),
    consent: z.literal(true),
    call: z.string().min(1).max(256),
    sdp: z.string().startsWith('v=0').max(32000),
  })
  .strict();
export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request)) return reply('Origin denied.', 403);
    const team = await scope(request);
    if (!team) return reply('Number unavailable.', 403);
    const { organizationId, line, features, userId } = team;
    const db = createOwnerProvisioningDatabase();
    const type = request.headers.get('content-type') ?? '';
    const size = Number(request.headers.get('content-length') ?? 0);
    if (type.startsWith('audio/')) {
      const source = request.headers.get('X-Voice-Source');
      const announced =
        source === 'whatsapp' &&
        request.headers.get('X-Recording-Notice') === 'quality-v1';
      if (
        !features.record ||
        (!announced &&
          request.headers.get('X-Recording-Consent') !== 'confirmed')
      )
        return reply('Recording disabled or notice missing.', 403);
      let number = request.headers.get('X-Voice-Number') ?? '';
      if (source === 'whatsapp') {
        const call = await db
          .from('whatsapp_calls')
          .select('customer_wa_id')
          .eq('organization_id', organizationId)
          .eq('connection_id', line)
          .eq('assigned_user_id', userId)
          .eq('provider_call_id', request.headers.get('X-Voice-Call') ?? '')
          .maybeSingle();
        if (!call.data) return reply('Call not assigned to you.', 403);
        number = call.data.customer_wa_id;
      } else if (source !== 'sim' || !team.owner)
        return reply('Owner access required.', 403);
      if (!/^[1-9]\d{7,14}$/.test(number))
        return reply('Enter a number with country code.');
      if (size <= 0 || size > maxVoiceBytes)
        return reply('Choose an audio file up to 16 MB.', 413);
      const bytes = Buffer.from(await request.arrayBuffer());
      const contentType = voiceType(bytes);
      if (!contentType || bytes.length > maxVoiceBytes)
        return reply('Unsupported audio file.', 415);
      let info = await db.storage.getBucket(bucket);
      if (!info.data) {
        await db.storage.createBucket(bucket, {
          public: false,
          fileSizeLimit: maxVoiceBytes,
          allowedMimeTypes: [
            'audio/mpeg',
            'audio/wav',
            'audio/mp4',
            'audio/ogg',
            'audio/webm',
          ],
        });
        info = await db.storage.getBucket(bucket);
      }
      if (!info.data || info.data.public)
        return reply('Private storage unavailable.', 503);
      // Bind a retry to the same authorized call, account and exact audio.
      // Older clients keep a random name for each independent upload.
      const part = request.headers.get('X-Voice-Part');
      let identifier: string = randomUUID();
      if (part && announced) {
        if (!z.uuid().safeParse(part).success)
          return reply('Invalid recording part.', 400);
        const id = createHash('sha256')
          .update(
            JSON.stringify([userId, request.headers.get('X-Voice-Call'), part]),
          )
          .update(bytes)
          .digest('hex')
          .slice(0, 32);
        identifier = [
          id.slice(0, 8),
          id.slice(8, 12),
          id.slice(12, 16),
          id.slice(16, 20),
          id.slice(20),
        ].join('-');
      }
      const key =
        team.path + source + '-' + number.slice(-4) + '-' + identifier;
      const result = await db.storage.from(bucket).upload(key, bytes, {
        contentType,
        upsert: false,
        metadata: {
          ...(announced
            ? { recordingNotice: 'quality-v1', recordedBy: userId }
            : {
                consentConfirmedBy: userId,
                consentConfirmedAt: new Date().toISOString(),
              }),
          call: request.headers.get('X-Voice-Call') ?? '',
        },
      });
      if (result.error && part && announced) {
        const existing = await db.storage.from(bucket).download(key);
        if (
          !existing.error &&
          existing.data?.size === bytes.length &&
          Buffer.from(await existing.data.arrayBuffer()).equals(bytes)
        )
          return reply('Recording saved.', 201);
      }
      return result.error
        ? reply('Could not save recording.', 503)
        : reply('Recording saved.', 201);
    }
    if (!type.startsWith('application/json') || size > 40000)
      return reply('Invalid request.');
    const input = await request.json().catch(() => null);
    const follow = outgoing.safeParse(input);
    if (follow.success) {
      if (!features.cloud || !team.owner)
        return reply('Cloud calling is disabled.', 403);
      const { phone } = follow.data;
      const contact = await db
        .from('whatsapp_contacts')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('connection_id', line)
        .eq('wa_id', phone)
        .is('opted_out_at', null)
        .maybeSingle();
      if (!contact.data)
        return reply('Use an existing contact who requested a follow-up.', 403);
      const env = process.env;
      const host =
        env.EXOTEL_REGION === 'singapore'
          ? 'api.exotel.com'
          : 'api.in.exotel.com';
      const auth = Buffer.from(
        env.EXOTEL_KEY + ':' + env.EXOTEL_TOKEN,
      ).toString('base64');
      const response = await fetch(
        'https://' +
          host +
          '/v1/Accounts/' +
          env.EXOTEL_SID +
          '/Calls/connect.json',
        {
          method: 'POST',
          redirect: 'error',
          headers: { Authorization: 'Basic ' + auth },
          body: new URLSearchParams({
            From: '+' + phone,
            CallerId: env.EXOTEL_PHONE!,
            Url:
              'http://my.exotel.com/' +
              env.EXOTEL_SID +
              '/exoml/start_voice/' +
              env.EXOTEL_FLOW_ID,
          }),
          signal: AbortSignal.timeout(12000),
        },
      );
      const result = await response.json().catch(() => null);
      return response.ok && result?.Call?.Sid
        ? reply('Follow-up requested.', 202)
        : reply('Check the provider call log before retrying.', 502);
    }
    const session = ai.safeParse(input);
    if (!features.assist || !session.success)
      return reply('AI unavailable or consent missing.', 403);
    const { call, sdp, mode } = session.data;
    const active = await db
      .from('whatsapp_calls')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('connection_id', line)
      .eq('provider_call_id', call)
      .eq('assigned_user_id', userId)
      .is('ended_at', null)
      .maybeSingle();
    if (!active.data) return reply('An active assigned call is required.', 403);
    const form = new FormData();
    form.set('sdp', sdp);
    form.set('session', JSON.stringify(voiceSession(mode)));
    const res = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: form,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return reply('Voice assistant unavailable.', 502);
    return new Response(await res.text(), {
      headers: { ...privateHeaders, 'Content-Type': 'application/sdp' },
    });
  } catch (error) {
    return failed(error);
  }
}
