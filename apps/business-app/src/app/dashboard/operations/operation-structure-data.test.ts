import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({ client: { rpc: mocks.rpc } }),
}));
import {
  loadOperationStructureContext,
  parseOperationStructureContext,
} from './operation-structure-data';
import { operationStructureEmptyChoices } from './operation-structure-model';
import {
  structureWorkspace,
  structureOrg,
  structureProject,
  structureId,
} from './operation-structure-ui.test-fixtures';
import {
  OPERATION_STRUCTURE_ACTIONS,
  type OperationStructureAction,
} from './operation-structure-types';
function payload(operation: OperationStructureAction = 'save_project_tasks') {
  const p = structureWorkspace(operation);
  // The fixture also contains a second-plan picker example. The actual context
  // only advertises choices whose plan has a complete parent creation source.
  const allowed = <T extends { planId: string }>(
    rows: T[] | null,
  ): T[] | null =>
    rows?.filter((item) =>
      p.creations.some((source) => source.target.planId === item.planId),
    ) ?? null;
  p.choices = {
    ...p.choices,
    workPackages: allowed(p.choices.workPackages),
    milestones: allowed(p.choices.milestones),
    tasks: allowed(p.choices.tasks),
    dependencies: allowed(p.choices.dependencies),
  };
  return {
    organization_id: p.organizationId,
    project_id: p.projectId,
    entity: p.entity,
    access: p.access,
    creations: p.creations,
    sources: p.sources,
    choices: p.choices,
    reason: p.reason,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ error: null, data: payload() });
});
describe('complete retained structure source boundary', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'loads exact entity scope for %s',
    async (operation) => {
      const p = payload(operation);
      mocks.rpc.mockResolvedValue({ error: null, data: p });
      const result = await loadOperationStructureContext(
        structureOrg,
        structureProject,
        p.entity,
      );
      expect(result.sources).toEqual(p.sources);
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
        'operation_structure_context',
        {
          p_org: structureOrg,
          p_project: structureProject,
          p_entity: p.entity,
        },
      );
    },
  );
  it('keeps independent entity read access after execution read loss', () => {
    const p = payload();
    p.access.executionView = false;
    p.access.submit = false;
    p.creations = [];
    p.sources = [];
    p.choices = operationStructureEmptyChoices();
    p.reason = 'Current entity read access permits original recovery.';
    expect(
      parseOperationStructureContext(
        p,
        structureOrg,
        structureProject,
        p.entity,
      ).access,
    ).toEqual(p.access);
  });
  it('keeps complete read-only sources after mutation permission loss', () => {
    const p = payload();
    p.access.submit = false;
    for (const s of [...p.creations, ...p.sources]) {
      s.actions = [];
      s.blockers = ['Current read access only'];
    }
    expect(
      parseOperationStructureContext(
        p,
        structureOrg,
        structureProject,
        p.entity,
      ).access.submit,
    ).toBe(false);
  });
  it('keeps incomplete evidence explicitly held with a reason and no partial directories', () => {
    const p = payload();
    p.access.complete = false;
    p.access.submit = false;
    p.creations = [];
    p.sources = [];
    p.choices = operationStructureEmptyChoices();
    p.reason = 'Complete review exceeds its current capacity';
    expect(
      parseOperationStructureContext(
        p,
        structureOrg,
        structureProject,
        p.entity,
      ).access.complete,
    ).toBe(false);
    expect(() =>
      parseOperationStructureContext(
        { ...p, reason: null },
        structureOrg,
        structureProject,
        p.entity,
      ),
    ).toThrow();
  });
  it.each(['organization_id', 'project_id'])(
    'rejects a changed %s',
    (field) => {
      const p = payload();
      expect(() =>
        parseOperationStructureContext(
          { ...p, [field]: structureId(999) },
          structureOrg,
          structureProject,
          p.entity,
        ),
      ).toThrow();
    },
  );
  it('rejects entity substitutions and duplicated or missing parent creations', () => {
    for (const change of ['entity', 'duplicate', 'missing']) {
      const p = payload();
      if (change === 'entity') p.entity = 'work_packages';
      if (change === 'duplicate') p.creations.push(p.creations[0]!);
      if (change === 'missing') p.creations = [];
      expect(() =>
        parseOperationStructureContext(
          p,
          structureOrg,
          structureProject,
          'project_tasks',
        ),
      ).toThrow();
    }
  });
  it('rejects inconsistent parent plan and draft evidence', () => {
    for (const change of ['plan', 'revision']) {
      const p = payload();
      if (change === 'plan') p.sources[0]!.plan.contractId = structureId(999);
      else {
        p.sources[0]!.draftRevision!.number += 1;
      }
      expect(() =>
        parseOperationStructureContext(
          p,
          structureOrg,
          structureProject,
          p.entity,
        ),
      ).toThrow();
    }
  });
  it('rejects reference choices belonging to a plan outside the complete source inventory', () => {
    const p = payload();
    p.choices.workPackages![0]!.planId = structureId(999);
    expect(() =>
      parseOperationStructureContext(
        p,
        structureOrg,
        structureProject,
        p.entity,
      ),
    ).toThrow();
  });
  it('rejects incomplete directory shape false submit grants and excess bytes', () => {
    const p = payload();
    for (const changed of [
      { ...p, choices: { ...p.choices, members: undefined } },
      { ...p, access: { ...p.access, submit: false } },
      { ...p, reason: 'x'.repeat(1048577) },
    ])
      expect(() =>
        parseOperationStructureContext(
          changed,
          structureOrg,
          structureProject,
          p.entity,
        ),
      ).toThrow();
  });
  it('represents denied current scope without reusing a prior workspace', async () => {
    mocks.rpc.mockResolvedValue({
      error: { code: '42501', message: 'Denied' },
      data: null,
    });
    const r = await loadOperationStructureContext(
      structureOrg,
      structureProject,
      'project_tasks',
    );
    expect(r.access).toEqual({
      schemaVersion: 1,
      complete: false,
      view: false,
      executionView: false,
      submit: false,
    });
    expect(r.sources).toEqual([]);
    expect(r.choices).toEqual(operationStructureEmptyChoices());
  });
  it.each(['08006', '40001'])(
    'holds transport or source failure %s',
    async (code) => {
      mocks.rpc.mockResolvedValue({ error: { code }, data: payload() });
      await expect(
        loadOperationStructureContext(
          structureOrg,
          structureProject,
          'project_tasks',
        ),
      ).rejects.toThrow();
    },
  );
});
