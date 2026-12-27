import { describe, expect, it } from 'vitest';
import {
  operationPlanCommand,
  operationPlanIndex,
  parseOperationPlanForm,
  selectOperationPlan,
  sameOperationPlanSource,
  operationPlanReceiptSourceMatches,
} from './operation-plan-model';
import {
  canEditOperationPlan,
  decodeOperationPlanHistory,
  decodeOperationPlanView,
  operationPlanTargetBelongs,
} from './operation-plan-native';
import {
  newOperationPlanForm,
  operationPlanCreateFormSchema,
  operationPlanStatusFormSchema,
  operationPlanSourceSchema,
} from './operation-plan-schema';
import {
  operationPlanLink,
  operationPlanReviewUrl,
  sameOperationPlanAuthority,
} from './operation-plan-review';
import { OPERATION_PLAN_ACTIONS } from './operation-plan-types';
import {
  planCompleteValues,
  planContract,
  planDraftRevision,
  planId,
  planIdentity,
  planNativeView,
  planOtherContract,
  planProject,
  planReceipt,
  planRecord,
  planRevisable,
  planSubmission,
  planWorkspace,
  planLargeOriginalSource,
} from './operation-plan-ui.test-fixtures';

describe('retained execution planning source and exact original boundaries', () => {
  it('holds a current context over one MiB while retaining structurally valid original snapshots', () => {
    const source = planLargeOriginalSource(),
      workspace = planWorkspace();
    expect(operationPlanSourceSchema.safeParse(source).success).toBe(true);
    workspace.sources = [source];
    workspace.creations = [];
    workspace.managers = [];
    expect(operationPlanIndex(workspace)).toBeNull();
  });
  it('requires the complete manager inventory to fit canonical label bounds', () => {
    const workspace = planWorkspace();
    workspace.managers[0]!.label = 'x'.repeat(401);
    expect(operationPlanIndex(workspace)).toBeNull();
    workspace.managers[0]!.label = 'x'.repeat(400);
    expect(operationPlanIndex(workspace)).not.toBeNull();
  });
  it('retains independent contract preparations, full dependencies and immutable approved history', () => {
    const p = operationPlanIndex(planWorkspace());
    expect(p?.creations).toHaveLength(2);
    expect(p?.sources).toHaveLength(5);
    const source = p!.sources.find((item) => item.savedSnapshot)!;
    expect(source.review?.tasks[0]?.title).toBe('Original installation task');
    expect(source.savedSnapshot?.tasks[0]?.title).toBe(
      'Frozen approved installation task',
    );
    expect(source.review?.dependencies).toHaveLength(1);
    expect(source.review?.work_packages[0]?.notes).toBe(
      '  Work package notes  ',
    );
  });
  it('preserves complete current read-only review while removing all writable grants', () => {
    const p = planWorkspace();
    p.access.submit = false;
    [...p.creations, ...p.sources].forEach((source) => {
      source.actions = [];
      source.allowedStatuses = [];
    });
    expect(
      operationPlanIndex(p)?.sources[2]?.savedSnapshot?.tasks,
    ).toHaveLength(2);
    expect(selectOperationPlan(p, 'plan_status', planRecord)?.submit).toBe(
      false,
    );
  });
  it('requires erased inventories and a reason for an incomplete current source', () => {
    const p = planWorkspace();
    p.access.complete = false;
    p.access.submit = false;
    p.reason = 'Current source incomplete';
    expect(operationPlanIndex(p)).toBeNull();
    p.creations = [];
    p.sources = [];
    p.managers = [];
    p.readiness = null;
    expect(operationPlanIndex(p)).not.toBeNull();
  });
  it('rejects duplicate contracts and foreign project snapshots without hiding archived raw values', () => {
    const p = planWorkspace();
    p.creations.push(structuredClone(p.creations[0]!));
    expect(operationPlanIndex(p)).toBeNull();
    const q = planWorkspace();
    q.projectId = planId(999);
    expect(operationPlanIndex(q)).toBeNull();
    const r = planWorkspace();
    r.creations[0]!.target.contractId = r.sources[0]!.target.contractId;
    r.creations[0]!.contract = structuredClone(r.sources[0]!.contract);
    expect(operationPlanIndex(r)).toBeNull();
  });
  it('requires every referenced task, milestone and work package in a complete review', () => {
    const source = structuredClone(planWorkspace().sources[1]!);
    source.review!.tasks.pop();
    expect(operationPlanSourceSchema.safeParse(source).success).toBe(false);
    const q = structuredClone(planWorkspace().sources[1]!);
    q.review!.work_packages = [];
    expect(operationPlanSourceSchema.safeParse(q).success).toBe(false);
  });
  it('keeps approved snapshots separate when current plan tasks change', () => {
    const p = planWorkspace(),
      source = p.sources[2]!,
      saved = structuredClone(source.savedSnapshot);
    source.review!.tasks[0]!.title = 'Current replacement task';
    expect(operationPlanSourceSchema.safeParse(source).success).toBe(true);
    expect(source.savedSnapshot).toEqual(saved);
  });
  it('keeps neighboring readiness and approved history when only one source is reviewed', () => {
    const p = planWorkspace(),
      neighbor = structuredClone(p.sources[2]!);
    p.readiness!.tasks_complete = false;
    p.readiness!.ready = false;
    p.creations[0]!.readiness = structuredClone(p.readiness!);
    p.creations[0]!.target.context = planProject + ':' + 'b'.repeat(32);
    expect(operationPlanIndex(p)).not.toBeNull();
    expect(p.sources[2]).toEqual(neighbor);
  });
  it('retains unfinished raw dates, references, notes and states independently of submit validation', () => {
    const v = planNativeView('plan_create'),
      raw = operationPlanCreateFormSchema.parse(v.values);
    raw.planned_start = '2026-02-';
    raw.manager_id = ' unfinished manager ';
    raw.notes = '  raw\n' + 'x'.repeat(11000);
    expect(
      parseOperationPlanForm(v.operation, v.projectId, v.target, raw),
    ).toEqual(raw);
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        v.managers,
      ),
    ).toBeNull();
    const decoded = decodeOperationPlanView(
      { ...v, values: raw, canSubmit: false },
      planIdentity('plan_create'),
    );
    expect(
      canEditOperationPlan(
        decoded,
        selectOperationPlan(planWorkspace(), 'plan_create', planContract),
      ),
    ).toBe(true);
    const status = planNativeView('plan_status'),
      unfinished = {
        status: ' ready someday ',
        reason: '  unfinished reason  ',
      };
    expect(
      decodeOperationPlanView(
        { ...status, values: unfinished, canSubmit: false },
        planIdentity(),
      ).values,
    ).toEqual(unfinished);
  });
  it('preserves blank optional creation values while validating effective dates and eligible managers', () => {
    const v = planNativeView('plan_create'),
      raw = operationPlanCreateFormSchema.parse(v.values);
    raw.manager_id = '';
    raw.planned_start = '';
    raw.planned_end = '';
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        v.managers,
      )?.values,
    ).toEqual(raw);
    raw.planned_start = '2027-01-31';
    raw.planned_end = '2026-12-23';
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        v.managers,
      ),
    ).toBeNull();
    raw.planned_start = '';
    raw.planned_end = '';
    raw.manager_id = planId(999);
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        v.managers,
      ),
    ).toBeNull();
  });
  it('requires a current eligible status and an explicit reason without converting raw text', () => {
    const v = planNativeView('plan_status'),
      raw = operationPlanStatusFormSchema.parse(v.values);
    raw.reason = '';
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        [],
      ),
    ).toBeNull();
    raw.reason = '  original reason  ';
    raw.status = 'completed';
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        [],
      ),
    ).toBeNull();
    raw.status = 'cancelled';
    raw.reason = '  ok  ';
    expect(
      operationPlanCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        [],
      ),
    ).toBeNull();
  });
  it('keeps optional manager inventories only with creation and compares their complete identities', () => {
    const create = planNativeView('plan_create');
    expect(
      canEditOperationPlan(
        { ...create, currentManagers: [...create.currentManagers].reverse() },
        selectOperationPlan(planWorkspace(), 'plan_create', planContract),
      ),
    ).toBe(true);
    const view = planNativeView();
    expect(() =>
      decodeOperationPlanView(
        { ...view, managers: create.managers },
        planIdentity(),
      ),
    ).toThrow();
    expect(() =>
      decodeOperationPlanView(
        { ...create, currentManagers: [] },
        planIdentity('plan_create'),
      ),
    ).toThrow();
  });
  it('pins original contract, plan and revision identity in every action', () => {
    expect(
      operationPlanTargetBelongs(
        planIdentity('plan_create', planOtherContract),
        planNativeView('plan_create').target,
      ),
    ).toBe(false);
    expect(
      operationPlanTargetBelongs(
        planIdentity('plan_status', planDraftRevision),
        planNativeView('plan_approve').target,
      ),
    ).toBe(false);
    expect(
      operationPlanTargetBelongs(
        planIdentity('plan_refresh', planRecord),
        planNativeView('plan_refresh').target,
      ),
    ).toBe(false);
  });
  it.each(OPERATION_PLAN_ACTIONS)(
    'recovers exact %s receipts after current source removal',
    (operation) => {
      const v = planNativeView(operation),
        receipt = planReceipt(v),
        done = {
          ...v,
          status: 'done',
          submissionId: planSubmission,
          receipt,
          canSave: false,
          canSubmit: false,
          currentSource: null,
          currentTarget: null,
          currentManagers: [],
          currentValues: newOperationPlanForm(operation),
        };
      expect(
        decodeOperationPlanView(done, planIdentity(operation)).receipt,
      ).toEqual(receipt);
      expect(() =>
        decodeOperationPlanView(
          {
            ...done,
            receipt: {
              ...receipt,
              result: {
                ...receipt.result,
                planVersion: receipt.result.planVersion + 1,
              },
            },
          },
          planIdentity(operation),
        ),
      ).toThrow();
      expect(() =>
        decodeOperationPlanView(
          {
            ...done,
            receipt: {
              ...receipt,
              values: { ...receipt.values, invented: true },
            },
          },
          planIdentity(operation),
        ),
      ).toThrow();
    },
  );
  it.each([
    'plan_create',
    'plan_revise',
    'plan_refresh',
    'plan_approve',
  ] as const)(
    'binds the %s receipt to its captured approved estimate and scope',
    (operation) => {
      const v = planNativeView(operation),
        receipt = planReceipt(v);
      expect(operationPlanReceiptSourceMatches(receipt, v.source)).toBe(true);
      expect(
        operationPlanReceiptSourceMatches(
          {
            ...receipt,
            result: { ...receipt.result, estimateRevisionId: planId(777) },
          },
          v.source,
        ),
      ).toBe(false);
      const done = {
        ...v,
        status: 'done',
        submissionId: planSubmission,
        receipt,
        canSave: false,
        canSubmit: false,
      };
      expect(() =>
        decodeOperationPlanView(
          {
            ...done,
            receipt: {
              ...receipt,
              result: { ...receipt.result, scopeFingerprint: 'f'.repeat(32) },
            },
          },
          planIdentity(operation),
        ),
      ).toThrow();
    },
  );
  it('requires approval to supersede exactly the recorded previous approval without rewriting its version', () => {
    const v = planNativeView('plan_approve'),
      receipt = planReceipt(v),
      done = {
        ...v,
        status: 'done',
        submissionId: planSubmission,
        receipt,
        canSave: false,
        canSubmit: false,
      };
    expect(() =>
      decodeOperationPlanView(
        {
          ...done,
          receipt: {
            ...receipt,
            result: { ...receipt.result, supersededRevision: null },
          },
        },
        planIdentity('plan_approve'),
      ),
    ).toThrow();
    expect(() =>
      decodeOperationPlanView(
        {
          ...done,
          receipt: {
            ...receipt,
            result: {
              ...receipt.result,
              supersededRevision: {
                ...receipt.result.supersededRevision!,
                version: 99,
              },
            },
          },
        },
        planIdentity('plan_approve'),
      ),
    ).toThrow();
    expect(() =>
      decodeOperationPlanView(
        {
          ...done,
          receipt: {
            ...receipt,
            result: { ...receipt.result, planStatus: 'handed_over' },
          },
        },
        planIdentity('plan_approve'),
      ),
    ).toThrow();
  });
  it('never restarts a completed contract creation as another logical plan', () => {
    const v = planNativeView('plan_create');
    expect(() =>
      decodeOperationPlanView(
        {
          ...v,
          status: 'done',
          submissionId: planSubmission,
          receipt: planReceipt(v),
          canSave: false,
          canSubmit: false,
          canStartCurrent: true,
        },
        planIdentity('plan_create'),
      ),
    ).toThrow();
  });
  it('holds stale or rewritten complete plan review even when scalar target identity is unchanged', () => {
    const v = planNativeView('plan_approve'),
      changed = structuredClone(v.currentSource!);
    changed.review!.tasks[0]!.notes = 'Unexpected changed source';
    expect(sameOperationPlanSource(v.source, changed)).toBe(false);
    expect(() =>
      decodeOperationPlanView(
        { ...v, currentSource: changed },
        planIdentity('plan_approve'),
      ),
    ).toThrow();
  });
  it('retains exact full source metadata in history and rejects fake completed archives', () => {
    const v = planNativeView('plan_revise'),
      item = {
        id: 'b'.repeat(64),
        status: 'draft',
        target: v.target,
        source: v.source,
        managers: v.managers,
        values: planCompleteValues('plan_revise'),
        submissionId: null,
        receipt: null,
      },
      reply = {
        supported: true,
        ...planIdentity('plan_revise'),
        history: { items: [item], nextCursor: null },
      };
    expect(
      decodeOperationPlanHistory(reply, planIdentity('plan_revise')).items[0]
        ?.source.review?.dependencies,
    ).toHaveLength(1);
    expect(() =>
      decodeOperationPlanHistory(
        {
          ...reply,
          history: { items: [{ ...item, status: 'done' }], nextCursor: null },
        },
        planIdentity('plan_revise'),
      ),
    ).toThrow();
  });
  it.each(OPERATION_PLAN_ACTIONS)(
    'validates exact %s command and appropriate record review routes',
    (operation) => {
      const identity = planIdentity(operation),
        url = operationPlanLink(
          operation,
          identity.projectId,
          identity.recordId,
        );
      expect(
        operationPlanReviewUrl(
          'https://local.test' + url,
          operation,
          identity.projectId,
          identity.recordId,
        ),
      ).toBe(true);
      expect(
        operationPlanReviewUrl(
          'https://local.test' + url + '&project=' + planProject,
          operation,
          identity.projectId,
          identity.recordId,
        ),
      ).toBe(false);
      const entity =
        operation === 'plan_revise' || operation === 'plan_status'
          ? 'execution_plans'
          : 'execution_plan_revisions';
      expect(
        operationPlanReviewUrl(
          'https://local.test/dashboard/operations/' +
            entity +
            '/' +
            identity.recordId,
          operation,
          identity.projectId,
          identity.recordId,
        ),
      ).toBe(operation !== 'plan_create');
    },
  );
  it('reviews one plan source without adopting neighboring grants or routing fields', () => {
    const a = planWorkspace(),
      b = structuredClone(a);
    b.sources.find(
      (item) => item.kind === 'plan' && item.target.planId === planRevisable,
    )!.target.context = planProject + ':' + 'b'.repeat(32);
    const wrap = (p: typeof a) => ({
      props: { ...p, action: 'plan_revise', recordId: planRevisable },
    });
    expect(
      sameOperationPlanAuthority(
        wrap(a),
        wrap(b),
        'plan_revise',
        planRevisable,
      ),
    ).toBe(true);
    b.creations[0]!.actions = [];
    expect(
      sameOperationPlanAuthority(
        wrap(a),
        wrap(b),
        'plan_revise',
        planRevisable,
      ),
    ).toBe(false);
    expect(
      sameOperationPlanAuthority(
        wrap(a),
        { props: { ...a, action: 'plan_create', recordId: 'invalid' } },
        'plan_revise',
        planRevisable,
      ),
    ).toBe(false);
  });
});
