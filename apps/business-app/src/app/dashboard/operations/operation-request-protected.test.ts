import { describe, expect, it } from 'vitest';
import {
  decodeProtectedOriginalView,
  decodeProtectedOriginalHistory,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
  type ProtectedOriginalRef,
} from '../protected-original-model';
import {
  requestIdentity,
  requestNativeView,
  requestSubmittedView,
  requestExactReceipt,
  requestLegacyProtectedView,
} from './operation-request-ui.test-fixtures';
import { requestProject } from './operation-request.test-fixtures';

function original(submitted = false) {
  const v = submitted
    ? { ...requestSubmittedView(), status: 'review' as const }
    : requestNativeView('request_create', {
        source_location_id: '',
        destination_location_id: '',
        reason: '  Exact unfinished old-menu request  ',
        items: [{ variant_id: 'unfinished', unit: ' sheet ', quantity: '1e' }],
      });
  const ref: ProtectedOriginalRef = {
    family: 'operation_request',
    sourceMenu: 'a'.repeat(64),
    ...requestIdentity(),
  };
  return {
    supported: true as const,
    ref,
    token: 'b'.repeat(64),
    status: v.status,
    target: v.target,
    values: v.values,
    submissionId: v.submissionId,
    receipt: v.receipt,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: submitted,
    hasHistory: true,
    message: 'Original request from a prior workspace',
  };
}
describe('protected old-menu request provenance', () => {
  it('preserves legacy stored evidence without fabricating a typed target, receipt or retry capability', () => {
    const v = requestLegacyProtectedView();
    const decoded = decodeProtectedOriginalView(v, v.ref);
    expect(decoded.legacyInput).toEqual(v.legacyInput);
    expect(decoded.receipt).toBeNull();
    expect(decoded.target).toBeNull();
    expect(decoded.canCheckReceipt).toBe(false);
    expect(decoded.legacyAcknowledgment?.kind).toBe('stored_legacy_evidence');
    expect(() =>
      decodeProtectedOriginalView({ ...v, canCheckReceipt: true }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, canRestore: true }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, canRequeue: true }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, target: requestSubmittedView().target },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, receipt: requestExactReceipt() },
        v.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...v, submissionId: requestProject },
        v.ref,
      ),
    ).toThrow();
    expect(
      sameProtectedOriginal(decoded, {
        ...decoded,
        legacyInput: {
          ...v.legacyInput,
          values: { ...v.legacyInput.values, input: { reason: 'replacement' } },
        },
      }),
    ).toBe(false);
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
  it('reads exact unfinished create values under a local draft identity without current source/write authority', () => {
    const v = original();
    expect(decodeProtectedOriginalView(v, v.ref).values).toEqual(v.values);
    expect(protectedOriginalCurrentLink(v.ref)).toBe(
      '/dashboard/operations/command/request_create?project=' + requestProject,
    );
    expect(() =>
      decodeProtectedOriginalView({ ...v, canSave: true }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, currentSource: {} }, v.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...v, attachments: {} }, v.ref),
    ).toThrow();
  });
  it('pins old-menu identity and exact original receipt independently from current source changes', () => {
    const before = original(true),
      done = {
        ...before,
        status: 'done' as const,
        canCheckReceipt: false,
        receipt: requestExactReceipt(),
      };
    expect(decodeProtectedOriginalView(done, before.ref).receipt).toEqual(
      done.receipt,
    );
    expect(
      sameProtectedOriginal(
        decodeProtectedOriginalView(before, before.ref),
        decodeProtectedOriginalView(done, before.ref),
      ),
    ).toBe(true);
    expect(() =>
      decodeProtectedOriginalView(
        { ...done, ref: { ...done.ref, sourceMenu: 'f'.repeat(64) } },
        before.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...done,
          receipt: {
            ...done.receipt,
            values: { ...done.receipt.values, reason: 'different' },
          },
        },
        before.ref,
      ),
    ).toThrow();
  });
  it('validates history receipt proof and transitions use the canonical request ID route', () => {
    const before = original(),
      archive = {
        id: 'c'.repeat(64),
        status: 'draft',
        target: before.target,
        values: before.values,
        submissionId: null,
        receipt: null,
        attachments: null,
      };
    expect(
      decodeProtectedOriginalHistory(
        {
          supported: true,
          ref: before.ref,
          history: { items: [archive], nextCursor: null },
        },
        before.ref,
      ).items[0]!.values,
    ).toEqual(before.values);
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          supported: true,
          ref: before.ref,
          history: {
            items: [{ ...archive, status: 'done' }],
            nextCursor: null,
          },
        },
        before.ref,
      ),
    ).toThrow();
    const ref: ProtectedOriginalRef = {
      family: 'operation_request',
      sourceMenu: 'a'.repeat(64),
      ...requestIdentity('request_approve'),
    };
    expect(protectedOriginalCurrentLink(ref)).toContain(
      '/command/request_approve?project=' +
        requestProject +
        '&id=' +
        ref.recordId,
    );
  });
});
