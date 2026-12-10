import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createGstRepository } from '@business-os/database/gst';
import { createGstComplianceRepository } from '@business-os/database/gst-compliance';
import { createGstTemplatesRepository } from '@business-os/database/gst-templates';
import { safeFailure } from '@business-os/shared';
import { buildGstr1Json, gstr1Readiness } from '../gstr1-json';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};
const validMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
function endOfMonth(value: string) {
  const [year, month] = value.split('-').map(Number);
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  try {
    const month = new URL(request.url).searchParams.get('month') ?? '';
    if (!validMonth(month))
      return new Response('Choose a valid GST month.', {
        status: 400,
        headers,
      });
    const context = await activeOrganization();
    if (!context)
      return new Response('Company selection required.', {
        status: 403,
        headers,
      });
    const { authorization, client } = await pageServices();
    await authorization.requirePermission(
      context.organizationId,
      'invoice.view',
    );
    const [profile, settings, turnover, documents] = await Promise.all([
      createGstRepository(client).profile(context.organizationId),
      createGstComplianceRepository(client).settings(context.organizationId),
      createGstComplianceRepository(client).turnover(
        context.organizationId,
        month + '-01',
      ),
      createGstTemplatesRepository(client).filingRows(
        context.organizationId,
        month + '-01',
        endOfMonth(month),
        'sales_invoice',
      ),
    ]);
    const readiness = gstr1Readiness(profile, settings, documents);
    if (!profile?.gstin || readiness.errors.length)
      return Response.json(
        { error: 'GSTR-1 JSON is not ready.', issues: readiness.errors },
        { status: 422, headers },
      );
    const body = JSON.stringify(
      buildGstr1Json(
        { ...profile, gstin: profile.gstin },
        turnover,
        documents,
        month,
      ),
    );
    if (Buffer.byteLength(body, 'utf8') > 5_000_000)
      return new Response(
        'The JSON exceeds 5 MB. Split or review the period.',
        {
          status: 413,
          headers,
        },
      );
    return new Response(body, {
      headers: {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="GSTR1_${profile.gstin}_${month.replace('-', '')}.json"`,
      },
    });
  } catch (error) {
    return new Response(safeFailure(error).message, { status: 403, headers });
  }
}
