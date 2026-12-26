import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticate: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
  serverServices: mock.services,
}));
import { deliverProjectStage } from '../app/api/mobile/editor/project-stage';
import {
  saveConstructionStageExecution,
  lookupConstructionStageLifecycle,
  submitConstructionStageLifecycle,
} from '../app/dashboard/projects/[id]/site/stage-execution-actions';
import {
  PROJECT_STAGE_LIFECYCLE_ACTIONS,
  type ProjectStageLifecycleAction,
} from '../app/dashboard/projects/project-stage-lifecycle-types';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const stage = '33333333-3333-4333-8333-333333333333';
const submission = '44444444-4444-4444-8444-444444444444';
const context = '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32);
const sourceStatus = (action: ProjectStageLifecycleAction) =>
  action === 'start'
    ? 'not_started'
    : action === 'resume'
      ? 'on_hold'
      : action === 'reopen'
        ? 'ready_for_qc'
        : 'in_progress';
const resultStatus = (action: ProjectStageLifecycleAction) =>
  action === 'pause'
    ? 'on_hold'
    : action === 'submit_for_qc'
      ? 'ready_for_qc'
      : action === 'mark_complete'
        ? 'completed'
        : 'in_progress';
const command = (action: ProjectStageLifecycleAction = 'start') => ({
  operation: 'stage_execution',
  projectId: project,
  target: {
    stageId: stage,
    title: '  Site layout  ',
    context,
    version: 12,
    status: sourceStatus(action),
  },
  values: { action },
});
const accepted = (action: ProjectStageLifecycleAction = 'start') => ({
  organization_id: org,
  project_id: project,
  stage_id: stage,
  action,
  context,
  version: 13,
  status: resultStatus(action),
  submission_id: submission,
});
const result = (action: ProjectStageLifecycleAction = 'start') => ({
  ok: true,
  operation: 'stage_execution',
  projectId: project,
  stageId: stage,
  action,
  context,
  version: 13,
  status: resultStatus(action),
  submissionId: submission,
});
const args = (action: ProjectStageLifecycleAction = 'start') => ({
  p_org: org,
  p_project: project,
  p_stage: stage,
  p_title: '  Site layout  ',
  p_context: context,
  p_expected_version: 12,
  p_status: sourceStatus(action),
  p_action: action,
  p_submission: submission,
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    authorization: { requireAuthenticatedUser: mock.authenticate },
    client: { rpc: mock.rpc },
  });
  mock.authenticate.mockResolvedValue({ id: 'current-user' });
  mock.context.mockResolvedValue({ organizationId: org });
  mock.rpc.mockResolvedValue({ data: accepted(), error: null });
});

