import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { z } from 'zod';
import { indianLine } from '../../../../../../lib/exotel-sales';

// Exotel Passthru reads the status as a branch, never as a browser redirect.
// This endpoint only selects a flow. It cannot dial or write call data.
export async function POST(request: Request) {
  let record = false;
  try {
    const route = z
      .uuid()
      .parse(new URL(request.url).searchParams.get('route'));
    if (
      !request.headers
        .get('content-type')
        ?.startsWith('application/x-www-form-urlencoded') ||
      Number(request.headers.get('content-length') ?? 0) > 16384
    )
      throw new Error();
    const form = new URLSearchParams(await request.text());
    const phone = indianLine(form.get('CallTo') ?? '');
    if (!phone || !/^[a-zA-Z0-9_-]{6,128}$/.test(form.get('CallSid') ?? ''))
      throw new Error();
    const { data, error } = await createOwnerProvisioningDatabase().rpc(
      'exotel_sales',
      { p_request: { op: 'incoming', route, phone } },
    );
    record =
      !error && z.object({ record: z.literal(true) }).safeParse(data).success;
  } catch {
    record = false;
  }
  return new Response(null, {
    status: record ? 200 : 302,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
