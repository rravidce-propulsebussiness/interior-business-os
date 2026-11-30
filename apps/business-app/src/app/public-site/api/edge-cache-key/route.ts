import {
  createPublicDatabase,
  isSupabaseConfigured,
} from '@business-os/database/server';
import { PUBLIC_SITE_HOST_HEADER } from '@/public-website-edge';
import { PRIVATE_NO_STORE_CACHE_CONTROL } from '@business-os/shared/security';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL };

/** Signed edge ingress only. The proxy removes caller-supplied host headers. */
export async function GET(request: Request) {
  const host = request.headers.get(PUBLIC_SITE_HOST_HEADER);
  const deployment = process.env.NEXT_DEPLOYMENT_ID;
  if (!host || !deployment || !/^[a-zA-Z0-9.\-_]{1,80}$/.test(deployment))
    return new Response('Not found', { status: 404, headers });
  if (!isSupabaseConfigured())
    return new Response('Unavailable', { status: 503, headers });
  const result = await createPublicDatabase().rpc('website_public_cache_key', {
    p_hostname: host,
  });
  if (result.error)
    return new Response('Unavailable', { status: 503, headers });
  if (!result.data || !/^[0-9a-f-]{36}:(true|false)$/.test(result.data))
    return new Response('Not found', { status: 404, headers });
  return Response.json({ key: `${deployment}:${result.data}` }, { headers });
}

/** Maintain website view metrics on hits; misses already record during render. */
export async function POST(request: Request) {
  const host = request.headers.get(PUBLIC_SITE_HOST_HEADER);
  const path = new URL(request.url).searchParams.get('page');
  if (!host || !path || !/^\/[a-z0-9/-]{0,500}$/.test(path))
    return new Response('Not found', { status: 404, headers });
  const result = await createPublicDatabase().rpc('website_record_view', {
    p_hostname: host,
    p_path: path,
  });
  return new Response(null, { status: result.error ? 503 : 204, headers });
}
