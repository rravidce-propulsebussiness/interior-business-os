import { describe, expect, it } from 'vitest';
import { OPERATION_WORK_ORDER_ACTIONS } from './operation-work-order-types';
import {
  operationWorkOrderCanonicalInput,
  operationWorkOrderOriginalSchema,
  operationWorkOrderReceiptMatches,
  operationWorkOrderSourceSchema,
  parseOperationWorkOrderRaw,
} from './operation-work-order-schema';
import {
  operationWorkOrderCommand,
  operationWorkOrderIndex,
  selectOperationWorkOrder,
} from './operation-work-order-model';
import { decodeOperationWorkOrderView } from './operation-work-order-native';
import {
  woActor,
  woChoices,
  woCommand,
  woId,
  woOrg,
  woProject,
  woReceipt,
  woSource,
  woSubmission,
  woValues,
  woView,
} from './operation-work-order.test-fixtures';
describe('retained work orders and measurements', () => {
  it.each(OPERATION_WORK_ORDER_ACTIONS)(
    'validates exact source and receipt for %s',
    (operation) => {
      const c = woCommand(operation),
        s = woSource(operation);
      expect(operationWorkOrderSourceSchema.safeParse(s).success).toBe(true);
      expect(
        operationWorkOrderCommand(
          operation,
          c.projectId,
          c.target,
          c.values,
          s,
          woChoices(),
        ),
      ).toEqual(c);
      expect(
        operationWorkOrderReceiptMatches(woReceipt(c, s), c, woSubmission, s),
      ).toBe(true);
    },
  );
  it.each(['', '1.', '-', '1e3', 'NaN', '1.0000001'])(
    'retains unfinished quantities %j and holds submission',
    (quantity) => {
      const c = woCommand();
      c.values.quantity = quantity;
      expect(operationWorkOrderOriginalSchema.parse(c)).toEqual(c);
      expect(
        operationWorkOrderCommand(c.operation, c.projectId, c.target, c.values),
      ).toBeNull();
    },
  );
  it.each(['\u0000', '\ud800', '\udfff', 'half\ud83d'])(
    'retains unfinished UTF16 %j without canonical submission',
    (raw) => {
      const c = woCommand();
      c.values.scope = raw;
      expect(parseOperationWorkOrderRaw(c.operation, c.values)).toEqual(
        c.values,
      );
      expect(() => operationWorkOrderCanonicalInput(c)).toThrow();
    },
  );
  it('uses raw UTF16 limits and canonical codepoint limits without normalizing originals', () => {
    const c = woCommand('work_order_cancel');
    c.values.reason = '𐐀'.repeat(5001);
    expect(
      operationWorkOrderCommand(c.operation, c.projectId, c.target, c.values),
    ).toEqual(c);
    c.values.reason = 'x'.repeat(32768);
    expect(parseOperationWorkOrderRaw(c.operation, c.values)).toEqual(c.values);
    expect(
      operationWorkOrderCommand(c.operation, c.projectId, c.target, c.values),
    ).toBeNull();
    c.values.reason += 'x';
    expect(parseOperationWorkOrderRaw(c.operation, c.values)).toBeNull();
  });
  it.each(['2026-02-29', '2026-13-01', '0000-01-01'])(
    'retains but rejects invalid date %s',
    (date) => {
      const c = woCommand('work_order_measure');
      c.values.measurement_date = date;
      expect(operationWorkOrderOriginalSchema.safeParse(c).success).toBe(true);
      expect(() => operationWorkOrderCanonicalInput(c)).toThrow();
    },
  );
  it('holds missing choices, incorrect precision and stale physical sources', () => {
    const c = woCommand();
    expect(
      operationWorkOrderCommand(
        c.operation,
        c.projectId,
        c.target,
        c.values,
        woSource(c.operation),
        { plans: [], vendors: [], areas: [] },
      ),
    ).toBeNull();
    c.values.agreed_amount = '0.001';
    expect(
      operationWorkOrderCommand(
        c.operation,
        c.projectId,
        c.target,
        c.values,
        woSource(c.operation),
        woChoices(),
      ),
    ).toBeNull();
    const d = woCommand('work_order_issue'),
      s = woSource(d.operation);
    s.target.context = woId(99) + ':' + 'b'.repeat(32);
    expect(
      operationWorkOrderCommand(
        d.operation,
        d.projectId,
        d.target,
        d.values,
        s,
        woChoices(),
      ),
    ).toBeNull();
  });
  it.each(OPERATION_WORK_ORDER_ACTIONS)(
    'rejects unrelated or fractional receipts for %s',
    (operation) => {
      const c = woCommand(operation),
        s = woSource(operation);
      for (const mutate of [
        (r: ReturnType<typeof woReceipt>) => {
          r.submissionId = woId(33);
        },
        (r: ReturnType<typeof woReceipt>) => {
          r.result.version += 0.5;
        },
        (r: ReturnType<typeof woReceipt>) => {
          r.result.record.project_id = woId(33);
        },
        (r: ReturnType<typeof woReceipt>) => {
          r.values = { ...r.values, extra: 'replaced' };
        },
        (r: ReturnType<typeof woReceipt>) => {
          r.result.workOrder.title += ' forged';
        },
      ]) {
        const r = woReceipt(c, s);
        mutate(r);
        expect(operationWorkOrderReceiptMatches(r, c, woSubmission, s)).toBe(
          false,
        );
      }
    },
  );
  it('requires immutable parent state for decisions and exact increment for a new measurement', () => {
    for (const op of [
      'work_order_measure',
      'measurement_verify',
      'measurement_reject',
      'measurement_certify',
    ] as const) {
      const c = woCommand(op),
        s = woSource(op),
        r = woReceipt(c, s);
      r.result.workOrder.version++;
      expect(operationWorkOrderReceiptMatches(r, c, woSubmission, s)).toBe(
        false,
      );
    }
  });
  it('rejects an issue acknowledgment without its canonical frozen document', () => {
    const c = woCommand('work_order_issue'),
      r = woReceipt(c);
    r.result.workOrder.document_snapshot = null;
    expect(
      operationWorkOrderReceiptMatches(
        r,
        c,
        woSubmission,
        woSource(c.operation),
      ),
    ).toBe(false);
  });
  it('does not turn incomplete inventories or another actor into current write authority', () => {
    const base = {
      organizationId: woOrg,
      projectId: woProject,
      actorId: woActor,
      access: { schemaVersion: 1, view: true, complete: true, submit: true },
      creation: woSource('work_order_create'),
      sources: [woSource('work_order_issue')],
      choices: woChoices(),
      reason: null,
    };
    expect(
      selectOperationWorkOrder(
        operationWorkOrderIndex(base),
        'work_order_issue',
        woId(6),
      )?.submit,
    ).toBe(true);
    expect(
      operationWorkOrderIndex({
        ...base,
        access: { ...base.access, complete: false },
      }),
    ).toBeNull();
    expect(
      operationWorkOrderIndex({
        ...base,
        sources: [...base.sources, ...base.sources],
      }),
    ).toBeNull();
    expect(operationWorkOrderIndex({ ...base, actorId: 'unknown' })).toBeNull();
  });
  it('opens an original with read access when its current source disappears while denying mutation', () => {
    const v = woView();
    v.values = woValues(v.operation);
    v.currentSource = null;
    v.currentTarget = null;
    v.currentChoices = { plans: [], vendors: [], areas: [] };
    v.canSave = false;
    v.conflict = true;
    expect(
      decodeOperationWorkOrderView(v, {
        operation: v.operation,
        projectId: v.projectId,
        recordId: v.recordId,
      }).values,
    ).toEqual(v.values);
    v.canSave = true;
    expect(() =>
      decodeOperationWorkOrderView(v, {
        operation: v.operation,
        projectId: v.projectId,
        recordId: v.recordId,
      }),
    ).toThrow();
  });
});
