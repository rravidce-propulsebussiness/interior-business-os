import { OwnerShell } from '../owner-shell';
import { CustomerPaymentsPanel } from './customer-payments-panel';
import { SalaryPanel } from './salary-panel';
import '../owner-dashboard.css';
import '../command-centre.css';
import './finance-home.css';
import { loadFinanceOverview } from './workspace-data';
import { FinanceOverview } from './overview';
export const dynamic = 'force-dynamic';
export default async function Finance(
  request: Pick<Parameters<typeof loadFinanceOverview>[0], 'searchParams'>,
) {
  const data = await loadFinanceOverview(request);
  if ('empty' in data) return data.empty;
  const {
    companyName,
    email,
    nav,
    notificationsEnabled,
    orgId,
    params,
    canRecord,
    props,
  } = data;
  return (
    <OwnerShell
      companyName={companyName}
      accountLabel={(email ?? 'Account').split('@')[0] ?? 'Account'}
      accountEmail={email ?? ''}
      planLabel="Business workspace"
      navigation={nav}
      currentHref="/dashboard/finance"
      search=""
      dashboardBrand
      notificationsEnabled={notificationsEnabled}
    >
      <FinanceOverview
        {...props}
        payments={
          <CustomerPaymentsPanel
            contractId={params.contract_id ?? ''}
            query={params.q ?? ''}
            page={Number(params.payment_page ?? 1)}
          />
        }
        salary={
          <SalaryPanel
            organizationId={orgId}
            canRecord={canRecord}
            canView={props.canPayments}
            month={params.month}
          />
        }
      />
    </OwnerShell>
  );
}
