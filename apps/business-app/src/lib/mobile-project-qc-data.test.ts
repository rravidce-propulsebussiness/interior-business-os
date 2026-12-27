import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  coherentProjectStageQcPhotos,
  coherentProjectStageQcSources,
  loadProjectStageQcContext,
  parseProjectStageQcContext,
} from '../app/dashboard/projects/project-stage-qc-data';
import {
  qcOrg,
  qcOther,
  qcPhoto,
  qcProject,
  qcTarget,
} from './mobile-project-qc-fixtures';
const source = { ...qcTarget, decisions: ['passed', 'failed'], blockers: [] };
const data = (patch: Record<string, unknown> = {}) => ({
  organization_id: qcOrg,
  project_id: qcProject,
  complete: true,
  can_submit: true,
  can_upload: true,
  sources: [source],
  photos: [qcPhoto],
  reason: null,
  ...patch,
});
const parse = (value: unknown = data()) =>
  parseProjectStageQcContext(value, qcOrg, qcProject);
const rich = () => ({
  stages: [
    {
      id: qcTarget.stageId,
      title: qcTarget.stageTitle,
      inspectionTopics: [qcTarget.title],
    },
  ],
  stageExecution: [{ stageId: qcTarget.stageId, status: qcTarget.status }],
  stageQc: { canReview: true },
  site: {
    checks: [
      {
        id: qcTarget.fieldCheckId,
        title: qcTarget.title,
        status: qcTarget.fieldStatus,
        checked_by: qcTarget.fieldActor,
      },
    ],
  },
});
const media = () => [
  { id: qcPhoto.mediaId, filename: qcPhoto.filename, mime: qcPhoto.mime },
];
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: data(), error: null });
});
describe('complete canonical on-site QC source projection', () => {
  it('reads the stable scope once without preparing uploads or receipts', async () => {
    const context = await loadProjectStageQcContext(qcOrg, qcProject);
    expect(context.access).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: true,
      upload: true,
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_qc_context',
      { p_org: qcOrg, p_project: qcProject },
    );
    expect(coherentProjectStageQcSources(rich() as never, context)).toEqual([
      source,
    ]);
    expect(coherentProjectStageQcPhotos(media(), context)).toEqual([qcPhoto]);
  });
  it.each([
    { organization_id: qcOther },
    { project_id: qcOther },
    { can_submit: false },
    { complete: false },
    { reason: '' },
    { accepted: true },
    { sources: [source, source] },
    { photos: [qcPhoto, qcPhoto] },
    { sources: Array.from({ length: 2001 }, () => source) },
    { photos: Array.from({ length: 1501 }, () => qcPhoto) },
    { sources: [{ ...source, decisions: ['passed', 'passed'] }] },
    { sources: [{ ...source, fieldStatus: 'recheck' }] },
  ])(
    'fails closed on partial, duplicated or foreign source authority %#',
    (patch) => expect(() => parse(data(patch))).toThrow(),
  );
  it('exposes a useful failure reason without partial send/upload inventories', () => {
    const context = parse(
      data({
        complete: false,
        can_submit: false,
        can_upload: false,
        sources: [],
        photos: [],
        reason: 'Current photo inventory exceeds supported bounds.',
      }),
    );
    expect(context.access.complete).toBe(false);
    expect(context.reason).toContain('inventory');
    expect(coherentProjectStageQcSources(rich() as never, context)).toEqual([]);
  });
  it('keeps a read-only project available with no QC actor grant', () => {
    const context = parse(
      data({ can_submit: false, can_upload: false, sources: [], photos: [] }),
    );
    expect(context.access).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: false,
      upload: false,
    });
  });
  it.each([
    'hidden',
    'title',
    'check',
    'status',
    'actor',
    'duplicate',
    'permission',
  ])('rejects a source inconsistent with canonical rich %s', (part) => {
    const value = rich();
    if (part === 'hidden') value.stages = [];
    else if (part === 'title') value.stages[0]!.title = 'Revised stage';
    else if (part === 'check')
      value.stages[0]!.inspectionTopics = ['Other check'];
    else if (part === 'status') value.stageExecution[0]!.status = 'in_progress';
    else if (part === 'actor')
      value.site.checks[0]!.checked_by =
        qcOther === qcTarget.fieldActor ? qcOrg : qcOther;
    else if (part === 'duplicate')
      value.stageExecution.push(value.stageExecution[0]!);
    else value.stageQc.canReview = false;
    expect(() =>
      coherentProjectStageQcSources(value as never, parse()),
    ).toThrow();
  });
  it('requires no fabricated field defaults beyond the rich registers finite history window', () => {
    const value = rich();
    value.site.checks = [];
    expect(coherentProjectStageQcSources(value as never, parse())).toEqual([
      source,
    ]);
    value.stageExecution = [];
    expect(() =>
      coherentProjectStageQcSources(value as never, parse()),
    ).toThrow();
  });
  it.each(['absent', 'name', 'mime', 'duplicate'])(
    'rejects incoherent current photo %s',
    (part) => {
      const value = media();
      if (part === 'absent') value.length = 0;
      else if (part === 'name') value[0]!.filename = 'changed.png';
      else if (part === 'mime') value[0]!.mime = 'image/jpeg';
      else value.push(value[0]!);
      expect(() => coherentProjectStageQcPhotos(value, parse())).toThrow();
    },
  );
  it('holds denied refresh without any mutating fallback', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(await loadProjectStageQcContext(qcOrg, qcProject)).toMatchObject({
      access: { complete: false, submit: false, upload: false },
      sources: [],
      photos: [],
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
