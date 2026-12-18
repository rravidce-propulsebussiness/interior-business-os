import { NextResponse } from 'next/server';
import { publicAuthOrigin } from '@business-os/auth/origin';
import {
  createServerDatabase,
  isSupabaseConfigured,
} from '@business-os/database/server';
import { googleProviderEnabled } from '../../google-provider-readiness';
import { validSameOrigin } from '@/lib/whatsapp-origin';

export const dynamic = 'force-dynamic';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

export async function POST(request: Request) {
  const fail = (status: number) =>
    NextResponse.json(
      { message: 'Provider sign-in unavailable.' },
      { status, headers },
    );
  if (!validSameOrigin(request)) return fail(403);
  if (!isSupabaseConfigured()) return fail(503);
  if (Number(request.headers.get('content-length') ?? 0) > 1024)
    return fail(413);
  const body = (await request.json().catch(() => null)) as {
    provider?: unknown;
  } | null;
  const provider = body?.provider;
  if (provider !== 'google' && provider !== 'propulse') return fail(400);
  if (provider === 'google' && (await googleProviderEnabled()) === false)
    return fail(503);
  if (provider === 'propulse' && process.env.PROPULSE_OAUTH_ENABLED !== 'true')
    return fail(503);

  try {
    const client = await createServerDatabase();
    // The PKCE verifier stays in the native app's WebView cookie jar.
    const redirectTo = new URL(
      '/auth/android/callback',
      publicAuthOrigin(request.url),
    ).href;
    const result =
      provider === 'google'
        ? await client.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo, skipBrowserRedirect: true },
          })
        : await client.auth.signInWithOAuth({
            provider: 'custom:propulse-business',
            options: { redirectTo, skipBrowserRedirect: true },
          });
    if (result.error || !result.data.url) return fail(502);
    const target = new URL(result.data.url);
    const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    if (target.protocol !== 'https:' || target.origin !== supabase.origin)
      return fail(502);
    return NextResponse.json({ url: target.href }, { headers });
  } catch {
    return fail(502);
  }
}
