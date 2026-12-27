import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  projectSiteReportAdmissionFixture,
  projectSiteReportIds as ids,
} from '../../../../packages/core/src/universal-project-site-report-admission.test-support';
import type { UniversalProjectSiteReportPurpose } from '@business-os/core/universal-project-site-report-admission';
import {
  configuration,
  deferred,
  projectAuthFixture,
  projectStoreFixture,
} from './project-gate-fixture.test-support';
import {
  currentProjectReadAuthority,
  type ProjectGateReadAdmission,
} from './project-gate-admission-transport';
import { ProjectSiteReportAdmissionTransport } from './project-site-report-admission-transport';
import type { UniversalFetch } from './scoped-api';

const handles: { close(): void }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function fixture() {
  const f = projectAuthFixture();
  const parent = await f.transport.load(ids.project);
  handles.push(parent);
  const { store } = projectStoreFixture(parent);
  await parent.install(store);
  const wire = (url: string) => {
    const query = new URL(url).searchParams;
    const value = projectSiteReportAdmissionFixture(
      query.get('purpose') as UniversalProjectSiteReportPurpose,
    );
    value.requestId = query.get('requestId')!;
    return value;
  };
  const request = vi.fn<UniversalFetch>(async (url) =>
    Response.json(wire(url)),
  );
  const create = (target: ProjectGateReadAdmission = parent) =>
    new ProjectSiteReportAdmissionTransport(configuration, f.tokens, target, {
      ...f.dependencies,
      request,
    });
  const transport = create();
  return { ...f, parent, store, wire, request, create, transport };
}

