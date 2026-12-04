import Link from 'next/link';
import { automationServices } from '../automations/service';
import {
  EmptyState,
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  PremiumPage,
  SegmentedNav,
  StatusPill,
  formatDay,
  formatStamp,
  humanize,
  statusTone,
  type PremiumIconName,
} from '../premium-page';
const groups = [
  'assigned',
  'today',
  'overdue',
  'upcoming',
  'approvals',
  'escalated',
  'all',
];
function target(row: Record<string, unknown>) {
  const tables: Record<string, string> = {
    task: 'project_tasks',
    milestone: 'project_milestones',
    inspection: 'project_inspections',
    snag: 'project_snags',
    handover: 'handover_records',
    material_request: 'material_issue_requests',
  };
  const kind = String(row.kind);
  return kind === 'followup'
    ? '/dashboard/crm/followups'
    : kind === 'quotation'
      ? `/dashboard/quotations/${row.quotation_id}`
      : kind === 'requisition'
        ? `/dashboard/execution/purchase_requisitions/${row.id}`
        : `/dashboard/operations/${tables[kind]}/${row.id}`;
}
const kindIcons: Record<string, PremiumIconName> = {
  followup: 'calendar',
  quotation: 'file',
  requisition: 'cart',
  task: 'check',
  milestone: 'layers',
  inspection: 'shield',
  snag: 'alert',
  handover: 'home',
  material_request: 'box',
};
// Server-rendered once per request, so "late" is relative to that request.
function isPastDue(value: unknown): boolean {
  if (!value) return false;
  const due = new Date(String(value)).getTime();
  return Number.isFinite(due) && due < Date.now();
}
function groupLabel(item: string) {
  return item === 'assigned'
    ? 'Assigned to me'
    : item === 'all'
      ? 'All authorized work'
      : humanize(item);
}
export default async function WorkPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; page?: string }>;
}) {
  const query = await searchParams,
    group = groups.includes(query.group ?? '') ? query.group! : 'assigned',
    page = Math.min(10000, Math.max(1, Math.floor(Number(query.page)) || 1));
  const s = await automationServices('notification.view', true),
    work = await s.automation.work(group, page);
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'My work' },
        ]}
        icon="work"
        title="My work"
        description="Live tasks, follow-ups and review items"
        actions={
          <span className="bos-chip-info">
            <PremiumIcon name="calendar" size={15} />
            {formatDay(work.today, { weekday: 'short' })} · {work.timezone}
          </span>
        }
      />
      <SegmentedNav
        label="Work groups"
        items={groups.map((item) => ({
          href: `?group=${item}`,
          label: groupLabel(item),
          current: item === group,
          count: item === group ? work.total : undefined,
        }))}
      />
      {group === 'approvals' && (
        <p className="bos-note">
          <PremiumIcon name="info" size={16} />
          Review candidates you are permitted to approve. Open the source to
          check prerequisites and complete its existing approval workflow.
        </p>
      )}
      <Panel
        title={groupLabel(group)}
        description={`${work.total} items`}
        flush
      >
        {!work.rows.length ? (
          <EmptyState
            icon="checkCircle"
            title="Nothing waiting here"
            description="No work matches this view."
          />
        ) : (
          <ul className="bos-list">
            {work.rows.map((row) => {
              const late = isPastDue(row.due_at);
              return (
                <li key={`${row.kind}-${row.id}`} className="bos-row">
                  <div className="bos-row-main">
                    <span
                      className={`bos-icon-tile bos-icon-sm bos-tone-${
                        late ? 'red' : 'orange'
                      }`}
                    >
                      <PremiumIcon
                        name={kindIcons[String(row.kind)] ?? 'work'}
                        size={17}
                      />
                    </span>
                    <div>
                      <Link href={target(row)} className="bos-row-title">
                        {String(row.title)}
                      </Link>
                      <div className="bos-row-meta">
                        <span>{humanize(row.kind)}</span>
                        {row.project_name ? (
                          <span>{String(row.project_name)}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="bos-row-side">
                    <StatusPill tone={statusTone(row.status)}>
                      {humanize(row.status)}
                    </StatusPill>
                    {row.approval === true && (
                      <StatusPill tone="brand">Review</StatusPill>
                    )}
                    <span className={late ? 'bos-due bos-due-late' : 'bos-due'}>
                      <PremiumIcon name="clock" size={14} />
                      {row.due_at
                        ? formatStamp(row.due_at, work.timezone)
                        : 'No due date'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Pager
        label="Work pages"
        summary={work.total > 25 ? `Page ${page}` : undefined}
        previousHref={page > 1 ? `?group=${group}&page=${page - 1}` : undefined}
        nextHref={
          page * 25 < work.total
            ? `?group=${group}&page=${page + 1}`
            : undefined
        }
      />
    </PremiumPage>
  );
}
