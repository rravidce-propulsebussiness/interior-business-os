import { OwnerShell } from './owner-shell';
import { CommandCentre } from './command-centre';
import { NoCompanyWorkspace } from './no-company-workspace';
import { loadDashboard } from './workspace-data';
import './owner-dashboard.css';
import './command-centre.css';
export const dynamic = 'force-dynamic';
export default async function Dashboard(
  request: Parameters<typeof loadDashboard>[0],
) {
  const model = await loadDashboard(request);
  if (!model) return <NoCompanyWorkspace />;
  const { shell, props } = model;

  return (
    <OwnerShell {...shell}>
      <CommandCentre {...props} />
    </OwnerShell>
  );
}
