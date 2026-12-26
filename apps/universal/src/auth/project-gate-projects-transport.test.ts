import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectGateProjectsTransport } from './project-gate-projects-transport';
import {
  configuration,
  deferred,
  projectAuthFixture,
  projectGateIds as ids,
} from './project-gate-fixture.test-support';

const transports: ProjectGateProjectsTransport[] = [];
afterEach(() => {
  for (const transport of transports.splice(0)) transport.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function fixture() {
  const f = projectAuthFixture();
  const reply = (url: string) => ({
    version: 1,
    requestId: new URL(url).searchParams.get('requestId'),
    scope: { userId: ids.user, organizationId: ids.organization },
    projects: [{ id: ids.project, name: 'Assigned site', code: 'SITE-01' }],
    limit: 50,
    complete: false,
  });
  f.request.mockImplementation(async (url) => Response.json(reply(url)));
  const transport = new ProjectGateProjectsTransport(
    configuration,
    f.tokens,
    f.dependencies,
  );
  transports.push(transport);
  return { ...f, transport, reply };
}
describe('transient exact-scope project name picker', () => {
  it('reads only the fixed bounded route and returns immutable choices without admission or snapshot flags', async () => {
    const f = fixture();
    const result = await f.transport.load();
    expect(result).toMatchObject({
      projects: [{ name: 'Assigned site' }],
      limit: 50,
      complete: false,
    });
    expect(Object.keys(result).sort()).toEqual([
      'complete',
      'limit',
      'projects',
      'requestId',
      'scope',
      'version',
    ]);
    expect(Object.isFrozen(result.projects[0])).toBe(true);
    expect(Object.isFrozen(result.projects)).toBe(true);
    const [url, options] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/project-gate/projects');
    expect(new URL(url).searchParams.get('organizationId')).toBe(
      ids.organization,
    );
    expect(options).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(options.body).toBeUndefined();
  });
  it.each([
    'scope',
    'request',
    'duplicate',
    'complete',
    'limit',
    'extra',
    'oversize',
  ])('rejects a malformed %s directory', async (change) => {
    const f = fixture();
    f.request.mockImplementation(async (url) => {
      const value = f.reply(url);
      const altered: Record<string, unknown> = value;
      if (change === 'scope')
        altered.scope = { ...value.scope, organizationId: ids.other };
      if (change === 'request') altered.requestId = ids.other;
      if (change === 'duplicate')
        altered.projects = [...value.projects, ...value.projects];
      if (change === 'complete') altered.complete = true;
      if (change === 'limit') altered.limit = 500;
      if (change === 'extra') altered.authority = { submit: true };
      if (change === 'oversize')
        altered.projects = [{ ...value.projects[0], name: 'x'.repeat(262145) }];
      return Response.json(altered);
    });
    await expect(f.transport.load()).rejects.toThrow();
  });
  it('permanently retires an already-returned picker on background/foreground transition', async () => {
    const f = fixture();
    await f.transport.load();
    const retired = vi.fn();
    f.transport.subscribeRetirement(retired);
    f.transition(false);
    f.transition(true);
    expect(retired).toHaveBeenCalledTimes(1);
    expect(() => f.transport.assertCurrent()).toThrow();
    await expect(f.transport.load()).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it('retires on account ABA even after the directory request is complete', async () => {
    const f = fixture();
    await f.transport.load();
    f.epoch.set(ids.user, ids.other);
    f.epoch.set(ids.user, ids.organization);
    expect(() => f.transport.assertCurrent()).toThrow();
  });
  it('lets the newest request win while an old failure cannot retire it', async () => {
    const f = fixture(),
      first = deferred<Response>();
    f.request.mockImplementationOnce(() => first.promise);
    const old = f.transport.load();
    const rejected = expect(old).rejects.toThrow();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    const latest = await f.transport.load();
    first.resolve(new Response('', { status: 403 }));
    await rejected;
    expect(latest.projects).toHaveLength(1);
    expect(() => f.transport.assertCurrent()).not.toThrow();
  });
  it('aborts a pending token on closure without sending HTTP', async () => {
    const f = fixture(),
      token = deferred<string>();
    const baselineListeners = f.listenerCount();
    f.getAccessToken.mockImplementation(() => token.promise);
    const loading = f.transport.load();
    const rejected = expect(loading).rejects.toThrow();
    f.transport.close();
    token.resolve('fixture.access.token');
    await rejected;
    expect(f.request).not.toHaveBeenCalled();
    expect(f.listenerCount()).toBe(baselineListeners);
  });
  it('bounds provider delay and does not dispatch after timeout', async () => {
    vi.useFakeTimers();
    const f = fixture(),
      token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const loading = f.transport.load();
    const rejected = expect(loading).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(20001);
    token.resolve('fixture.access.token');
    await rejected;
    expect(f.request).not.toHaveBeenCalled();
  });
  it('does not replace an already installed workspace read owner while listing names', async () => {
    const f = projectAuthFixture();
    const parent = await f.transport.load(ids.project);
    try {
      const transport = new ProjectGateProjectsTransport(
        configuration,
        f.tokens,
        f.dependencies,
      );
      transports.push(transport);
      f.request.mockImplementation(async (url) =>
        Response.json({
          version: 1,
          requestId: new URL(url).searchParams.get('requestId'),
          scope: parent.options.scope,
          projects: [],
          limit: 50,
          complete: false,
        }),
      );
      expect((await transport.load()).projects).toEqual([]);
      expect(() => parent.assertCurrent()).not.toThrow();
    } finally {
      parent.close();
    }
  });
});
