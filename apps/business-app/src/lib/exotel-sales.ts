import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

export const credentials = z
  .object({
    region: z.enum(['india', 'singapore']),
    sid: z.string().regex(/^[A-Za-z0-9_-]{1,96}$/),
    key: z.string().regex(/^[^:\s]{1,200}$/),
    token: z.string().regex(/^\S{1,250}$/),
  })
  .strict();
type Credentials = z.infer<typeof credentials>;
export const mobile = z.string().regex(/^91[6-9][0-9]{9}$/);
export function indianLine(number: string) {
  const digits = number.replace(/[+ ()-]/g, '');
  if (!/^(?:91|0)?[1-9][0-9]{9}$/.test(digits)) return '';
  return '91' + digits.slice(-10);
}
function master() {
  const key = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY ?? '';
  if (!/^[\da-f]{64}$/i.test(key))
    throw new Error('Server encryption unavailable');
  return Buffer.from(key, 'hex');
}
export function sealAccount(account: Credentials, scope: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master(), iv);
  cipher.setAAD(Buffer.from('exotel:' + scope));
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(account), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
}
export function openAccount(value: string, scope: string) {
  const bytes = Buffer.from(value, 'base64');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    master(),
    bytes.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from('exotel:' + scope));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return credentials.parse(
    JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString('utf8'),
    ),
  );
}
export function salesCallBody(
  from: string,
  to: string,
  phone: string,
  record: boolean,
  origin: string,
) {
  mobile.parse(from);
  mobile.parse(to);
  if (
    !phone ||
    indianLine(phone) !== phone ||
    from === to ||
    phone === from ||
    phone === to
  )
    throw new Error('Invalid call');
  const form = new URLSearchParams({
    From: '+' + from,
    To: '+' + to,
    CallerId: '+' + phone,
    Record: String(record),
    TimeOut: '30',
  });
  if (record) {
    const url = new URL('/api/whatsapp/voice/business/notice', origin);
    if (url.protocol !== 'https:') throw new Error('HTTPS required');
    form.set('StartPlaybackToNew', 'Both');
    form.set('StartPlaybackValueNew', url.href);
  }
  return form;
}
export async function exotelRequest(
  account: Credentials,
  body?: URLSearchParams,
) {
  const host =
    account.region === 'india' ? 'api.in.exotel.com' : 'api.exotel.com';
  const url =
    'https://' +
    host +
    '/v1/Accounts/' +
    account.sid +
    (body ? '/Calls/connect.json' : '/Balance.json');
  const result = await fetch(url, {
    method: body ? 'POST' : 'GET',
    ...(body ? { body } : {}),
    headers: {
      Authorization:
        'Basic ' +
        Buffer.from(account.key + ':' + account.token).toString('base64'),
      Accept: 'application/json',
    },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!result.ok) return false;
  const data = await result.json();
  if (body)
    return typeof data?.Call?.Sid === 'string' && data.Call.Sid.length > 0;
  return (
    data &&
    typeof data === 'object' &&
    !data.Error &&
    !data.RestException &&
    Object.keys(data).some((k) => k.toLowerCase().includes('balance'))
  );
}
