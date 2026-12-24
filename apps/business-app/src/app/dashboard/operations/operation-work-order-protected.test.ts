import { describe, expect, it } from 'vitest';
import {
  decodeProtectedOriginalView,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
  type ProtectedOriginalRef,
} from '../protected-original-model';
import {
  woChoices,
  woCommand,
  woLocal,
  woProject,
  woReceipt,
  woSource,
  woSubmission,
  woValues,
} from './operation-work-order.test-fixtures';
const ref: ProtectedOriginalRef = {
  family: 'operation_work_order',
  sourceMenu: 'a'.repeat(64),
  operation: 'work_order_create',
  projectId: woProject,
  recordId: woLocal,
};
const original = () => ({
  supported: true,
  ref,
  token: 'b'.repeat(64),
  status: 'draft',
  target: woSource('work_order_create').target,
  values: woValues('work_order_create'),
  source: woSource('work_order_create'),
  choices: woChoices(),
  submissionId: null,
  receipt: null,
  attachments: null,
  readOnly: true,
  canSave: false,
  canSubmit: false,
  canCancel: false,
  canCheckReceipt: false,
  hasHistory: true,
  message: 'Prior work order original',
});
describe('work order protected originals', () => {
  it('keeps raw source and complete choices immutable across earlier workspace reads', () => {
    const v = original();
    v.values.scope = 'unfinished\ud800\u0000';
    const decoded = decodeProtectedOriginalView(v, ref);
    expect(decoded.values).toEqual(v.values);
    expect(decoded.source).toEqual(v.source);
    expect(protectedOriginalCurrentLink(ref)).toContain(
      'work_order_create?project=' + woProject,
    );
    const next = structuredClone(decoded);
    next.choices!.vendors[0]!.label = 'replacement';
    expect(sameProtectedOriginal(decoded, next)).toBe(false);
  });
  it('accepts only the original exact receipt and preserves read-only authority', () => {
    const v = {
      ...original(),
      status: 'done',
      submissionId: woSubmission,
      receipt: woReceipt(woCommand()),
    };
    expect(decodeProtectedOriginalView(v, ref).receipt).toEqual(v.receipt);
    expect(() =>
      decodeProtectedOriginalView({ ...v, canSave: true }, ref),
    ).toThrow();
    const broken = structuredClone(v);
    broken.receipt.result.workOrder.quantity = '44';
    expect(() => decodeProtectedOriginalView(broken, ref)).toThrow();
  });
  it('rejects missing choices or changed source for a submitted original', () => {
    const v = {
      ...original(),
      status: 'review',
      submissionId: woSubmission,
      canCheckReceipt: true,
    };
    expect(decodeProtectedOriginalView(v, ref).submissionId).toBe(woSubmission);
    expect(() =>
      decodeProtectedOriginalView({ ...v, choices: undefined }, ref),
    ).toThrow();
    const broken = structuredClone(v);
    broken.source.target.context = broken.source.target.context.replace(
      /a/g,
      'b',
    );
    expect(() => decodeProtectedOriginalView(broken, ref)).toThrow();
  });
  it('retains earlier generic records as evidence without manufacturing typed receipts', () => {
    const legacyRef: ProtectedOriginalRef = {
      family: 'legacy_work_order_record',
      sourceMenu: 'a'.repeat(64),
      projectId: woProject,
      key: woSubmission,
    };
    const v = {
      supported: true,
      ref: legacyRef,
      token: 'b'.repeat(64),
      status: 'review',
      target: null,
      values: null,
      receipt: null,
      submissionId: woSubmission,
      attachments: null,
      readOnly: true,
      canSave: false,
      canSubmit: false,
      canCancel: false,
      canCheckReceipt: false,
      canRestore: false,
      canRequeue: false,
      hasHistory: false,
      message: 'Stored evidence',
      legacyInput: {
        section: 'operations',
        projectId: woProject,
        values: {
          action: 'work_order_create',
          input: { scope: 'Unfinished original' },
        },
      },
      legacyAcknowledgment: null,
    };
    expect(decodeProtectedOriginalView(v, legacyRef).legacyInput).toEqual(
      v.legacyInput,
    );
    expect(() =>
      decodeProtectedOriginalView({ ...v, canCheckReceipt: true }, legacyRef),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, receipt: woReceipt() }, legacyRef),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, legacyInput: { ...v.legacyInput, projectId: woLocal } },
        legacyRef,
      ),
    ).toThrow();
  });
});
