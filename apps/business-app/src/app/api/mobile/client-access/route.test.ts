import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  write: vi.fn(),
  read: vi.fn(),
  context: vi.fn(),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: state.context,
}));
vi.mock('../../../../lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  validSameOrigin: (request: Request) =>
    request.headers.get('origin') === 'https://local.test',
}));
vi.mock('../../../dashboard/customers/[id]/client-access-actions', () => ({
  setClientProjectAccess: state.write,
}));
vi.mock('../../../dashboard/projects/project-client-access-data', () => ({
  loadProjectClientAccess: state.read,
}));
import { POST } from './route';

const input = {
  requestId: '11111111-1111-4111-8111-111111111111',
  projectId: '22222222-2222-4222-8222-222222222222',
  customerId: '33333333-3333-4333-8333-333333333333',
  email: 'owner@example.test',
  active: true,
};
function post(
  body: unknown,
  scope = 'user:org',
  origin = 'https://local.test',
) {
  return POST(
    new Request('https://local.test/api/mobile/client-access', {
      method: 'POST',
      headers: {
        origin,
        'X-Workspace-Scope': scope,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
  );
}
beforeEach(() => {
  state.context.mockResolvedValue({ userId: 'user', organizationId: 'org' });
  state.read.mockResolvedValue({
    customerId: input.customerId,
    projects: [{ id: input.projectId }],
    existing: [],
  });
  state.write.mockResolvedValue({ ok: true, message: 'Confirmed' });
});
it('rejects foreign origins, stale identities and malformed commands before accessing projects', async () => {
  expect((await post(input, 'user:org', 'https://external.test')).status).toBe(
    403,
  );
  expect((await post(input, 'other:org')).status).toBe(403);
  expect((await post(input, 'user:other')).status).toBe(403);
  expect((await post({ ...input, active: 'false' })).status).toBe(400);
  expect((await post({ ...input, organizationId: 'other' })).status).toBe(400);
  expect(state.read).not.toHaveBeenCalled();
  expect(state.write).not.toHaveBeenCalled();
});
it('requires current permission and refuses an absent revocation target', async () => {
  state.read.mockResolvedValueOnce(null);
  expect((await post(input)).status).toBe(403);
  expect((await post({ ...input, active: false })).status).toBe(409);
  expect(state.write).not.toHaveBeenCalled();
});
it('acknowledges only the exact canonical change and never repeats an uncertain write', async () => {
  const response = await post(input);
  expect(await response.json()).toEqual({
    ...input,
    ok: true,
    message: 'Confirmed',
  });
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(state.write).toHaveBeenCalledExactlyOnceWith(
    {
      projectId: input.projectId,
      customerId: input.customerId,
      email: input.email,
      active: true,
    },
    'user:org',
  );
  state.read.mockResolvedValue({
    customerId: input.customerId,
    projects: [],
    existing: [
      { project_id: input.projectId, email: input.email, active: true },
    ],
  });
  state.write.mockResolvedValueOnce({ ok: false, message: 'private detail' });
  const denied = await post({ ...input, active: false });
  expect(denied.status).toBe(409);
  expect(await denied.json()).toEqual({});
  expect(state.write).toHaveBeenCalledTimes(2);
});
