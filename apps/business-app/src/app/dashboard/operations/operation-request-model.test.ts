import { describe, expect, it } from 'vitest';
import {
  operationRequestIndex,
  selectOperationRequest,
  sameOperationRequestChoices,
  sameOperationRequestSource,
  operationRequestCommand,
  parseOperationRequestForm,
} from './operation-request-model';
import {
  canEditOperationRequest,
  canSubmitOperationRequest,
  decodeOperationRequestHistory,
  decodeOperationRequestView,
} from './operation-request-native';
import {
  operationRequestReviewUrl,
  sameOperationRequestAuthority,
} from './operation-request-review';
import {
  requestWorkspace,
  requestIdentity,
  requestNativeView,
  requestSubmittedView,
  requestExactReceipt,
  requestCompleteValues,
} from './operation-request-ui.test-fixtures';
import {
  requestId,
  requestItem,
  requestProject,
} from './operation-request.test-fixtures';

describe('complete request source review', () => {
  it('retains complete read-only inventories and distinguishes an incomplete read grant', () => {
    const p = requestWorkspace();
    p.access.submit = false;
    p.creation!.actions = [];
    p.sources.forEach((s) => {
      s.actions = [];
    });
    expect(operationRequestIndex(p)?.sources).toHaveLength(1);
    expect(
      selectOperationRequest(
        operationRequestIndex(p),
        'request_approve',
        requestId,
      )?.submit,
    ).toBe(false);
    p.access.complete = false;
    p.reason = 'Inventory unavailable';
    expect(operationRequestIndex(p)).toBeNull();
    p.creation = null;
    p.sources = [];
    p.choices = { stores: [], sites: [], materials: [] };
    expect(operationRequestIndex(p)?.access.view).toBe(true);
  });
  it.each([
    'source',
    'store',
    'material',
    'conversion',
    'foreign-site',
  ] as const)(
    'rejects incomplete or duplicated %s inventory identities',
    (kind) => {
      const p = requestWorkspace();
      if (kind === 'source') p.sources.push(structuredClone(p.sources[0]!));
      if (kind === 'store')
        p.choices.stores.push(structuredClone(p.choices.stores[0]!));
      if (kind === 'material')
        p.choices.materials.push({
          ...p.choices.materials[0]!,
          conversionId: requestItem,
        });
      if (kind === 'conversion')
        p.choices.materials.push({
          ...p.choices.materials[0]!,
          id: requestItem,
        });
      if (kind === 'foreign-site') p.choices.sites[0]!.projectId = requestId;
      expect(operationRequestIndex(p)).toBeNull();
    },
  );
  it('permits inventory order changes without rewriting raw item order', () => {
    const p = requestWorkspace();
    p.sources[0]!.items.push({
      ...p.sources[0]!.items[0]!,
      id: requestProject,
      variantId: requestProject,
    });
    p.choices.materials.push({
      ...p.choices.materials[0]!,
      id: requestProject,
      conversionId: requestId,
    });
    const reversed = structuredClone(p);
    reversed.sources[0]!.items.reverse();
    reversed.choices.materials.reverse();
    expect(
      sameOperationRequestSource(p.sources[0]!, reversed.sources[0]!),
    ).toBe(true);
    expect(sameOperationRequestChoices(p.choices, reversed.choices)).toBe(true);
  });
  it('saves unfinished raw quantities, IDs and reasons independently from canonical validation', () => {
    const v = requestNativeView();
    const raw = {
      source_location_id: ' unfinished ',
      destination_location_id: '',
      reason: '  \n',
      items: [{ variant_id: '', unit: '  sh', quantity: '1e' }],
    };
    expect(
      parseOperationRequestForm(v.operation, v.projectId, v.target, raw),
    ).toEqual(raw);
    expect(
      operationRequestCommand(
        v.operation,
        v.projectId,
        v.target,
        raw,
        v.source,
        v.choices,
      ),
    ).toBeNull();
    expect(
      decodeOperationRequestView({ ...v, values: raw }, requestIdentity())
        .values,
    ).toEqual(raw);
  });
  it('requires every current item and nondecreasing total approvals', () => {
    const v = requestNativeView(
      'request_approve',
      requestCompleteValues('request_approve'),
    );
    v.source.items[0]!.approvedQuantity = '2.000000';
    v.source.items.push({
      ...v.source.items[0]!,
      id: requestProject,
      variantId: requestProject,
      quantity: '5',
      approvedQuantity: '0',
    });
    const values = {
      items: [
        { id: requestItem, approved_quantity: '1.999999' },
        { id: requestProject, approved_quantity: '1' },
      ],
    };
    expect(
      operationRequestCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.choices,
      ),
    ).toBeNull();
    values.items[0]!.approved_quantity = '2.000000';
    expect(
      operationRequestCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.choices,
      )?.values,
    ).toEqual(values);
    expect(
      operationRequestCommand(
        v.operation,
        v.projectId,
        v.target,
        { items: values.items.slice(1) },
        v.source,
        v.choices,
      ),
    ).toBeNull();
    values.items[0]!.approved_quantity = '7.000001';
    expect(
      operationRequestCommand(
        v.operation,
        v.projectId,
        v.target,
        values,
        v.source,
        v.choices,
      ),
    ).toBeNull();
  });
  it('binds queueability to native and rendered complete source snapshots', () => {
    const p = requestWorkspace(),
      v = requestNativeView(
        'request_approve',
        requestCompleteValues('request_approve'),
      );
    const selected = selectOperationRequest(p, 'request_approve', requestId)!;
    expect(canSubmitOperationRequest(v, selected, v.values!)).toBe(true);
    selected.source.items[0]!.quantity = '9';
    expect(canEditOperationRequest(v, selected)).toBe(false);
    expect(
      canSubmitOperationRequest(
        v,
        selectOperationRequest(p, 'request_approve', requestId),
        { items: [{ id: requestItem, approved_quantity: '3.0' }] },
      ),
    ).toBe(false);
  });
  it('compares routing selections separately and preserves neighboring action grants', () => {
    const p = requestWorkspace(),
      a = { props: { ...p, action: 'request_create', requestId: null } },
      b = structuredClone(a);
    b.props.creation!.target.context = requestProject + ':' + 'b'.repeat(32);
    expect(sameOperationRequestAuthority(a, b, 'request_create', null)).toBe(
      true,
    );
    b.props.sources[0]!.actions = ['request_reject'];
    expect(sameOperationRequestAuthority(a, b, 'request_create', null)).toBe(
      false,
    );
    expect(
      sameOperationRequestAuthority(
        a,
        { props: { ...p, action: 'request_create', requestId } },
        'request_create',
        null,
      ),
    ).toBe(false);
    expect(
      operationRequestReviewUrl(
        'https://business.test/dashboard/operations/command/request_approve?id=' +
          requestId +
          '&project=' +
          requestProject,
        'request_approve',
        requestProject,
        requestId,
      ),
    ).toBe(true);
    expect(
      operationRequestReviewUrl(
        'https://business.test/dashboard/operations/command/request_approve?id=' +
          requestId +
          '&project=' +
          requestProject +
          '&id=' +
          requestId,
        'request_approve',
        requestProject,
        requestId,
      ),
    ).toBe(false);
  });
});

