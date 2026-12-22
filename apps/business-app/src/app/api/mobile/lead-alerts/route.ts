import { crmServices } from '../../../dashboard/crm/service';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(request: Request) {
  try {
    const { client, context, org } = await crmServices('lead.view');
    const mobileScope = context.userId + ':' + org;
    if (request.headers.get('x-workspace-scope') !== mobileScope)
      return Response.json({}, { status: 403, headers });
    const now = Date.now();
    const since = Number(new URL(request.url).searchParams.get('since'));
    if (!Number.isSafeInteger(since) || since <= 0)
      return Response.json({}, { status: 400, headers });
    // Use the signed-in user's RLS client, including for wake-ups after a role change.
    const { data, error } = await client
      .from('leads')
      .select('id,created_at')
      .eq('organization_id', org)
      .neq('lifecycle', 'archived')
      .gte(
        'created_at',
        new Date(Math.max(now - 86400000, Math.min(since, now))).toISOString(),
      )
      .lte('created_at', new Date(now).toISOString())
      .order('created_at', { ascending: false })
      .order('id')
      .limit(101);
    if (error || !data) return Response.json({}, { status: 503, headers });
    return Response.json(
      { mobileScope, now, ids: data.map((l) => l.id) },
      { headers },
    );
  } catch {
    return Response.json({}, { status: 403, headers });
  }
}
