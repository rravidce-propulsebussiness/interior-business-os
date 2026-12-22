import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/mobile/lead-alerts/route';
import { refreshLeadDevices } from './lead-refresh';
const mocks = vi.hoisted(() => ({ crm: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('../app/dashboard/crm/service', () => ({ crmServices: mocks.crm }));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: mocks.db,
}));
vi.mock('./android-push-config', () => ({
  androidPushCredentials: () => ({ projectId: 'example' }),
  androidPushAccessToken: async () => 'test-token',
}));
vi.mock('server-only', () => ({}));
const request = (owner = 'agent:team') =>
  new Request('https://example.test/api/mobile/lead-alerts?since=1', {
    headers: { 'x-workspace-scope': owner },
  });
function query() {
  return {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi
      .fn()
      .mockResolvedValue({ data: [{ id: 'visible', name: 'private' }] }),
    range: vi.fn().mockResolvedValue({ data: [{ token: 'device' }] }),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.send);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it('reads only IDs visible through the current CRM session', async () => {
  const client = query();
  mocks.crm.mockResolvedValue({
    client,
    org: 'team',
    context: { userId: 'agent' },
  });
  const response = await GET(request());
  expect(mocks.crm).toHaveBeenCalledWith('lead.view');
  expect(client.eq).toHaveBeenCalledWith('organization_id', 'team');
  expect(client.neq).toHaveBeenCalledWith('lifecycle', 'archived');
  expect(await response.json()).toEqual({
    mobileScope: 'agent:team',
    now: expect.any(Number),
    ids: ['visible'],
  });
  expect(mocks.db).not.toHaveBeenCalled();
});
it('denies a switched account or lost permission before returning any IDs', async () => {
  const client = query();
  mocks.crm
    .mockResolvedValueOnce({
      client,
      org: 'team',
      context: { userId: 'agent' },
    })
    .mockRejectedValueOnce(Error());
  expect((await GET(request('old:team'))).status).toBe(403);
  expect((await GET(request())).status).toBe(403);
  expect(client.from).not.toHaveBeenCalled();
});
it('does not broadcast customer information or displayable notifications', async () => {
  const db = query();
  mocks.db.mockReturnValue(db);
  mocks.send.mockResolvedValue({ ok: true });
  await refreshLeadDevices('team');
  expect(db.eq).toHaveBeenCalledWith('organization_id', 'team');
  const msg = JSON.parse(mocks.send.mock.calls[0]![1].body).message;
  expect(msg.data).toEqual({ kind: 'workspace_refresh' });
  expect(msg.notification).toBeUndefined();
  expect(msg.android.notification).toBeUndefined();
});
