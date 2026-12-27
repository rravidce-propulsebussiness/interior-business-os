import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { DomainError, idSchema } from '@business-os/shared';
import { crmSchemas } from '@business-os/core/crm';
import type { Field } from '../../commercial/master-form';
import type { OwnerNavItem } from '../../owner-shell';
import { leadsNavigation } from '../../leads-navigation';
import { crmServices, resultSchema, optionRows } from '../service';
import { lookups, leadFields, type Params } from '../lookups';
import { resolveLeadCategory } from './lead-category';
import { leadServiceFromIndustryKey } from './lead-service-options';
import type { LeadOption, LeadStage, LeadView } from './workspace';
import type { LeadHistoryItem } from './lead-history-timeline';
import type {
  LeadDetailData,
  LeadDetailPermissions,
  LeadDetailQuote,
} from './lead-detail-types';

type Allowed = (permission: string, moduleKey?: string) => boolean;
const detailPermissions = (allowed: Allowed): LeadDetailPermissions => ({
  view: allowed('lead.view'),
  manage: allowed('lead.manage'),
  followUp: allowed('crm.followup.manage'),
  visit: allowed('crm.site_visit.manage'),
  note: allowed('crm.activity.create'),
  quote: allowed('quotation.create', 'quotation'),
  viewQuote: allowed('quotation.view', 'quotation'),
  win: allowed('lead.win'),
  convert: allowed('lead.convert'),
  assign: allowed('lead.assign'),
  viewProject: allowed('project.view', 'projects'),
});

/** Never mark a partial or shifting page inventory as a complete phone history. */
async function readLeadHistory(
  s: Awaited<ReturnType<typeof crmServices>>,
  leadId: string,
  requestedPage: number,
  full: boolean,
) {
  const seen = new Set<string>();
  const validate = (raw: unknown, page: number, expectedTotal?: number) => {
    const result = resultSchema.parse(raw);
    if (
      !Number.isSafeInteger(result.total) ||
      result.total < 0 ||
      result.page !== page ||
      (full && result.total > 5000) ||
      (expectedTotal !== undefined && result.total !== expectedTotal) ||
      result.rows.length !==
        Math.min(25, Math.max(0, result.total - (page - 1) * 25))
    )
      throw new DomainError('VALIDATION_FAILED');
    for (const row of result.rows) {
      if (row.organization_id !== s.org || row.lead_id !== leadId)
        throw new DomainError('FORBIDDEN');
      const id = idSchema.parse(row.id);
      if (seen.has(id)) throw new DomainError('VALIDATION_FAILED');
      seen.add(id);
    }
    return result;
  };
  const first = validate(
    await s.crm.search('lead_activities', { lead_id: leadId }, requestedPage),
    requestedPage,
  );
  if (!full) return first;
  const rows = [...first.rows];
  const pages = Math.ceil(first.total / 25);
  for (let start = 2; start <= pages; start += 4) {
    const numbers = Array.from(
      { length: Math.min(4, pages - start + 1) },
      (_, index) => start + index,
    );
    const batch = await Promise.all(
      numbers.map((page) =>
        s.crm.search('lead_activities', { lead_id: leadId }, page),
      ),
    );
    for (let i = 0; i < batch.length; i++)
      rows.push(...validate(batch[i], numbers[i]!, first.total).rows);
  }
  if (rows.length !== first.total) throw new DomainError('VALIDATION_FAILED');
  return { ...first, rows };
}

