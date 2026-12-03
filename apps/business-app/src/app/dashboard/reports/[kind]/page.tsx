import Link from 'next/link';
import { notFound } from 'next/navigation';
import { reportFilterSchema, reportKinds } from '@business-os/core/automation';
import { canAccess } from '@business-os/auth';
import { reportingServices } from '../service';
import { ReportTable, ReportBreakdown, reportKindLabel } from '../table';
import {
  EmptyState,
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  PremiumPage,
  formatStamp,
  humanize,
} from '../../premium-page';
import { saveReport } from '../actions';
export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { kind } = await params;
  if (!reportKinds.includes(kind as (typeof reportKinds)[number])) notFound();
  const s = await reportingServices(kind, true),
    query = await searchParams;
  const organization = (await s.repository.organizations()).find(
    (org) => org.id === s.context.organizationId,
  );
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: organization?.default_timezone ?? 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const input: Record<string, unknown> = {
    from: today.slice(0, 7) + '-01',
    to: today,
  };
  for (const key of [
    'from',
    'to',
    'projectId',
    'customerId',
    'assigneeId',
    'industryId',
    'location',
    'status',
  ])
    if (typeof query[key] === 'string' && query[key]) input[key] = query[key];
  if (query.page) input.page = Number(query.page);
  if (typeof query.agingBuckets === 'string' && query.agingBuckets)
    input.agingBuckets = query.agingBuckets.split(',').map(Number);
  const parsed = reportFilterSchema.safeParse(input),
    cumulative = ['inventory', 'cost'].includes(kind);
  const needsProject = cumulative && !input.projectId;
  const projectSearch =
    typeof query.projectSearch === 'string'
      ? query.projectSearch.slice(0, 80)
      : '';
  const customerSearch =
    typeof query.customerSearch === 'string'
      ? query.customerSearch.slice(0, 80)
      : '';
  const [projects, customers, industries] = await Promise.all([
    s.client
      .from('projects')
      .select('id,name')
      .eq('organization_id', s.context.organizationId)
      .ilike('name', `%${projectSearch}%`)
      .order('name')
      .limit(100),
    s.client
      .from('customers')
      .select('id,display_name')
      .eq('organization_id', s.context.organizationId)
      .ilike('display_name', `%${customerSearch}%`)
      .order('display_name')
      .limit(100),
    s.repository.industries(),
  ]);
  const choices: Record<string, { id: string; name: string }[]> = {
    projectId: projects.data ?? [],
    customerId: (customers.data ?? []).map((row) => ({
      id: row.id,
      name: row.display_name,
    })),
    industryId: industries,
  };
  const data =
    parsed.success && !needsProject
      ? await s.reports.read(kind, parsed.data)
      : null;
  const history = canAccess(s.context, {
    organizationId: s.context.organizationId,
    permission: 'report.export',
  })
    ? await s.reports.history(kind)
    : null;
  function pageLink(page: number) {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (typeof value === 'string') q.set(key, value);
    q.set('page', String(page));
    return `?${q}`;
  }
  const label = reportKindLabel(kind);
  const zone = organization?.default_timezone ?? 'UTC';
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Reports', href: '/dashboard/reports' },
          { label: `${label} report` },
        ]}
        icon="reports"
        eyebrow="Reports"
        title={`${label} report`}
        description={
          data
            ? `${data.total} records · Generated ${new Date(
                data.generated_at,
              ).toLocaleString('en-IN', { timeZone: zone })}`
            : undefined
        }
        actions={
          <Link className="bos-btn bos-btn-secondary" href="/dashboard/reports">
            <PremiumIcon name="back" size={16} />
            All reports
          </Link>
        }
      />
      <Panel
        title="Filters"
        description="Narrow the report by date, record and owner."
      >
        <form>
          <div className="bos-filter-grid">
            <label className="bos-field-block">
              Find project options
              <input
                name="projectSearch"
                defaultValue={projectSearch}
                maxLength={80}
              />
            </label>
            {!cumulative && (
              <label className="bos-field-block">
                Find customer options
                <input
                  name="customerSearch"
                  defaultValue={customerSearch}
                  maxLength={80}
                />
              </label>
            )}
            {['from', 'to'].map((key) => (
              <label key={key} className="bos-field-block">
                {humanize(key)}
                <input
                  type="date"
                  name={key}
                  defaultValue={String(input[key])}
                  required
                />
              </label>
            ))}
            {(cumulative
              ? ['projectId']
              : [
                  'projectId',
                  'customerId',
                  'assigneeId',
                  'industryId',
                  'location',
                  'status',
                ]
            ).map((key) => (
              <label key={key} className="bos-field-block">
                {humanize(key.replace('Id', ''))}
                {choices[key] ? (
                  <select
                    name={key}
                    defaultValue={String(input[key] ?? '')}
                    required={cumulative && key === 'projectId'}
                  >
                    <option value="">All / select</option>
                    {choices[key].map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    name={key}
                    defaultValue={String(input[key] ?? '')}
                    required={cumulative && key === 'projectId'}
                  />
                )}
              </label>
            ))}
            {kind === 'receivables' && (
              <label className="bos-field-block">
                Aging boundaries (days)
                <input
                  name="agingBuckets"
                  defaultValue={String(query.agingBuckets ?? '30,60,90')}
                />
              </label>
            )}
          </div>
          <div className="bos-filter-actions">
            <button className="bos-btn bos-btn-primary">
              <PremiumIcon name="filter" size={15} />
              Apply filters
            </button>
          </div>
        </form>
      </Panel>
      {!parsed.success && (
        <p role="alert" className="bos-alert">
          Check the dates, IDs and aging boundaries.
        </p>
      )}
      {needsProject && (
        <Panel>
          <EmptyState
            icon="building"
            title="Choose a project"
            description="Select a project for cumulative material or cost balances."
          />
        </Panel>
      )}
      {data && (
        <>
          <p className="bos-note">
            <PremiumIcon name="info" size={16} />
            {data.basis ??
              'Cumulative canonical project material balances at generation time; dates do not truncate ledger balances.'}
          </p>
          {data.summary && (
            <section className="bos-section">
              <h2>Summary by source, status and currency</h2>
              <ReportTable rows={data.summary} />
            </section>
          )}
          {!!data.dimensions?.length && (
            <section className="bos-section">
              <h2>Pipeline and operational breakdowns</h2>
              <ReportBreakdown rows={data.dimensions} />
            </section>
          )}
          {!!data.aging?.length && (
            <section className="bos-section">
              <h2>Receivables aging</h2>
              <ReportTable rows={data.aging} />
            </section>
          )}
          {data.commercial && <ReportTable rows={[data.commercial]} />}
          <section className="bos-section">
            <h2>Records</h2>
            <ReportTable rows={data.rows} />
          </section>
          <Pager
            label="Report pages"
            summary={data.total > 25 ? `Page ${data.page}` : undefined}
            previousHref={data.page > 1 ? pageLink(data.page - 1) : undefined}
            nextHref={
              data.page * 25 < data.total ? pageLink(data.page + 1) : undefined
            }
          />
          {history && (
            <form action={saveReport} className="bos-panel bos-export">
              <input type="hidden" name="kind" value={kind} />
              <input
                type="hidden"
                name="filters"
                value={JSON.stringify(parsed.data)}
              />
              <span className="bos-icon-tile bos-tone-burgundy">
                <PremiumIcon name="download" size={19} />
              </span>
              <p>
                <strong>Export snapshot</strong>
                Captures all matching rows, up to 5,000, with its filters and
                calculation basis.
              </p>
              <button className="bos-btn bos-btn-secondary">
                Save export snapshot
              </button>
            </form>
          )}
        </>
      )}
      {history && (
        <Panel
          title="Saved exports"
          description="Snapshots saved from this report."
        >
          {history.rows.length ? (
            <div className="bos-link-list">
              {history.rows.map((row) => (
                <Link
                  key={String(row.id)}
                  className="bos-link-chip"
                  href={`/dashboard/reports/snapshots/${row.id}`}
                >
                  <PremiumIcon name="file" size={15} />
                  {formatStamp(row.created_at, zone)}
                </Link>
              ))}
            </div>
          ) : (
            <p className="bos-help">No saved exports yet.</p>
          )}
        </Panel>
      )}
    </PremiumPage>
  );
}
