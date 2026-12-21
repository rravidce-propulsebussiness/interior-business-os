import 'server-only';
import { whatsappAccess } from './whatsapp-access';

import { createDecipheriv } from 'node:crypto';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { DomainError } from '@business-os/shared';
import { metaApiErrorFrom } from './whatsapp-meta-error';

export const privateHeaders = {
  'Cache-Control': 'private, no-store',
};

export async function whatsappContext(
  permission = 'automation.manage',
  requestedLine?: string | null,
) {
  const context = await activeOrganization();
  if (!context) throw new DomainError('FORBIDDEN');
  const { client } = await serverServices();
  const access = await whatsappAccess(context.organizationId);
  if (
    !access.manager &&
    (!access.line ||
      permission === 'accounts' ||
      (requestedLine !== undefined && requestedLine !== access.line))
  )
    throw new DomainError('FORBIDDEN');
  return {
    organizationId: context.organizationId,
    userId: context.userId,
    context,
    access,
    client,
  };
}

export async function getConnection(organizationId: string, id?: string) {
  const database = createOwnerProvisioningDatabase();
  let query = database
    .from('whatsapp_business_connections')
    .select(
      'id,organization_id,waba_id,phone_number_id,token_ciphertext,token_iv,token_tag,status',
    )
    .eq('organization_id', organizationId)
    .eq('status', 'connected');
  if (id) query = query.eq('id', id);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) throw new DomainError('NOT_FOUND');

  const keyHex = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY ?? '';
  if (!/^[a-fA-F0-9]{64}$/.test(keyHex))
    throw new Error('WHATSAPP_TOKEN_KEY_UNAVAILABLE');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(keyHex, 'hex'),
    Buffer.from(data.token_iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(data.token_tag, 'base64'));
  const accessToken = Buffer.concat([
    decipher.update(Buffer.from(data.token_ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return { ...data, accessToken };
}

export async function graphRequest<T>(
  path: string,
  accessToken: string,
  init?: RequestInit,
): Promise<T> {
  const version = process.env.META_GRAPH_API_VERSION ?? '';
  if (!/^v\d+\.0$/.test(version)) throw new Error('META_API_UNAVAILABLE');
  const response = await fetch(
    `https://graph.facebook.com/${version}/${path}`,
    {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    },
  );
  const result = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || !result) throw metaApiErrorFrom(response.status, result);
  return result;
}

export async function uploadWhatsAppPdf(
  connection: Awaited<ReturnType<typeof getConnection>>,
  file: Blob,
  filename: string,
) {
  const version = process.env.META_GRAPH_API_VERSION?.trim() ?? '';
  if (!/^v\d{1,3}\.\d{1,2}$/.test(version))
    throw new Error('META_API_UNAVAILABLE');
  const upload = new FormData();
  upload.append('messaging_product', 'whatsapp');
  upload.append('type', 'application/pdf');
  upload.append('file', file, filename);
  const response = await fetch(
    `https://graph.facebook.com/${version}/${connection.phone_number_id}/media`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${connection.accessToken}` },
      body: upload,
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
    },
  );
  const uploaded = (await response.json().catch(() => null)) as {
    id?: string;
  } | null;
  if (!response.ok || !uploaded?.id) throw new Error('MEDIA_UPLOAD_FAILED');
  return uploaded.id;
}

export { validSameOrigin } from './whatsapp-origin';
