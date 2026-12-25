import { describe, expect, it, vi } from 'vitest';
import { openProjectStageLifecycleSession } from './project-stage-lifecycle-session';
import type { ProjectStageLifecycleView } from './project-stage-lifecycle-model';
import type { ProjectStageLifecycleTarget } from './project-stage-lifecycle-types';

vi.mock('../phone-editor', () => ({
  openProjectStageLifecycleChannel: () => {
    throw Error('No native capability');
  },
}));
const projectId = '33333333-3333-4333-8333-333333333333';
const stageId = '44444444-4444-4444-8444-444444444444';
const target = (): ProjectStageLifecycleTarget => ({
  stageId,
  title: 'Foundation',
  context: '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32),
  version: 8,
  status: 'in_progress',
});
const freshView = (): ProjectStageLifecycleView => ({
  supported: true,
  projectId,
  token: 'token-0',
  target: target(),
  currentTarget: target(),
  values: null,
  currentValues: { action: '' },
  status: 'draft',
  conflict: false,
  message: '',
  actions: ['pause', 'submit_for_qc'],
  canStartCurrent: false,
  canStartFresh: false,
});

function bridge(initial: Partial<ProjectStageLifecycleView> = {}) {
  let current = { ...freshView(), ...initial };
  let token = 0;
  const history: Array<{
    id: string;
    target: ProjectStageLifecycleTarget;
    values: { action: string };
    status: string;
  }> = [];
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (request.action === 'save')
        current = {
          ...current,
          values: structuredClone(
            request.values,
          ) as ProjectStageLifecycleView['values'],
          token: 'token-' + ++token,
        };
      if (request.action === 'submit')
        current = { ...current, status: 'pending', token: 'token-' + ++token };
      if (request.action === 'start' || request.action === 'startFresh') {
        history.push({
          id: 'copy-' + history.length,
          target: current.target,
          values: current.values!,
          status: current.status,
        });
        current = {
          ...current,
          target: structuredClone(current.currentTarget),
          values: { action: '' },
          status: 'draft',
          conflict: false,
          token: 'token-' + ++token,
          canStartCurrent: false,
          canStartFresh: false,
        };
      }
      return structuredClone({
        ...current,
        ...(request.action === 'history'
          ? { history: { items: history, next: null } }
          : {}),
        ...(request.action === 'checkReceipt'
          ? { receiptRequested: true }
          : {}),
      });
    },
  );
  return {
    exchange,
    get current() {
      return current;
    },
    set current(value) {
      current = value;
    },
    history,
  };
}

