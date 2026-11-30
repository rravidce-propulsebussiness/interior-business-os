import { describe, expect, it } from 'vitest';
import { workspaceRealtimeTables } from './live-workspace';

const access = { leads: true, projects: true, notifications: true };
describe('workspace realtime subscriptions', () => {
  it('scopes subscriptions to active tenant and current route', () => {
    expect(
      workspaceRealtimeTables('/company/dashboard/crm/leads', 'org', access),
    ).toEqual([{ table: 'leads', filter: 'organization_id=eq.org' }]);
    expect(
      workspaceRealtimeTables('/dashboard/projects/123', 'org', access),
    ).toEqual([
      { table: 'projects', filter: 'organization_id=eq.org' },
      { table: 'project_live_updates', filter: 'organization_id=eq.org' },
    ]);
    expect(
      workspaceRealtimeTables('/dashboard/quotations/new', 'org', access),
    ).toEqual([]);
  });
  it('does not subscribe to modules the member cannot see', () => {
    expect(
      workspaceRealtimeTables('/dashboard', 'org', {
        leads: false,
        projects: false,
        notifications: false,
      }),
    ).toEqual([]);
  });
});