describe('exact retained request decoding', () => {
  it.each([
    'request_create',
    'request_submit',
    'request_approve',
    'request_reject',
    'request_cancel',
  ] as const)(
    'verifies %s original receipt after current source disappears',
    (operation) => {
      const v = requestSubmittedView(operation);
      v.status = 'done';
      v.receipt = requestExactReceipt(v);
      v.currentSource = null;
      v.currentTarget = null;
      v.currentChoices = { stores: [], sites: [], materials: [] };
      v.currentValues =
        operation === 'request_create'
          ? {
              source_location_id: '',
              destination_location_id: '',
              reason: '',
              items: [],
            }
          : operation === 'request_approve'
            ? { items: [] }
            : operation === 'request_submit'
              ? {}
              : { reason: '' };
      expect(
        decodeOperationRequestView(v, requestIdentity(operation)).receipt,
      ).toEqual(v.receipt);
      v.receipt.submissionId = requestProject;
      expect(() =>
        decodeOperationRequestView(v, requestIdentity(operation)),
      ).toThrow();
    },
  );
  it.each([
    'project',
    'record',
    'source',
    'choices',
    'seed',
    'raw',
    'receipt',
    'restart',
  ] as const)('rejects forged %s provenance or capability', (kind) => {
    const v = requestSubmittedView('request_approve');
    if (kind === 'project') v.projectId = requestId;
    if (kind === 'record') v.recordId = requestProject;
    if (kind === 'source') v.source.target = { ...v.target, version: 5 };
    if (kind === 'choices') v.choices.sites[0]!.projectId = requestId;
    if (kind === 'seed') v.currentValues = { items: [] };
    if (kind === 'raw') v.values = { items: [] };
    if (kind === 'receipt') v.receipt = requestExactReceipt(v);
    if (kind === 'restart') v.canStartCurrent = true;
    expect(() =>
      decodeOperationRequestView(v, requestIdentity('request_approve')),
    ).toThrow();
  });
  it('does not recycle acknowledged independent creation IDs or invent done history', () => {
    const v = requestSubmittedView();
    v.status = 'done';
    v.receipt = requestExactReceipt(v);
    v.canStartCurrent = true;
    expect(() => decodeOperationRequestView(v, requestIdentity())).toThrow();
    const history = {
      supported: true,
      ...requestIdentity(),
      history: {
        items: [
          {
            id: 'f'.repeat(64),
            status: 'done',
            target: v.target,
            values: v.values,
            submissionId: v.submissionId,
            receipt: null,
          },
        ],
        nextCursor: null,
      },
    };
    expect(() =>
      decodeOperationRequestHistory(history, requestIdentity()),
    ).toThrow();
    history.history.items[0]!.receipt = v.receipt as never;
    expect(
      decodeOperationRequestHistory(history, requestIdentity()).items[0]!
        .values,
    ).toEqual(v.values);
  });
});
