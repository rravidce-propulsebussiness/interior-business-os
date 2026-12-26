import { OwnerShell } from '../owner-shell';
import { saveReport } from './actions';
import '../owner-dashboard.css';
import '../command-centre.css';
import './reports-home.css';
import { loadReportOverview } from './workspace-data';
import { ReportOverview } from './overview';
export const dynamic = 'force-dynamic';
export default async function ReportsPage(
  request: Parameters<typeof loadReportOverview>[0],
) {
  const data = await loadReportOverview(request);
  if ('empty' in data) return data.empty;
  const {
    companyName,
    accountEmail,
    accountLabel,
    notificationsEnabled,
    navigation,
    props,
  } = data;
  return (
    <OwnerShell
      companyName={companyName}
      accountEmail={accountEmail}
      accountLabel={accountLabel}
      planLabel="Business workspace"
      navigation={navigation}
      currentHref="/dashboard/reports"
      search=""
      notificationsEnabled={notificationsEnabled}
      dashboardBrand
      searchAction="/dashboard"
      searchPlaceholder="Search leads, projects, quotations…"
    >
      <ReportOverview {...props} saveReport={saveReport} />
    </OwnerShell>
  );
}
