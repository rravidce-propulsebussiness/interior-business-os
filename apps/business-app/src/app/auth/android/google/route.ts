import { NextResponse } from 'next/server';
import { publicAuthOrigin } from '@business-os/auth/origin';
import { resolveLoginDestination } from '@business-os/auth/login-destination';
import {
  createServerDatabase,
  isSupabaseConfigured,
} from '@business-os/database/server';
import { validSameOrigin } from '../../../../lib/whatsapp-origin';
import {
  matchesNativeGoogleClaims,
  nativeGoogleWebClientId,
  readNativeGoogleInput,
} from './native-google';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

export function GET() {
  const clientId = nativeGoogleWebClientId(
    process.env.ANDROID_GOOGLE_WEB_CLIENT_ID,
  );
  return NextResponse.json(
    clientId && isSupabaseConfigured()
      ? { enabled: true, clientId }
      : { enabled: false },
    { headers },
  );
}

export async function POST(request: Request) {
  const fail = (status: number) =>
    NextResponse.json(
      { error: 'Google sign-in unavailable.' },
      { status, headers },
    );
  try {
    // A native caller sends Origin explicitly. Browser callers cannot submit a
    // cross-origin form or JSON request that silently replaces a user's login.
    // Use the configured public origin, never a caller-chosen forwarded host.
    if (
      !validSameOrigin(request) ||
      request.headers.get('origin') !== publicAuthOrigin(request.url) ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    ) {
      return fail(403);
    }
  } catch {
    return fail(403);
  }

  const clientId = nativeGoogleWebClientId(
    process.env.ANDROID_GOOGLE_WEB_CLIENT_ID,
  );
  if (!clientId || !isSupabaseConfigured()) return fail(503);
  const input = await readNativeGoogleInput(request);
  if (!input.ok) return fail(input.status);
  if (!matchesNativeGoogleClaims(input.value, clientId)) return fail(401);

  try {
    // The existing SSR adapter writes session Set-Cookie headers. Native code
    // installs every cookie into the initiating WebView before navigating.
    const client = await createServerDatabase();
    const { data, error } = await client.auth.signInWithIdToken({
      provider: 'google',
      token: input.value.idToken,
      nonce: input.value.nonce,
    });
    if (error || !data.session?.user.id) return fail(401);
    const destination = await resolveLoginDestination(
      client,
      data.session.user.id,
      { preferClient: input.value.audience === 'client' },
    );
    if (destination !== '/dashboard' && destination !== '/client')
      return fail(502);
    // Identity, session tokens and caller-supplied URLs never enter this body.
    return NextResponse.json({ destination }, { headers });
  } catch {
    return fail(502);
  }
}