describe('Dedicated native stage lifecycle session', () => {
  it.each([
    ['start', 'not_started'],
    ['pause', 'in_progress'],
    ['resume', 'on_hold'],
    ['submit_for_qc', 'in_progress'],
    ['reopen', 'ready_for_qc'],
    ['mark_complete', 'in_progress'],
  ] as const)(
    'retains and queues %s without changing its %s stage locally',
    async (action, status) => {
      const selected = { ...target(), status };
      const channel = bridge({
        target: selected,
        currentTarget: selected,
        actions: [action],
      });
      const session = await openProjectStageLifecycleSession(
        projectId,
        selected,
        channel,
      );
      await session.save({ action });
      await session.submit();
      expect(session.view.values).toEqual({ action });
      expect(session.view.target).toEqual(selected);
      expect(session.view.status).toBe('pending');
      expect(channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
        action: 'submit',
        projectId,
        target: selected,
      });
    },
  );
  it('only reads on open, pins the exact target, and does not expose mutable retained objects', async () => {
    const channel = bridge();
    const requested = target();
    const session = await openProjectStageLifecycleSession(
      projectId,
      requested,
      channel,
    );
    requested.title = 'Changed later';
    session.view.target.title = 'Changed view';
    expect(channel.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'read',
      projectId,
      target: target(),
    });
    expect(session.view.target.title).toBe('Foundation');
    expect(session.view.values).toBeNull();
  });

  it('captures original values and serializes save before explicit queueing', async () => {
    const channel = bridge();
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    const values = { action: 'pause' as const };
    const save = session.save(values);
    Object.assign(values, { action: 'submit_for_qc' });
    const queue = session.submit();
    await Promise.all([save, queue]);
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'save', 'submit']);
    expect(channel.exchange.mock.calls[1]?.[0]).toMatchObject({
      values: { action: 'pause' },
      token: 'token-0',
    });
    expect(channel.exchange.mock.calls[2]?.[0]).toMatchObject({
      token: 'token-1',
      target: target(),
    });
    expect(session.view.values).toEqual({ action: 'pause' });
    expect(session.view.status).toBe('pending');
    expect(channel.current.target.status).toBe('in_progress');
  });

  it('persists the last A to B to A choice even while earlier saves await acknowledgment', async () => {
    const channel = bridge();
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await session.save({ action: 'pause' });
    const b = session.save({ action: 'submit_for_qc' });
    const a = session.save({ action: 'pause' });
    await Promise.all([b, a]);
    expect(
      channel.exchange.mock.calls
        .filter(([request]) => request.action === 'save')
        .map(([request]) => request.values),
    ).toEqual([
      { action: 'pause' },
      { action: 'submit_for_qc' },
      { action: 'pause' },
    ]);
    expect(session.view.values).toEqual({ action: 'pause' });
    expect(channel.current.values).toEqual({ action: 'pause' });
    expect(channel.exchange.mock.calls.at(-1)?.[0].token).toBe('token-2');
  });

  it('makes repeated queue clicks one native submission and keeps pending immutable', async () => {
    const channel = bridge();
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await session.save({ action: 'pause' });
    const results = await Promise.allSettled([
      session.submit(),
      session.submit(),
      session.save({ action: 'submit_for_qc' }),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      'fulfilled',
      'rejected',
      'rejected',
    ]);
    const submissions = channel.exchange.mock.calls.filter(
      ([request]) => request.action === 'submit',
    );
    expect(submissions).toHaveLength(1);
    expect(submissions[0]![0].submission).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.view.values).toEqual({ action: 'pause' });
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'never edits or rearms an existing %s command',
    async (status) => {
      const channel = bridge({
        status,
        values: { action: 'pause' },
        canStartCurrent: false,
      });
      const session = await openProjectStageLifecycleSession(
        projectId,
        target(),
        channel,
      );
      await expect(session.save({ action: 'submit_for_qc' })).rejects.toThrow();
      await expect(session.submit()).rejects.toThrow();
      await expect(session.startFresh()).rejects.toThrow();
      await expect(session.startCurrent()).rejects.toThrow();
      expect(channel.exchange).toHaveBeenCalledTimes(1);
    },
  );

  it('retains a committed save after a lost acknowledgement and blocks blind follow-up writes', async () => {
    const channel = bridge();
    const deliver = channel.exchange.getMockImplementation()!;
    channel.exchange.mockImplementation(async (request) => {
      const result = await deliver(request);
      if (request.action === 'save') throw Error('Storage reply lost');
      return result;
    });
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await expect(session.save({ action: 'pause' })).rejects.toThrow(
      'Storage reply lost',
    );
    await expect(session.submit()).rejects.toThrow();
    expect(channel.current.values).toEqual({ action: 'pause' });
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'save']);
  });

  it('checks the original uncertain receipt after reopening without sending another command', async () => {
    const channel = bridge();
    const deliver = channel.exchange.getMockImplementation()!;
    channel.exchange.mockImplementation(async (request) => {
      const response = await deliver(request);
      if (request.action === 'submit') {
        channel.current = { ...channel.current, status: 'sending' };
        throw Error('Submission reply lost');
      }
      return response;
    });
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await session.save({ action: 'pause' });
    await expect(session.submit()).rejects.toThrow('Submission reply lost');
    await expect(session.submit()).rejects.toThrow();
    const reviewed = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await expect(reviewed.submit()).rejects.toThrow();
    await reviewed.checkReceipt();
    expect(
      channel.exchange.mock.calls.filter(
        ([request]) => request.action === 'submit',
      ),
    ).toHaveLength(1);
    expect(channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'checkReceipt',
      projectId,
      target: target(),
    });
    expect(reviewed.view.status).toBe('sending');
    expect(reviewed.view.target.status).toBe('in_progress');
  });

  it('does not adopt a write token returned by read-only history inspection', async () => {
    const channel = bridge();
    const deliver = channel.exchange.getMockImplementation()!;
    channel.exchange.mockImplementation(async (request) => {
      const response = (await deliver(request)) as Record<string, unknown>;
      return request.action === 'history'
        ? { ...response, token: 'different-sibling-token' }
        : response;
    });
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    expect(await session.history()).toEqual({ items: [], next: null });
    await session.save({ action: 'pause' });
    expect(channel.exchange.mock.calls.at(-1)?.[0].token).toBe('token-0');
  });

  it('rejects an unconfirmed receipt request without treating it as stage acknowledgement', async () => {
    const channel = bridge({ status: 'review', values: { action: 'pause' } });
    const deliver = channel.exchange.getMockImplementation()!;
    channel.exchange.mockImplementation(async (request) => {
      const response = (await deliver(request)) as Record<string, unknown>;
      return request.action === 'checkReceipt'
        ? { ...response, receiptRequested: false }
        : response;
    });
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await expect(session.checkReceipt()).rejects.toThrow(
      'receipt check was not confirmed',
    );
    expect(session.view.status).toBe('review');
    expect(session.view.values).toEqual({ action: 'pause' });
    expect(
      channel.exchange.mock.calls.some(
        ([request]) => request.action === 'submit',
      ),
    ).toBe(false);
  });

  it('reads cancelled original commands as terminal history without adopting a new draft token', async () => {
    const channel = bridge();
    channel.history.push({
      id: 'cancelled-original',
      target: target(),
      values: { action: 'pause' },
      status: 'cancelled',
    });
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    expect((await session.history()).items[0]).toMatchObject({
      id: 'cancelled-original',
      status: 'cancelled',
      values: { action: 'pause' },
    });
    expect(session.view.status).toBe('draft');
    expect(session.view.token).toBe('token-0');
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'history']);
  });

  it.each(['start', 'startFresh'] as const)(
    'archives the earlier %s copy and starts a blank draft without queueing',
    async (mode) => {
      const next = { ...target(), version: 9, status: 'on_hold' as const };
      const channel = bridge({
        values: { action: 'pause' },
        currentTarget: next,
        actions: ['resume'],
        status: mode === 'start' ? 'done' : 'draft',
        conflict: true,
        canStartCurrent: mode === 'start',
        canStartFresh: mode === 'startFresh',
      });
      const session = await openProjectStageLifecycleSession(
        projectId,
        next,
        channel,
      );
      await expect(session.submit()).rejects.toThrow();
      await (mode === 'start' ? session.startCurrent() : session.startFresh());
      expect(channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
        action: mode,
        target: next,
        values: { action: '' },
      });
      expect(session.view.values).toEqual({ action: '' });
      expect(session.view.status).toBe('draft');
      expect(channel.history[0]?.values).toEqual({ action: 'pause' });
      expect(
        channel.exchange.mock.calls.some(
          ([request]) => request.action === 'submit',
        ),
      ).toBe(false);
    },
  );

  it.each([
    undefined,
    { ...freshView(), supported: false },
    { ...freshView(), projectId: stageId },
    { ...freshView(), target: { ...target(), stageId: projectId } },
    {
      ...freshView(),
      currentTarget: { ...target(), context: 'old-unversioned' },
    },
    { ...freshView(), status: 'sending', values: null },
    { ...freshView(), actions: ['certify'] },
  ])(
    'fails visibly without the exact native capability and source %#',
    async (response) => {
      const channel = { exchange: vi.fn().mockResolvedValue(response) };
      await expect(
        openProjectStageLifecycleSession(projectId, target(), channel),
      ).rejects.toThrow(/Update the Android app/);
      expect(channel.exchange).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses empty, unavailable or foreign values without a native mutation', async () => {
    const channel = bridge();
    const session = await openProjectStageLifecycleSession(
      projectId,
      target(),
      channel,
    );
    await expect(session.submit()).rejects.toThrow();
    await expect(session.save({ action: 'resume' })).rejects.toThrow();
    expect(() => session.save({ action: 'certify' } as never)).toThrow();
    expect(() =>
      session.save({ action: 'pause', projectId: stageId } as never),
    ).toThrow();
    expect(channel.exchange).toHaveBeenCalledTimes(1);
  });
});
