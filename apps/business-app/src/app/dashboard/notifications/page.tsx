import Link from 'next/link';
import { automationServices } from '../automations/service';
import { NotificationControls } from './panels';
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
} from '../premium-page';

const filters = [
  { value: undefined, label: 'Active' },
  { value: 'unread', label: 'Unread' },
  { value: 'read', label: 'Read' },
  { value: 'archived', label: 'Archived' },
] as const;

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  const query = await searchParams,
    s = await automationServices('notification.view', true);
  const page = Math.min(
    10000,
    Math.max(1, Math.floor(Number(query.page)) || 1),
  );
  const status =
    query.status === 'unread' ||
    query.status === 'read' ||
    query.status === 'archived'
      ? query.status
      : undefined;
  const data = await s.automation.notifications(page, status);
  const view = filters.find((item) => item.value === status)!;
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Notifications' },
        ]}
        icon="bell"
        title="Notifications"
        description="Alerts from leads, quotations, billing, projects and approvals in your company workspace."
        actions={
          <Link
            className="bos-btn bos-btn-secondary"
            href="/dashboard/notifications/preferences"
          >
            <PremiumIcon name="settings" size={16} />
            Preferences
          </Link>
        }
      />
      <SegmentedNav
        label="Notification status"
        items={filters.map((item) => ({
          href: item.value
            ? `/dashboard/notifications?status=${item.value}`
            : '/dashboard/notifications',
          label: item.label,
          current: item.value === status,
          count: item.value === status ? data.total : undefined,
        }))}
      />
      <Panel
        title={`${view.label} notifications`}
        description={`${data.total} matching notifications`}
        flush
      >
        {data.rows.length === 0 ? (
          <EmptyState
            icon="bell"
            title="You're all caught up"
            description="No notifications match this view."
          />
        ) : (
          <ol className="bos-list">
            {data.rows.map((row) => (
              <li key={String(row.id)} className="bos-row">
                <div className="bos-row-main">
                  <span
                    className={`bos-icon-tile bos-icon-sm bos-tone-${
                      row.status === 'unread' ? 'orange' : 'neutral'
                    }`}
                  >
                    <PremiumIcon name="bell" size={17} />
                  </span>
                  <div>
                    <Link
                      className="bos-row-title"
                      href={`/dashboard/notifications/${row.id}`}
                    >
                      {String(row.title)}
                    </Link>
                    <div className="bos-row-meta">
                      <span>{humanize(row.category)}</span>
                      <span>{formatStamp(row.created_at)}</span>
                    </div>
                  </div>
                </div>
                <div className="bos-row-side">
                  <StatusPill tone={statusTone(row.priority)}>
                    {humanize(row.priority)}
                  </StatusPill>
                  <StatusPill tone={statusTone(row.status)}>
                    {humanize(row.status)}
                  </StatusPill>
                  <NotificationControls
                    id={String(row.id)}
                    version={Number(row.version)}
                    status={String(row.status)}
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
      </Panel>
      <Pager
        label="Notification pages"
        summary={data.total > 25 ? `Page ${page}` : undefined}
        previousHref={
          page > 1 ? `?page=${page - 1}&status=${status ?? ''}` : undefined
        }
        nextHref={
          page * 25 < data.total
            ? `?page=${page + 1}&status=${status ?? ''}`
            : undefined
        }
      />
    </PremiumPage>
  );
}
