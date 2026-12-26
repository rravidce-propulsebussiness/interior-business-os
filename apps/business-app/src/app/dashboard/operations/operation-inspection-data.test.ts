import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({
    client: { rpc: mocks.rpc },
    user: { id: '11111111-1111-4111-8111-111111111111' },
  }),
}));
import {
  loadOperationInspectionContext,
  parseOperationInspectionContext,
} from './operation-inspection-data';
import {
  inspectionContext,
  inspectionIds as ids,
} from './operation-inspection.test-fixtures';
import { operationInspectionEmptyChoices } from './operation-inspection-model';

function payload() {
  const c = inspectionContext();
  return {
    organization_id: c.organizationId,
    project_id: c.projectId,
    actor_id: c.actorId,
    access: c.access,
    fieldPolicy: c.fieldPolicy,
    creation: c.creation,
    records: c.records,
    choices: c.choices,
    reason: c.reason,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ error: null, data: payload() });
});
describe('complete retained inspection source boundary', () => {
  it('loads one actor-bound project context with independently selected proof inventories', async () => {
    expect(
      await loadOperationInspectionContext(ids.organization, ids.project),
    ).toEqual(inspectionContext());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'operation_inspection_context',
      { p_org: ids.organization, p_project: ids.project },
    );
  });
  it('keeps formal inspection read sources after write permission loss', () => {
    const p = payload();
    p.creation!.canCreate = false;
    p.creation!.blockers = ['Current read authority only'];
    p.access.submit = false;
    for (const row of p.records) {
      row.save = null;
      row.approve = null;
      row.blockers = ['Current read authority only'];
    }
    expect(
      parseOperationInspectionContext(
        p,
        ids.organization,
        ids.project,
        ids.actor,
      ).access,
    ).toEqual({ schemaVersion: 1, complete: true, view: true, submit: false });
  });
  it('does not turn inaccessible optional directories into authorized empty lists', () => {
    const p = payload();
    p.choices.areas = null;
    p.choices.packages = null;
    expect(
      parseOperationInspectionContext(
        p,
        ids.organization,
        ids.project,
        ids.actor,
      ).choices,
    ).toMatchObject({ areas: null, packages: null });
  });
  it('returns an explicit empty unavailable scope for current inspection read loss', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      await loadOperationInspectionContext(ids.organization, ids.project),
    ).toMatchObject({
      organizationId: ids.organization,
      projectId: ids.project,
      actorId: ids.actor,
      access: { complete: false, view: false, submit: false },
      creation: null,
      records: [],
      choices: operationInspectionEmptyChoices(),
    });
  });
  it.each(['organization_id', 'project_id', 'actor_id'] as const)(
    'refuses a different %s context instead of relabeling it',
    (key) => {
      const p = payload();
      p[key] = ids.predecessor;
      expect(() =>
        parseOperationInspectionContext(
          p,
          ids.organization,
          ids.project,
          ids.actor,
        ),
      ).toThrow();
    },
  );
  it('holds incomplete contexts without preserving a partial selector or record inventory', () => {
    const p = payload();
    p.access = { schemaVersion: 1, complete: false, view: true, submit: false };
    p.creation = null;
    p.records = [];
    p.choices = operationInspectionEmptyChoices();
    p.reason = 'Complete inspection review exceeds its capacity';
    expect(
      parseOperationInspectionContext(
        p,
        ids.organization,
        ids.project,
        ids.actor,
      ).access.complete,
    ).toBe(false);
    expect(() =>
      parseOperationInspectionContext(
        { ...p, choices: { ...p.choices, templates: [] } },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    expect(() =>
      parseOperationInspectionContext(
        { ...p, reason: null },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
  });
  it('rejects mixed current authority and surplus hidden document preview data', () => {
    const p = payload();
    p.choices.templates![0]!.baseContext =
      p.choices.templates![0]!.proof.context;
    expect(() =>
      parseOperationInspectionContext(
        p,
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    const clean = payload();
    expect(() =>
      parseOperationInspectionContext(
        { ...clean, approvalInputs: { inspector: 'Hidden peer label' } },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
    expect(() =>
      parseOperationInspectionContext(
        {
          ...clean,
          records: clean.records.map((entry) =>
            entry.approve
              ? {
                  ...entry,
                  approve: {
                    ...entry.approve,
                    documentInputs: { inspector: 'Hidden peer label' },
                  },
                }
              : entry,
          ),
        },
        ids.organization,
        ids.project,
        ids.actor,
      ),
    ).toThrow();
  });
  it('distinguishes a transport failure from current access loss', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadOperationInspectionContext(ids.organization, ids.project),
    ).rejects.toThrow('could not be confirmed');
  });
});
