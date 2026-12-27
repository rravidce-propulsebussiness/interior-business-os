import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({
    client: { rpc: mocks.rpc },
    user: { id: '00000000-0000-4000-8000-000000000002' },
  }),
}));
import {
  loadOperationStockContext,
  parseOperationStockContext,
} from './operation-stock-data';
import { stockContext, stockIds as ids } from './operation-stock.test-fixtures';
import { operationStockEmptyChoices } from './operation-stock-model';
function payload(projectId: string | null = ids.project) {
  const c = stockContext(projectId);
  return {
    organization_id: c.organizationId,
    project_id: c.projectId,
    actor_id: c.actorId,
    scope: c.scope,
    access: c.access,
    fieldPolicy: c.fieldPolicy,
    authorityContext: c.authorityContext,
    bases: c.bases,
    choices: c.choices,
    reason: c.reason,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ error: null, data: payload() });
});
describe('complete stock source transport', () => {
  it.each([ids.project, null])(
    'loads actual scope %s with the current actor and independent fragment inventory',
    async (projectId) => {
      mocks.rpc.mockResolvedValue({ error: null, data: payload(projectId) });
      expect(
        await loadOperationStockContext(ids.organization, projectId),
      ).toEqual(stockContext(projectId));
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
        'operation_stock_context',
        { p_org: ids.organization, p_project: projectId },
      );
    },
  );
  it('keeps current read sources after write permission loss', () => {
    const p = payload();
    p.access.submit = false;
    for (const base of p.bases) {
      base.canCreate = false;
      base.blockers = ['Current read authority only'];
    }
    expect(
      parseOperationStockContext(p, ids.organization, ids.project, ids.actor)
        .access,
    ).toEqual({ schemaVersion: 1, complete: true, view: true, submit: false });
  });
  it('does not reinterpret inaccessible optional choices as an authorized empty directory', () => {
    const p = payload();
    p.choices.areas = null;
    p.choices.tasks = null;
    p.choices.packages = null;
    p.choices.estimateLines = null;
    expect(
      parseOperationStockContext(p, ids.organization, ids.project, ids.actor)
        .choices,
    ).toMatchObject({
      areas: null,
      tasks: null,
      packages: null,
      estimateLines: null,
    });
  });
  it.each([ids.project, null])(
    'returns explicit read loss for scope %s rather than inventing authoring context',
    async (projectId) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
      expect(
        await loadOperationStockContext(ids.organization, projectId),
      ).toMatchObject({
        organizationId: ids.organization,
        actorId: ids.actor,
        projectId,
        scope: { kind: projectId === null ? 'company' : 'project', projectId },
        access: { complete: false, view: false, submit: false },
        authorityContext: null,
        bases: [],
        choices: operationStockEmptyChoices(),
      });
    },
  );
  it.each(['organization_id', 'project_id', 'actor_id'] as const)(
    'rejects substituted %s without relabeling the source',
    (key) => {
      const p = payload();
      p[key] = ids.preparation;
      expect(() =>
        parseOperationStockContext(p, ids.organization, ids.project, ids.actor),
      ).toThrow();
    },
  );
  it('rejects a company/project tagged-scope mismatch and a company source passed as project data', () => {
    expect(() =>
      parseOperationStockContext(
        { ...payload(), scope: { kind: 'company', projectId: null } },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    expect(() =>
      parseOperationStockContext(
        payload(null),
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
  });
  it('holds a complete-context capacity failure with all choice categories explicitly unavailable', () => {
    const p = payload();
    p.access = { schemaVersion: 1, complete: false, view: true, submit: false };
    p.authorityContext = null;
    p.bases = [];
    p.choices = operationStockEmptyChoices();
    p.reason = 'Complete source exceeds capacity';
    expect(
      parseOperationStockContext(p, ids.organization, ids.project, ids.actor)
        .access.complete,
    ).toBe(false);
    for (const changed of [
      { ...p, choices: { ...p.choices, lots: [] } },
      { ...p, reason: null },
      { ...p, bases: payload().bases },
    ])
      expect(() =>
        parseOperationStockContext(
          changed,
          ids.organization,
          ids.project,
          ids.actor,
        ),
      ).toThrow();
  });
  it('rejects mixed fragment authority and hidden private fields', () => {
    const mixed = payload();
    mixed.choices.lots![0]!.baseContext = mixed.choices.lots![0]!.proof.context;
    expect(() =>
      parseOperationStockContext(
        mixed,
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    const p = payload();
    for (const hidden of [
      { ...p, documentInputs: { issuer: 'Private' } },
      { ...p, privateCosts: [{ total: '999' }] },
      {
        ...p,
        choices: {
          ...p.choices,
          receipts: p.choices.receipts!.map((row) => ({
            ...row,
            body: { ...row.body, totalCost: '999' },
          })),
        },
      },
    ])
      expect(() =>
        parseOperationStockContext(
          hidden,
          ids.organization,
          ids.project,
          ids.actor,
        ),
      ).toThrow();
  });
  it('enforces context bytes before accepting a large fragment and keeps bounded historical text unchanged', () => {
    const p = payload();
    p.choices.lots![0]!.body.record.label = '  exact historical label 🧱  ';
    expect(
      parseOperationStockContext(p, ids.organization, ids.project, ids.actor)
        .choices.lots![0]!.body.record.label,
    ).toBe('  exact historical label 🧱  ');
    p.choices.lots![0]!.body.record.label = '🧱'.repeat(270000);
    expect(() =>
      parseOperationStockContext(p, ids.organization, ids.project, ids.actor),
    ).toThrow();
  });
  it.each(['08006', '40001', 'XX000'])(
    'does not present transport/database failure %s as an empty successful read',
    async (code) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { code } });
      await expect(
        loadOperationStockContext(ids.organization, ids.project),
      ).rejects.toThrow('could not be confirmed');
    },
  );
  it('rejects malformed scope identifiers before RPC access', async () => {
    await expect(
      loadOperationStockContext('invalid', ids.project),
    ).rejects.toThrow();
    await expect(
      loadOperationStockContext(ids.organization, 'bad'),
    ).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
