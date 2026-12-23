import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  projectId,
  organizationId,
  other,
  target,
  source,
  photo,
} from './project-stage-field.test-fixtures';
import { newProjectStageFieldForm } from './project-stage-field-schema';
import type { WorkspaceData } from './project-v2-data';
const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  parseProjectStageFieldContext,
  loadProjectStageFieldContext,
  coherentProjectStageFieldSources,
  coherentProjectStageFieldPhotos,
} from './project-stage-field-data';
const raw = () => ({
  organization_id: organizationId,
  project_id: projectId,
  complete: true,
  can_submit: true,
  can_upload: true,
  sources: [
    source(),
    {
      ...source(),
      kind: 'activity',
      actions: ['done', 'reopen'],
      currentValues: newProjectStageFieldForm(),
    },
    {
      ...source(),
      kind: 'check',
      status: 'pending',
      recordId: null,
      actorId: null,
      assigneeId: null,
      actions: ['done', 'failed', 'reopen'],
      currentValues: newProjectStageFieldForm(),
    },
  ],
  photos: [photo],
  reason: null,
});
const context = () =>
  parseProjectStageFieldContext(raw(), organizationId, projectId);
const data = () =>
  ({
    stages: [
      {
        id: target.stageId,
        title: target.stageTitle,
        activities: [target.title],
        inspectionTopics: [target.title],
      },
    ],
    stageExecution: [{ stageId: target.stageId, status: target.stageStatus }],
    stageProgress: {
      work: [
        {
          stage_id: target.stageId,
          index: 0,
          status: target.status,
          photo_id: null,
          assignee_id: null,
        },
      ],
      checks: [],
      qualityStages: [],
    },
    site: { canManage: true, role: 'manager', checks: [] },
    flow: { optional: [] },
  }) as unknown as Pick<
    WorkspaceData,
    'stages' | 'stageExecution' | 'stageProgress' | 'site' | 'flow'
  >;
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ error: null, data: raw() });
});
describe('complete exact field inventory and independent current projections', () => {
  it('accepts all three writer identities at the same stage/index while retaining current source seeds', () => {
    const c = context();
    expect(c.sources).toHaveLength(3);
    expect(c.sources.find((s) => s.kind === 'work')?.currentValues).toEqual(
      source().currentValues,
    );
    expect(coherentProjectStageFieldSources(data(), c)).toEqual(c.sources);
  });
  it.each([
    { organization_id: other },
    { project_id: other },
    { complete: false },
    { can_submit: false },
    { can_upload: 'true' },
    { sources: [source(), source()] },
    { photos: [photo, photo] },
    { reason: 'warning in a claimed complete result' },
  ])('rejects an ambiguous or partial authoritative response %#', (patch) => {
    expect(() =>
      parseProjectStageFieldContext(
        { ...raw(), ...patch },
        organizationId,
        projectId,
      ),
    ).toThrow();
  });
  it('accepts explicit read-only complete access with no write inventory', () => {
    const c = parseProjectStageFieldContext(
      {
        ...raw(),
        can_submit: false,
        can_upload: false,
        sources: [],
        photos: [],
      },
      organizationId,
      projectId,
    );
    expect(c.access).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: false,
      upload: false,
    });
  });
  it('does not turn a transport failure into an empty source inventory', async () => {
    mock.rpc.mockResolvedValue({ error: { code: '08006' }, data: null });
    await expect(
      loadProjectStageFieldContext(organizationId, projectId),
    ).rejects.toThrow();
  });
  it('reports explicit canonical access denial as held incomplete with an explanation', async () => {
    mock.rpc.mockResolvedValue({ error: { code: '42501' }, data: null });
    const c = await loadProjectStageFieldContext(organizationId, projectId);
    expect(c.access.complete).toBe(false);
    expect(c.access.submit).toBe(false);
    expect(c.reason).toBeTruthy();
  });
  it('requires every actual work/activity/check source and never fabricates an add-optional row', () => {
    const c = context();
    c.sources = c.sources.filter((s) => s.kind !== 'activity');
    expect(() => coherentProjectStageFieldSources(data(), c)).toThrow();
  });
  it('holds a source whose canonical status changed in the independently loaded register', () => {
    const d = data();
    d.stageProgress.work[0]!.status = 'completed';
    expect(() => coherentProjectStageFieldSources(d, context())).toThrow();
  });
  it('holds source seeds when measurements or assignment crew differ from visible canonical work', () => {
    for (const patch of [
      { assigned_crew: 'new crew' },
      { measurements: [{ label: 'Depth', value: '12', unit: 'mm' }] },
      { updated_by: projectId },
    ]) {
      const d = data();
      Object.assign(d.stageProgress.work[0]!, patch);
      expect(() => coherentProjectStageFieldSources(d, context())).toThrow();
    }
  });
  it('cannot hide a stale duplicate field-check projection behind a newer row with the same id', () => {
    const c = context();
    const check = c.sources.find((s) => s.kind === 'check')!;
    Object.assign(check, { recordId: other, status: 'failed', actorId: other });
    const d = data();
    d.site!.checks = [
      {
        id: other,
        title: target.title,
        status: 'passed',
        photo_id: null,
        checked_by: other,
      },
    ];
    d.stageProgress.checks = [
      {
        id: other,
        title: target.title,
        status: 'failed',
        photo_id: null,
        checked_by: other,
      },
    ];
    expect(() => coherentProjectStageFieldSources(d, c)).toThrow();
  });
  it('admits older evidence outside the bounded media window only if a source binds that exact descriptor', () => {
    const c = context();
    expect(() => coherentProjectStageFieldPhotos([], c)).toThrow();
    c.sources[0]!.photo = photo;
    expect(coherentProjectStageFieldPhotos([], c)).toEqual([photo]);
    expect(() =>
      coherentProjectStageFieldPhotos(
        [{ id: photo.mediaId, filename: 'changed.png', mime: photo.mime }],
        c,
      ),
    ).toThrow();
  });
  it('holds missing bound evidence instead of losing the original source proof', () => {
    const r = raw();
    r.sources[0] = { ...source(), photo };
    r.photos = [];
    expect(() =>
      parseProjectStageFieldContext(r, organizationId, projectId),
    ).toThrow();
  });
  it('requires one exact stage version across work, activity and check sources', () => {
    const r = raw();
    r.sources[1] = { ...r.sources[1]!, version: target.version + 1 };
    expect(() =>
      parseProjectStageFieldContext(r, organizationId, projectId),
    ).toThrow();
  });
});
