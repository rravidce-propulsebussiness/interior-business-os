import Link from 'next/link';
import { automationServices } from '../../automations/service';
import {
  PageHeader,
  Panel,
  PremiumIcon,
  PremiumPage,
  StatusPill,
  humanize,
  statusTone,
} from '../../premium-page';
export default async function NotificationSourcePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await automationServices('notification.view', true),
    source = await s.automation.target(id);
  const kind = String(source.kind),
    target = String(source.id);
  const operationEntities: Record<string, string> = {
    task: 'project_tasks',
    milestone: 'project_milestones',
    inspection: 'project_inspections',
    snag: 'project_snags',
    handover: 'handover_records',
    plan: 'execution_plans',
    inventory: 'inventory_transactions',
  };
  const href =
    kind === 'lead'
      ? `/dashboard/crm/leads/${target}`
      : kind === 'followup'
        ? '/dashboard/crm/followups'
        : kind === 'quotation'
          ? `/dashboard/quotations/${source.quotation_id}`
          : operationEntities[kind]
            ? `/dashboard/operations/${operationEntities[kind]}/${target}`
            : kind === 'project'
              ? `/dashboard/crm/projects/${target}`
              : ['contract', 'invoice', 'payment', 'change_order'].includes(
                    kind,
                  )
                ? '/dashboard/finance'
                : '/dashboard/execution';
  return (
    <PremiumPage narrow>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Notifications', href: '/dashboard/notifications' },
          { label: String(source.title) },
        ]}
        icon="bell"
        eyebrow={humanize(kind)}
        title={String(source.title)}
      />
      <Panel>
        <div className="bos-source">
          <div className="bos-row-meta">
            <span>{String(source.number)}</span>
            <span>
              <StatusPill tone={statusTone(source.status)}>
                {humanize(source.status)}
              </StatusPill>
            </span>
          </div>
          <p className="bos-muted">
            Current source record. Access is checked each time you open this
            notification.
          </p>
          <Link className="bos-btn bos-btn-primary" href={href}>
            Open {kind.replaceAll('_', ' ')}
            <PremiumIcon name="arrow" size={16} />
          </Link>
        </div>
      </Panel>
    </PremiumPage>
  );
}
