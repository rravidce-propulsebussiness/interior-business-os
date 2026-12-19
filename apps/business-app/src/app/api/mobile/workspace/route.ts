import { activeOrganization, serverServices } from '@business-os/auth/server';
import { DomainError } from '@business-os/shared';
import { ownerWorkspaceNavigation } from '../../../dashboard/owner-workspace-navigation';
import { privateHeaders as headers } from '@/lib/whatsapp-cloud';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await activeOrganization();
    if (!context) return Response.json({}, { status: 403, headers });
    const { client } = await serverServices();
    const org = context.organizationId;
    const menu = ownerWorkspaceNavigation(context);
    const allowed = new Set(
      menu.flatMap((m) => [m.label, ...(m.children ?? []).map((c) => c.label)]),
    );
    const records: Record<string, unknown[]> = {};
    const unavailable: string[] = [];
    async function read<T>(
      name: string,
      query: () => PromiseLike<{ data: T[] | null; error: unknown }>,
      format: (row: T) => unknown,
    ) {
      if (!allowed.has(name)) return;
      try {
        const { data, error } = await query();
        if (error || !data) {
          unavailable.push(name);
          return;
        }
        records[name] = data.map(format);
      } catch {
        unavailable.push(name);
      }
    }
    const line = (...values: unknown[]) =>
      values
        .filter((x) => x != null && x !== '')
        .join(' · ')
        .slice(0, 180);
    const [company] = await Promise.all([
      client.from('organizations').select('name').eq('id', org).maybeSingle(),
      read(
        'WhatsApp',
        () =>
          client
            .from('whatsapp_business_connections')
            .select('id,business_name,display_phone_number')
            .eq('organization_id', org)
            .eq('status', 'connected')
            .limit(20),
        (r) => ({
          title: line(r.business_name, r.display_phone_number),
          connection: r.id,
        }),
      ),
      read(
        'Leads',
        () =>
          client
            .from('leads')
            .select('lead_number,name,location,lifecycle,phone')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.name, r.lead_number),
          detail: line(r.phone, r.location, r.lifecycle),
        }),
      ),
      read(
        'Projects',
        () =>
          client
            .from('projects')
            .select('name,code,status,site_address')
            .eq('organization_id', org)
            .eq('removed_from_workspace', false)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.name, r.code),
          detail: line(r.status, r.site_address),
        }),
      ),
      read(
        'Quotations',
        () =>
          client
            .from('quotations')
            .select('quotation_number,status,updated_at')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: r.quotation_number,
          detail: line(r.status, r.updated_at.slice(0, 10)),
        }),
      ),
      read(
        'Finance',
        () =>
          client
            .from('invoices')
            .select('invoice_number,status,currency,total,due_date')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.invoice_number, r.status),
          detail: line(r.currency, r.total, r.due_date && 'Due ' + r.due_date),
        }),
      ),
      read(
        'Construction BOQ',
        () =>
          client
            .from('construction_boq_documents')
            .select('title,status,version')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.title),
          detail: line(r.status, 'v' + r.version),
        }),
      ),
      read(
        'Interior BOQ',
        () =>
          client
            .from('interior_cutlist_projects')
            .select('title,version,updated_at')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.title),
          detail: line('v' + r.version, r.updated_at.slice(0, 10)),
        }),
      ),
      read(
        'Website Studio',
        () =>
          client
            .from('websites')
            .select('name,status,slug')
            .eq('organization_id', org)
            .limit(20),
        (r) => ({ title: line(r.name), detail: line(r.status, r.slug) }),
      ),
      read(
        'Team',
        () =>
          client
            .from('organization_memberships')
            .select('status')
            .eq('organization_id', org)
            .limit(100),
        (r) => r.status,
      ),
    ]);
    if (records.Team)
      records.Team = Array.from(new Set(records.Team), (status) => ({
        title: line(
          status,
          records.Team!.filter((s) => s === status).length +
            ' members (sample up to 100)',
        ),
      }));
    return Response.json(
      {
        scope: context.userId + ':' + org,
        company: company.data?.name ?? 'Business OS',
        menu,
        records,
        unavailable,
      },
      { headers },
    );
  } catch (error) {
    return Response.json(
      {},
      {
        headers,
        status:
          error instanceof DomainError
            ? error.code === 'UNAUTHENTICATED'
              ? 401
              : 403
            : 503,
      },
    );
  }
}
