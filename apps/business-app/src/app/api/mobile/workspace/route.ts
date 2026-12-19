import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { canAccess } from '@business-os/auth';
import {
  editors,
  template,
  websiteDraft,
  type Entity,
} from '../../../../lib/mobile-fields';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createMarketplaceRepository } from '@business-os/database/marketplace';
import { employeeRepository } from '../../../dashboard/employees/service';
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
    const permitted = (permission: string, moduleKey: string) =>
      canAccess(context, { organizationId: org, permission, moduleKey });
    const edit = (
      kind: Entity,
      row: { id: string; version: number },
      fields: Record<string, unknown>,
    ) => {
      const spec = editors[kind];
      if (!row.id || !permitted(spec.permission, spec.moduleKey)) return {};
      return {
        edit: {
          kind,
          id: row.id,
          version: row.version,
          section: spec.section,
          fields: Object.fromEntries(
            Object.entries(fields).map(([k, v]) => [k, v ?? '']),
          ),
        },
      };
    };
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
    async function sample<T>(load: () => Promise<T[]>) {
      return { data: (await load()).slice(0, 30), error: null };
    }
    // Meta form data uses the same server-only source as the dashboard.
    // Require both permissions before opening that client.
    const metaForms = () => {
      if (
        !permitted('crm.source.manage', 'crm') ||
        !canAccess(context, {
          organizationId: org,
          permission: 'automation.view',
        })
      )
        throw new DomainError('FORBIDDEN');
      return createOwnerProvisioningDatabase();
    };
    const [company, drafts] = await Promise.all([
      client.from('organizations').select('name').eq('id', org).maybeSingle(),
      client
        .from('mobile_workspace_drafts')
        .select('id,module,version,fields')
        .eq('organization_id', org)
        .eq('user_id', context.userId)
        .order('updated_at', { ascending: false })
        .limit(150),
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
            .select(
              'id,version,lead_number,name,location,lifecycle,phone,notes',
            )
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          ...(r.lifecycle !== 'archived'
            ? edit('leads', r, {
                name: r.name,
                phone: r.phone,
                location: r.location,
                notes: r.notes,
              })
            : {}),
          title: line(r.name, r.lead_number),
          detail: line(r.phone, r.location, r.lifecycle),
        }),
      ),
      read(
        'Projects',
        () =>
          client
            .from('projects')
            .select('id,version,name,code,status,site_address,notes')
            .eq('organization_id', org)
            .eq('removed_from_workspace', false)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          ...edit('projects', r, {
            name: r.name,
            site_address: r.site_address,
            notes: r.notes,
          }),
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
            .select('id,title,status,version')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          ...(r.status === 'draft'
            ? edit('construction_boq_documents', r, { title: r.title })
            : {}),
          title: line(r.title),
          detail: line(r.status, 'v' + r.version),
        }),
      ),
      read(
        'Interior BOQ',
        () =>
          client
            .from('interior_cutlist_projects')
            .select('id,title,version,updated_at')
            .eq('organization_id', org)
            .order('updated_at', { ascending: false })
            .limit(30),
        (r) => ({
          title: line(r.title),
          ...edit('interior_cutlist_projects', r, { title: r.title }),
          detail: line('v' + r.version, r.updated_at.slice(0, 10)),
        }),
      ),
      read(
        'Website Studio',
        () =>
          client
            .from('websites')
            .select('id,name,status,slug,version')
            .eq('organization_id', org)
            .limit(20),
        (r) => ({
          id: r.id,
          title: line(r.name),
          detail: line(r.status, r.slug),
        }),
      ),
      read(
        'Marketplace',
        () => sample(() => createMarketplaceRepository(client).catalog(org)),
        (r) => ({
          title: line(r.name, r.sku),
          detail: line(r.currency, r.price, r.unit, r.seller),
        }),
      ),
      read(
        'Purchases',
        () =>
          sample(() =>
            createMarketplaceRepository(client).orders(org, 'buyer'),
          ),
        (r) => ({
          title: line(r.productName, r.status),
          detail: line(r.currency, r.total, r.sellerName),
        }),
      ),
      read(
        'Employees',
        () => sample(() => employeeRepository(client).list(org)),
        (r) => ({
          title: line(r.name, r.code),
          detail: line(r.department, r.role, r.status),
        }),
      ),
      read(
        'Meta Lead Ads',
        () =>
          metaForms()
            .from('meta_lead_forms')
            .select(
              'form_name,status,leads_received,leads_created,leads_failed',
            )
            .eq('status', 'active')
            .eq('organization_id', org)
            .limit(30),
        (r) => ({
          title: line(r.form_name, r.status),
          detail: line(
            r.leads_received + ' received',
            r.leads_created + ' created',
            r.leads_failed + ' failed',
          ),
        }),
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
    const sites = records['Website Studio'];
    if (sites && permitted('website.seo.manage', 'website')) {
      // Avoid downloading full website documents for all sites at launch.
      await Promise.all(
        sites.slice(0, 3).map(async (item) => {
          const site = item as { id: string };
          const result = await client.rpc('website_read', {
            p_organization_id: org,
            p_website_id: site.id,
          });
          const draft = websiteDraft(result.data);
          if (!draft) return;
          const { name, description, phone, email, address } = draft.settings;
          Object.assign(
            site,
            edit(
              'websites',
              { id: site.id, version: draft.version },
              { name, description, phone, email, address },
            ),
          );
        }),
      );
    }
    if (allowed.has('Projects') && permitted('task.view', 'projects')) {
      const tasks = await client
        .from('project_tasks')
        .select('id,title,description,notes,version,status,plan_id')
        .eq('organization_id', org)
        .order('updated_at', { ascending: false })
        .limit(30);
      if (tasks.data?.length) {
        const plans = await client
          .from('execution_plan_revisions')
          .select('plan_id')
          .eq('organization_id', org)
          .eq('status', 'draft')
          .in(
            'plan_id',
            tasks.data.map((t) => t.plan_id),
          );
        const mutable = new Set(plans.data?.map((p) => p.plan_id));
        records.Projects = [
          ...(records.Projects ?? []),
          ...tasks.data.map((t) => ({
            title: line('Task', t.title),
            detail: line(t.status, t.description),
            ...(mutable.has(t.plan_id)
              ? edit('project_tasks', t, {
                  title: t.title,
                  description: t.description,
                  notes: t.notes,
                })
              : {}),
          })),
        ];
      }
    }
    if (records.Team)
      records.Team = Array.from(new Set(records.Team), (status) => ({
        title: line(
          status,
          records.Team!.filter((s) => s === status).length +
            ' members (sample up to 100)',
        ),
      }));
    if (allowed.has('Settings'))
      records.Settings = [
        {
          title: line(company.data?.name),
          detail: line(...(context.industryKeys ?? [])),
        },
      ];
    const counts = menu.flatMap((m) =>
      records[m.label]
        ? [
            {
              title: m.label,
              detail: records[m.label]!.length + ' saved entries',
            },
          ]
        : [],
    );
    records.Dashboard = counts;
    if (allowed.has('Reports')) records.Reports = counts;
    return Response.json(
      {
        scope: context.userId + ':' + org,
        company: company.data?.name ?? 'Business OS',
        menu,
        draftTemplates: Object.fromEntries(
          menu.map((m) => [m.label, template(m.label)]),
        ),
        drafts: (drafts.data ?? [])
          .filter(
            (d) =>
              allowed.has(d.module) &&
              d.fields &&
              typeof d.fields === 'object' &&
              !Array.isArray(d.fields) &&
              template(d.module).every(
                (k) =>
                  typeof (d.fields as Record<string, unknown>)[k] === 'string',
              ),
          )
          .map((d) => ({
            id: d.id,
            kind: 'draft',
            section: d.module,
            version: d.version,
            fields: d.fields,
          })),
        draftsAvailable: !drafts.error,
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
