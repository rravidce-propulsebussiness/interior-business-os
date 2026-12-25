import { signIn } from '@business-os/auth/actions';
import { publicAuthOrigin } from '@business-os/auth/origin';
import { validSameOrigin } from '../../../../lib/whatsapp-origin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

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
    const length = Number(request.headers.get('content-length'));
    if (
      !Number.isInteger(length) ||
      length < 1 ||
      length > 4096 ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json'
    )
      return fail(400);
    const input: unknown = await request.json();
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
