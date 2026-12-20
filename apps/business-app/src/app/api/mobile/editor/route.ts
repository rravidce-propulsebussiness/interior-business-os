import { activeOrganization } from '@business-os/auth/server';
import { saveManualBoq } from '../../../dashboard/execution/boq-actions';
import { createStudioQuotation } from '../../../dashboard/quotations/studio-actions';
import { saveFloorwiseSftEstimate } from '../../../dashboard/quotations/construction-actions';
import { sftEstimateInputSchema } from '@business-os/core/sft-quotation';
import { z } from 'zod';

const envelope = z.object({
  owner: z.string().length(73),
  kind: z.enum(['boq', 'quote', 'sft']),
  input: z.record(z.string(), z.unknown()),
});
function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
// A stable endpoint survives website deployments between capture and sync.
// Each command still runs the normal permission, ownership and version checks.
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (
    !origin ||
    !URL.canParse(origin) ||
    !/^https?:/.test(origin) ||
    request.headers.get('x-business-editor') !== '1' ||
    !request.headers.get('content-type')?.startsWith('application/json') ||
    ![
      request.headers.get('host'),
      new URL(request.url).host,
      request.headers.get('sec-fetch-site') === 'same-origin'
        ? request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
        : null,
    ].includes(new URL(origin).host)
  )
    return reply({ ok: false }, 403);
  if (Number(request.headers.get('content-length')) > 6000000)
    return reply({ ok: false }, 413);
  const context = await activeOrganization();
  if (!context) return reply({ ok: false }, 401);
  const raw = await request.text();
  if (raw.length > 6000000) return reply({ ok: false }, 413);
  const parsed = envelope.safeParse(
    await Promise.resolve()
      .then(() => JSON.parse(raw))
      .catch(() => null),
  );
  if (!parsed.success) return reply({ ok: false }, 400);
  const { owner, kind, input } = parsed.data;
  if (owner !== context.userId + ':' + context.organizationId)
    return reply({ ok: false }, 403);
  if (kind === 'boq') return reply(await saveManualBoq(input));
  if (kind === 'quote') return reply(await createStudioQuotation(input));
  const estimate = z
    .object({
      id: z.uuid(),
      version: z.number().int().positive(),
      input: sftEstimateInputSchema,
    })
    .safeParse(input);
  if (!estimate.success)
    return reply(
      { ok: false, message: 'Check the quotation measurements.' },
      422,
    );
  const result = await saveFloorwiseSftEstimate(
    estimate.data.id,
    estimate.data.version,
    estimate.data.input,
  );
  return reply({
    ok: Boolean(result.id),
    message: result.message,
    version: result.version,
  });
}
