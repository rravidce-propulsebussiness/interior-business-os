import { describe, expect, it } from 'vitest';
import {
  operationRequestOriginalSchema,
  operationRequestCommandSchema,
  operationRequestReceiptSchema,
  operationRequestReceiptMatches,
  operationRequestSourceSchema,
  validateOperationRequestSubmission,
  newOperationRequestForm,
} from './operation-request-schema';
import {
  requestCreate,
  requestApproval,
  requestSource,
  requestDatabaseReceipt,
  requestProject,
  requestSubmission,
  requestId,
  requestItem,
  requestVariant,
} from './operation-request.test-fixtures';

describe('retained material request raw forms', () => {
  it('retains unfinished strings and empty lists before semantic validation', () => {
    const original = {
      ...requestCreate(),
      values: {
        source_location_id: 'unfinished',
        destination_location_id: '',
        reason: ' ',
        items: [{ variant_id: '', unit: ' sheet ', quantity: '1e' }],
      },
    };
    expect(operationRequestOriginalSchema.parse(original)).toEqual(original);
    expect(operationRequestCommandSchema.safeParse(original).success).toBe(
      false,
    );
    expect(
      operationRequestOriginalSchema.parse({
        ...original,
        values: { ...original.values, items: [] },
      }).values,
    ).toEqual({ ...original.values, items: [] });
    const raw = {
      ...original,
      values: { ...original.values, reason: '\ud800\u0000' },
    };
    expect(operationRequestOriginalSchema.safeParse(raw).success).toBe(true);
    expect(operationRequestCommandSchema.safeParse(raw).success).toBe(false);
  });
  it('keeps original quantity formatting and reason spaces in the submitted command', () => {
    expect(operationRequestCommandSchema.parse(requestCreate())).toEqual(
      requestCreate(),
    );
    expect(operationRequestCommandSchema.parse(requestApproval())).toEqual(
      requestApproval(),
    );
  });
  it.each([
    '',
    '0',
    '-0',
    '-1',
    '01',
    '.5',
    '1.',
    '1e2',
    ' 1',
    '1 ',
    '1.0000001',
    '1000000000000000000',
  ])(
    'rejects invalid positive creation quantity %s without changing its raw draft',
    (quantity) => {
      const c = requestCreate();
      if (c.operation !== 'request_create') throw Error();
      c.values.items[0]!.quantity = quantity;
      expect(operationRequestOriginalSchema.parse(c)).toEqual(c);
      expect(operationRequestCommandSchema.safeParse(c).success).toBe(false);
    },
  );
  it.each(['0.000001', '1', '999999999999999999.999999'])(
    'accepts canonical decimal quantity %s exactly',
    (quantity) => {
      const c = requestCreate();
      if (c.operation !== 'request_create') throw Error();
      c.values.items[0]!.quantity = quantity;
      expect(operationRequestCommandSchema.parse(c)).toEqual(c);
    },
  );
  it.each([' ', 'ab', '😀😀', 'a'.repeat(3001)])(
    'uses PostgreSQL space trim and code-point creation reason bounds: %s',
    (reason) => {
      const c = requestCreate();
      if (c.operation !== 'request_create') throw Error();
      c.values.reason = reason;
      expect(operationRequestOriginalSchema.safeParse(c).success).toBe(true);
      expect(operationRequestCommandSchema.safeParse(c).success).toBe(false);
    },
  );
  it('preserves three astral reason characters and does not coerce Boolean or numeric raw fields', () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    c.values.reason = ' 😀😀😀 ';
    expect(operationRequestCommandSchema.parse(c)).toEqual(c);
    expect(
      operationRequestOriginalSchema.safeParse({
        ...c,
        values: { ...c.values, reason: true },
      }).success,
    ).toBe(false);
    expect(
      operationRequestOriginalSchema.safeParse({
        ...c,
        values: { ...c.values, items: [{ ...c.values.items[0], quantity: 2 }] },
      }).success,
    ).toBe(false);
  });
  it('rejects duplicate materials and out-of-contract original fields and targets', () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    expect(
      operationRequestCommandSchema.safeParse({
        ...c,
        values: { ...c.values, items: [c.values.items[0], c.values.items[0]] },
      }).success,
    ).toBe(false);
    for (const bad of [
      { ...c, id: requestId },
      { ...c, target: { ...c.target, version: 1 } },
      { ...c, target: { ...c.target, requestId } },
      { ...c, values: { ...c.values, project_id: requestProject } },
      {
        ...c,
        values: {
          ...c.values,
          items: Array.from({ length: 101 }, () => c.values.items[0]),
        },
      },
      { ...c, values: { ...c.values, reason: 'a'.repeat(16001) } },
    ])
      expect(operationRequestOriginalSchema.safeParse(bad).success).toBe(false);
  });
});

