import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ProjectScheduleData from '../app/dashboard/projects/project-schedule-data';
import type * as ProjectStageLifecycleData from '../app/dashboard/projects/project-stage-lifecycle-data';
const mock = vi.hoisted(() => ({
  context: vi.fn(),
  workspace: vi.fn(),
  access: vi.fn(),
  schedule: vi.fn(),
  gate: vi.fn(),
  lifecycle: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
  pageServices: vi.fn(),
}));
vi.mock('../app/dashboard/projects/project-v2-data', () => ({
  projectWorkspace: mock.workspace,
}));
vi.mock('../app/dashboard/projects/project-client-access-data', () => ({
  loadProjectClientAccess: mock.access,
}));
vi.mock('../app/dashboard/projects/project-gate-data', () => ({
  loadProjectGateContext: mock.gate,
}));
vi.mock(
  '../app/dashboard/projects/project-schedule-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectScheduleData>()),
    loadProjectScheduleContext: mock.schedule,
  }),
);
vi.mock(
  '../app/dashboard/projects/project-stage-lifecycle-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectStageLifecycleData>()),
    loadProjectStageLifecycleContext: mock.lifecycle,
  }),
);
import { loadProjectWorkspace } from '../app/dashboard/projects/mobile-project-workspace';
const id = '11111111-1111-4111-8111-111111111111';
describe('authorized per-project background workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.context.mockResolvedValue({ userId: 'user', organizationId: 'org' });
    mock.workspace.mockResolvedValue({
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
    });
    mock.access.mockResolvedValue(null);
    mock.gate.mockResolvedValue({
      access: { schemaVersion: 1, complete: true, submit: false },
    });
    mock.schedule.mockResolvedValue({
      access: { schemaVersion: 1, complete: true, submit: false },
      sources: [],
    });
    mock.lifecycle.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
  });
  it('requests one read-only project and keeps its route grants separate from its records', async () => {
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(mock.workspace).toHaveBeenCalledExactlyOnceWith(id, false, {
      readOnly: true,
    });
    expect(mock.access).toHaveBeenCalledExactlyOnceWith({
      projectId: id,
      customerId: 'customer',
      organizationId: 'org',
    });
    expect(value?.details).toHaveLength(1);
    expect(value?.details[0]?.id).toBe(id);
    expect(value?.access).toMatchObject({
      projectId: id,
      organizationId: 'org',
      payments: false,
      schedule: { schemaVersion: 1, complete: true, submit: false },
      gate: { schemaVersion: 1, complete: true, submit: false },
      lifecycle: { schemaVersion: 1, complete: false, submit: false },
    });
    expect(value?.scheduleSources).toEqual([]);
    expect(value?.lifecycleSources).toEqual([]);
    expect(mock.lifecycle.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
    expect(mock.schedule.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
    expect(mock.gate.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
  });
  it('does not query another company, user or invalid project identifier', async () => {
    for (const [user, org, target] of [
      ['other', 'org', id],
      ['user', 'other', id],
      ['user', 'org', 'bad'],
    ])
      expect(await loadProjectWorkspace(user!, org!, target!)).toBeNull();
    expect(mock.workspace).not.toHaveBeenCalled();
    expect(mock.access).not.toHaveBeenCalled();
    expect(mock.schedule).not.toHaveBeenCalled();
    expect(mock.gate).not.toHaveBeenCalled();
    expect(mock.lifecycle).not.toHaveBeenCalled();
  });
  it('rejects a mismatched authorized data result before loading sharing metadata', async () => {
    mock.workspace
      .mockResolvedValueOnce({ org: 'other', project: { id } })
      .mockResolvedValueOnce({ org: 'org', project: { id: 'other' } });
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
    expect(mock.access).not.toHaveBeenCalled();
  });
  it('does not return data if the active workspace changes during the read', async () => {
    mock.context
      .mockResolvedValueOnce({ userId: 'user', organizationId: 'org' })
      .mockResolvedValueOnce({ userId: 'user', organizationId: 'other' });
    expect(await loadProjectWorkspace('user', 'org', id)).toBeNull();
  });

  it.each([
    { access: { schemaVersion: 1, complete: true, submit: true }, sources: [] },
    {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    },
    {
      access: { schemaVersion: 1, complete: true, submit: false },
      sources: [{ id: 'changed' }],
    },
  ])(
    'does not renew a descriptor if project source or planning access changed during the rich load',
    async (after) => {
      mock.schedule
        .mockResolvedValueOnce({
          access: { schemaVersion: 1, complete: true, submit: false },
          sources: [],
        })
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'changed during the read',
      );
    },
  );

  it('does not run the rich loader when the authoritative source read fails', async () => {
    mock.schedule.mockRejectedValue(new Error('Current sources unavailable'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Current sources unavailable',
    );
    expect(mock.workspace).not.toHaveBeenCalled();
    expect(mock.access).not.toHaveBeenCalled();
  });

  it.each([
    { schemaVersion: 1, complete: true, submit: true },
    { schemaVersion: 1, complete: false, submit: false },
  ])(
    'rejects changed gate permission during the rich project read',
    async (access) => {
      mock.gate
        .mockResolvedValueOnce({
          access: { schemaVersion: 1, complete: true, submit: false },
        })
        .mockResolvedValueOnce({ access });
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'gate-entry permission changed during the read',
      );
    },
  );

  it('does not load the rich project after a failed authoritative gate read', async () => {
    mock.gate.mockRejectedValue(new Error('Gate permission unavailable'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Gate permission unavailable',
    );
    expect(mock.workspace).not.toHaveBeenCalled();
    expect(mock.access).not.toHaveBeenCalled();
  });

  it('preserves an explicit denied gate capability without inventing an append source version', async () => {
    mock.gate.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.gate).toEqual({
      schemaVersion: 1,
      complete: false,
      submit: false,
    });
    expect(value?.details).toHaveLength(1);
    expect(value?.access.gate).not.toHaveProperty('version');
  });

  it('exposes a read-only project with an explicitly denied, incomplete schedule capability', async () => {
    mock.schedule.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.details).toHaveLength(1);
    expect(value?.access.schedule).toEqual({
      schemaVersion: 1,
      complete: false,
      submit: false,
    });
    expect(value?.scheduleSources).toEqual([]);
  });

  it('supplies independently indexed sources and displays their exact confirmed saved plan', async () => {
    const stageId = '22222222-2222-4222-8222-222222222222';
    const source = {
      id: `${stageId}:work:0`,
      stageId,
      kind: 'work',
      index: 0,
      title: 'Foundation layout',
      version: 7,
      plannedStart: '2026-12-22',
      plannedFinish: '2026-12-29',
      note: 'Keep lane open',
    };
    mock.workspace.mockResolvedValue({
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [
        {
          id: stageId,
          activities: ['Foundation layout'],
          inspectionTopics: [],
        },
      ],
      itemPlans: [],
    });
    mock.schedule.mockResolvedValue({
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [source],
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.scheduleSources).toEqual([source]);
    expect(value?.details[0]?.data.itemPlans).toEqual([
      {
        stageId,
        kind: 'work',
        index: 0,
        title: 'Foundation layout',
        version: 7,
        plannedStart: '2026-12-22',
        plannedFinish: '2026-12-29',
        note: 'Keep lane open',
      },
    ]);
    expect(value?.details[0]).not.toHaveProperty('scheduleSources');
  });

  it('fails before the rich read when current stage authority cannot be confirmed', async () => {
    mock.lifecycle.mockRejectedValue(new Error('Stage sources unavailable'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Stage sources unavailable',
    );
    expect(mock.workspace).not.toHaveBeenCalled();
    expect(mock.access).not.toHaveBeenCalled();
  });

  it.each([
    { access: { schemaVersion: 1, complete: true, submit: true }, sources: [] },
    {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [{ context: 'changed' }],
    },
  ])(
    'rejects lifecycle authority or version changes during the rich read',
    async (after) => {
      mock.lifecycle
        .mockResolvedValueOnce({
          access: { schemaVersion: 1, complete: false, submit: false },
          sources: [],
        })
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'stage sources or permissions changed during the read',
      );
    },
  );

  function lifecycleFixture() {
    const stageId = '22222222-2222-4222-8222-222222222222';
    const source = {
      stageId,
      title: 'Foundation',
      context: stageId + ':' + 'a'.repeat(32),
      version: 4,
      status: 'in_progress',
      actions: ['pause', 'submit_for_qc'],
      blockers: [],
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [
        {
          id: stageId,
          title: 'Foundation',
          activities: [],
          inspectionTopics: [],
        },
      ],
      stageExecution: [{ stageId, status: 'in_progress' }],
      itemPlans: [],
    };
    mock.workspace.mockResolvedValue(data);
    mock.lifecycle.mockResolvedValue({
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [source],
    });
    return { source, data };
  }

  it('forwards only coherent independent stage sources outside the rich detail body', async () => {
    const { source } = lifecycleFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.lifecycleSources).toEqual([source]);
    expect(value?.access.lifecycle).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: true,
    });
    expect(value?.details[0]).not.toHaveProperty('lifecycleSources');
  });

  it.each(['missing', 'stale', 'title'] as const)(
    'cannot manufacture a lifecycle grant from a %s rich execution read',
    async (mode) => {
      const { data } = lifecycleFixture();
      if (mode === 'missing') data.stageExecution = [];
      if (mode === 'stale') data.stageExecution[0]!.status = 'ready_for_qc';
      if (mode === 'title') data.stages[0]!.title = 'Changed quotation stage';
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current construction stage sources could not be confirmed',
      );
    },
  );
});
