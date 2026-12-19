import { z } from 'zod';
import { DomainError } from '@business-os/shared';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import {
  whatsappContext,
  privateHeaders as headers,
} from '@/lib/whatsapp-cloud';
import { GET as fetchMedia } from '../../whatsapp/media/route';
import { mediaRef } from '../../../../lib/mobile-chat';
const query = z.object({ connectionId: z.uuid(), messageId: z.uuid() });
const bucket = 'business-chat-files';
const max = 16 * 1024 * 1024;
const fail = (status: number) => Response.json({}, { status, headers });
const serve = (file: Blob, stored: boolean) =>
  new Response(file, {
    headers: {
      ...headers,
      'Content-Type': file.type || 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'X-Cloud-Copy': stored ? 'yes' : 'no',
    },
  });
export async function GET(request: Request) {
  try {
    const parsed = query.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) return fail(400);
    const { connectionId, messageId } = parsed.data;
    const {
      organizationId: org,
      userId,
      client,
    } = await whatsappContext('automation.view');
    if (request.headers.get('X-Workspace-Scope') !== userId + ':' + org)
      return fail(403);
    const message = await client
      .from('whatsapp_messages')
      .select('body,message_type')
      .eq('organization_id', org)
      .eq('connection_id', connectionId)
      .eq('id', messageId)
      .maybeSingle();
    if (message.error) return fail(503);
    if (!message.data) return fail(404);
    const media = mediaRef(message.data.message_type, message.data.body);
    if (!media) return fail(404);
    const storage = createOwnerProvisioningDatabase().storage;
    const key = [org, connectionId, messageId].join('/');
    const saved = await storage.from(bucket).download(key);
    if (saved.data?.size) return serve(saved.data, true);
    const url = new URL('/api/whatsapp/media', request.url);
    url.searchParams.set('connectionId', connectionId);
    url.searchParams.set('mediaId', media.id);
    const remote = await fetchMedia(new Request(url));
    if (!remote.ok || !remote.body) return fail(remote.status || 502);
    const reader = remote.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > max) {
        await reader.cancel();
        return fail(413);
      }
      chunks.push(new Uint8Array(part.value));
    }
    if (!size) return fail(404);
    const file = new Blob(chunks, {
      type:
        remote.headers.get('content-type')?.split(';')[0] ||
        'application/octet-stream',
    });
    try {
      let info = await storage.getBucket(bucket);
      if (!info.data) {
        await storage.createBucket(bucket, {
          public: false,
          fileSizeLimit: max,
        });
        info = await storage.getBucket(bucket);
      }
      if (info.data?.public !== false) return serve(file, false);
      const stored = await storage
        .from(bucket)
        .upload(key, file, { contentType: file.type, upsert: false });
      return serve(file, !!stored.data);
    } catch {
      return serve(file, false);
    }
  } catch (e) {
    return fail(
      e instanceof DomainError
        ? e.code === 'UNAUTHENTICATED'
          ? 401
          : 403
        : 503,
    );
  }
}
