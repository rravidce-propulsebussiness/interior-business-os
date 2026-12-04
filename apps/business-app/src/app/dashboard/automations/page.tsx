import Link from 'next/link';
import { automationServices } from './service';
import { RetryJob } from './builder';
import {
  EmptyState,
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  PremiumPage,
  SegmentedNav,
  StatusPill,
  formatStamp,
  humanize,
  statusTone,
  type PremiumIconName,
} from '../premium-page';

const sections: {
  key: 'rules' | 'history' | 'events' | 'emails' | 'templates';
  label: string;
  icon: PremiumIconName;
  description: string;
}[] = [
  {
    key: 'rules',
    label: 'Rules',
    icon: 'zap',
    description: 'Rules that react to company events.',
  },
  {
    key: 'history',
    label: 'History',
    icon: 'history',
    description: 'Rule runs and the actions they scheduled.',
  },
  {
    key: 'events',
    label: 'Events',
    icon: 'layers',
    description: 'Source events visible to automations.',
  },
  {
    key: 'emails',
    label: 'Emails',
    icon: 'mail',
    description: 'Automation emails and their delivery status.',
  },
  {
    key: 'templates',
    label: 'Templates',
    icon: 'template',
    description: 'Message templates used by automation actions.',
  },
];

export default async function AutomationsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string; page?: string }>;
}) {
  const query = await searchParams,
    s = await automationServices('automation.view', true);
  const section =
    query.section === 'history' ||
    query.section === 'events' ||
    query.section === 'emails' ||
    query.section === 'templates'
      ? query.section
      : 'rules';
  const page = Math.min(
    10000,
    Math.max(1, Math.floor(Number(query.page)) || 1),
  );
  const data = await s.automation.read(section, page);
  const current = sections.find((item) => item.key === section)!;
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Automations' },
        ]}
        icon="zap"
        title="Business automations"
        description="Rules that react to company events, with their run history, source events, emails and templates."
        actions={
          <Link
            className="bos-btn bos-btn-primary"
            href="/dashboard/automations/new"
          >
            <PremiumIcon name="plus" size={16} />
            New rule
          </Link>
        }
      />
      <SegmentedNav
        label="Automation sections"
        items={sections.map((item) => ({
          href: `?section=${item.key}`,
          label: item.label,
          current: item.key === section,
          count: item.key === section ? data.total : undefined,
        }))}
      />
      <Panel
        title={current.label}
        description={`${data.total} ${section} · ${current.description}`}
        flush
      >
        {data.rows.length === 0 ? (
          <EmptyState
            icon={current.icon}
            title={`No ${section} yet`}
            description="Rules can be saved paused and tested against visible source events."
            action={
              section === 'rules' ? (
                <Link
                  className="bos-btn bos-btn-primary"
                  href="/dashboard/automations/new"
                >
                  <PremiumIcon name="plus" size={16} />
                  New rule
                </Link>
              ) : undefined
            }
          />
        ) : (
          <ul className="bos-list">
            {data.rows.map((row) => {
              const title = String(
                section === 'rules'
                  ? row.name
                  : (row.rule_name ??
                      row.event_type ??
                      row.template_key ??
                      row.key ??
                      'Execution'),
              );
              const detail = row.reason ?? row.error_code;
              const jobs = Array.isArray(row.jobs) ? row.jobs : [];
              return (
                <li key={String(row.id)} className="bos-row">
                  <div className="bos-row-main">
                    <span
                      className={`bos-icon-tile bos-icon-sm bos-tone-${
                        row.status === 'failed' ? 'red' : 'orange'
                      }`}
                    >
                      <PremiumIcon name={current.icon} size={17} />
                    </span>
                    <div>
                      {section === 'rules' ? (
                        <Link
                          className="bos-row-title"
                          href={`/dashboard/automations/${row.id}`}
                        >
                          {title}
                        </Link>
                      ) : (
                        <span className="bos-row-title">{title}</span>
                      )}
                      <div className="bos-row-meta">
                        {row.event_type !== undefined &&
                          row.event_type !== null &&
                          title !== String(row.event_type) && (
                            <span>{String(row.event_type)}</span>
                          )}
                        {detail !== undefined && detail !== null && (
                          <span>{String(detail)}</span>
                        )}
                        {section === 'templates' && (
                          <span>{String(row.subject ?? '')}</span>
                        )}
                        {row.created_at !== undefined && (
                          <span>{formatStamp(row.created_at)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {row.status !== undefined && row.status !== null && (
                    <div className="bos-row-side">
                      <StatusPill tone={statusTone(row.status)}>
                        {humanize(row.status)}
                      </StatusPill>
                    </div>
                  )}
                  {jobs.length > 0 && (
                    <div className="bos-row-detail">
                      {jobs.map((item: unknown) => {
                        const job = item as Record<string, unknown>;
                        return (
                          <div key={String(job.id)} className="bos-job">
                            <span>
                              <strong>{humanize(job.kind)}</strong> ·{' '}
                              {humanize(job.status)} · Attempts{' '}
                              {String(job.attempts)}
                              {job.error_code
                                ? ` · ${String(job.error_code)}`
                                : ''}
                            </span>
                            <span>Scheduled {formatStamp(job.run_at)}</span>
                            {job.status === 'failed' && (
                              <RetryJob id={String(job.id)} />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Pager
        label="Automation pages"
        summary={data.total > 25 ? `Page ${page}` : undefined}
        previousHref={
          page > 1 ? `?section=${section}&page=${page - 1}` : undefined
        }
        nextHref={
          page * 25 < data.total
            ? `?section=${section}&page=${page + 1}`
            : undefined
        }
      />
    </PremiumPage>
  );
}
