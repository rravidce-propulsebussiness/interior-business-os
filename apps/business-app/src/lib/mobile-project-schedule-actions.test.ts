import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticated: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  activeOrganization: mock.active,
}));
import { saveProjectItemSchedule } from '../app/dashboard/projects/[id]/site/stage-schedule-actions';

const organizationId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const stageId = '33333333-3333-4333-8333-333333333333';
const item = () => ({
  projectId,
  stageId,
  kind: 'work' as const,
  index: 3,
  title: '  Footing layout  ',
  version: 7,
});
const form = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    planned_start: '2026-12-22',
    planned_finish: '2026-12-28',
    note: '  Keep site access open.  ',
    ...fields,
  }))
    data.set(key, value);
  return data;
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    authorization: { requireAuthenticatedUser: mock.authenticated },
    client: { rpc: mock.rpc },
  });
  mock.authenticated.mockResolvedValue({ id: stageId });
  mock.active.mockResolvedValue({ organizationId });
  mock.rpc.mockResolvedValue({
    data: { saved: true, version: 8 },
    error: null,
  });
});

it('acknowledges only the canonical next-version receipt and preserves original date and note inputs', async () => {
  expect(await saveProjectItemSchedule(item(), form())).toEqual({
    saved: true,
    message: 'Planned dates saved. Physical work and QC remain unchanged.',
    version: 8,
  });
  expect(mock.authenticated).toHaveBeenCalledTimes(1);
  expect(mock.active).toHaveBeenCalledTimes(1);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'project_stage_item_schedule_save',
    {
      p_org: organizationId,
      p_project: projectId,
      p_stage: stageId,
      p_kind: 'work',
      p_index: 3,
      p_title: 'Footing layout',
      p_start: '2026-12-22',
      p_finish: '2026-12-28',
      p_note: '  Keep site access open.  ',
      p_expected_version: 7,
    },
  );
  expect(mock.revalidate.mock.calls).toEqual([
    ['/dashboard/projects/' + projectId],
    ['/dashboard/projects/' + projectId + '/timeline'],
  ]);
});

it.each([0, 2147483646])(
  'accepts the next receipt at version boundary %i',
  async (version) => {
    mock.rpc.mockResolvedValue({
      data: { saved: true, version: version + 1 },
      error: null,
    });
    expect(
      await saveProjectItemSchedule({ ...item(), version }, form()),
    ).toMatchObject({
      saved: true,
      version: version + 1,
    });
  },
);

it.each([
  null,
  {},
  { saved: false, version: 8 },
  { saved: 'true', version: 8 },
  { saved: true },
  { saved: true, version: '8' },
  { saved: true, version: 7 },
  { saved: true, version: 9 },
  { saved: true, version: 8.5 },
  { saved: true, version: 8, unconfirmed: true },
])('holds an unconfirmed or mismatched RPC result: %j', async (data) => {
  mock.rpc.mockResolvedValue({ data, error: null });
  expect(await saveProjectItemSchedule(item(), form())).toEqual({
    saved: false,
    message:
      'The planned-date update could not be confirmed. Review the project before submitting again.',
  });
  expect(mock.rpc).toHaveBeenCalledTimes(1);
  expect(mock.revalidate).not.toHaveBeenCalled();
});

it('retains the committed receipt if cache invalidation fails', async () => {
  mock.revalidate.mockImplementation(() => {
    throw new Error('Cache unavailable');
  });
  expect(await saveProjectItemSchedule(item(), form())).toMatchObject({
    saved: true,
    version: 8,
  });
  expect(mock.rpc).toHaveBeenCalledTimes(1);
});

it('does not acknowledge or replay a lost response', async () => {
  mock.rpc.mockRejectedValue(new Error('Connection lost after dispatch'));
  expect(await saveProjectItemSchedule(item(), form())).toEqual({
    saved: false,
    message: 'Connection lost after dispatch',
  });
  expect(mock.rpc).toHaveBeenCalledTimes(1);
  expect(mock.revalidate).not.toHaveBeenCalled();
});

it.each(['42501', '40001', '22023'])(
  'retains the canonical permission/version/input rejection %s',
  async (code) => {
    mock.rpc.mockResolvedValue({
      data: { saved: true, version: 8 },
      error: { code, message: 'Canonical rejection' },
    });
    expect(await saveProjectItemSchedule(item(), form())).toEqual({
      saved: false,
      message: 'Canonical rejection',
    });
    expect(mock.revalidate).not.toHaveBeenCalled();
  },
);

it('requires authentication and an active company before dispatch', async () => {
  mock.authenticated.mockRejectedValueOnce(new Error('Sign in required'));
  expect(await saveProjectItemSchedule(item(), form())).toMatchObject({
    saved: false,
  });
  expect(mock.active).not.toHaveBeenCalled();
  mock.active.mockResolvedValue(null);
  expect(await saveProjectItemSchedule(item(), form())).toEqual({
    saved: false,
    message: 'Select a company',
  });
  expect(mock.rpc).not.toHaveBeenCalled();
});

it.each([
  { version: -1 },
  { version: 0.5 },
  { version: 2147483647 },
  { index: 50 },
  { index: -1 },
  { title: ' ' },
  { projectId: 'invalid' },
  { organizationId },
])(
  'rejects invalid or caller-added target fields before dispatch: %j',
  async (change) => {
    expect(
      await saveProjectItemSchedule({ ...item(), ...change }, form()),
    ).toMatchObject({ saved: false });
    expect(mock.services).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  },
);

it.each([
  { planned_start: '' },
  { planned_finish: '2026-12-21' },
  { planned_start: '2026-02-30' },
  { planned_finish: '2026-12-28T00:00:00Z' },
  { note: 'x'.repeat(501) },
])(
  'keeps incomplete or invalid dates/notes from dispatch: %j',
  async (fields) => {
    expect(await saveProjectItemSchedule(item(), form(fields))).toMatchObject({
      saved: false,
    });
    expect(mock.rpc).not.toHaveBeenCalled();
  },
);

it('preserves the existing same-day planning behavior', async () => {
  expect(
    await saveProjectItemSchedule(
      item(),
      form({ planned_finish: '2026-12-22' }),
    ),
  ).toMatchObject({ saved: true });
  expect(mock.rpc.mock.calls[0]?.[1]).toMatchObject({
    p_start: '2026-12-22',
    p_finish: '2026-12-22',
  });
});
