import { describe, expect, it } from 'vitest';
import {
  projectId,
  materialId,
  other,
  submissionId,
  target as baseTarget,
} from './project-material-transition.test-fixtures';
import {
  newProjectMaterialCashForm,
  projectMaterialCashCommandSchema,
  projectMaterialCashExpected,
  projectMaterialCashFormSchema,
  projectMaterialCashReceiptMatches,
  projectMaterialCashReceiptSchema,
  projectMaterialCashSourceSchema,
  validateProjectMaterialCashSubmission,
} from './project-material-cash-schema';
import {
  newProjectMaterialOrderPermissionForm,
  projectMaterialOrderPermissionCommandSchema,
  projectMaterialOrderPermissionFormSchema,
  projectMaterialOrderPermissionReceiptMatches,
  projectMaterialOrderPermissionSourceSchema,
  validateProjectMaterialOrderPermissionSubmission,
} from './project-material-order-permission-schema';
import type {
  ProjectMaterialCashForm,
  ProjectMaterialCashTarget,
} from './project-material-cash-types';
const permissionTarget = { context: baseTarget.context, version: 9 };
const permissionValues = { user_id: other, allowed: 'true' };
const cashTarget: ProjectMaterialCashTarget = {
  ...baseTarget,
  status: 'ordered',
  source: 'outside',
  reference: 'Confirmed supplier order',
  orderAmount: '123.40',
};
const cashValues = (): ProjectMaterialCashForm => ({
  supplier: '\u00a0Supplier 😀\ufeff',
  amount: '\u00a000123.40\u00a0',
  paid_date: '2026-12-23',
  reference: '  Homeowner original voucher  ',
  note: '\tHomeowner paid supplier directly\r\n',
});
const cashCommand = (values = cashValues()) => ({
  operation: 'material_homeowner_cash' as const,
  projectId,
  target: cashTarget,
  values,
});
const cashReceipt = () => ({
  ...cashCommand(),
  ok: true as const,
  materialId,
  submissionId,
  result: projectMaterialCashExpected(cashValues()),
});
describe('raw procurement forms and canonical validation', () => {
  it('stores unfinished strings without replacing them with coerced defaults', () => {
    const unfinishedPermission = {
      user_id: 'unfinished employee',
      allowed: 'maybe',
    };
    const unfinishedCash = {
      ...cashValues(),
      amount: '12.',
      paid_date: '2026-12-',
      note: 'unfinished reason',
    };
    expect(
      projectMaterialOrderPermissionFormSchema.parse(unfinishedPermission),
    ).toEqual(unfinishedPermission);
    expect(projectMaterialCashFormSchema.parse(unfinishedCash)).toEqual(
      unfinishedCash,
    );
    expect(
      projectMaterialOrderPermissionCommandSchema.safeParse({
        operation: 'material_order_permission',
        projectId,
        target: permissionTarget,
        values: unfinishedPermission,
      }).success,
    ).toBe(false);
    expect(
      projectMaterialCashCommandSchema.safeParse(cashCommand(unfinishedCash))
        .success,
    ).toBe(false);
  });
  it('normalizes only the cash result and keeps the full original form spelling', () => {
    const values = cashValues();
    expect(
      projectMaterialCashCommandSchema.parse(cashCommand(values)).values,
    ).toEqual(values);
    expect(projectMaterialCashExpected(values)).toEqual({
      method: 'cash',
      amount: '123.40',
      paidDate: '2026-12-23',
      supplier: 'Supplier 😀',
      reference: 'Homeowner original voucher',
      note: 'Homeowner paid supplier directly',
    });
  });
  it.each([
    '0',
    '-1',
    '1e2',
    '1,000',
    '+1',
    '1.001',
    '100000000.01',
    '',
    'NaN',
    'Infinity',
  ])('holds invalid raw amount %s for review', (amount) => {
    expect(
      projectMaterialCashFormSchema.parse({ ...cashValues(), amount }).amount,
    ).toBe(amount);
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), amount }),
      ).success,
    ).toBe(false);
  });
  it.each([
    '2026-02-30',
    '2026-2-03',
    '0000-01-01',
    ' 2026-12-23 ',
    '2026-12-',
    '',
  ])('holds invalid raw date %s without reformatting it', (paid_date) => {
    expect(
      projectMaterialCashFormSchema.parse({ ...cashValues(), paid_date })
        .paid_date,
    ).toBe(paid_date);
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), paid_date }),
      ).success,
    ).toBe(false);
  });
  it('separates a valid original receipt from a current submit date policy', () => {
    const values = { ...cashValues(), paid_date: '2026-12-24' };
    expect(
      projectMaterialCashCommandSchema.safeParse(cashCommand(values)).success,
    ).toBe(true);
    expect(() =>
      validateProjectMaterialCashSubmission(projectId, cashTarget, values, {
        today: '2026-12-23',
        maxDate: '2026-12-23',
      }),
    ).toThrow();
    expect(() =>
      validateProjectMaterialCashSubmission(projectId, cashTarget, values),
    ).not.toThrow();
  });
  it.each(['\u0000', '\ud800', '\udfff'])(
    'retains a raw text edit but never dispatches invalid Unicode %j',
    (value) => {
      const values = { ...cashValues(), note: 'Original note ' + value };
      expect(projectMaterialCashFormSchema.safeParse(values).success).toBe(
        true,
      );
      expect(
        projectMaterialCashCommandSchema.safeParse(cashCommand(values)).success,
      ).toBe(false);
    },
  );
  it('uses the deeper canonical code-point limits while raw retention stays in UTF-16 units', () => {
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), note: '😀'.repeat(1500) }),
      ).success,
    ).toBe(true);
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), note: '😀'.repeat(1501) }),
      ).success,
    ).toBe(false);
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), supplier: '😀'.repeat(200) }),
      ).success,
    ).toBe(true);
    expect(
      projectMaterialCashCommandSchema.safeParse(
        cashCommand({ ...cashValues(), supplier: '😀'.repeat(201) }),
      ).success,
    ).toBe(false);
  });
  it('checks eligible UUID identity without altering the original user_id spelling', () => {
    const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const values = { user_id: user.toUpperCase(), allowed: 'false' };
    expect(
      validateProjectMaterialOrderPermissionSubmission(
        projectId,
        permissionTarget,
        values,
        [
          {
            userId: user,
            role: 'site_engineer',
            label: 'Engineer',
            canOrder: true,
          },
        ],
      ).values,
    ).toEqual(values);
    expect(() =>
      validateProjectMaterialOrderPermissionSubmission(
        projectId,
        permissionTarget,
        values,
        [],
      ),
    ).toThrow();
  });
});
describe('exact retained sources and receipts', () => {
  it('uses empty raw seeds without inventing cash evidence or selecting an employee', () => {
    expect(
      projectMaterialCashSourceSchema.safeParse({
        ...cashTarget,
        submit: true,
        blockers: [],
        currentValues: newProjectMaterialCashForm(),
      }).success,
    ).toBe(true);
    expect(
      projectMaterialOrderPermissionSourceSchema.safeParse({
        ...permissionTarget,
        submit: true,
        blockers: [],
        currentValues: newProjectMaterialOrderPermissionForm(),
      }).success,
    ).toBe(true);
    expect(
      projectMaterialCashSourceSchema.safeParse({
        ...cashTarget,
        submit: true,
        blockers: [],
        currentValues: cashValues(),
      }).success,
    ).toBe(false);
    expect(
      projectMaterialOrderPermissionSourceSchema.safeParse({
        ...permissionTarget,
        submit: true,
        blockers: [],
        currentValues: permissionValues,
      }).success,
    ).toBe(false);
  });
  it('only accepts confirmed outside or accepted marketplace material sources', () => {
    for (const target of [
      { ...cashTarget, status: 'approved' },
      { ...cashTarget, source: 'undecided' },
      {
        ...cashTarget,
        source: 'marketplace',
        marketplaceOrderId: other,
        marketplaceStatus: 'requested',
      },
      { ...cashTarget, reference: '  ' },
    ])
      expect(
        projectMaterialCashCommandSchema.safeParse({ ...cashCommand(), target })
          .success,
      ).toBe(false);
    expect(
      projectMaterialCashCommandSchema.safeParse({
        ...cashCommand(),
        target: {
          ...cashTarget,
          source: 'marketplace',
          marketplaceOrderId: other,
          marketplaceStatus: 'accepted',
        },
      }).success,
    ).toBe(true);
  });
  it('counts the confirmed supplier order reference by canonical Unicode code points', () => {
    expect(
      projectMaterialCashCommandSchema.safeParse({
        ...cashCommand(),
        target: { ...cashTarget, reference: ' 😀😀 ' },
      }).success,
    ).toBe(false);
    expect(
      projectMaterialCashCommandSchema.safeParse({
        ...cashCommand(),
        target: { ...cashTarget, reference: ' 😀😀😀 ' },
      }).success,
    ).toBe(true);
  });
  it('holds exhausted source versions instead of inventing another revision', () => {
    expect(
      projectMaterialOrderPermissionCommandSchema.safeParse({
        operation: 'material_order_permission',
        projectId,
        target: { ...permissionTarget, version: 2147483647 },
        values: permissionValues,
      }).success,
    ).toBe(false);
    expect(
      projectMaterialCashCommandSchema.safeParse({
        ...cashCommand(),
        target: { ...cashTarget, version: 2147483601 },
      }).success,
    ).toBe(false);
  });
  it('requires the complete original target raw spelling actor-scoped submission and exact result', () => {
    const receipt = cashReceipt();
    expect(
      projectMaterialCashReceiptMatches(receipt, cashCommand(), submissionId),
    ).toBe(true);
    for (const value of [
      { ...receipt, materialId: other },
      { ...receipt, submissionId: other },
      { ...receipt, target: { ...cashTarget, orderAmount: '123.41' } },
      { ...receipt, values: { ...cashValues(), amount: '123.40' } },
      { ...receipt, result: { ...receipt.result, amount: '123.4' } },
    ])
      expect(
        projectMaterialCashReceiptMatches(value, cashCommand(), submissionId),
      ).toBe(false);
    expect(
      projectMaterialCashReceiptSchema.safeParse({
        ...receipt,
        result: { ...receipt.result, note: 'Changed reason' },
      }).success,
    ).toBe(false);
    const permissionCommand = {
      operation: 'material_order_permission' as const,
      projectId,
      target: permissionTarget,
      values: permissionValues,
    };
    const permissionReceipt = {
      ...permissionCommand,
      ok: true,
      submissionId,
      result: { userId: other, allowed: true },
    };
    expect(
      projectMaterialOrderPermissionReceiptMatches(
        permissionReceipt,
        permissionCommand,
        submissionId,
      ),
    ).toBe(true);
    expect(
      projectMaterialOrderPermissionReceiptMatches(
        { ...permissionReceipt, result: { userId: other, allowed: false } },
        permissionCommand,
        submissionId,
      ),
    ).toBe(false);
  });
});
