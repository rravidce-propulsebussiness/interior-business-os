import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
  beginProjectWorkspaceFeed,
  finishProjectWorkspaceFeed,
  projectWorkspaceCheckpointSchema,
  projectWorkspaceFeedLeaseSeconds,
  type ProjectWorkspaceFeedClient,
} from './mobile-project-changefeed';

const actor = '11111111-1111-4111-8111-111111111111';
const org = '22222222-2222-4222-8222-222222222222';
const project = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const source = '55555555-5555-4555-8555-555555555555';
const tenant = '66666666-6666-4666-8666-666666666666';
const global = '77777777-7777-4777-8777-777777777777';
const version = 'a'.repeat(64);
const changed = 'b'.repeat(64);
const authority = 'fresh actor, membership, roles, scope, industry and shell';
const rpc = vi.fn();
const client = { rpc } as unknown as ProjectWorkspaceFeedClient;
const context = (patch: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  actor_id: actor,
  organization_id: org,
  project_id: project,
  readable: true,
  complete: true,
  source,
  change: source,
  revision: '4',
  floor: '0',
  tenant,
  global,
  observed_at: '2026-12-23T10:00:00.000Z',
  expires_at: '2026-12-23T11:00:00.000Z',
  grant_expires_at: null,
  ...patch,
});
const input = (checkpoint?: string, patch: Record<string, unknown> = {}) => ({
  client,
  actorId: actor,
  organizationId: org,
  projectId: project,
  module: 'project-workspaces:' + project,
  version,
  authority,
  ...(checkpoint ? { checkpoint } : {}),
  ...patch,
});
const respond = (patch: Record<string, unknown> = {}) =>
  rpc.mockResolvedValue({ data: context(patch), error: null });
const finish = (
  start: Awaited<ReturnType<typeof beginProjectWorkspaceFeed>>,
  patch: Record<string, unknown> = {},
) =>
  finishProjectWorkspaceFeed(start, {
    client,
    version,
    authority,
    complete: true,
    ...patch,
  });
async function checkpoint() {
  const start = await beginProjectWorkspaceFeed(input());
  const result = await finish(start);
  expect(result).not.toBeNull();
  return result!;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-local-checkpoint-test-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  vi.stubEnv('NEXT_DEPLOYMENT_ID', 'synthetic-local-projection-v1');
  respond();
});
afterEach(() => vi.unstubAllEnvs());

