import { describe, expect, it } from 'vitest';
import {
  operationHandoverCommand,
  operationHandoverIndex,
  parseOperationHandoverForm,
  selectOperationHandover,
  sameOperationHandoverTarget,
} from './operation-handover-model';
import {
  operationHandoverFormSchema,
  newOperationHandoverForm,
} from './operation-handover-schema';
import {
  canEditOperationHandover,
  decodeOperationHandoverHistory,
  decodeOperationHandoverView,
  operationHandoverTargetBelongs,
} from './operation-handover-native';
import {
  operationHandoverLink,
  operationHandoverReviewUrl,
  sameOperationHandoverAuthority,
} from './operation-handover-review';
import {
  handoverCompleteValues,
  handoverId,
  handoverIdentity,
  handoverNativeView,
  handoverOtherPlan,
  handoverPlan,
  handoverProject,
  handoverReceipt,
  handoverSubmission,
  handoverWorkspace,
} from './operation-handover-ui.test-fixtures';

describe('retained handover source and original command boundaries', () => {
  it('keeps independent complete plan sources and full read-only frozen handovers', () => {
    const p = handoverWorkspace();
    expect(operationHandoverIndex(p)?.creations).toHaveLength(2);
    p.access.submit = false;
    [...p.creations, ...p.sources].forEach((s) => (s.actions = []));
    expect(operationHandoverIndex(p)?.sources[0]?.checklist[0]?.label).toBe(
      'Original keys delivered',
    );
    expect(
      selectOperationHandover(p, 'handover_save', handoverId)?.submit,
    ).toBe(false);
  });
  it('requires empty inventories when the current grant is incomplete', () => {
    const p = handoverWorkspace();
    p.access.complete = false;
    p.access.submit = false;
    p.reason = 'Current source incomplete';
    expect(operationHandoverIndex(p)).toBeNull();
    p.creations = [];
    p.sources = [];
    p.templates = [];
    p.readiness = null;
    expect(operationHandoverIndex(p)).not.toBeNull();
  });
  it('rejects duplicate plan occupancy, missing readiness and invented blank-date behavior', () => {
    const p = handoverWorkspace();
    p.creations.push(structuredClone(p.creations[0]!));
    expect(operationHandoverIndex(p)).toBeNull();
    const q = handoverWorkspace();
    q.readiness = null;
    expect(operationHandoverIndex(q)).toBeNull();
    const r = handoverWorkspace();
    expect(
      operationHandoverIndex({
        ...r,
        sources: [
          {
            ...r.sources[0],
            datePolicy: { blankDateBehavior: 'clear', canClearDates: true },
          },
        ],
      }),
    ).toBeNull();
  });
  it('does not replace an existing frozen checklist when a template changes', () => {
    const p = handoverWorkspace(),
      before = selectOperationHandover(p, 'handover_save', handoverId)!;
    p.templates[0]!.checklist[0]!.label = 'Changed again';
    p.templates[0]!.checklist[0]!.required = false;
    p.templates[0]!.version++;
    const after = selectOperationHandover(p, 'handover_save', handoverId)!;
    expect(after.scope).toBe(before.scope);
    expect(after.templates).toEqual([]);
    expect(after.source.checklist[0]).toMatchObject({
      label: 'Original keys delivered',
      required: true,
    });
    expect(
      selectOperationHandover(
        handoverWorkspace(),
        'handover_create',
        handoverPlan,
      )!.scope,
    ).not.toBe(
      selectOperationHandover(p, 'handover_create', handoverPlan)!.scope,
    );
  });
  it('retains neighboring source readiness after only one source is explicitly reviewed', () => {
    const p = handoverWorkspace();
    const before = structuredClone(p.creations[1]!);
    p.readiness!.tasks_complete = false;
    p.readiness!.ready = false;
    p.creations[0]!.readiness = structuredClone(p.readiness!);
    p.creations[0]!.target.context = handoverProject + ':' + 'b'.repeat(32);
    const reviewed = operationHandoverIndex(p);
    expect(reviewed).not.toBeNull();
    expect(reviewed!.creations[0]!.readiness.ready).toBe(false);
    expect(reviewed!.creations[1]).toEqual(before);
    expect(reviewed!.sources[0]!.readiness.ready).toBe(true);
    expect(
      selectOperationHandover(p, 'handover_create', handoverOtherPlan)!.source,
    ).toEqual(before);
  });
  it('pins the creation to its own plan and prevents selection of an occupied plan', () => {
    const view = handoverNativeView('handover_create');
    expect(
      operationHandoverTargetBelongs(
        handoverIdentity('handover_create', handoverOtherPlan),
        view.target,
      ),
    ).toBe(false);
    expect(() =>
      decodeOperationHandoverView(
        { ...view, recordId: handoverOtherPlan },
        handoverIdentity('handover_create', handoverOtherPlan),
      ),
    ).toThrow();
    expect(
      selectOperationHandover(
        handoverWorkspace(),
        'handover_create',
        handoverId,
      ),
    ).toBeNull();
  });
  it('retains unfinished dates, whitespace, oversized submit notes and arbitrary unfinished checklist results', () => {
    const view = handoverNativeView();
    const raw = operationHandoverFormSchema.parse(view.values);
    raw.handover_date = '2026-02-';
    raw.customer_notes = '  raw\n' + 'x'.repeat(11000);
    raw.results[0]!.result = 'unfinished';
    raw.results[0]!.note = ' n '.repeat(1500);
    expect(
      parseOperationHandoverForm(
        view.operation,
        view.projectId,
        view.target,
        raw,
      ),
    ).toEqual(raw);
    expect(
      operationHandoverCommand(
        view.operation,
        view.projectId,
        view.target,
        raw,
        view.source,
        [],
      ),
    ).toBeNull();
    const decoded = decodeOperationHandoverView(
      { ...view, values: raw, canSubmit: false },
      handoverIdentity(),
    );
    expect(decoded.values).toEqual(raw);
    expect(
      canEditOperationHandover(
        decoded,
        selectOperationHandover(
          handoverWorkspace(),
          'handover_save',
          handoverId,
        ),
      ),
    ).toBe(true);
  });
  it('checks effective saved warranty bounds when a raw date is blank without rewriting it', () => {
    const view = handoverNativeView(),
      raw = operationHandoverFormSchema.parse(view.values);
    raw.warranty_start = '';
    raw.warranty_end = '2026-01-01';
    expect(
      operationHandoverCommand(
        view.operation,
        view.projectId,
        view.target,
        raw,
        view.source,
        [],
      ),
    ).toBeNull();
    raw.warranty_end = '';
    const valid = operationHandoverCommand(
      view.operation,
      view.projectId,
      view.target,
      raw,
      view.source,
      [],
    );
    expect(valid?.values).toEqual(raw);
    expect(raw.warranty_start).toBe('');
    expect(view.source.values.warranty_start).toBe('2026-12-23');
  });
  it('requires every original required checklist answer for approval regardless of new template requirements', () => {
    const view = handoverNativeView('handover_approve'),
      raw = operationHandoverFormSchema.parse(view.values);
    expect(
      operationHandoverCommand(
        view.operation,
        view.projectId,
        view.target,
        raw,
        view.source,
        [],
      ),
    ).not.toBeNull();
    raw.results[0]!.result = 'na';
    expect(
      operationHandoverCommand(
        view.operation,
        view.projectId,
        view.target,
        raw,
        view.source,
        [],
      ),
    ).toBeNull();
    raw.results[0]!.result = 'pass';
    raw.results.pop();
    expect(
      operationHandoverCommand(
        view.operation,
        view.projectId,
        view.target,
        raw,
        view.source,
        [],
      ),
    ).toBeNull();
  });
  it('rejects invented raw seeds and changed frozen labels in a writable native reply', () => {
    const view = handoverNativeView();
    expect(() =>
      decodeOperationHandoverView(
        {
          ...view,
          currentValues: { ...view.currentValues, handover_date: '' },
        },
        handoverIdentity(),
      ),
    ).toThrow();
    const source = structuredClone(view.currentSource!);
    source.checklist[0]!.label = 'Replaced source label';
    expect(() =>
      decodeOperationHandoverView(
        { ...view, currentSource: source },
        handoverIdentity(),
      ),
    ).toThrow();
    expect(() =>
      decodeOperationHandoverView(
        { ...view, currentTemplates: handoverWorkspace().templates },
        handoverIdentity(),
      ),
    ).toThrow();
  });
  it.each(['handover_create', 'handover_save', 'handover_approve'] as const)(
    'recovers exact %s receipts after the current source disappears',
    (operation) => {
      const view = handoverNativeView(operation),
        receipt = handoverReceipt(view);
      const done = {
        ...view,
        status: 'done',
        submissionId: handoverSubmission,
        receipt,
        canSave: false,
        canSubmit: false,
        currentTarget: null,
        currentSource: null,
        currentTemplates: [],
        currentValues: newOperationHandoverForm(operation),
      };
      expect(
        decodeOperationHandoverView(done, handoverIdentity(operation)).receipt,
      ).toEqual(receipt);
      expect(() =>
        decodeOperationHandoverView(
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
          handoverIdentity(operation),
        ),
      ).toThrow();
      expect(() =>
        decodeOperationHandoverView(
          {
            ...done,
            receipt: {
              ...receipt,
              values: { ...receipt.values, extra: 'invented' },
            },
          },
          handoverIdentity(operation),
        ),
      ).toThrow();
    },
  );
  it('requires approval to advance the exact plan once and marks only its canonical handed-over status', () => {
    const view = handoverNativeView('handover_approve'),
      receipt = handoverReceipt(view);
    const done = {
      ...view,
      status: 'done',
      submissionId: handoverSubmission,
      receipt,
      canSave: false,
      canSubmit: false,
    };
    expect(() =>
      decodeOperationHandoverView(
        {
          ...done,
          receipt: {
            ...receipt,
            result: { ...receipt.result, planStatus: 'completed' },
          },
        },
        handoverIdentity('handover_approve'),
      ),
    ).toThrow();
    expect(() =>
      decodeOperationHandoverView(
        {
          ...done,
          receipt: {
            ...receipt,
            result: { ...receipt.result, planId: handoverPlan },
          },
        },
        handoverIdentity('handover_approve'),
      ),
    ).toThrow();
  });
  it('never recycles a terminal creation identity into another handover', () => {
    const view = handoverNativeView('handover_create'),
      receipt = handoverReceipt(view);
    expect(() =>
      decodeOperationHandoverView(
        {
          ...view,
          status: 'done',
          submissionId: handoverSubmission,
          receipt,
          canSave: false,
          canSubmit: false,
          canStartCurrent: true,
        },
        handoverIdentity('handover_create'),
      ),
    ).toThrow();
  });
  it('validates exact current navigation for selected plan, command and detail routes', () => {
    const url = operationHandoverLink(
      'handover_create',
      handoverProject,
      handoverPlan,
    );
    expect(
      operationHandoverReviewUrl(
        'https://app.example' + url,
        'handover_create',
        handoverProject,
        handoverPlan,
      ),
    ).toBe(true);
    expect(
      operationHandoverReviewUrl(
        'https://app.example' + url + '&plan=' + handoverPlan,
        'handover_create',
        handoverProject,
        handoverPlan,
      ),
    ).toBe(false);
    expect(
      operationHandoverReviewUrl(
        'https://app.example/dashboard/operations/handover_records/' +
          handoverId,
        'handover_save',
        handoverProject,
        handoverId,
      ),
    ).toBe(true);
    expect(
      operationHandoverReviewUrl(
        'https://app.example/dashboard/operations/handover_records/' +
          handoverId +
          '?project=' +
          handoverProject,
        'handover_save',
        handoverProject,
        handoverId,
      ),
    ).toBe(false);
    expect(() =>
      operationHandoverLink(
        'handover_create',
        handoverProject,
        'https://elsewhere.example',
      ),
    ).toThrow();
  });
  it('reviews one plan without silently adopting a neighboring source grant', () => {
    const a = handoverWorkspace(),
      b = structuredClone(a);
    b.creations[0]!.target.planVersion++;
    const wrap = (p: typeof a) => ({
      props: { ...p, action: 'handover_create', recordId: handoverPlan },
    });
    expect(
      sameOperationHandoverAuthority(
        wrap(a),
        wrap(b),
        'handover_create',
        handoverPlan,
      ),
    ).toBe(true);
    b.creations[1]!.actions = [];
    expect(
      sameOperationHandoverAuthority(
        wrap(a),
        wrap(b),
        'handover_create',
        handoverPlan,
      ),
    ).toBe(false);
    expect(
      sameOperationHandoverAuthority(
        { props: { handoverWorkspace: a } },
        { props: { handoverWorkspace: a } },
        'handover_save',
        handoverId,
      ),
    ).toBe(true);
    expect(
      sameOperationHandoverAuthority(
        wrap(a),
        { props: { ...a, action: 'handover_create', recordId: 'invalid' } },
        'handover_create',
        handoverPlan,
      ),
    ).toBe(false);
  });
  it('rejects fake completed history and plan-swapped immutable archives', () => {
    const view = handoverNativeView('handover_create'),
      item = {
        id: 'b'.repeat(64),
        status: 'draft',
        target: view.target,
        source: view.source,
        templates: view.templates,
        values: handoverCompleteValues('handover_create'),
        submissionId: null,
        receipt: null,
      };
    const page = {
      supported: true,
      ...handoverIdentity('handover_create'),
      history: { items: [item], nextCursor: null },
    };
    expect(
      decodeOperationHandoverHistory(page, handoverIdentity('handover_create'))
        .items,
    ).toHaveLength(1);
    expect(() =>
      decodeOperationHandoverHistory(
        {
          ...page,
          history: { items: [{ ...item, status: 'done' }], nextCursor: null },
        },
        handoverIdentity('handover_create'),
      ),
    ).toThrow();
    expect(
      sameOperationHandoverTarget(view.target, {
        ...view.target,
        planVersion: view.target.planVersion + 1,
      }),
    ).toBe(false);
  });
});