describe('current request review', () => {
  it('requires the same current source context version identity and action permission', () => {
    const c = requestApproval(),
      s = requestSource();
    expect(validateOperationRequestSubmission(c, s)).toEqual(c);
    for (const changed of [
      { ...s, actions: [] },
      { ...s, target: { ...s.target, version: 3 } },
      {
        ...s,
        target: { ...s.target, context: s.target.context.replace(/a/g, 'b') },
      },
      { ...s, target: { ...s.target, requestId: requestVariant } },
    ]) {
      expect(() => validateOperationRequestSubmission(c, changed)).toThrow();
    }
  });
  it('requires every exact item and compares decimal totals without floating point rounding', () => {
    const c = requestApproval();
    if (c.operation !== 'request_approve') throw Error();
    const s = requestSource();
    s.items[0]!.quantity = '999999999999999999.999999';
    s.items[0]!.approvedQuantity = '999999999999999999.999998';
    c.values.items[0]!.approved_quantity = '999999999999999999.999999';
    expect(validateOperationRequestSubmission(c, s)).toEqual(c);
    c.values.items[0]!.approved_quantity = '999999999999999999.999997';
    expect(() => validateOperationRequestSubmission(c, s)).toThrow();
    expect(() =>
      validateOperationRequestSubmission(requestApproval(), {
        ...requestSource(),
        items: [{ ...requestSource().items[0]!, id: requestVariant }],
      }),
    ).toThrow();
  });
  it('allows zero for one item, requires a positive total, and cannot revoke earlier approval', () => {
    const c = requestApproval();
    if (c.operation !== 'request_approve') throw Error();
    c.values.items = [{ id: requestItem, approved_quantity: '0' }];
    expect(operationRequestCommandSchema.safeParse(c).success).toBe(false);
    c.values.items.push({ id: requestVariant, approved_quantity: '1' });
    expect(operationRequestCommandSchema.safeParse(c).success).toBe(true);
    expect(() =>
      validateOperationRequestSubmission(requestApproval(), {
        ...requestSource(),
        items: [{ ...requestSource().items[0]!, approvedQuantity: '4' }],
      }),
    ).toThrow();
  });
  it('seeds only raw forms and retains read-only finalized sources without actions', () => {
    expect(newOperationRequestForm('request_create')).toEqual({
      source_location_id: '',
      destination_location_id: '',
      reason: '',
      items: [],
    });
    expect(newOperationRequestForm('request_submit')).toEqual({});
    expect(newOperationRequestForm('request_cancel')).toEqual({ reason: '' });
    expect(newOperationRequestForm('request_approve', requestSource())).toEqual(
      { items: [{ id: requestItem, approved_quantity: '7.000000' }] },
    );
    expect(
      operationRequestSourceSchema.safeParse({
        ...requestSource(),
        status: 'fully_issued',
        actions: [],
      }).success,
    ).toBe(true);
    expect(
      operationRequestSourceSchema.safeParse({
        ...requestSource(),
        status: 'partially_issued',
        actions: ['request_cancel'],
      }).success,
    ).toBe(false);
    expect(
      operationRequestSourceSchema.safeParse({
        ...requestSource(),
        items: [...requestSource().items, ...requestSource().items],
      }).success,
    ).toBe(false);
  });
});

describe('original request receipt proof', () => {
  const receipt = () => {
    const r = requestDatabaseReceipt();
    return {
      ok: true,
      operation: r.operation,
      projectId: r.project_id,
      submissionId: r.submission_id,
      target: r.target,
      values: r.values,
      result: r.result,
    };
  };
  it('accepts only the exact original and ignores object key order while preserving raw text', () => {
    expect(
      operationRequestReceiptMatches(
        receipt(),
        requestCreate(),
        requestSubmission,
      ),
    ).toBe(true);
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    expect(
      operationRequestReceiptMatches(
        {
          ...receipt(),
          values: {
            items: c.values.items,
            reason: c.values.reason,
            destination_location_id: c.values.destination_location_id,
            source_location_id: c.values.source_location_id,
          },
        },
        c,
        requestSubmission,
      ),
    ).toBe(true);
    expect(
      operationRequestReceiptMatches(
        {
          ...receipt(),
          values: { ...c.values, reason: c.values.reason.trim() },
        },
        c,
        requestSubmission,
      ),
    ).toBe(false);
  });
  it.each(['projectId', 'submissionId', 'operation', 'ok'])(
    'rejects substituted acknowledgment %s',
    (key) => {
      expect(
        operationRequestReceiptMatches(
          { ...receipt(), [key]: key === 'ok' ? 'true' : requestVariant },
          requestCreate(),
          requestSubmission,
        ),
      ).toBe(false);
    },
  );
  it('checks stored original identity and result independently of current submission rules', () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    c.values.reason = 'OK';
    expect(operationRequestCommandSchema.safeParse(c).success).toBe(false);
    expect(
      operationRequestReceiptMatches(
        { ...receipt(), values: c.values },
        c,
        requestSubmission,
      ),
    ).toBe(true);
  });
  it('rejects wrong result entity version status and extra fields', () => {
    for (const patch of [
      { entity: 'inventory_transactions' },
      { version: 2 },
      { status: 'approved' },
      { saved: true },
    ])
      expect(
        operationRequestReceiptSchema.safeParse({
          ...receipt(),
          result: { ...receipt().result, ...patch },
        }).success,
      ).toBe(false);
    expect(
      operationRequestReceiptSchema.safeParse({ ...receipt(), extra: true })
        .success,
    ).toBe(false);
  });
});
