import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({ client: { rpc: mocks.rpc } }),
}));
import {
  parseOperationHandoverContext,
  loadOperationHandoverContext,
} from './operation-handover-data';
import {
  handoverPayload,
  handoverOrg,
  handoverProject,
  handoverId,
} from './operation-handover.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ data: handoverPayload(), error: null });
});
describe('complete retained handover context', () => {
  it('loads independent plan creation sources frozen checklist sources and complete current templates', async () => {
    const d = await loadOperationHandoverContext(handoverOrg, handoverProject);
    expect(d.access).toEqual({
      schemaVersion: 1,
      view: true,
      complete: true,
      submit: true,
    });
    expect(d.creations).toEqual(handoverPayload().creations);
    expect(d.sources).toEqual(handoverPayload().sources);
    expect(d.templates).toEqual(handoverPayload().templates);
    expect(mocks.rpc).toHaveBeenCalledWith('operation_handover_context', {
      p_org: handoverOrg,
      p_project: handoverProject,
    });
  });
  it('retains full frozen read-only values and date policy after every write grant disappears', () => {
    const d = handoverPayload();
    d.can_submit = false;
    d.templates = [];
    d.creations = [];
    d.sources[0]!.actions = [];
    const result = parseOperationHandoverContext(
      d,
      handoverOrg,
      handoverProject,
    );
    expect(result.access).toEqual({
      schemaVersion: 1,
      view: true,
      complete: true,
      submit: false,
    });
    expect(result.sources[0]!.checklist).toEqual(d.sources[0]!.checklist);
    expect(result.sources[0]!.values).toEqual(d.sources[0]!.values);
    expect(result.sources[0]!.datePolicy).toEqual({
      blankDateBehavior: 'keep_existing',
      canClearDates: false,
    });
  });
  it('accepts only explicitly closed incomplete context without any truncated editable inventory', () => {
    const closed = {
      ...handoverPayload(),
      complete: false,
      can_submit: false,
      creations: [],
      sources: [],
      templates: [],
      readiness: null,
      reason: 'Inventory could not be confirmed',
    };
    expect(
      parseOperationHandoverContext(closed, handoverOrg, handoverProject)
        .access,
    ).toEqual({ schemaVersion: 1, view: true, complete: false, submit: false });
    for (const changed of [
      { can_submit: true },
      { creations: handoverPayload().creations },
      { sources: handoverPayload().sources },
      { templates: handoverPayload().templates },
      { readiness: handoverPayload().readiness },
      { reason: null },
    ])
      expect(() =>
        parseOperationHandoverContext(
          { ...closed, ...changed },
          handoverOrg,
          handoverProject,
        ),
      ).toThrow();
  });
  it('rejects substituted scope repeated plan identity and mismatched complete inventories', () => {
    const p = handoverPayload();
    for (const change of [
      { organization_id: handoverId },
      { project_id: handoverId },
      { sources: [...p.sources, ...p.sources] },
      {
        creations: [
          {
            ...p.creations[0]!,
            target: {
              ...p.creations[0]!.target,
              planId: p.sources[0]!.target.planId,
            },
          },
        ],
      },
      { templates: [...p.templates, ...p.templates] },
      { templates: [] },
      { readiness: null },
      { readiness: { ...p.readiness, ready: false } },
      { can_submit: false },
      { reason: 'Partial source' },
      {
        sources: [
          {
            ...p.sources[0]!,
            values: { ...p.sources[0]!.values, results: [] },
          },
        ],
      },
      {
        sources: [
          {
            ...p.sources[0]!,
            readiness: { ...p.readiness, tasks_complete: false, ready: false },
            actions: ['handover_save'],
          },
        ],
      },
    ])
      expect(() =>
        parseOperationHandoverContext(
          { ...p, ...change },
          handoverOrg,
          handoverProject,
        ),
      ).toThrow();
  });
  it('does not require current templates for a frozen readable handover', () => {
    const p = handoverPayload();
    p.creations = [];
    p.templates = [];
    expect(
      parseOperationHandoverContext(p, handoverOrg, handoverProject).sources,
    ).toEqual(p.sources);
  });
  it('rejects over-capacity inventories and unexpected projection fields', () => {
    const p = handoverPayload();
    for (const c of [
      { ...p, templates: Array.from({ length: 251 }, () => p.templates[0]) },
      { ...p, sources: Array.from({ length: 251 }, () => p.sources[0]) },
      { ...p, extra: true },
    ])
      expect(() =>
        parseOperationHandoverContext(c, handoverOrg, handoverProject),
      ).toThrow();
  });
  it('distinguishes current read revocation from transient or malformed source failures', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    const d = await loadOperationHandoverContext(handoverOrg, handoverProject);
    expect(d.access).toEqual({
      schemaVersion: 1,
      view: false,
      complete: false,
      submit: false,
    });
    expect(d.sources).toEqual([]);
    expect(d.templates).toEqual([]);
    expect(d.readiness).toBeNull();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadOperationHandoverContext(handoverOrg, handoverProject),
    ).rejects.toThrow();
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(
      loadOperationHandoverContext(handoverOrg, handoverProject),
    ).rejects.toThrow();
  });
});
