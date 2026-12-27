import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({ client: { rpc: mocks.rpc } }),
}));
import {
  loadOperationPlanContext,
  parseOperationPlanContext,
} from './operation-plan-data';
import {
  planPayload,
  planOrg,
  planProject,
  planNewId,
  planReview,
  planRevisionSource,
} from './operation-plan.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ error: null, data: planPayload() });
});
describe('complete retained execution plan context', () => {
  it('loads a genuinely typed current project source with complete current and approved review', async () => {
    const d = await loadOperationPlanContext(planOrg, planProject);
    expect(d.access).toEqual({
      schemaVersion: 1,
      view: true,
      complete: true,
      submit: true,
    });
    expect(d.sources).toEqual(planPayload().sources);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'operation_plan_context',
      { p_org: planOrg, p_project: planProject },
    );
  });
  it('preserves independent current read authority when writes disappear', () => {
    const p = planPayload();
    p.can_submit = false;
    p.managers = [];
    for (const s of [...p.creations, ...p.sources]) {
      s.actions = [];
      s.allowedStatuses = [];
      s.blockers = ['Read access only'];
    }
    const d = parseOperationPlanContext(p, planOrg, planProject);
    expect(d.access).toEqual({
      schemaVersion: 1,
      view: true,
      complete: true,
      submit: false,
    });
    expect(d.sources[2]!.savedSnapshot).toEqual(p.sources[2]!.savedSnapshot);
  });
  it('retains readable but explicitly incomplete context without a partial editable inventory', () => {
    const p = {
      ...planPayload(),
      complete: false,
      can_submit: false,
      creations: [],
      sources: [],
      managers: [],
      readiness: null,
      reason: 'Review exceeds one MiB',
    };
    expect(parseOperationPlanContext(p, planOrg, planProject).access).toEqual({
      schemaVersion: 1,
      view: true,
      complete: false,
      submit: false,
    });
    expect(() =>
      parseOperationPlanContext(
        { ...p, sources: [planRevisionSource()] },
        planOrg,
        planProject,
      ),
    ).toThrow();
  });
  it.each(['organization_id', 'project_id'])(
    'rejects a substituted %s',
    (field) =>
      expect(() =>
        parseOperationPlanContext(
          { ...planPayload(), [field]: planNewId },
          planOrg,
          planProject,
        ),
      ).toThrow(),
  );
  it('rejects omitted revision inventory repeated sources and mismatched current physical reviews', () => {
    const p = planPayload();
    p.sources.pop();
    expect(() => parseOperationPlanContext(p, planOrg, planProject)).toThrow();
    const d = planPayload();
    d.sources.push(d.sources[1]!);
    expect(() => parseOperationPlanContext(d, planOrg, planProject)).toThrow();
    const b = planPayload();
    b.sources[1]!.review = planReview();
    b.sources[1]!.review!.tasks[0]!.notes = 'Changed review';
    expect(() => parseOperationPlanContext(b, planOrg, planProject)).toThrow();
  });
  it('rejects cross-source estimate next-number readiness and authority mismatches', () => {
    const cases = [planPayload(), planPayload(), planPayload(), planPayload()];
    cases[0]!.sources[1]!.estimate!.number = 'Another estimate';
    cases[1]!.sources[0]!.nextRevisionNumber = 8;
    cases[2]!.sources[1]!.readiness = {
      ...cases[2]!.readiness,
      tasks_complete: false,
      ready: false,
    };
    cases[3]!.sources[1]!.agreementAuthorized = true;
    for (const p of cases)
      expect(() =>
        parseOperationPlanContext(p, planOrg, planProject),
      ).toThrow();
  });
  it('rejects duplicated or surplus manager choices and falsely asserted submit authority', () => {
    const p = planPayload();
    p.managers.push(p.managers[0]!);
    expect(() => parseOperationPlanContext(p, planOrg, planProject)).toThrow();
    expect(() =>
      parseOperationPlanContext(
        { ...planPayload(), can_submit: false },
        planOrg,
        planProject,
      ),
    ).toThrow();
    expect(() =>
      parseOperationPlanContext(
        {
          ...planPayload(),
          managers: [{ id: planOrg, label: 'Owner', permission: 'invented' }],
        },
        planOrg,
        planProject,
      ),
    ).toThrow();
  });
  it('enforces total one-MiB context before parsing a large repeated review', () => {
    const p = planPayload();
    p.sources = Array.from({ length: 200 }, () => planRevisionSource());
    for (const s of p.sources) s.review!.tasks[0]!.notes = 'x'.repeat(10000);
    expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeGreaterThan(
      1048576,
    );
    expect(() => parseOperationPlanContext(p, planOrg, planProject)).toThrow();
  });
  it('closes read revocation separately and does not fabricate an empty complete source on transport failure', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      (await loadOperationPlanContext(planOrg, planProject)).access.view,
    ).toBe(false);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadOperationPlanContext(planOrg, planProject),
    ).rejects.toThrow();
  });
});