describe('native construction stage receipt delivery', () => {
  it.each(PROJECT_STAGE_LIFECYCLE_ACTIONS)(
    'binds %s to the exact retained source and one canonical receipt RPC',
    async (action) => {
      mock.rpc.mockResolvedValue({ data: accepted(action), error: null });
      const input = command(action);
      const original = structuredClone(input);
      expect(await deliverProjectStage(input, submission)).toEqual(
        result(action),
      );
      expect(input).toEqual(original);
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'construction_stage_execution_commit',
        args(action),
      );
      expect(mock.authenticate).toHaveBeenCalledOnce();
      expect(mock.revalidate.mock.calls).toEqual([
        ['/dashboard/projects/' + project],
        ['/dashboard/projects/' + project + '/timeline'],
        ['/dashboard/projects/' + project + '/checks'],
        ['/dashboard/projects/' + project + '/execution'],
        ['/client'],
      ]);
    },
  );

  it.each(PROJECT_STAGE_LIFECYCLE_ACTIONS)(
    'looks up the original %s without dispatching any lifecycle writer',
    async (action) => {
      mock.rpc.mockResolvedValue({ data: accepted(action), error: null });
      expect(
        await deliverProjectStage(command(action), submission, true),
      ).toEqual(result(action));
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'construction_stage_execution_receipt_read',
        args(action),
      );
    },
  );

  it('holds an unknown receipt without another send or a read of current execution as proof', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: null });
    expect(
      await deliverProjectStage(command(), submission, true),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('remains held'),
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_execution_receipt_read',
      args(),
    );
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    {},
    { saved: true, status: 'in_progress' },
    { ...accepted(), project_id: stage },
    { ...accepted(), organization_id: stage },
    { ...accepted(), stage_id: project },
    { ...accepted(), action: 'resume' },
    { ...accepted(), context: context.replace('55555555', '66666666') },
    { ...accepted(), version: 12 },
    { ...accepted(), version: 14 },
    { ...accepted(), version: '13' },
    { ...accepted(), status: 'certified' },
    { ...accepted(), submission_id: stage },
    { ...accepted(), saved: true },
  ])('rejects an unproven, unrelated or malformed receipt %#', async (data) => {
    mock.rpc.mockResolvedValue({ data, error: null });
    for (const lookup of [false, true]) {
      mock.rpc.mockClear();
      expect(
        await deliverProjectStage(command(), submission, lookup),
      ).toMatchObject({ ok: false });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.rpc.mock.calls[0]?.[0]).toBe(
        lookup
          ? 'construction_stage_execution_receipt_read'
          : 'construction_stage_execution_commit',
      );
    }
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it.each(['42501', '40001', '23514', 'PGRST202'])(
    'holds %s without a legacy fallback or replay',
    async (code) => {
      mock.rpc.mockResolvedValue({
        data: accepted(),
        error: { code, message: 'Current source denied' },
      });
      expect(await deliverProjectStage(command(), submission)).toEqual({
        ok: false,
        message: 'Current source denied',
      });
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'construction_stage_execution_commit',
        args(),
      );
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it('does not retry either a disconnected send or lookup', async () => {
    mock.rpc.mockRejectedValue(new Error('Reply lost'));
    for (const lookup of [false, true]) {
      mock.rpc.mockClear();
      expect(
        await deliverProjectStage(command(), submission, lookup),
      ).toMatchObject({ ok: false, message: 'Reply lost' });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it('preserves an accepted receipt after cache invalidation fails', async () => {
    mock.revalidate.mockImplementation(() => {
      throw new Error('Cache unavailable');
    });
    expect(await deliverProjectStage(command(), submission)).toEqual(result());
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { operation: 'gate_add' },
    { projectId: 'bad' },
    { values: { action: '' } },
    { values: { action: 'certify' } },
    { values: { action: 'start', note: '' } },
    { target: { ...command().target, status: 'certified' } },
    { target: { ...command().target, status: 'in_progress' } },
    { target: { ...command().target, version: 2147483647 } },
    { target: { ...command().target, version: -1 } },
    { target: { ...command().target, version: 0.5 } },
    { target: { ...command().target, context: context.slice(0, 36) } },
    { target: { ...command().target, context: context.toUpperCase() } },
    { target: { ...command().target, title: '\u0000Stage' } },
    {
      target: {
        ...command().target,
        title: 'Bad' + String.fromCharCode(0xd800),
      },
    },
    { target: { ...command().target, title: ' a ' } },
    { target: { ...command().target, title: 'A'.repeat(181) } },
    { target: { ...command().target, actions: ['start'] } },
    { organizationId: org },
  ])(
    'rejects a changed or unsupported command before server access %#',
    async (patch) => {
      expect(
        await deliverProjectStage({ ...command(), ...patch }, submission),
      ).toMatchObject({ ok: false });
      expect(mock.services).not.toHaveBeenCalled();
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it('validates the submission and lookup flag before choosing a path', async () => {
    expect(await deliverProjectStage(command(), 'missing')).toMatchObject({
      ok: false,
    });
    expect(
      await deliverProjectStage(command(), submission, 'false' as never),
    ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
  });

  it('guards direct Server Function calls with the same strict input schema', async () => {
    expect(
      await submitConstructionStageLifecycle(
        { ...command(), target: {} },
        submission,
      ),
    ).toMatchObject({ ok: false });
    expect(
      await lookupConstructionStageLifecycle(command(), 'bad'),
    ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
  });

  it('requires a signed-in actor and active organization even for historical lookup', async () => {
    mock.authenticate.mockRejectedValueOnce(new Error('Sign in'));
    expect(
      await deliverProjectStage(command(), submission, true),
    ).toMatchObject({ ok: false, message: 'Sign in' });
    expect(mock.context).not.toHaveBeenCalled();
    mock.context.mockResolvedValue(null);
    expect(
      await deliverProjectStage(command(), submission, true),
    ).toMatchObject({ ok: false, message: 'Select an active company.' });
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('accepts the final writable version only with its exact final read version', async () => {
    const input = command();
    input.target.version = 2147483646;
    mock.rpc.mockResolvedValue({
      data: { ...accepted(), version: 2147483647 },
      error: null,
    });
    expect(await deliverProjectStage(input, submission)).toEqual({
      ...result(),
      version: 2147483647,
    });
  });
});

describe('existing website stage execution', () => {
  it.each(PROJECT_STAGE_LIFECYCLE_ACTIONS)(
    'preserves the canonical website %s path',
    async (action) => {
      mock.rpc.mockResolvedValue({
        data: { saved: true, status: resultStatus(action) },
        error: null,
      });
      expect(
        await saveConstructionStageExecution(project, stage, action),
      ).toMatchObject({ saved: true });
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        action === 'mark_complete'
          ? 'site_preparation_complete_command'
          : 'construction_stage_execution_command',
        action === 'mark_complete'
          ? { p_org: org, p_project: project, p_stage: stage }
          : {
              p_org: org,
              p_project: project,
              p_stage: stage,
              p_action: action,
              p_note: '',
            },
      );
    },
  );

  it.each(PROJECT_STAGE_LIFECYCLE_ACTIONS)(
    'preserves accepted website %s when refreshing the page fails',
    async (action) => {
      mock.rpc.mockResolvedValue({
        data: { saved: true, status: resultStatus(action) },
        error: null,
      });
      mock.revalidate.mockImplementation(() => {
        throw new Error('Refresh unavailable after commit');
      });
      expect(
        await saveConstructionStageExecution(project, stage, action),
      ).toMatchObject({ saved: true });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    null,
    undefined,
    {},
    { saved: true },
    { saved: false, status: 'in_progress' },
    { saved: true, status: 'certified' },
    { saved: true, status: 'on_hold' },
    { saved: true, status: 'in_progress', unrelated: true },
  ])(
    'does not announce a website stage save from an unproven result %#',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      expect(
        await saveConstructionStageExecution(project, stage, 'start'),
      ).toMatchObject({
        saved: false,
        message: expect.stringContaining('Refresh the current stage'),
      });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it('keeps a rejected canonical website action separate from its receipt data', async () => {
    mock.rpc.mockResolvedValue({
      data: { saved: true, status: 'in_progress' },
      error: { message: 'Current certificate forbids reopening' },
    });
    expect(
      await saveConstructionStageExecution(project, stage, 'reopen'),
    ).toEqual({
      saved: false,
      message: 'Current certificate forbids reopening',
    });
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
});