describe('report child binds the authentic existing project read parent', () => {
  it('uses the fixed bearer route and never installs another parent or projection', async () => {
    const f = await fixture();
    const options = f.parent.options;
    const child = await f.transport.admit('command');
    handles.push(child);
    expect(child.proof().authority.reportTarget).toEqual({
      context: ids.reportContext,
    });
    expect(child.proof().authority.enrollment.generation).toBe(
      ids.reportEnrollment,
    );
    expect(child.assertParent(f.parent)).toBeUndefined();
    expect(() => child.assertParent({ ...f.parent })).toThrow();
    expect(f.parent.options).toBe(options);
    expect(Object.isFrozen(child.proof().authority.policy)).toBe(true);
    const [url, init] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe(
      '/api/universal/project-site-report/admission',
    );
    expect(new URL(url).searchParams.get('purpose')).toBe('command');
    expect(new URL(url).searchParams.get('projectId')).toBe(ids.project);
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { Authorization: 'Bearer fixture.access.token' },
    });
    f.parent.assertInstalled(f.store);
  });
  it('rejects copied parents before token or report network access', async () => {
    const f = await fixture();
    f.getAccessToken.mockClear();
    expect(() => f.create({ ...f.parent })).toThrow();
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('cannot use another lifecycle to read an authentic parent proof', async () => {
    const f = await fixture();
    expect(() =>
      currentProjectReadAuthority(f.parent, f.tokens, {
        isForeground: () => true,
        subscribe: () => () => {},
      }),
    ).toThrow();
  });
  it('issues read-only recovery without granting report fields or requiring submit permission', async () => {
    const f = await fixture();
    const child = await f.transport.admit('receipt-recovery');
    handles.push(child);
    expect(child.proof().authority).toMatchObject({
      access: { read: true, submit: false },
      reportTarget: null,
      policy: null,
      policyExpiresAt: null,
    });
    expect(child.proof().authority.capabilities[0].actions).toEqual([
      'receipt:read',
    ]);
  });
  it.each(['identity', 'older', 'shorter'])(
    'retires the parent after a %s parent observation',
    async (kind) => {
      const f = await fixture();
      f.request.mockImplementationOnce(async (url) => {
        const value = f.wire(url);
        if (kind === 'identity')
          value.authority.readAuthority.fingerprint = 'f'.repeat(64);
        if (kind === 'older') {
          value.authority.observedAt =
            value.authority.readAuthority.observedAt =
              '2026-12-25T09:59:59.000Z';
          value.authority.expiresAt = value.authority.readAuthority.expiresAt =
            '2026-12-25T10:04:59.000Z';
        }
        if (kind === 'shorter')
          value.authority.expiresAt = value.authority.readAuthority.expiresAt =
            '2026-12-25T10:04:59.000Z';
        return Response.json(value);
      });
      await expect(f.transport.admit('command')).rejects.toThrow();
      expect(() => f.parent.assertCurrent()).toThrow();
    },
  );
  it('cannot extend the installed parent through a later server deadline', async () => {
    vi.useFakeTimers();
    const f = await fixture();
    f.clock(61_000);
    f.request.mockImplementationOnce(async (url) => {
      const value = f.wire(url);
      value.authority.observedAt = value.authority.readAuthority.observedAt =
        '2026-12-25T10:01:00.000Z';
      value.authority.expiresAt = value.authority.readAuthority.expiresAt =
        '2026-12-25T10:06:00.000Z';
      return Response.json(value);
    });
    const child = await f.transport.admit('command');
    handles.push(child);
    f.clock(301_000);
    expect(() => child.proof()).toThrow();
    expect(() => f.parent.assertCurrent()).toThrow();
  });
  it.each(['scope', 'background', 'parent'])(
    'cancels a pending report observation on %s retirement',
    async (kind) => {
      const f = await fixture();
      const response = deferred<Response>();
      f.request.mockReturnValueOnce(response.promise);
      const pending = f.transport.admit('command');
      const caught = pending.catch((error: unknown) => error);
      await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
      if (kind === 'scope') f.epoch.set(ids.user, ids.other);
      else if (kind === 'background') {
        f.transition(false);
        f.transition(true);
      } else f.parent.close();
      response.resolve(Response.json(f.wire(f.request.mock.calls[0]![0])));
      expect(await caught).toBeInstanceOf(Error);
    },
  );
  it('keeps only the latest in-flight report admission across both purposes', async () => {
    const f = await fixture();
    const delayed = deferred<Response>();
    f.request.mockReturnValueOnce(delayed.promise);
    const first = f.transport.admit('command').catch((error: unknown) => error);
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
    const latest = await f.create().admit('receipt-recovery');
    handles.push(latest);
    delayed.resolve(Response.json(f.wire(f.request.mock.calls[0]![0])));
    expect(await first).toBeInstanceOf(Error);
    expect(latest.proof().purpose).toBe('receipt-recovery');
  });
  it('retires old report children when independent report enrollment rotates', async () => {
    const f = await fixture();
    const command = await f.transport.admit('command');
    handles.push(command);
    f.request.mockImplementationOnce(async (url) => {
      const value = f.wire(url);
      value.authority.enrollment.generation = ids.other;
      return Response.json(value);
    });
    const recovery = await f.transport.admit('receipt-recovery');
    handles.push(recovery);
    expect(() => command.assertCurrent()).toThrow();
    expect(recovery.proof().authority.enrollment.generation).toBe(ids.other);
    expect(() => f.parent.assertCurrent()).not.toThrow();
  });
  it('retires report permissions after denial without discarding the still-valid read parent', async () => {
    const f = await fixture();
    const command = await f.transport.admit('command');
    handles.push(command);
    f.request.mockResolvedValueOnce(
      Response.json({ error: 'FORBIDDEN' }, { status: 403 }),
    );
    await expect(f.transport.admit('receipt-recovery')).rejects.toThrow();
    expect(() => command.assertCurrent()).toThrow();
    expect(() => f.parent.assertCurrent()).not.toThrow();
  });
  it('does not allow a replayed request ID to fetch another child', async () => {
    const f = await fixture();
    f.requestId.mockReturnValue(ids.request);
    const child = await f.transport.admit('command');
    handles.push(child);
    await expect(f.create().admit('command')).rejects.toThrow();
    expect(f.request).toHaveBeenCalledOnce();
  });
  it('rejects clock rollback without reviving a previously issued child', async () => {
    const f = await fixture();
    const child = await f.transport.admit('command');
    handles.push(child);
    f.clock(999);
    expect(() => child.proof()).toThrow();
    f.clock(1001);
    expect(() => child.proof()).toThrow();
  });
  it('bounds a stalled report admission and releases its temporary observers', async () => {
    vi.useFakeTimers();
    const f = await fixture();
    const baseline = f.listenerCount();
    f.request.mockReturnValue(new Promise(() => {}));
    const pending = f.transport
      .admit('command')
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(20_001);
    expect(await pending).toBeInstanceOf(Error);
    expect(f.listenerCount()).toBe(baseline);
  });
});
