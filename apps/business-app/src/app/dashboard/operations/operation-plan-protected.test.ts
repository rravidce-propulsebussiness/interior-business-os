import { describe, expect, it, vi } from 'vitest';
import {
  decodeProtectedOriginalHistory,
  decodeProtectedOriginalPage,
  decodeProtectedOriginalView,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
} from '../protected-original-model';
import { openProtectedOriginalSession } from '../protected-original-session';
import {
  operationPlanCreateFormSchema,
  operationPlanReceiptSchema,
  operationPlanSourceSchema,
} from './operation-plan-schema';
import {
  planContract,
  planId,
  planLargeOriginalSource,
  planLegacyProtectedView,
  planProject,
  planProtectedView,
  planSubmission,
} from './operation-plan-ui.test-fixtures';
import { handoverLegacyProtectedView } from './operation-handover-ui.test-fixtures';

describe('protected execution plan originals and provable legacy evidence', () => {
  it('retains unfinished creation text and the exact captured eligible manager inventory', () => {
    const v = planProtectedView('plan_create'),
      raw = operationPlanCreateFormSchema.parse(v.values);
    raw.planned_start = '2026-02-';
    raw.notes = '  Original unfinished plan\n';
    v.values = raw;
    const decoded = decodeProtectedOriginalView(v, v.ref);
    expect(decoded.values).toEqual(raw);
    expect(decoded.managers).toEqual(v.managers);
    expect(
      operationPlanSourceSchema.parse(decoded.source).datePolicy
        .blankCreateDateBehavior,
    ).toBe('leave_unset');
    expect(() =>
      decodeProtectedOriginalView({ ...v, managers: undefined }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, templates: [] }, v.ref),
    ).toThrow();
    expect(protectedOriginalCurrentLink(v.ref)).toBe(
      '/dashboard/operations/command/plan_create?project=' +
        planProject +
        '&contract=' +
        planContract,
    );
  });
  it('preserves full original plan review and immutable metadata when status advances', () => {
    const review = planProtectedView('plan_approve', 'review'),
      done = planProtectedView('plan_approve', 'done');
    expect(sameProtectedOriginal(review, done)).toBe(true);
    done.source.review!.tasks[0]!.notes = 'Different original task note';
    expect(sameProtectedOriginal(review, done)).toBe(false);
    const creation = planProtectedView('plan_create'),
      changed = structuredClone(creation);
    changed.managers![0]!.label = 'Different original manager';
    expect(sameProtectedOriginal(creation, changed)).toBe(false);
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...review,
          source: {
            ...review.source,
            target: { ...review.source.target, planVersion: 99 },
          },
        },
        review.ref,
      ),
    ).toThrow();
  });
  it('binds approval evidence to original estimate scope and exact prior approved revision', () => {
    const v = planProtectedView('plan_approve', 'done'),
      receipt = operationPlanReceiptSchema.parse(v.receipt);
    expect(decodeProtectedOriginalView(v, v.ref).receipt).toEqual(receipt);
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...v,
          receipt: {
            ...receipt,
            result: { ...receipt.result, estimateRevisionId: planId(777) },
          },
        },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...v,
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
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...v,
          receipt: {
            ...receipt,
            result: { ...receipt.result, planStatus: 'in_progress' },
          },
        },
        v.ref,
      ),
    ).toThrow();
  });
  it('retains source metadata in typed history and never invents a history-only live source', () => {
    const v = planProtectedView('plan_approve', 'done'),
      item = {
        id: 'a'.repeat(64),
        status: 'done',
        target: v.target,
        values: v.values,
        source: v.source,
        managers: v.managers,
        submissionId: v.submissionId,
        receipt: v.receipt,
        attachments: null,
      };
    const reply = {
      supported: true,
      ref: v.ref,
      history: { items: [item], nextCursor: null },
    };
    const decoded = decodeProtectedOriginalHistory(reply, v.ref);
    expect(
      operationPlanSourceSchema.parse(decoded.items[0]!.source).review
        ?.dependencies,
    ).toHaveLength(1);
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          ...reply,
          history: { items: [{ ...item, source: null }], nextCursor: null },
        },
        v.ref,
      ),
    ).toThrow();
    const historyOnly = {
      ...v,
      status: 'history',
      target: null,
      values: null,
      source: null,
      managers: [],
      receipt: null,
      submissionId: null,
      canCheckReceipt: false,
    };
    expect(decodeProtectedOriginalView(historyOnly, v.ref).status).toBe(
      'history',
    );
    expect(() =>
      decodeProtectedOriginalView({ ...historyOnly, source: v.source }, v.ref),
    ).toThrow();
  });
  it('keeps historical snapshot compatibility independently of the current one-MiB context budget', () => {
    const v = planProtectedView();
    v.source = planLargeOriginalSource();
    expect(
      new TextEncoder().encode(JSON.stringify(v.source)).length,
    ).toBeGreaterThan(1048576);
    expect(
      operationPlanSourceSchema.parse(
        decodeProtectedOriginalView(v, v.ref).source,
      ).review?.tasks,
    ).toHaveLength(92);
  });
  it.each(['legacy_plan_creation', 'legacy_plan_record'] as const)(
    'retains exact %s without inventing an absent projectId or typed receipt',
    (family) => {
      for (const status of [
        'draft',
        'pending',
        'sending',
        'review',
        'done',
      ] as const) {
        const v = planLegacyProtectedView(family, status),
          decoded = decodeProtectedOriginalView(v, v.ref);
        expect(decoded.legacyInput).toEqual(v.legacyInput);
        expect(Object.hasOwn(decoded.legacyInput!, 'projectId')).toBe(false);
        expect(decoded.target).toBeNull();
        expect(decoded.receipt).toBeNull();
        expect(decoded.canCheckReceipt).toBe(false);
        expect(
          decodeProtectedOriginalPage({
            supported: true,
            saved: {
              items: [
                {
                  ref: v.ref,
                  title: 'Original plan',
                  status,
                  hasHistory: false,
                },
              ],
              nextCursor: null,
            },
          }).items,
        ).toHaveLength(1);
        expect(protectedOriginalCurrentLink(v.ref)).toBe(
          '/dashboard/operations/command/plan_create?project=' + planProject,
        );
        expect(() =>
          decodeProtectedOriginalView({ ...v, canCheckReceipt: true }, v.ref),
        ).toThrow();
        expect(() =>
          decodeProtectedOriginalView({ ...v, canRestore: true }, v.ref),
        ).toThrow();
        expect(() =>
          decodeProtectedOriginalView(
            { ...v, source: null, managers: [] },
            v.ref,
          ),
        ).toThrow();
        const storedProject = planLegacyProtectedView(family, status, true);
        expect(
          decodeProtectedOriginalView(storedProject, storedProject.ref)
            .legacyInput?.projectId,
        ).toBe(planProject);
        expect(sameProtectedOriginal(v, storedProject)).toBe(false);
      }
    },
  );
  it('rejects foreign project, family-swapped actions, old handover provenance and fabricated history', () => {
    const v = planLegacyProtectedView(),
      input = v.legacyInput!;
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, legacyInput: { ...input, projectId: planId(999) } },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...v,
          legacyInput: {
            ...input,
            values: { ...input.values, action: 'plan_create' },
          },
        },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, legacyInput: handoverLegacyProtectedView().legacyInput },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          supported: true,
          ref: v.ref,
          history: { items: [], nextCursor: 'invented' },
        },
        v.ref,
      ),
    ).toThrow();
  });
  it('retains stored legacy evidence without promoting it to canonical approval', () => {
    const v = planLegacyProtectedView('legacy_plan_record', 'done'),
      changed = structuredClone(v);
    changed.legacyAcknowledgment!.acknowledgedVersion = 99;
    expect(sameProtectedOriginal(v, changed)).toBe(false);
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, receipt: planProtectedView('plan_approve', 'done').receipt },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, submissionId: planContract }, v.ref),
    ).toThrow();
  });
  it('makes one explicit receipt request and reopens after a lost response without resubmitting', async () => {
    let current = planProtectedView('plan_approve', 'review');
    const exchange = vi.fn<
      (request: Record<string, unknown>) => Promise<unknown>
    >(async (request) => {
      if (request.action === 'checkReceipt') {
        expect(request.token).toBe(current.token);
        current = planProtectedView('plan_approve', 'done');
        throw Error('lost response');
      }
      expect(request.action).toBe('read');
      return structuredClone(current);
    });
    const session = await openProtectedOriginalSession(current.ref, {
      exchange,
    });
    expect(exchange).toHaveBeenCalledTimes(1);
    await expect(session.checkReceipt()).rejects.toThrow('not confirmed');
    await expect(session.checkReceipt()).rejects.toThrow();
    const reopened = await openProtectedOriginalSession(current.ref, {
      exchange,
    });
    expect(reopened.view.status).toBe('done');
    expect(reopened.view.submissionId).toBe(planSubmission);
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
});
