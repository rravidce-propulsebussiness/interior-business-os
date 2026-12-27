import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({
    client: { rpc: mocks.rpc },
    user: { id: '22222222-2222-4222-8222-222222222222' },
  }),
}));
import {
  loadOperationSnagContext,
  parseOperationSnagContext,
} from './operation-snag-data';
import { snagContext, snagIds as ids } from './operation-snag.test-fixtures';
import { operationSnagEmptyChoices } from './operation-snag-model';
function payload() {
  const { organizationId, projectId, actorId, ...context } = snagContext();
  return {
    organization_id: organizationId,
    project_id: projectId,
    actor_id: actorId,
    ...context,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ error: null, data: payload() });
});
describe('retained snag read boundary', () => {
  it('loads one project under its exact current actor and organization', async () => {
    expect(
      await loadOperationSnagContext(ids.organization, ids.project),
    ).toEqual(snagContext());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'operation_snag_context',
      { p_org: ids.organization, p_project: ids.project },
    );
  });
  it('keeps independently readable rows after all write authority is lost', () => {
    const p = payload();
    p.creation = null;
    p.assignmentContext = null;
    p.choices = operationSnagEmptyChoices();
    p.records.forEach((entry) => {
      entry.actions = [];
    });
    p.access.submit = false;
    expect(
      parseOperationSnagContext(p, ids.organization, ids.project, ids.actor)
        .records,
    ).toEqual(p.records);
  });
  it('preserves unavailable directories without replacing them with authorized empty lists', () => {
    const p = payload();
    p.choices = { members: null, vendors: null };
    expect(
      parseOperationSnagContext(p, ids.organization, ids.project, ids.actor)
        .choices,
    ).toEqual(p.choices);
  });
  it('returns an explicit unavailable source for independently denied current read', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      await loadOperationSnagContext(ids.organization, ids.project),
    ).toMatchObject({
      organizationId: ids.organization,
      projectId: ids.project,
      actorId: ids.actor,
      access: { complete: false, view: false, submit: false },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: operationSnagEmptyChoices(),
    });
  });
  it.each(['organization_id', 'project_id', 'actor_id'] as const)(
    'rejects a substituted %s',
    (key) => {
      const p = payload();
      p[key] = ids.peer;
      expect(() =>
        parseOperationSnagContext(p, ids.organization, ids.project, ids.actor),
      ).toThrow();
    },
  );
  it('accepts an explicitly incomplete read scope without a partial record inventory', () => {
    const p = {
      ...payload(),
      access: {
        schemaVersion: 1 as const,
        complete: false,
        view: true,
        submit: false,
      },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: operationSnagEmptyChoices(),
      reason: 'Current source exceeds capacity.',
    };
    expect(
      parseOperationSnagContext(p, ids.organization, ids.project, ids.actor)
        .access.view,
    ).toBe(true);
    expect(() =>
      parseOperationSnagContext(
        { ...p, records: payload().records },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
  });
  it('refuses mixed assignment authority and hidden handover previews', () => {
    const p = payload();
    p.choices.members![0]!.baseContext = p.creation!.context;
    expect(() =>
      parseOperationSnagContext(p, ids.organization, ids.project, ids.actor),
    ).toThrow();
    expect(() =>
      parseOperationSnagContext(
        { ...payload(), handoverIds: [ids.peer] },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    const large = payload();
    large.records[0]!.record.description = 'x'.repeat(1048576);
    expect(() =>
      parseOperationSnagContext(
        large,
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
  });
  it('does not reinterpret transport failure as access loss', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadOperationSnagContext(ids.organization, ids.project),
    ).rejects.toThrow('could not be confirmed');
  });
});
