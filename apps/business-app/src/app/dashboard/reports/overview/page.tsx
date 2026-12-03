import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createReportingRepository } from '@business-os/database/reporting';
import { reportFilterSchema } from '@business-os/core/automation';
import { DomainError } from '@business-os/shared';
import { ReportTable, reportKindLabel } from '../table';
import {
  EmptyState,
  PageHeader,
  Panel,
  PremiumIcon,
  PremiumPage,
  StatCard,
  StatGrid,
  formatDay,
  humanize,
  type PremiumIconName,
  type PremiumTone,
} from '../../premium-page';

const workCards: Record<string, { icon: PremiumIconName; tone: PremiumTone }> =
  {
    today: { icon: 'calendar', tone: 'orange' },
    overdue: { icon: 'alert', tone: 'red' },
    assigned: { icon: 'user', tone: 'violet' },
    approvals: { icon: 'checkCircle', tone: 'green' },
    upcoming: { icon: 'clock', tone: 'blue' },
    escalated: { icon: 'alert', tone: 'amber' },
  };
export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; period?: string }>;
}) {
  const s = await pageServices(),
    context = await activeOrganization();
  if (!context) throw new DomainError('FORBIDDEN');
  const org = (await s.repository.organizations()).find(
      (item) => item.id === context.organizationId,
    ),
    zone = org?.default_timezone ?? 'UTC';
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const query = await searchParams,
    date = new Date(today + 'T12:00:00Z');
  let from = today.slice(0, 7) + '-01';
  if (query.period === 'today') from = today;
  if (query.period === 'week') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    from = date.toISOString().slice(0, 10);
  }
  if (query.period === 'quarter')
    from = `${today.slice(0, 4)}-${String(Math.floor(date.getUTCMonth() / 3) * 3 + 1).padStart(2, '0')}-01`;
  const filters = reportFilterSchema.parse({
    from: query.period === 'custom' ? (query.from ?? from) : from,
    to: query.period === 'custom' ? (query.to ?? today) : today,
  });
  const dashboard = await createReportingRepository(
    s.client,
    context.organizationId,
  ).dashboard(filters);
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Reports', href: '/dashboard/reports' },
          { label: 'Management overview' },
        ]}
        icon="reports"
        title="Management overview"
        description={`${formatDay(filters.from)} to ${formatDay(filters.to)} · ${zone}`}
      />
      <form className="bos-toolbar" aria-label="Report period">
        <label className="bos-field">
          Period
          <select name="period" defaultValue={query.period ?? 'month'}>
            {['today', 'week', 'month', 'quarter', 'custom'].map((period) => (
              <option key={period} value={period}>
                {humanize(period)}
              </option>
            ))}
          </select>
        </label>
        <label className="bos-field">
          Custom start
          <input name="from" type="date" defaultValue={filters.from} />
        </label>
        <label className="bos-field">
          Custom end
          <input name="to" type="date" defaultValue={filters.to} />
        </label>
        <button className="bos-btn bos-btn-primary">
          <PremiumIcon name="filter" size={15} />
          Apply
        </button>
      </form>
      <section className="bos-section" aria-labelledby="current-work">
        <div>
          <h2 id="current-work">Current work</h2>
          <p className="bos-help">
            Live open work across all dates. Today and overdue use the
            organization timezone.
          </p>
        </div>
        <StatGrid>
          {Object.entries(dashboard.work).map(([group, count]) => (
            <StatCard
              key={group}
              href={`/dashboard/work?group=${group}`}
              icon={workCards[group]?.icon ?? 'work'}
              tone={workCards[group]?.tone ?? 'orange'}
              label={group === 'assigned' ? 'Assigned to me' : humanize(group)}
              value={count}
            />
          ))}
        </StatGrid>
      </section>
      {Object.entries(dashboard.reports).map(([kind, report]) => (
        <Panel
          key={kind}
          title={reportKindLabel(kind)}
          description={report.basis}
          actions={
            <Link
              className="bos-btn bos-btn-secondary bos-btn-sm"
              href={`/dashboard/reports/${kind}?from=${filters.from}&to=${filters.to}`}
            >
              View {report.total} records
              <PremiumIcon name="arrow" size={15} />
            </Link>
          }
        >
          <div className="bos-stack">
            <ReportTable rows={report.summary} />
            {report.aging.length > 0 && <ReportTable rows={report.aging} />}
          </div>
        </Panel>
      ))}
      {!Object.keys(dashboard.reports).length && (
        <Panel>
          <EmptyState
            icon="shield"
            title="No reports available"
            description="No reporting permissions are enabled for your role."
          />
        </Panel>
      )}
    </PremiumPage>
  );
}
