import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cashInput,
  input as permissionInput,
} from './mobile-project-procurement-fixtures';
import type * as ProjectScheduleData from '../app/dashboard/projects/project-schedule-data';
import type * as ProjectStageLifecycleData from '../app/dashboard/projects/project-stage-lifecycle-data';
import type * as ProjectMarketplaceData from '../app/dashboard/projects/project-marketplace-request-data';
import type * as ProjectQcData from '../app/dashboard/projects/project-stage-qc-data';
import type * as ProjectDailyReportData from '../app/dashboard/projects/project-daily-report-data';
import type * as ProjectFieldData from '../app/dashboard/projects/project-stage-field-data';
import type * as ProjectMaterialData from '../app/dashboard/projects/project-material-transition-data';
import type * as ProjectOrderingData from '../app/dashboard/projects/project-material-order-permission-data';
import type * as ProjectCashData from '../app/dashboard/projects/project-material-cash-data';
import { newProjectStageFieldForm } from '../app/dashboard/projects/project-stage-field-schema';
import type {
  ProjectStageFieldSource,
  ProjectStageFieldPhoto,
} from '../app/dashboard/projects/project-stage-field-types';
const mock = vi.hoisted(() => ({
  context: vi.fn(),
  workspace: vi.fn(),
  access: vi.fn(),
  schedule: vi.fn(),
  gate: vi.fn(),
  lifecycle: vi.fn(),
  marketplace: vi.fn(),
  qc: vi.fn(),
  daily: vi.fn(),
  field: vi.fn(),
  material: vi.fn(),
  ordering: vi.fn(),
  cash: vi.fn(),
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
vi.mock(
  '../app/dashboard/projects/project-marketplace-request-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectMarketplaceData>()),
    loadProjectMarketplaceRequestContext: mock.marketplace,
  }),
);
import { loadProjectWorkspace } from '../app/dashboard/projects/mobile-project-workspace';
vi.mock(
  '../app/dashboard/projects/project-stage-qc-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectQcData>()),
    loadProjectStageQcContext: mock.qc,
  }),
);
vi.mock(
  '../app/dashboard/projects/project-daily-report-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectDailyReportData>()),
    loadProjectDailyReportContext: mock.daily,
  }),
);
vi.mock(
  '../app/dashboard/projects/project-material-transition-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectMaterialData>()),
    loadProjectMaterialTransitionContext: mock.material,
  }),
);
const id = '11111111-1111-4111-8111-111111111111';
vi.mock(
  '../app/dashboard/projects/project-material-order-permission-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectOrderingData>()),
    loadProjectMaterialOrderPermissionContext: mock.ordering,
  }),
);
vi.mock(
  '../app/dashboard/projects/project-material-cash-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectCashData>()),
    loadProjectMaterialCashContext: mock.cash,
  }),
);
vi.mock(
  '../app/dashboard/projects/project-stage-field-data',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ProjectFieldData>()),
    loadProjectStageFieldContext: mock.field,
  }),
);
describe('authorized per-project background workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.ordering.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      source: null,
      members: [],
      reason: 'Current ordering authority unavailable.',
    });
    mock.cash.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      policy: null,
      reason: 'Current direct cash sources unavailable.',
    });
    mock.material.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      policy: null,
      reason: 'Current material sources unavailable.',
    });
    mock.context.mockResolvedValue({ userId: 'user', organizationId: 'org' });
    mock.workspace.mockResolvedValue({
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
      marketplaceOffers: [],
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
    mock.marketplace.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      offers: [],
      reason: 'Current supplier terms are unavailable.',
    });
    mock.daily.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      target: null,
      policy: null,
      reason: 'Current report source is unavailable.',
    });
    mock.field.mockResolvedValue({
      access: {
        schemaVersion: 1,
        complete: false,
        submit: false,
        upload: false,
      },
      sources: [],
      photos: [],
      reason: 'Current field sources are unavailable.',
    });
    mock.qc.mockResolvedValue({
      access: {
        schemaVersion: 1,
        complete: false,
        submit: false,
        upload: false,
      },
      sources: [],
      photos: [],
      reason: 'Current inspection sources are unavailable.',
    });
  });
  it('requests one read-only project and keeps its route grants separate from its records', async () => {
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(mock.workspace).toHaveBeenCalledExactlyOnceWith(id, false, {
      readOnly: true,
      requireComplete: true,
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
      marketplaceRequest: { schemaVersion: 1, complete: false, submit: false },
      stageQc: {
        schemaVersion: 1,
        complete: false,
        submit: false,
        upload: false,
      },
    });
    expect(value?.scheduleSources).toEqual([]);
    expect(value?.lifecycleSources).toEqual([]);
    expect(value?.marketplaceRequestSources).toEqual([]);
    expect(value?.marketplaceRequestOffers).toEqual([]);
    expect(value?.marketplaceRequestReason).toBe(
      'Current supplier terms are unavailable.',
    );
    expect(value?.stageQcSources).toEqual([]);
    expect(value?.stageQcPhotos).toEqual([]);
    expect(value?.stageQcReason).toBe(
      'Current inspection sources are unavailable.',
    );
    expect(mock.qc.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
    expect(mock.marketplace.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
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
    expect(mock.marketplace).not.toHaveBeenCalled();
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

  it('fails before loading a rich project if supplier sources cannot be read', async () => {
    mock.marketplace.mockRejectedValue(
      new Error('Supplier sources unavailable'),
    );
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Supplier sources unavailable',
    );
    expect(mock.workspace).not.toHaveBeenCalled();
  });

  it('does not load a project with an unreadable QC evidence projection', async () => {
    mock.qc.mockRejectedValue(new Error('QC evidence unavailable'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'QC evidence unavailable',
    );
    expect(mock.workspace).not.toHaveBeenCalled();
  });

  function qcFixture() {
    const stageId = '33333333-3333-4333-8333-333333333333';
    const source = {
      stageId,
      stageTitle: 'Foundation',
      index: 0,
      title: 'Verify founding depth',
      fieldCheckId: '44444444-4444-4444-8444-444444444444',
      fieldStatus: 'passed',
      fieldActor: '55555555-5555-4555-8555-555555555555',
      context: stageId + ':' + 'a'.repeat(32),
      version: 2,
      status: 'ready_for_qc',
      decisions: ['passed', 'failed'],
      blockers: [],
    };
    const photo = {
      mediaId: '66666666-6666-4666-8666-666666666666',
      generation: stageId,
      version: 1,
      filename: 'foundation.png',
      mime: 'image/png',
      byteSize: 4,
      sha256: 'b'.repeat(64),
    };
    const context = {
      access: { schemaVersion: 1, complete: true, submit: true, upload: true },
      sources: [source],
      photos: [photo],
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [
        {
          id: stageId,
          title: source.stageTitle,
          activities: [],
          inspectionTopics: [source.title],
        },
      ],
      stageExecution: [{ stageId, status: source.status }],
      itemPlans: [],
      marketplaceOffers: [],
      stageQc: {
        canReview: true,
        isOwner: false,
        inspectorAssigned: true,
        records: [],
      },
      site: {
        materials: [],
        checks: [
          {
            id: source.fieldCheckId,
            title: source.title,
            status: source.fieldStatus,
            checked_by: source.fieldActor,
          },
        ],
        media: [
          { id: photo.mediaId, filename: photo.filename, mime: photo.mime },
        ],
      },
    };
    mock.qc.mockResolvedValue(context);
    mock.schedule.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
    mock.workspace.mockResolvedValue(data);
    return { source, photo, context, data };
  }

  it('keeps the exact QC source and photo metadata independent of the rich displayed body', async () => {
    const { source, photo } = qcFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.stageQc).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: true,
      upload: true,
    });
    expect(value?.stageQcSources).toEqual([source]);
    expect(value?.stageQcPhotos).toEqual([photo]);
    expect(value?.stageQcReason).toBeNull();
    expect(value?.details[0]).not.toHaveProperty('stageQcSources');
    expect(value?.details[0]).not.toHaveProperty('stageQcPhotos');
  });

  it.each([
    'source',
    'photo',
    'photoGeneration',
    'decision',
    'submit',
    'upload',
  ] as const)(
    'rejects a changed QC %s projection during the project read',
    async (change) => {
      const { context } = qcFixture();
      const after = structuredClone(context);
      if (change === 'source') after.sources[0]!.version++;
      if (change === 'photo') after.photos[0]!.sha256 = 'c'.repeat(64);
      if (change === 'photoGeneration') after.photos[0]!.generation = id;
      if (change === 'decision') after.sources[0]!.decisions = ['failed'];
      if (change === 'submit') after.access.submit = false;
      if (change === 'upload') after.access.upload = false;
      mock.qc
        .mockReset()
        .mockResolvedValueOnce(context)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Project QC sources, photo evidence or permissions changed',
      );
    },
  );

  it.each([
    'stage',
    'title',
    'state',
    'fieldStatus',
    'fieldActor',
    'photo',
    'filename',
    'mime',
    'reviewer',
  ] as const)(
    'does not grant QC against a different rich %s value',
    async (change) => {
      const { data } = qcFixture();
      if (change === 'stage') data.stages = [];
      if (change === 'title')
        data.stages[0]!.inspectionTopics[0] = 'A different inspection';
      if (change === 'state') data.stageExecution[0]!.status = 'certified';
      if (change === 'fieldStatus') data.site.checks[0]!.status = 'failed';
      if (change === 'fieldActor') data.site.checks[0]!.checked_by = id;
      if (change === 'photo') data.site.media = [];
      if (change === 'filename') data.site.media[0]!.filename = 'other.png';
      if (change === 'mime') data.site.media[0]!.mime = 'image/jpeg';
      if (change === 'reviewer') data.stageQc.canReview = false;
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current on-site QC sources and photo identities could not be confirmed',
      );
    },
  );

  it('does not fabricate an absent rich check when the authorized source lies outside the finite display window', async () => {
    const { data, source } = qcFixture();
    data.site.checks = [];
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.stageQcSources).toEqual([source]);
    expect(value?.details[0]?.data.site?.checks).toEqual([]);
  });

  function dailyFixture() {
    const context = {
      access: { schemaVersion: 1 as const, complete: true, submit: true },
      target: { context: '33333333-3333-4333-8333-333333333333' },
      policy: {
        today: '2026-12-23',
        minDate: '2026-12-16',
        maxDate: '2026-12-24',
      },
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer', name: 'Original site name' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
      marketplaceOffers: [],
      site: {
        role: 'site_engineer',
        stage: 'execution',
        canManage: false,
        reports: [],
      },
    };
    mock.workspace.mockResolvedValue(data);
    mock.daily.mockResolvedValue(context);
    return { context, data };
  }

  it('transfers an independent daily report source and server window without writing or inventing report rows', async () => {
    const { context } = dailyFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.dailyReport).toEqual(context.access);
    expect(value?.dailyReportTarget).toEqual(context.target);
    expect(value?.dailyReportPolicy).toEqual(context.policy);
    expect(value?.dailyReportReason).toBeNull();
    expect(value?.dailyReportProjectTitle).toBe('Original site name');
    expect(value?.details[0]?.data.site?.reports).toEqual([]);
    expect(value?.details[0]).not.toHaveProperty('dailyReportTarget');
    expect(mock.daily).toHaveBeenCalledTimes(2);
    expect(mock.daily).toHaveBeenNthCalledWith(1, 'org', id);
    expect(mock.daily).toHaveBeenNthCalledWith(2, 'org', id);
  });
  it.each(['context', 'permission', 'window', 'incomplete'] as const)(
    'holds a report transfer when %s changes during rich loading',
    async (change) => {
      const { context } = dailyFixture();
      const after = structuredClone(context);
      if (change === 'context') after.target.context = id;
      if (change === 'permission') after.access.submit = false;
      if (change === 'window')
        after.policy = {
          today: '2026-12-24',
          minDate: '2026-12-17',
          maxDate: '2026-12-25',
        };
      if (change === 'incomplete') after.access.complete = false;
      mock.daily
        .mockReset()
        .mockResolvedValueOnce(context)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Daily report source, permission or date window changed',
      );
    },
  );
  it.each(['role', 'phase', 'grant', 'missing'] as const)(
    'rejects daily authority inconsistent with the rich %s record',
    async (change) => {
      const { context, data } = dailyFixture();
      if (change === 'role') data.site.role = 'watchman';
      if (change === 'phase') data.site.stage = 'handover';
      if (change === 'grant') context.access.submit = false;
      if (change === 'missing')
        mock.workspace.mockResolvedValue({ ...data, site: null });
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'daily-report permission',
      );
    },
  );
  it('keeps a current read-only report generation after execution closes', async () => {
    const { context, data } = dailyFixture();
    data.site.stage = 'handover';
    context.access.submit = false;
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.dailyReportTarget).toEqual(context.target);
    expect(value?.access.dailyReport).toEqual({
      ...context.access,
      submit: false,
    });
  });
  it('keeps complete read access and server date policy when site state is absent', async () => {
    const { context, data } = dailyFixture();
    mock.workspace.mockResolvedValue({ ...data, site: null });
    mock.daily.mockResolvedValue({
      ...context,
      access: { ...context.access, submit: false },
      target: null,
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.dailyReportTarget).toBeNull();
    expect(value?.dailyReportPolicy).toEqual(context.policy);
    expect(value?.access.dailyReport).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: false,
    });
  });
  it('refuses transient report-source errors instead of granting from the rich site role', async () => {
    dailyFixture();
    mock.daily.mockRejectedValue(
      new Error('Daily source transport unavailable'),
    );
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Daily source transport unavailable',
    );
  });
  it.each(['', 'x'.repeat(201), '\u0000', '\ud800'])(
    'omits invalid report discovery display text without granting from it',
    async (name) => {
      const { data, context } = dailyFixture();
      data.project.name = name;
      const value = await loadProjectWorkspace('user', 'org', id);
      expect(value?.dailyReportProjectTitle).toBeNull();
      expect(value?.dailyReportTarget).toEqual(context.target);
    },
  );
  it('retains bounded Unicode project names as display-only metadata', async () => {
    const { data } = dailyFixture();
    data.project.name = '\ud83c\udfd7'.repeat(200);
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.dailyReportProjectTitle).toBe(data.project.name);
  });

  function marketplaceFixture() {
    const materialId = '33333333-3333-4333-8333-333333333333';
    const source = {
      materialId,
      item: 'Cement',
      quantity: '10.000',
      unit: 'bags',
      context: materialId + ':' + 'a'.repeat(32),
      version: 2,
    };
    const offer = {
      productId: '44444444-4444-4444-8444-444444444444',
      name: 'Cement',
      sku: 'C-1',
      unit: 'bag',
      price: '420.00',
      minQuantity: '1.000',
      currency: 'INR',
      sellerId: '55555555-5555-4555-8555-555555555555',
      sellerOrganizationId: '66666666-6666-4666-8666-666666666666',
      sellerName: 'Fixture supplier',
      context: materialId + ':' + 'b'.repeat(32),
      version: 3,
    };
    const context = {
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [source],
      offers: [offer],
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
      site: {
        materials: [
          {
            id: materialId,
            item: 'Cement',
            quantity: 10,
            unit: 'bags',
            status: 'approved',
            source: '',
            vendor_reference: '',
            marketplace_status: '',
          },
        ],
      },
      marketplaceOffers: [
        {
          id: offer.productId,
          name: 'Cement',
          sku: 'C-1',
          unit: 'bag',
          price: 420,
          minQuantity: 1,
          currency: 'INR',
          seller: 'Fixture supplier',
        },
      ],
    };
    mock.workspace.mockResolvedValue(data);
    mock.marketplace.mockResolvedValue(context);
    return { source, offer, context, data };
  }

  it('transfers exact supplier terms outside the independently rendered project body', async () => {
    const { source, offer } = marketplaceFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.marketplaceRequestSources).toEqual([source]);
    expect(value?.marketplaceRequestOffers).toEqual([offer]);
    expect(value?.marketplaceRequestReason).toBeNull();
    expect(value?.access.marketplaceRequest.submit).toBe(true);
    expect(value?.details[0]).not.toHaveProperty('marketplaceRequestSources');
    expect(value?.details[0]).not.toHaveProperty('marketplaceRequestOffers');
  });

  it.each(['price', 'source', 'permission', 'seller'] as const)(
    'holds a supplier transfer when %s changes during the rich project load',
    async (change) => {
      const { context } = marketplaceFixture();
      const after = structuredClone(context);
      if (change === 'price') after.offers[0]!.price = '421.00';
      if (change === 'seller')
        after.offers[0]!.context = after.offers[0]!.context.replace(/b/g, 'c');
      if (change === 'source') after.sources[0]!.version++;
      if (change === 'permission') after.access.submit = false;
      mock.marketplace
        .mockReset()
        .mockResolvedValueOnce(context)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'supplier sources, offers or permissions changed',
      );
    },
  );

  it.each(['quantity', 'price', 'order', 'missing'] as const)(
    'rejects a stable supplier descriptor with a mismatched rich %s record',
    async (change) => {
      const { data } = marketplaceFixture();
      if (change === 'quantity') data.site.materials[0]!.quantity++;
      if (change === 'price') data.marketplaceOffers[0]!.price++;
      if (change === 'order')
        data.site.materials[0]!.marketplace_status = 'requested';
      if (change === 'missing') data.site.materials = [];
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'material and supplier sources could not be confirmed',
      );
    },
  );
  function fieldFixture() {
    const stageId = '33333333-3333-4333-8333-333333333333';
    const source: ProjectStageFieldSource = {
      stageId,
      stageTitle: 'Foundation work',
      kind: 'work',
      index: 0,
      title: 'Excavate foundation trenches',
      context: stageId + ':' + 'a'.repeat(32),
      version: 7,
      stageStatus: 'in_progress',
      status: 'in_progress',
      recordId: null,
      actorId: null,
      assigneeId: null,
      photo: null,
      actions: ['pause', 'measure', 'complete'],
      blockers: [],
      currentValues: newProjectStageFieldForm(),
    };
    const photo: ProjectStageFieldPhoto = {
      mediaId: '44444444-4444-4444-8444-444444444444',
      generation: '55555555-5555-4555-8555-555555555555',
      version: 2,
      filename: 'exact-field-photo.png',
      mime: 'image/png',
      byteSize: 50,
      sha256: 'b'.repeat(64),
    };
    const context: ProjectFieldData.ProjectStageFieldContext = {
      access: { schemaVersion: 1, complete: true, submit: true, upload: true },
      sources: [
        source,
        {
          ...structuredClone(source),
          kind: 'activity',
          actions: ['done', 'reopen'],
        },
        {
          ...structuredClone(source),
          kind: 'check',
          title: 'Check founding depth',
          status: 'pending',
          actions: ['done', 'failed', 'reopen'],
        },
      ],
      photos: [photo],
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [
        {
          id: stageId,
          title: source.stageTitle,
          activities: [source.title],
          inspectionTopics: ['Check founding depth'],
        },
      ],
      stageExecution: [{ stageId, status: source.stageStatus }],
      stageProgress: {
        work: [
          {
            stage_id: stageId,
            index: 0,
            status: source.status,
            photo_id: null as string | null,
            assignee_id: null as string | null,
          },
        ],
        checks: [] as Record<string, unknown>[],
        qualityStages: [],
      },
      flow: {
        optional: [] as { stageId: string; index: number; title: string }[],
      },
      itemPlans: [],
      marketplaceOffers: [],
      site: {
        role: 'site_engineer',
        canManage: false,
        stage: 'execution',
        reports: [],
        materials: [],
        checks: [] as Record<string, unknown>[],
        media: [
          { id: photo.mediaId, filename: photo.filename, mime: photo.mime },
        ],
      },
    };
    mock.schedule.mockResolvedValue({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
    mock.field.mockResolvedValue(context);
    mock.workspace.mockResolvedValue(data);
    return { context, data, source, photo };
  }
  it('transfers independent work, activity and check identities without fabricating canonical field progress', async () => {
    const { context, data } = fieldFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.stageField).toEqual(context.access);
    expect(value?.stageFieldSources).toEqual(context.sources);
    expect(value?.stageFieldPhotos).toEqual(context.photos);
    expect(value?.stageFieldReason).toBeNull();
    expect(value?.details[0]?.data.stageProgress).toEqual(data.stageProgress);
    expect(value?.details[0]).not.toHaveProperty('stageFieldSources');
    expect(value?.details[0]).not.toHaveProperty('stageFieldPhotos');
    expect(mock.field.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
  });
  it.each([
    'revision',
    'generation',
    'action',
    'defaults',
    'photo',
    'photoGeneration',
    'submit',
    'upload',
    'completeness',
  ] as const)(
    'holds a field projection when its %s changes during rich loading',
    async (change) => {
      const { context } = fieldFixture();
      const after = structuredClone(context);
      if (change === 'revision') after.sources[0]!.version++;
      if (change === 'generation')
        after.sources[0]!.context = id + ':' + 'c'.repeat(32);
      if (change === 'action') after.sources[0]!.actions = ['pause'];
      if (change === 'defaults')
        after.sources[0]!.currentValues.crew = 'Different crew';
      if (change === 'photo') after.photos[0]!.sha256 = 'c'.repeat(64);
      if (change === 'photoGeneration') after.photos[0]!.generation = id;
      if (change === 'submit') after.access.submit = false;
      if (change === 'upload') after.access.upload = false;
      if (change === 'completeness') after.access.complete = false;
      mock.field
        .mockReset()
        .mockResolvedValueOnce(context)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Project field sources, actions or photo evidence changed',
      );
    },
  );
  it.each([
    'stage',
    'title',
    'stageStatus',
    'status',
    'assignee',
    'photo',
    'filename',
    'mime',
    'role',
    'duplicateWork',
    'newActivity',
    'newCheck',
    'optional',
    'missingActivitySource',
    'missingCheckSource',
  ] as const)(
    'rejects field authority against an inconsistent rich %s record',
    async (change) => {
      const { context, data } = fieldFixture();
      if (change === 'stage') data.stages = [];
      if (change === 'title') data.stages[0]!.activities[0] = 'Different work';
      if (change === 'stageStatus')
        data.stageExecution[0]!.status = 'certified';
      if (change === 'status') data.stageProgress.work[0]!.status = 'completed';
      if (change === 'assignee') data.stageProgress.work[0]!.assignee_id = id;
      if (change === 'photo') data.site.media = [];
      if (change === 'filename') data.site.media[0]!.filename = 'different.png';
      if (change === 'mime') data.site.media[0]!.mime = 'image/jpeg';
      if (change === 'role') data.site.role = 'watchman';
      if (change === 'duplicateWork')
        data.stageProgress.work.push({ ...data.stageProgress.work[0]! });
      if (change === 'newActivity')
        data.stages[0]!.activities.push('New unsourced work');
      if (change === 'newCheck')
        data.stages[0]!.inspectionTopics.push('New unsourced check');
      if (change === 'optional')
        data.flow.optional.push({
          stageId: data.stages[0]!.id,
          index: 1000,
          title: 'New optional work',
        });
      if (change === 'missingActivitySource')
        context.sources = context.sources.filter((s) => s.kind !== 'activity');
      if (change === 'missingCheckSource')
        context.sources = context.sources.filter((s) => s.kind !== 'check');
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current field work, check identities and evidence could not be confirmed',
      );
    },
  );
  it('keeps exact source-bound older photo evidence outside the finite gallery without inventing a displayed media row', async () => {
    const { context, data, photo } = fieldFixture();
    for (const source of context.sources.filter((s) => s.kind !== 'check'))
      source.photo = photo;
    data.stageProgress.work[0]!.photo_id = photo.mediaId;
    data.site.media = [];
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.stageFieldPhotos).toEqual([photo]);
    expect(value?.details[0]?.data.site?.media).toEqual([]);
  });
  it('retains exact older check identity outside finite display windows and rejects any independently contradictory row', async () => {
    const { context, data } = fieldFixture();
    const check = context.sources.find((s) => s.kind === 'check')!;
    check.recordId = '77777777-7777-4777-8777-777777777777';
    check.status = 'passed';
    check.actorId = id;
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.stageFieldSources.find((s) => s.kind === 'check')).toEqual(
      check,
    );
    expect(value?.details[0]?.data.site?.checks).toEqual([]);
    data.site.checks.push({
      id: check.recordId,
      title: check.title,
      status: 'failed',
      checked_by: id,
      photo_id: null,
    });
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Current field work, check identities and evidence could not be confirmed',
    );
  });
  it('never replaces a field projection when its second authority read fails', async () => {
    const { context } = fieldFixture();
    mock.field
      .mockReset()
      .mockResolvedValueOnce(context)
      .mockRejectedValueOnce(new Error('Field read failed'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Field read failed',
    );
  });
  function materialFixture() {
    const materialId = '33333333-3333-4333-8333-333333333333';
    const source = {
      materialId,
      item: 'Cement',
      quantity: '10.000',
      unit: 'bags' as const,
      context: materialId + ':' + 'a'.repeat(32),
      version: 2,
      status: 'approved' as const,
      source: 'undecided' as const,
      reference: '',
      deliveryDate: null,
      deliveryWindow: null,
      orderAmount: null,
      receivedQuantity: null,
      decisionNote: null,
      marketplaceOrderId: null,
      marketplaceStatus: null,
      actions: ['place_outside_order'] as string[],
      blockers: [],
      currentValues: {
        action: '',
        decision_note: '',
        reference: '',
        delivery_date: '',
        delivery_window: 'evening',
        order_amount: '',
        received_quantity: '',
      },
    };
    const context = {
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [source],
      policy: {
        today: '2026-12-23',
        minDate: '2026-12-23',
        maxDate: '2027-12-23',
      },
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
      marketplaceOffers: [],
      site: {
        materials: [
          {
            id: materialId,
            project_id: id,
            item: 'Cement',
            quantity: 10,
            unit: 'bags',
            status: 'approved',
            source: 'undecided',
            vendor_reference: '',
            expected_delivery_date: null,
            expected_delivery_window: null,
            order_amount: null,
            received_quantity: null,
            decision_note: null,
            marketplace_order_id: null,
            marketplace_status: null,
          },
        ],
      },
    };
    mock.workspace.mockResolvedValue(data);
    mock.material.mockResolvedValue(context);
    return { context, data, source };
  }
  it('transfers the complete material state and date policy separately from the independently read project body', async () => {
    const { context, source, data } = materialFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.materialTransition).toEqual(context.access);
    expect(value?.materialTransitionSources).toEqual([source]);
    expect(value?.materialTransitionPolicy).toEqual(context.policy);
    expect(value?.materialTransitionReason).toBeNull();
    expect(value?.details[0]?.data.site?.materials).toEqual(
      data.site.materials,
    );
    expect(value?.details[0]).not.toHaveProperty('materialTransitionSources');
    expect(mock.material.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
  });
  it.each([
    'target',
    'state',
    'actions',
    'permission',
    'complete',
    'policy',
    'seed',
  ] as const)(
    'rejects a material %s change between the two authority reads',
    async (change) => {
      const { context } = materialFixture();
      const after = structuredClone(context);
      if (change === 'target') after.sources[0]!.version++;
      if (change === 'state')
        after.sources[0]!.reference = 'A later canonical order';
      if (change === 'actions') after.sources[0]!.actions = [];
      if (change === 'permission') after.access.submit = false;
      if (change === 'complete') after.access.complete = false;
      if (change === 'policy')
        after.policy = {
          today: '2026-12-24',
          minDate: '2026-12-24',
          maxDate: '2027-12-24',
        };
      if (change === 'seed')
        after.sources[0]!.currentValues.reference = 'Updated seed';
      mock.material
        .mockReset()
        .mockResolvedValueOnce(context)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Project material sources, actions or delivery policy changed',
      );
    },
  );
  it.each([
    'id',
    'project_id',
    'item',
    'quantity',
    'unit',
    'status',
    'source',
    'vendor_reference',
    'expected_delivery_date',
    'expected_delivery_window',
    'order_amount',
    'received_quantity',
    'decision_note',
    'marketplace_order_id',
    'marketplace_status',
    'missing',
    'extra',
    'duplicate',
  ] as const)(
    'refuses material authority inconsistent with the independent rich %s value',
    async (change) => {
      const { data } = materialFixture();
      const row = data.site.materials[0]!;
      if (change === 'missing') data.site.materials = [];
      else if (change === 'extra')
        data.site.materials.push({
          ...row,
          id: '44444444-4444-4444-8444-444444444444',
        });
      else if (change === 'duplicate') data.site.materials.push({ ...row });
      else
        Object.assign(row, {
          [change]:
            change === 'quantity'
              ? 11
              : change === 'order_amount'
                ? 123.4
                : change === 'received_quantity'
                  ? 8
                  : 'changed',
        });
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current material decisions, ordering authority and delivery state could not be confirmed',
      );
    },
  );
  it.each(['order_amount', 'received_quantity'] as const)(
    'does not mistake malformed non-null %s for an unknown canonical value',
    async (field) => {
      for (const invalid of ['changed', '', 'NaN', 'Infinity', true, {}]) {
        const { data } = materialFixture();
        Object.assign(data.site.materials[0]!, { [field]: invalid });
        await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
          'Current material decisions, ordering authority and delivery state could not be confirmed',
        );
      }
    },
  );
  it('keeps a complete read-only material grant separate from visible ordering and approval controls', async () => {
    const { context } = materialFixture();
    mock.material.mockResolvedValue({
      ...context,
      access: { ...context.access, submit: false },
      sources: [],
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.materialTransition).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: false,
    });
    expect(value?.materialTransitionSources).toEqual([]);
    expect(value?.materialTransitionPolicy).toEqual(context.policy);
    expect(value?.details[0]?.data.site?.materials).toHaveLength(1);
  });
  it('does not retire or replace saved material sources when the second source read fails', async () => {
    const { context } = materialFixture();
    mock.material
      .mockReset()
      .mockResolvedValueOnce(context)
      .mockRejectedValueOnce(new Error('Material source read unavailable'));
    await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
      'Material source read unavailable',
    );
  });
  function procurementFixture() {
    const memberId = permissionInput.values.user_id;
    const ordering = {
      access: { schemaVersion: 1 as const, complete: true, submit: true },
      source: {
        context: id + ':' + 'a'.repeat(32),
        version: 4,
        submit: true,
        blockers: [] as string[],
        currentValues: { user_id: '', allowed: 'true' },
      },
      members: [
        {
          userId: memberId,
          label: 'Procurement user',
          role: 'procurement' as const,
          canOrder: false,
        },
      ],
      reason: null,
    };
    const source = {
      ...structuredClone(cashInput.target),
      submit: true,
      blockers: [] as string[],
      currentValues: {
        supplier: '',
        amount: '',
        paid_date: '',
        reference: '',
        note: '',
      },
    };
    const cash = {
      access: { schemaVersion: 1 as const, complete: true, submit: true },
      sources: [source],
      policy: { today: '2026-12-23', maxDate: '2026-12-24' },
      reason: null,
    };
    const data = {
      org: 'org',
      project: { id, customerId: 'customer' },
      permissions: { payments: false },
      stages: [],
      stageExecution: [],
      itemPlans: [],
      marketplaceOffers: [],
      materialAccess: {
        canOrder: true,
        canApprove: true,
        grants: [{ userId: memberId, canOrder: false }],
      },
      site: {
        canManage: true,
        memberOptions: [{ id: memberId, label: 'visible label' }],
        materials: [
          {
            id: source.materialId,
            project_id: id,
            item: source.item,
            quantity: Number(source.quantity),
            unit: source.unit,
            status: source.status,
            source: source.source,
            vendor_reference: source.reference,
            expected_delivery_date: source.deliveryDate,
            expected_delivery_window: source.deliveryWindow,
            order_amount: source.orderAmount,
            received_quantity: source.receivedQuantity,
            decision_note: source.decisionNote,
            marketplace_order_id: source.marketplaceOrderId,
            marketplace_status: source.marketplaceStatus,
            homeowner_paid_amount: null,
          },
        ],
      },
    };
    mock.workspace.mockResolvedValue(data);
    mock.ordering.mockResolvedValue(ordering);
    mock.cash.mockResolvedValue(cash);
    return { data, ordering, cash, source };
  }
  it('projects coherent ordering and cash sources separately from finance and generic project management', async () => {
    const { data, ordering, cash } = procurementFixture();
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.materialOrderPermission).toEqual(ordering.access);
    expect(value?.access.materialCash).toEqual(cash.access);
    expect(value?.access.payments).toBe(false);
    expect(value?.materialOrderPermissionSource).toEqual(ordering.source);
    expect(value?.materialOrderPermissionMembers).toEqual(ordering.members);
    expect(value?.materialCashSources).toEqual(cash.sources);
    expect(value?.materialCashPolicy).toEqual(cash.policy);
    expect(value?.details[0]?.data.site?.materials).toEqual(
      data.site.materials,
    );
    expect(value?.details[0]).not.toHaveProperty('materialCashSources');
    expect(mock.ordering.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
    expect(mock.cash.mock.calls).toEqual([
      ['org', id],
      ['org', id],
    ]);
  });

  it.each(['version', 'members', 'memberGrant', 'seed', 'access'] as const)(
    'refuses a permission %s change during the rich project read',
    async (change) => {
      const { ordering } = procurementFixture(),
        after = structuredClone(ordering);
      if (change === 'version') after.source.version++;
      if (change === 'members') after.members = [];
      if (change === 'memberGrant') after.members[0]!.canOrder = true;
      if (change === 'seed') after.source.currentValues.allowed = 'false';
      if (change === 'access') after.access.submit = false;
      mock.ordering
        .mockReset()
        .mockResolvedValueOnce(ordering)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Project ordering authority or eligible members changed during the read',
      );
    },
  );
  it.each([
    'version',
    'state',
    'sourceGrant',
    'access',
    'date',
    'seed',
    'removed',
  ] as const)(
    'refuses a cash %s change during the independent project read',
    async (change) => {
      const { cash } = procurementFixture(),
        after = structuredClone(cash);
      if (change === 'version') after.sources[0]!.version++;
      if (change === 'state') after.sources[0]!.reference = 'Changed order';
      if (change === 'sourceGrant') after.sources[0]!.submit = false;
      if (change === 'access') after.access.submit = false;
      if (change === 'date') after.policy.today = '2026-12-24';
      if (change === 'seed') after.sources[0]!.currentValues.amount = '100';
      if (change === 'removed') after.sources = [];
      mock.cash
        .mockReset()
        .mockResolvedValueOnce(cash)
        .mockResolvedValueOnce(after);
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Direct supplier cash sources, authority or date policy changed during the read',
      );
    },
  );
  it.each([
    'manager',
    'missingMember',
    'duplicateMember',
    'duplicateGrant',
    'changedGrant',
    'missingSource',
  ] as const)(
    'refuses inconsistent visible ordering %s authority',
    async (change) => {
      const { data, ordering } = procurementFixture();
      if (change === 'manager') data.site.canManage = false;
      if (change === 'missingMember') data.site.memberOptions = [];
      if (change === 'duplicateMember')
        data.site.memberOptions.push({ ...data.site.memberOptions[0]! });
      if (change === 'duplicateGrant')
        data.materialAccess.grants.push({ ...data.materialAccess.grants[0]! });
      if (change === 'changedGrant')
        data.materialAccess.grants[0]!.canOrder = true;
      if (change === 'missingSource')
        mock.ordering.mockResolvedValue({ ...ordering, source: null });
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current project ordering authority and eligible team could not be confirmed',
      );
    },
  );

  it.each([0, 1, '0', '100.00', 'invalid'])(
    'rejects an unpaid cash source when the visible material has paid amount %s',
    async (amount) => {
      const { data } = procurementFixture();
      Object.assign(data.site.materials[0]!, { homeowner_paid_amount: amount });
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Current supplier confirmation, direct cash settlement and ordering authority could not be confirmed',
      );
    },
  );
  it('keeps independent read-only grants even when project management allows other actions', async () => {
    const { ordering, cash } = procurementFixture();
    mock.ordering.mockResolvedValue({
      ...ordering,
      access: { ...ordering.access, submit: false },
      source: null,
      members: [],
    });
    mock.cash.mockResolvedValue({
      ...cash,
      access: { ...cash.access, submit: false },
      sources: [],
    });
    const value = await loadProjectWorkspace('user', 'org', id);
    expect(value?.access.manageSite).toBe(true);
    expect(value?.access.materialOrderPermission.submit).toBe(false);
    expect(value?.access.materialCash.submit).toBe(false);
    expect(value?.materialOrderPermissionSource).toBeNull();
    expect(value?.materialCashSources).toEqual([]);
  });
  it.each(['ordering', 'cash'] as const)(
    'keeps the saved projection when the second %s read fails',
    async (kind) => {
      const values = procurementFixture();
      mock[kind]
        .mockReset()
        .mockResolvedValueOnce(values[kind])
        .mockRejectedValueOnce(new Error('Procurement source unavailable'));
      await expect(loadProjectWorkspace('user', 'org', id)).rejects.toThrow(
        'Procurement source unavailable',
      );
    },
  );
});