describe('authorized project record checkpoints', () => {
  it('bootstraps completely and accepts an unlimited current grant expiry', async () => {
    const start = await beginProjectWorkspaceFeed(input());
    expect(start).toEqual({ state: 'load', reset: true });
    expect(projectWorkspaceFeedLeaseSeconds(start)).toBe(86400);
    const token = await finish(start);
    expect(projectWorkspaceCheckpointSchema.safeParse(token).success).toBe(
      true,
    );
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenNthCalledWith(
      1,
      'mobile_project_workspace_feed_context',
      {
        p_org: org,
        p_project: project,
      },
    );
  });
  it('rechecks current database authority before and after an unchanged response', async () => {
    const token = await checkpoint();
    const start = await beginProjectWorkspaceFeed(input(token));
    expect(start).toEqual({
      state: 'unchanged',
      reset: false,
      checkpoint: token,
    });
    expect(await finish(start)).toBe(token);
    expect(rpc).toHaveBeenCalledTimes(4);
  });
  it('uses current ordinary deltas for an in-window project revision', async () => {
    const token = await checkpoint();
    respond({ revision: '5' });
    const start = await beginProjectWorkspaceFeed(input(token));
    expect(start).toEqual({ state: 'load', reset: false });
    const next = await finish(start, { version: changed });
    expect(next).not.toBe(token);
    expect(
      await beginProjectWorkspaceFeed(input(next!, { version: changed })),
    ).toMatchObject({ state: 'unchanged' });
  });
  it.each([
    { source: other },
    { change: other },
    { tenant: other },
    { global: other },
    { floor: '5', revision: '8' },
    { revision: '3' },
  ])(
    'resets without old row reuse after source scope or retained-window change %#',
    async (patch) => {
      const token = await checkpoint();
      respond(patch);
      expect(await beginProjectWorkspaceFeed(input(token))).toEqual({
        state: 'load',
        reset: true,
      });
    },
  );
  it('recomputes a time-expired projection without pretending there was DML', async () => {
    const token = await checkpoint();
    respond({
      observed_at: '2026-12-23T11:00:01.000Z',
      expires_at: '2026-12-23T12:00:00.000Z',
    });
    expect(await beginProjectWorkspaceFeed(input(token))).toEqual({
      state: 'load',
      reset: false,
    });
  });
  it('requires a fresh complete snapshot after deployment or outer authority changes', async () => {
    const token = await checkpoint();
    expect(
      await beginProjectWorkspaceFeed(
        input(token, { authority: authority + ' changed roles' }),
      ),
    ).toMatchObject({ reset: true, state: 'load' });
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'synthetic-local-projection-v2');
    expect(await beginProjectWorkspaceFeed(input(token))).toMatchObject({
      reset: true,
      state: 'load',
    });
  });
  it('binds checkpoints to the exact actor organization module and saved version', async () => {
    const token = await checkpoint();
    for (const [patch, data] of [
      [{ actorId: other }, { actor_id: other }],
      [{ organizationId: other }, { organization_id: other }],
      [
        { projectId: other, module: 'project-workspaces:' + other },
        { project_id: other },
      ],
      [{ version: changed }, {}],
    ] as const) {
      respond(data);
      expect(await beginProjectWorkspaceFeed(input(token, patch))).toEqual({
        state: 'load',
        reset: true,
      });
    }
  });
  it('retires only a previously proven exact saved module under a current read check', async () => {
    const token = await checkpoint();
    respond({
      readable: false,
      source: null,
      change: null,
      revision: null,
      floor: null,
      tenant: null,
      global: null,
      expires_at: null,
    });
    const retired = await beginProjectWorkspaceFeed(input(token));
    expect(retired).toEqual({ state: 'retired', reset: true });
    expect(projectWorkspaceFeedLeaseSeconds(retired)).toBe(0);
    await expect(finish(retired)).rejects.toThrow();
    await expect(beginProjectWorkspaceFeed(input())).rejects.toThrow();
    await expect(
      beginProjectWorkspaceFeed(input(token, { version: changed })),
    ).rejects.toThrow();
  });
  it('does not authorize a checkpoint when current membership or project access fails', async () => {
    const token = await checkpoint();
    rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(beginProjectWorkspaceFeed(input(token))).rejects.toThrow();
  });
  it.each([
    { complete: false },
    { actor_id: other },
    { organization_id: other },
    { project_id: other },
    { source: null },
    { revision: null },
    { floor: '5' },
    { revision: '-1' },
    { tenant: null },
    { global: null },
    { expires_at: null },
    { expires_at: '2026-12-23T10:00:00.000Z' },
    { surprise: true },
  ])(
    'rejects partial malformed foreign or expired metadata %#',
    async (patch) => {
      respond(patch);
      await expect(beginProjectWorkspaceFeed(input())).rejects.toThrow();
    },
  );
  it.each([
    { revision: '5' },
    { source: other },
    { change: other },
    { tenant: other },
    { global: other },
    { grant_expires_at: '2026-12-23T10:30:00.000Z' },
    { expires_at: '2026-12-23T12:00:00.000Z' },
    { observed_at: '2026-12-23T11:00:00.000Z' },
    { complete: false },
  ])(
    'never advances after concurrent mutation or a crossed projection boundary %#',
    async (patch) => {
      const start = await beginProjectWorkspaceFeed(input());
      respond(patch);
      await expect(finish(start)).rejects.toThrow();
    },
  );
  it('cannot finish a partial projection or substitute a different unchanged body', async () => {
    const token = await checkpoint();
    const start = await beginProjectWorkspaceFeed(input(token));
    await expect(finish(start, { complete: false })).rejects.toThrow();
    await expect(finish(start, { version: changed })).rejects.toThrow();
    await expect(
      finish(start, { authority: authority + ' changed' }),
    ).rejects.toThrow();
  });
  it('falls back to complete snapshots with no checkpoint when credentials are absent', async () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    const start = await beginProjectWorkspaceFeed(input());
    expect(start).toEqual({ state: 'load', reset: true });
    expect(await finish(start)).toBeNull();
  });
  it('caps only authority expiry and uses the final database observation', async () => {
    respond({ grant_expires_at: '2026-12-23T10:10:00.000Z' });
    const start = await beginProjectWorkspaceFeed(input());
    expect(projectWorkspaceFeedLeaseSeconds(start)).toBe(600);
    respond({
      observed_at: '2026-12-23T10:01:00.000Z',
      grant_expires_at: '2026-12-23T10:10:00.000Z',
    });
    await finish(start);
    expect(projectWorkspaceFeedLeaseSeconds(start)).toBe(540);
  });
  it('requires a complete bootstrap for a damaged or replaced opaque token', async () => {
    const token = await checkpoint();
    const changedMac = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    expect(await beginProjectWorkspaceFeed(input(changedMac))).toEqual({
      state: 'load',
      reset: true,
    });
    vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-key-rotation');
    expect(await beginProjectWorkspaceFeed(input(token))).toEqual({
      state: 'load',
      reset: true,
    });
  });
  it('bounds the opaque wire without exposing decoded content', () => {
    for (const value of ['', 'a'.repeat(4097), 'token.with spaces', 'a.b'])
      expect(projectWorkspaceCheckpointSchema.safeParse(value).success).toBe(
        false,
      );
  });
});
