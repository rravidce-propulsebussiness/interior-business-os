import { signIn } from '@business-os/auth/actions';
import { publicAuthOrigin } from '@business-os/auth/origin';
import { validSameOrigin } from '../../../../lib/whatsapp-origin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

async function passwordBody(request: Request): Promise<unknown> {
  const maximumBytes = 4096;
  const announced = request.headers.get('content-length');
  const length = announced === null ? null : Number(announced);
  if (
    (length !== null &&
      (!Number.isInteger(length) || length < 1 || length > maximumBytes)) ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
    !request.body
  )
    throw new Error('INVALID_PASSWORD_INPUT');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > maximumBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('INVALID_PASSWORD_INPUT');
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!received || (length !== null && length !== received))
    throw new Error('INVALID_PASSWORD_INPUT');
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export async function POST(request: Request) {
  const fail = (status: number) =>
    Response.json({ error: 'Sign-in failed.' }, { status, headers });
  try {
    if (
      !validSameOrigin(request) ||
      request.headers.get('origin') !== publicAuthOrigin(request.url) ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    )
      return fail(403);
    // Bound actual streamed bytes: Content-Length is optional in HTTP/2 and
    // cannot be trusted to limit memory for an untrusted caller.
    const input: unknown = await passwordBody(request);
    if (
      !input ||
      typeof input !== 'object' ||
      !('email' in input) ||
      !('password' in input) ||
      typeof input.email !== 'string' ||
      typeof input.password !== 'string' ||
      input.email.length > 320 ||
      input.password.length > 128
    )
      return fail(400);
    const form = new FormData();
    form.set('email', input.email.trim());
    form.set('password', input.password);
    const result = await signIn({ message: '' }, form);
    if (!('authenticated' in result) || !result.authenticated) return fail(401);
    if (result.clientPortal) return fail(403);
    return Response.json({ destination: '/dashboard' }, { headers });
  } catch {
    return fail(400);
  }
}
