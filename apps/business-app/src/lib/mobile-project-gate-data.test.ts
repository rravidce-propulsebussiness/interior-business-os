import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  loadProjectGateContext,
  parseProjectGateContext,
} from '../app/dashboard/projects/project-gate-data';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const context = (submit = true) => ({
  organizationId: org,
  projectId: project,
  access: { schemaVersion: 1, complete: true, submit },
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: context(), error: null });
});

describe('authoritative gate-entry capability', () => {
  it.each([true, false])(
    'retains the exact current submit permission %s without inventing a version',
    async (submit) => {
      mock.rpc.mockResolvedValue({ data: context(submit), error: null });
      expect(await loadProjectGateContext(org, project)).toEqual({
        access: { schemaVersion: 1, complete: true, submit },
      });
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'project_site_gate_context',
        {
          p_org: org,
          p_project: project,
        },
      );
    },
  );

  it.each([
    null,
    [],
    { ...context(), organizationId: other },
    { ...context(), projectId: other },
    { ...context(), version: 1 },
    { ...context(), access: undefined },
    {
      ...context(),
      access: { schemaVersion: 2, complete: true, submit: true },
    },
    {
      ...context(),
      access: { schemaVersion: 1, complete: false, submit: true },
    },
    {
      ...context(),
      access: { schemaVersion: 1, complete: true, submit: 'true' },
    },
    {
      ...context(),
      access: { schemaVersion: 1, complete: true, submit: true, admin: true },
    },
  ])('rejects a missing, foreign or malformed capability %#', (value) => {
    expect(() => parseProjectGateContext(value, org, project)).toThrow(
      'could not be confirmed',
    );
  });

  it('uses only an explicit authorization denial as an incomplete read-only capability', async () => {
    mock.rpc.mockResolvedValue({
      data: context(),
      error: { code: '42501', message: 'Denied' },
    });
    expect(await loadProjectGateContext(org, project)).toEqual({
      access: { schemaVersion: 1, complete: false, submit: false },
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it.each(['PGRST202', '57014', 'XX000'])(
    'does not renew a grant or fall back when the source fails with %s',
    async (code) => {
      mock.rpc.mockResolvedValue({
        data: context(),
        error: { code, message: 'Unavailable' },
      });
      await expect(loadProjectGateContext(org, project)).rejects.toThrow(
        'could not be confirmed',
      );
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it('does not treat an empty successful response as a usable empty source', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: null });
    await expect(loadProjectGateContext(org, project)).rejects.toThrow(
      'could not be confirmed',
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid scope before requesting services or querying the database', async () => {
    await expect(loadProjectGateContext('bad', project)).rejects.toThrow();
    await expect(loadProjectGateContext(org, 'bad')).rejects.toThrow();
    expect(mock.services).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('propagates a failed read without another request', async () => {
    mock.rpc.mockRejectedValue(new Error('Connection lost'));
    await expect(loadProjectGateContext(org, project)).rejects.toThrow(
      'Connection lost',
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