export async function loadLeadDetail(
  id: string,
  options: { page?: number; fullHistory?: boolean; params?: Params } = {},
): Promise<LeadDetailData | null> {
  idSchema.parse(id);
  const fullHistory = options.fullHistory === true;
  const historyPage = fullHistory ? 1 : (options.page ?? 1);
  if (
    !Number.isSafeInteger(historyPage) ||
    historyPage < 1 ||
    historyPage > 10000
  )
    throw new DomainError('VALIDATION_FAILED');
  const p = options.params ?? {};
  const s = await crmServices('lead.view', true);
  const before = await activeOrganization();
  if (
    !before ||
    before.organizationId !== s.org ||
    before.userId !== s.context.userId ||
    !s.allowed('lead.view')
  )
    throw new DomainError('FORBIDDEN');
  const { data: l, error } = await s.client
    .from('leads')
    .select('*')
    .eq('organization_id', s.org)
    .eq('id', id)
    .maybeSingle();
  // A transient read failure must not retire a previously authorized phone copy.
  if (error) throw new DomainError('INTERNAL_ERROR');
  if (!l) return null;
  if (
    l.id !== id ||
    l.organization_id !== s.org ||
    !Number.isSafeInteger(l.version) ||
    l.version < 1
  )
    throw new DomainError('FORBIDDEN');
  const [
    choices,
    activity,
    organization,
    user,
    plans,
    memberships,
    industries,
  ] = await Promise.all([
    lookups(s, p),
    readLeadHistory(s, id, historyPage, fullHistory),
    s.repository.organization(s.org),
    s.authorization.requireAuthenticatedUser(),
    s.repository.plans().catch(() => null),
    s.client
      .from('organization_industries')
      .select('industry_id')
      .eq('organization_id', s.org),
    s.repository.industries(),
  ]);
  if (!organization) throw new Error('Company workspace unavailable');
  if (organization.id !== s.org || user.id !== before.userId)
    throw new DomainError('FORBIDDEN');
  const timeline = activity;
  const history: LeadHistoryItem[] = timeline.rows.map((item) => ({
    id: String(item.id),
    type: String(item.activity_type || 'system'),
    title: String(item.subject || item.activity_type || 'Update'),
    body: String(item.body || ''),
    at: String(item.occurred_at || ''),
    system: item.system_generated === true,
  }));
  const stages: LeadStage[] = choices.stages.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    outcome:
      row.outcome === 'won' || row.outcome === 'lost' ? row.outcome : 'open',
  }));
  const team: LeadOption[] = optionRows(choices.team);
  const reasons: LeadOption[] = optionRows(choices.reasons.rows);
  const state: Pick<
    LeadView,
    | 'id'
    | 'name'
    | 'version'
    | 'stageId'
    | 'stageName'
    | 'assignedTo'
    | 'nextFollowUpAt'
    | 'lifecycle'
    | 'convertedProjectId'
    | 'quotationProjectId'
  > = {
    id,
    name: l.name,
    version: l.version,
    stageId: l.stage_id,
    stageName: stages.find((x) => x.id === l.stage_id)?.name || l.lifecycle,
    assignedTo: l.assigned_to || '',
    nextFollowUpAt: l.next_follow_up_at,
    lifecycle: l.lifecycle,
    convertedProjectId: l.converted_project_id,
    quotationProjectId: null,
  };
  const enabled = new Set(
    memberships.error ? [] : (memberships.data ?? []).map((r) => r.industry_id),
  );
  const services = industries.filter(
    (v) => enabled.has(v.id) && v.status === 'active',
  );
  const category = resolveLeadCategory(l, services);
  const serviceOptions = [
    ...new Set(
      services
        .map((v) => leadServiceFromIndustryKey(v.key))
        .filter((v): v is 'construction' | 'interior' => v !== null),
    ),
  ];
  const permissions = detailPermissions(s.allowed);
  const canViewQuote = permissions.viewQuote;

  let quotes: LeadDetailQuote[] = [];
  if (canViewQuote) {
    const rpc = (
      s.client.rpc as unknown as (
        name: string,
        args: Record<string, string>,
      ) => Promise<{ data: unknown; error: unknown }>
    ).bind(s.client);
    const response = await rpc('lead_quotation_list', {
      p_organization_id: s.org,
      p_lead_id: id,
    });
    if (!response.error && Array.isArray(response.data)) {
      quotes = response.data
        .flatMap((q: unknown) => {
          if (!q || typeof q !== 'object') return [];
          const x = q as Record<string, unknown>;
          if (typeof x.revision_id !== 'string') return [];
          return [
            {
              revisionId: x.revision_id,
              projectId: typeof x.project_id === 'string' ? x.project_id : null,
              number:
                typeof x.quotation_number === 'string'
                  ? x.quotation_number
                  : 'Quotation',
              status: typeof x.status === 'string' ? x.status : 'draft',
              amount: typeof x.amount === 'string' ? x.amount : null,
              shared: x.shared === true,
            },
          ];
        })
        .filter((q) => q.status !== 'cancelled');
    }
  }
  const potentialProjects = [
    ...new Set(quotes.flatMap((q) => (q.projectId ? [q.projectId] : []))),
  ];
  if (potentialProjects.length) {
    const { data: availableProjects } = await s.client
      .from('projects')
      .select('id')
      .eq('organization_id', s.org)
      .eq('removed_from_workspace', false)
      .in('id', potentialProjects);
    const available = new Set((availableProjects ?? []).map((p) => p.id));
    state.quotationProjectId =
      quotes.find((q) => q.projectId && available.has(q.projectId))
        ?.projectId ?? null;
  }
  const editing: Record<string, unknown> = Object.fromEntries(
    Object.keys(crmSchemas.leads.shape)
      .filter((k) => k in l && !['assigned_to', 'stage_id'].includes(k))
      .map((k) => [k, l[k as keyof typeof l]]),
  );
  editing.budget_min = l.budget_min === null ? null : String(l.budget_min);
  editing.budget_max = l.budget_max === null ? null : String(l.budget_max);
  const requirementFields: Field[] = choices.requirements.rows
    .filter((r) => !r.industry_id || r.industry_id === l.industry_id)
    .map((r) => ({
      key: 'requirements.' + String(r.key),
      label: String(r.name),
      required: Boolean(r.required),
      type:
        r.field_type === 'number'
          ? 'number'
          : r.field_type === 'boolean'
            ? 'checkbox'
            : 'text',
      ...(r.field_type === 'select'
        ? {
            options: [
              { value: '', label: 'Not specified' },
              ...(Array.isArray(r.options) ? r.options : []).map((v) => ({
                value: String(v),
                label: String(v),
              })),
            ],
          }
        : {}),
    }));
  const nav: OwnerNavItem[] = [
    { label: 'Dashboard', href: '/dashboard', icon: 'dashboard' },
    leadsNavigation({
      canCreate: s.allowed('lead.create'),
      canManage: s.allowed('crm.pipeline.manage'),
    }),
    ...(canViewQuote
      ? [
          {
            label: 'Quotations',
            href: '/dashboard/quotations',
            icon: 'quotations' as const,
          },
        ]
      : []),
    ...(s.allowed('project.view', 'projects')
      ? [
          {
            label: 'Projects',
            href: '/dashboard/projects',
            icon: 'projects' as const,
          },
        ]
      : []),
    ...(s.allowed('customer.view', 'crm') ||
    s.allowed('customer.view', 'quotation')
      ? [
          {
            label: 'Clients',
            href: '/dashboard/customers',
            icon: 'clients' as const,
          },
        ]
      : []),
  ];
  const display = (user.email ?? '').split('@')[0] || 'Team';
  // activeOrganization is request-cached; requirePermission also obtains a
  // fresh membership/grant result after the bounded history read finishes.
  const [after, current] = await Promise.all([
    activeOrganization(),
    s.authorization.requirePermission(s.org, 'lead.view', { moduleKey: 'crm' }),
  ]);
  if (
    !after ||
    after.organizationId !== s.org ||
    after.userId !== before.userId ||
    current.organizationId !== s.org ||
    current.userId !== before.userId
  )
    throw new DomainError('FORBIDDEN');
  const currentPermissions = detailPermissions(
    (permission, moduleKey = 'crm') =>
      canAccess(current, { organizationId: s.org, permission, moduleKey }),
  );
  if (
    Object.keys(permissions).some(
      (key) =>
        permissions[key as keyof LeadDetailPermissions] !==
        currentPermissions[key as keyof LeadDetailPermissions],
    )
  )
    throw new DomainError('FORBIDDEN');
  return {
    organizationId: s.org,
    userId: before.userId,
    shell: {
      companyName: organization.name,
      accountLabel: display,
      accountEmail: user.email ?? '',
      planLabel:
        plans?.find((plan) => plan.id === organization.plan_id)?.name ??
        'Business plan',
      navigation: nav,
      search: '',
      currentHref: '/dashboard/crm/leads',
      notificationsEnabled: s.allowed('notification.view'),
    },
    props: {
      lead: l,
      permissions,
      state,
      stages,
      team,
      reasons,
      category,
      serviceOptions,
      quotes,
      editing,
      fields: [
        ...leadFields(choices, true).filter(
          (field) =>
            field.key !== 'industry_id' && field.key !== 'service_type',
        ),
        ...requirementFields,
      ],
      history,
      historyTotal: timeline.total,
      historyPage,
      historyParams: p,
      timezone: organization.default_timezone || 'Asia/Kolkata',
    },
  };
}
