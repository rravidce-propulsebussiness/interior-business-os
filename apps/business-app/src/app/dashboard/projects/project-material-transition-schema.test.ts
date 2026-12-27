import { describe, it, expect } from 'vitest';
import {
  projectMaterialTransitionCommandSchema,
  projectMaterialTransitionReceiptSchema,
  validateProjectMaterialTransitionSubmission,
  projectMaterialTransitionFormSchema,
  projectMaterialTransitionExpectedState,
  newProjectMaterialTransitionForm,
  projectMaterialTransitionPolicySchema,
} from './project-material-transition-schema';
import {
  target,
  form,
  policy,
  projectId,
  receipt,
  other,
} from './project-material-transition.test-fixtures';
describe('material transition raw forms and exact accepted state', () => {
  it('preserves every raw spelling and trims only the canonical selected payload', () => {
    const raw = form();
    expect(
      validateProjectMaterialTransitionSubmission(
        projectId,
        target,
        raw,
        policy,
      ).values,
    ).toEqual(raw);
    expect(projectMaterialTransitionExpectedState(target, raw)).toMatchObject({
      status: 'ordered',
      reference: 'Supplier quote / PO 01',
      orderAmount: '123.40',
    });
  });
  it.each(['1e2', '1.001', '-1', '+1', '.5', 'Infinity', '100000000.01'])(
    'rejects invalid selected amount %s without rounding',
    (amount) =>
      expect(() =>
        validateProjectMaterialTransitionSubmission(
          projectId,
          target,
          { ...form(), order_amount: amount },
          policy,
        ),
      ).toThrow(),
  );
  it.each(['0.00', '000.00', '100000000.00', ' 001.23 '])(
    'keeps valid decimal spelling %s',
    (amount) =>
      expect(
        validateProjectMaterialTransitionSubmission(
          projectId,
          target,
          { ...form(), order_amount: amount },
          policy,
        ).values.order_amount,
      ).toBe(amount),
  );
  it('keeps irrelevant invalid raw fields while validating only selected action', () => {
    const values = {
      ...form(),
      action: 'approve' as const,
      decision_note: '  Accepted demand  ',
      delivery_date: 'invalid',
      order_amount: '1e+',
    };
    const original = { ...target, status: 'requested' as const };
    expect(
      projectMaterialTransitionCommandSchema.parse({
        operation: 'material_transition',
        projectId,
        target: original,
        values,
      }).values,
    ).toEqual(values);
    expect(
      projectMaterialTransitionExpectedState(original, values),
    ).toMatchObject({
      status: 'approved',
      decisionNote: 'Accepted demand',
      orderAmount: null,
    });
  });
  it('does not invent amount or full receipt quantity for blank entries', () => {
    expect(
      projectMaterialTransitionExpectedState(target, {
        ...form(),
        order_amount: '  ',
      }),
    ).toMatchObject({ orderAmount: null });
    expect(
      projectMaterialTransitionExpectedState(
        { ...target, status: 'ordered' },
        { ...newProjectMaterialTransitionForm(), action: 'confirm_received' },
      ),
    ).toMatchObject({ status: 'received', receivedQuantity: null });
  });
  it.each(['0', '1.0001', '1e3', '-1', '100000000.001'])(
    'rejects invalid physical received quantity %s',
    (received) =>
      expect(() =>
        validateProjectMaterialTransitionSubmission(
          projectId,
          { ...target, status: 'ordered' },
          {
            ...newProjectMaterialTransitionForm(),
            action: 'confirm_received',
            received_quantity: received,
          },
          policy,
        ),
      ).toThrow(),
  );
  it('accepts timeless original receipt but rejects a newly queued past delivery', () => {
    const values = { ...form(), delivery_date: '2000-02-29' };
    expect(
      projectMaterialTransitionReceiptSchema.parse(receipt(values)).values,
    ).toEqual(values);
    expect(() =>
      validateProjectMaterialTransitionSubmission(
        projectId,
        target,
        values,
        policy,
      ),
    ).toThrow();
  });
  it.each(['2026-02-30', '0000-01-01', '2026-1-01'])(
    'rejects invalid date %s even on original commands',
    (day) =>
      expect(() =>
        validateProjectMaterialTransitionSubmission(projectId, target, {
          ...form(),
          delivery_date: day,
        }),
      ).toThrow(),
  );
  it('raw invalid drafts remain storable but NUL cannot be queued', () => {
    const raw = {
      ...form(),
      reference: '\u0000unfinished',
      delivery_date: '2026-',
    };
    expect(projectMaterialTransitionFormSchema.parse(raw)).toEqual(raw);
    expect(() =>
      validateProjectMaterialTransitionSubmission(
        projectId,
        target,
        raw,
        policy,
      ),
    ).toThrow();
  });
  it('cannot rewrite live supplier acceptance into an original material receipt', () => {
    const accepted = receipt();
    expect(
      projectMaterialTransitionReceiptSchema.safeParse({
        ...accepted,
        result: {
          ...accepted.result,
          marketplaceOrderId: other,
          marketplaceStatus: 'accepted',
        },
      }).success,
    ).toBe(false);
  });
  it('outside order cannot bypass an active supplier request', () => {
    expect(() =>
      validateProjectMaterialTransitionSubmission(
        projectId,
        {
          ...target,
          source: 'marketplace',
          marketplaceOrderId: other,
          marketplaceStatus: 'requested',
        },
        form(),
        policy,
      ),
    ).toThrow();
  });
  it('seeds current facts explicitly but leaves action and received quantity blank', () => {
    expect(
      newProjectMaterialTransitionForm({
        ...target,
        orderAmount: '123.40',
        receivedQuantity: '2.000',
      }),
    ).toMatchObject({
      action: '',
      received_quantity: '',
      order_amount: '123.40',
      delivery_window: 'evening',
    });
    expect(newProjectMaterialTransitionForm()).toEqual({
      action: '',
      decision_note: '',
      reference: '',
      delivery_date: '',
      delivery_window: '',
      order_amount: '',
      received_quantity: '',
    });
  });
  it('requires the exact current India date window', () =>
    expect(
      projectMaterialTransitionPolicySchema.safeParse({
        ...policy,
        minDate: '2026-12-22',
      }).success,
    ).toBe(false));
});
