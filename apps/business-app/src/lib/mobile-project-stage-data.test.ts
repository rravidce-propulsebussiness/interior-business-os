import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  coherentProjectStageLifecycleSources,
  loadProjectStageLifecycleContext,
  parseProjectStageLifecycleContext,
} from '../app/dashboard/projects/project-stage-lifecycle-data';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const stage = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const context = '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32);
const row = (patch: Record<string, unknown> = {}) => ({
  stage_id: stage,
  title: '  Foundation  ',
  context,
  version: 4,
  status: 'in_progress',
  actions: ['pause'],
  blockers: ['Complete every required stage work item'],
  ...patch,
});
const data = (sources = [row()], patch: Record<string, unknown> = {}) => ({
  organization_id: org,
  project_id: project,
  complete: true,
  can_submit: true,
  sources,
  ...patch,
});
const parse = (input: unknown) =>
  parseProjectStageLifecycleContext(input, org, project);
const stages = [{ id: stage, title: '  Foundation  ' }];
const execution = [{ stageId: stage, status: 'in_progress' }];

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: data(), error: null });
});

describe('authoritative construction lifecycle sources', () => {
  it('loads only the fixed read RPC and preserves exact source title, generation, scope and revision', async () => {
    const result = await loadProjectStageLifecycleContext(org, project);
    expect(result).toEqual({
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [
        {
          stageId: stage,
          title: '  Foundation  ',
          context,
          version: 4,
          status: 'in_progress',
          actions: ['pause'],
          blockers: ['Complete every required stage work item'],
        },
      ],
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_execution_context',
      { p_org: org, p_project: project },
    );
    expect(
      coherentProjectStageLifecycleSources(stages, execution, result),
    ).toEqual(result.sources);
  });
  it('sorts independently read complete inventories without changing source identity', () => {
    expect(parse(data([row(), row({ stage_id: other })]))).toEqual(
      parse(data([row({ stage_id: other }), row()])),
    );
  });
  it('retains a final read version without authorizing another write', () => {
    expect(
      parse(data([row({ version: 2147483647, actions: [] })])),
    ).toMatchObject({ sources: [{ version: 2147483647, actions: [] }] });
    expect(() => parse(data([row({ version: 2147483647 })]))).toThrow();
  });
  it.each([
    { complete: false },
    { organization_id: other },
    { project_id: other },
    { can_submit: 'true' },
    { sources: undefined },
    { admin: true },
    { sources: [row(), row({ version: 5 })] },
    { sources: Array.from({ length: 2001 }, () => row()) },
  ])('rejects an incomplete, foreign or malformed inventory %#', (patch) => {
    expect(() => parse(data(undefined, patch))).toThrow(
      'could not be confirmed',
    );
  });
  it.each([
    { version: '4' },
    { version: -1 },
    { version: 2147483648 },
    { context: context.toUpperCase() },
    { context: context.slice(0, 36) },
    { title: '\u0000Foundation' },
    { status: 'active' },
    { actions: ['pause', 'pause'] },
    { actions: ['start'] },
    { actions: ['pause', 'submit_for_qc', 'mark_complete'] },
    { actions: ['approve'] },
    { blockers: ['a'.repeat(1001)] },
    { blockers: Array(101).fill('held') },
    { status: 'certified', actions: ['reopen'] },
    { status: 'completed', actions: ['resume'] },
  ])('never grants an incompatible source %#', (patch) =>
    expect(() => parse(data([row(patch)]))).toThrow(),
  );
  it('requires empty actions when current write permission is absent', () => {
    expect(() => parse(data(undefined, { can_submit: false }))).toThrow();
    expect(
      parse(data([row({ actions: [] })], { can_submit: false })),
    ).toMatchObject({ access: { submit: false } });
  });
  it('holds explicit access denial without representing a complete absent inventory', async () => {
    mock.rpc.mockResolvedValue({ data: data([]), error: { code: '42501' } });
    expect(await loadProjectStageLifecycleContext(org, project)).toEqual({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
  });
  it.each(['PGRST202', '57014', '40001'])(
    'fails refresh on %s instead of renewing stale permissions',
    async (code) => {
      mock.rpc.mockResolvedValue({ data: data([]), error: { code } });
      await expect(
        loadProjectStageLifecycleContext(org, project),
      ).rejects.toThrow('could not be confirmed');
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects invalid scope before any read', async () => {
    await expect(
      loadProjectStageLifecycleContext('bad', project),
    ).rejects.toThrow();
    await expect(
      loadProjectStageLifecycleContext(org, 'bad'),
    ).rejects.toThrow();
    expect(mock.services).not.toHaveBeenCalled();
  });
  it.each([
    [[], execution],
    [stages, []],
    [[...stages, ...stages], execution],
    [stages, [...execution, ...execution]],
    [[{ id: stage, title: 'Renamed Foundation' }], execution],
    [stages, [{ stageId: stage, status: 'ready_for_qc' }]],
    [[{ id: other, title: '  Foundation  ' }], execution],
    [stages, [{ stageId: other, status: 'in_progress' }]],
  ])(
    'rejects mismatched displayed stages and execution %#',
    (displayed, state) => {
      expect(() =>
        coherentProjectStageLifecycleSources(
          displayed as typeof stages,
          state as typeof execution,
          parse(data()),
        ),
      ).toThrow();
    },
  );
  it('exposes no sources for an explicitly unavailable context', () => {
    expect(
      coherentProjectStageLifecycleSources(stages, execution, {
        access: { schemaVersion: 1, complete: false, submit: false },
        sources: [],
      }),
    ).toEqual([]);
  });

  it('retains ungranted rich execution history without turning it into a lifecycle source', () => {
    const current = parse(data());
    expect(
      coherentProjectStageLifecycleSources(
        stages,
        [...execution, { stageId: other, status: 'ready_for_qc' }],
        current,
      ),
    ).toEqual(current.sources);
    const hidden = parse(data([], { can_submit: false }));
    expect(coherentProjectStageLifecycleSources([], execution, hidden)).toEqual(
      [],
    );
    expect(() =>
      coherentProjectStageLifecycleSources(stages, [], current),
    ).toThrow();
  });
});
