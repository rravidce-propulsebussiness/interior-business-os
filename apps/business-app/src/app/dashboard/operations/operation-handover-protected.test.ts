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
  operationHandoverFormSchema,
  operationHandoverReceiptSchema,
  operationHandoverSourceSchema,
} from './operation-handover-schema';
import {
  handoverLegacyProtectedView,
  handoverPlan,
  handoverProject,
  handoverProtectedView,
  handoverSubmission,
} from './operation-handover-ui.test-fixtures';
import { requestLegacyProtectedView } from './operation-request-ui.test-fixtures';

describe('protected handover originals and legacy evidence', () => {
  it('keeps invalid raw dates with the exact original frozen checklist and source metadata', () => {
    const view = handoverProtectedView(),
      raw = operationHandoverFormSchema.parse(view.values);
    raw.handover_date = '2026-02-';
    raw.customer_notes = '  Retained raw customer note  ';
    view.values = raw;
    const decoded = decodeProtectedOriginalView(view, view.ref);
    expect(decoded.values).toEqual(raw);
    expect(
      operationHandoverSourceSchema.parse(decoded.source).checklist[0],
    ).toMatchObject({
      label: 'Original keys delivered',
      required: true,
    });
    expect(
      operationHandoverSourceSchema.parse(decoded.source).datePolicy,
    ).toEqual({
      blankDateBehavior: 'keep_existing',
      canClearDates: false,
    });
    expect(() =>
      decodeProtectedOriginalView({ ...view, source: undefined }, view.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...view,
          source: {
            ...view.source,
            target: { ...view.source!.target, planVersion: 99 },
          },
        },
        view.ref,
      ),
    ).toThrow();
  });
  it('requires immutable original metadata when receipt status advances', () => {
    const review = handoverProtectedView('handover_approve', 'review'),
      done = handoverProtectedView('handover_approve', 'done');
    expect(sameProtectedOriginal(review, done)).toBe(true);
    done.source!.checklist[0]!.label = 'Different frozen label';
    expect(sameProtectedOriginal(review, done)).toBe(false);
    const created = handoverProtectedView('handover_create', 'draft'),
      changed = structuredClone(created);
    changed.templates![0]!.checklist[0]!.required =
      !changed.templates![0]!.checklist[0]!.required;
    expect(sameProtectedOriginal(created, changed)).toBe(false);
  });
  it('validates exact two-record receipt effects against the retained handover source', () => {
    const done = handoverProtectedView('handover_approve', 'done');
    expect(decodeProtectedOriginalView(done, done.ref).receipt).toEqual(
      done.receipt,
    );
    const receipt = operationHandoverReceiptSchema.parse(done.receipt);
    expect(() =>
      decodeProtectedOriginalView(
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
        done.ref,
      ),
    ).toThrow();
    const saved = handoverProtectedView('handover_save', 'done'),
      savedReceipt = operationHandoverReceiptSchema.parse(saved.receipt);
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...saved,
          receipt: {
            ...savedReceipt,
            result: { ...savedReceipt.result, planStatus: 'handed_over' },
          },
        },
        saved.ref,
      ),
    ).toThrow();
  });
  it('retains frozen metadata in earlier archives and requires an empty history-only live slot', () => {
    const view = handoverProtectedView('handover_approve', 'done');
    const item = {
      id: 'a'.repeat(64),
      status: 'done',
      target: view.target,
      values: view.values,
      source: view.source,
      templates: view.templates,
      submissionId: view.submissionId,
      receipt: view.receipt,
      attachments: null,
    };
    const page = {
      supported: true,
      ref: view.ref,
      history: { items: [item], nextCursor: null },
    };
    expect(
      operationHandoverSourceSchema.parse(
        decodeProtectedOriginalHistory(page, view.ref).items[0]?.source,
      ).checklist[0]?.label,
    ).toBe('Original keys delivered');
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          ...page,
          history: { items: [{ ...item, source: null }], nextCursor: null },
        },
        view.ref,
      ),
    ).toThrow();
    const historyOnly = {
      ...view,
      status: 'history',
      target: null,
      values: null,
      source: null,
      templates: [],
      receipt: null,
      submissionId: null,
      canCheckReceipt: false,
    };
    expect(decodeProtectedOriginalView(historyOnly, view.ref).status).toBe(
      'history',
    );
    expect(() =>
      decodeProtectedOriginalView(
        { ...historyOnly, source: view.source },
        view.ref,
      ),
    ).toThrow();
  });
  it.each(['legacy_handover_creation', 'legacy_handover_record'] as const)(
    'exposes %s drafts and stored acknowledgments as read-only evidence without typed proof',
    (family) => {
      for (const status of [
        'draft',
        'pending',
        'sending',
        'review',
        'done',
      ] as const) {
        const view = handoverLegacyProtectedView(family, status),
          decoded = decodeProtectedOriginalView(view, view.ref);
        expect(decoded.legacyInput).toEqual(view.legacyInput);
        expect(decoded.target).toBeNull();
        expect(decoded.receipt).toBeNull();
        expect(decoded.canCheckReceipt).toBe(false);
        expect(
          decodeProtectedOriginalPage({
            supported: true,
            saved: {
              items: [
                {
                  ref: view.ref,
                  title: 'Original handover',
                  status,
                  hasHistory: false,
                },
              ],
              nextCursor: null,
            },
          }).items,
        ).toHaveLength(1);
        expect(protectedOriginalCurrentLink(view.ref)).toBe(
          '/dashboard/operations/command/handover_create?project=' +
            handoverProject,
        );
        expect(() =>
          decodeProtectedOriginalView(
            { ...view, canCheckReceipt: true },
            view.ref,
          ),
        ).toThrow();
        expect(() =>
          decodeProtectedOriginalView(
            { ...view, source: null, templates: [] },
            view.ref,
          ),
        ).toThrow();
        expect(() =>
          decodeProtectedOriginalView({ ...view, canRestore: true }, view.ref),
        ).toThrow();
      }
    },
  );
  it('rejects family-swapped actions, unknown provenance and fabricated legacy history', () => {
    const view = handoverLegacyProtectedView(),
      input = view.legacyInput!;
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...view,
          legacyInput: {
            ...input,
            values: { ...input.values, action: 'unknown' },
          },
        },
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...view, legacyInput: { ...input, projectId: handoverPlan } },
        view.ref,
      ),
    ).toThrow();
    const wrongRef = {
      family: 'legacy_handover_creation' as const,
      sourceMenu: view.ref.sourceMenu,
      projectId: handoverProject,
      key: handoverSubmission,
    };
    expect(() =>
      decodeProtectedOriginalView({ ...view, ref: wrongRef }, wrongRef),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          supported: true,
          ref: view.ref,
          history: { items: [], nextCursor: 'next' },
        },
        view.ref,
      ),
    ).toThrow();
    const request = requestLegacyProtectedView();
    expect(() =>
      decodeProtectedOriginalView({ ...request, status: 'draft' }, request.ref),
    ).toThrow();
  });
  it('preserves established legacy evidence exactly instead of treating it as a canonical receipt', () => {
    const view = handoverLegacyProtectedView('legacy_handover_record', 'done'),
      changed = structuredClone(view);
    changed.legacyAcknowledgment!.acknowledgedVersion = 99;
    expect(sameProtectedOriginal(view, changed)).toBe(false);
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...view,
          receipt: handoverProtectedView('handover_save', 'done').receipt,
        },
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...view, submissionId: handoverPlan },
        view.ref,
      ),
    ).toThrow();
  });
  it('uses an explicit receipt-only request and recovers a lost response by reopening without resubmission', async () => {
    let current = handoverProtectedView('handover_approve', 'review');
    const exchange = vi.fn<
      (request: Record<string, unknown>) => Promise<unknown>
    >(async (request) => {
      if (request.action === 'checkReceipt') {
        expect(request.token).toBe(current.token);
        current = handoverProtectedView('handover_approve', 'done');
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
    expect(reopened.view.submissionId).toBe(handoverSubmission);
    expect(reopened.view.status).toBe('done');
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
});
