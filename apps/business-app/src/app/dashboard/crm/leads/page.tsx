import { OwnerShell } from '../../owner-shell';
import { LeadsWorkspace } from './workspace';
import { LeadActivityPanel } from './lead-activity-panel';
import { PendingLeads } from './pending-leads';
import { loadLeads } from './workspace-data';
import '../../owner-dashboard.css';
import './leads.css';
import './lead-category.css';
import './leads-premium.css';
import './leads-activity.css';
export const dynamic = 'force-dynamic';
export default async function Leads(
  request: Pick<Parameters<typeof loadLeads>[0], 'searchParams'>,
) {
  const model = await loadLeads(request);

  const { shell, s, activity, queue, props } = model;
  const { rows, page, count } = props;
  return (
    <OwnerShell {...shell}>
      {' '}
      <span
        hidden
        data-phone-records={rows.map((r) => r.id + ':' + r.version).join(',')}
        data-phone-more={page * 25 < count ? 'yes' : 'no'}
      />
      <PendingLeads owner={s.context.userId + ':' + s.org} />
      <LeadsWorkspace
        {...props}
        activityPanel={
          activity ? (
            <LeadActivityPanel
              services={s}
              activity={activity}
              queue={queue}
              page={page}
              canManageFollowups={s.allowed('crm.followup.manage')}
              canManageVisits={s.allowed('crm.site_visit.manage')}
            />
          ) : null
        }
      />
    </OwnerShell>
  );
}
