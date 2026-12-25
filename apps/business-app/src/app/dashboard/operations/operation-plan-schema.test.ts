import { describe, expect, it } from 'vitest';
import {
  operationPlanOriginalSchema,
  operationPlanCommandSchema,
  operationPlanSourceSchema,
  operationPlanSnapshotSchema,
  operationPlanDatabaseReceiptSchema,
  operationPlanReceiptSchema,
  operationPlanReceiptMatches,
  operationPlanDateValid,
  operationPlanCanonicalBytes,
  newOperationPlanForm,
  validateOperationPlanSubmission,
} from './operation-plan-schema';
import {
  OPERATION_PLAN_ACTIONS,
  OPERATION_PLAN_MAX_BYTES,
} from './operation-plan-types';
import {
  planCommand,
  planCreationSource,
  planSource,
  planRevisionSource,
  planReview,
  planDatabaseReceipt,
  planSubmission,
  planOrg,
  planId,
  planRevision,
  planNewId,
  planEstimate,
  planTask,
} from './operation-plan.test-fixtures';
describe('retained execution plan schema', () => {
  it.each(OPERATION_PLAN_ACTIONS)(
    'preserves the exact %s original and action-specific identity',
    (operation) => {
      const command = planCommand(operation);
      expect(operationPlanOriginalSchema.parse(command)).toEqual(command);
      expect(operationPlanCommandSchema.parse(command)).toEqual(command);
      expect(
        operationPlanOriginalSchema.safeParse({
          ...command,
          values: { ...command.values, id: planNewId },
        }).success,
      ).toBe(false);
    },
  );
  it('keeps unfinished create notes references and dates representable without admitting submission', () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    c.values = {
      contract_id: 'unfinished',
      manager_id: 'not yet selected',
      planned_start: '2026-',
      planned_end: '?',
      notes: '\u0000\ud800',
    };
    expect(operationPlanOriginalSchema.parse(c).values).toEqual(c.values);
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    c.values.notes = 'x'.repeat(16000);
    expect(operationPlanOriginalSchema.safeParse(c).success).toBe(true);
    c.values.notes += 'x';
    expect(operationPlanOriginalSchema.safeParse(c).success).toBe(false);
  });
  it.each(['', ' ', '\t\n', '\u00a0\u2007\ufeff'])(
    'requires hosted status reason even for a non-hold transition: %j',
    (reason) => {
      const c = planCommand('plan_status');
      if (c.operation !== 'plan_status') throw Error();
      c.values = { status: 'punch_list', reason };
      expect(operationPlanOriginalSchema.safeParse(c).success).toBe(true);
      expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    },
  );
  it('uses SQL space-trim and code points for hold/cancel minimum while retaining raw text', () => {
    const c = planCommand('plan_status');
    if (c.operation !== 'plan_status') throw Error();
    c.values.reason = '  😀😀  ';
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    c.values.reason = '  😀😀😀  ';
    expect(operationPlanCommandSchema.parse(c).values).toEqual(c.values);
  });
  it.each(['0001-01-01', '2000-02-29', '9999-12-31'])(
    'accepts exact Gregorian plan date %s',
    (date) => expect(operationPlanDateValid(date)).toBe(true),
  );
  it.each([
    '0000-01-01',
    '1900-02-29',
    '2026-02-30',
    '2026-1-01',
    '2026-01-01Z',
  ])('rejects incomplete or invalid Gregorian plan date %s', (date) =>
    expect(operationPlanDateValid(date)).toBe(false),
  );
  it('keeps blank optional manager/dates but validates their canonical conversion and ordering', () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(true);
    c.values.manager_id = planOrg.toUpperCase();
    c.values.planned_start = '2026-12-25';
    c.values.planned_end = '2026-12-24';
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    c.values.planned_end = '';
    expect(operationPlanCommandSchema.parse(c).values).toEqual(c.values);
  });
  it('counts PostgreSQL canonical JSONB bytes and code-point note limits separately from raw retention', () => {
    const c = planCommand('plan_revise');
    if (c.operation !== 'plan_revise') throw Error();
    c.values.notes = '界'.repeat(7000);
    expect(operationPlanOriginalSchema.safeParse(c).success).toBe(true);
    expect(operationPlanCanonicalBytes(c)).toBeGreaterThan(
      OPERATION_PLAN_MAX_BYTES,
    );
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    c.values.notes = 'x'.repeat(10000);
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(true);
    c.values.notes += 'x';
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
  });
  it('rejects mixed plan/revision identities and integer overflow without rewriting originals', () => {
    for (const operation of OPERATION_PLAN_ACTIONS) {
      const c = planCommand(operation);
      expect(
        operationPlanOriginalSchema.safeParse({
          ...c,
          target: { ...c.target, revisionVersion: 2147483648 },
        }).success,
      ).toBe(false);
    }
    const c = planCommand('plan_status');
    expect(
      operationPlanOriginalSchema.safeParse({
        ...c,
        target: { ...c.target, revisionId: planRevision, revisionVersion: 1 },
      }).success,
    ).toBe(false);
    expect(
      operationPlanCommandSchema.safeParse({
        ...c,
        target: { ...c.target, planVersion: 2147483647 },
      }).success,
    ).toBe(false);
    expect(
      operationPlanOriginalSchema.safeParse({
        ...c,
        target: { ...c.target, planVersion: 2147483647 },
      }).success,
    ).toBe(true);
  });
  it('strictly admits complete current review and separately frozen approved snapshots', () => {
    for (const source of [
      planCreationSource(),
      planSource(),
      planRevisionSource(),
      planRevisionSource(true),
    ])
      expect(operationPlanSourceSchema.parse(source)).toEqual(source);
    const s = planRevisionSource(true);
    expect(s.savedSnapshot!.plan.version).not.toBe(s.plan!.version);
    s.savedSnapshot = null;
    expect(operationPlanSourceSchema.safeParse(s).success).toBe(false);
  });
  it('rejects cross-plan omissions duplicate dependencies and financial projection fields', () => {
    const s = planReview();
    s.tasks[0]!.work_package_id = planNewId;
    expect(operationPlanSnapshotSchema.safeParse(s).success).toBe(false);
    s.tasks[0]!.work_package_id = null;
    s.tasks[0]!.plan_id = planNewId;
    expect(operationPlanSnapshotSchema.safeParse(s).success).toBe(false);
    expect(
      operationPlanSnapshotSchema.safeParse({
        ...planReview(),
        estimated_cost: '1',
      }).success,
    ).toBe(false);
    const full = planReview();
    full.tasks.push({ ...full.tasks[0]!, id: planNewId });
    const d = {
      id: planRevision,
      organization_id: planOrg,
      project_id: full.plan.project_id,
      version: 1,
      created_by: null,
      created_at: full.plan.created_at,
      updated_at: full.plan.updated_at,
      task_id: planTask,
      predecessor_id: planNewId,
    };
    full.dependencies = [d];
    expect(operationPlanSnapshotSchema.safeParse(full).success).toBe(true);
    full.dependencies.push({ ...d, id: planEstimate });
    expect(operationPlanSnapshotSchema.safeParse(full).success).toBe(false);
  });
  it('bounds each snapshot and rejects incomplete source basis or borrowed action authority', () => {
    const s = planSource();
    s.actions = ['plan_revise'];
    s.allowedStatuses = [];
    expect(operationPlanSourceSchema.safeParse(s).success).toBe(false);
    s.draftRevision = null;
    expect(operationPlanSourceSchema.safeParse(s).success).toBe(true);
    s.estimate!.matchesCurrentScope = false;
    s.estimate!.currentScopeFingerprint = 'c'.repeat(32);
    expect(operationPlanSourceSchema.safeParse(s).success).toBe(false);
    const r = planReview();
    r.tasks = Array.from({ length: 501 }, () => ({ ...r.tasks[0]! }));
    expect(operationPlanSnapshotSchema.safeParse(r).success).toBe(false);
  });
  it('seeds all action raw fields without adding editable identities to approval and refresh', () => {
    expect(newOperationPlanForm('plan_create', planCreationSource())).toEqual({
      contract_id: planCreationSource().target.contractId,
      manager_id: '',
      planned_start: '',
      planned_end: '',
      notes: '',
    });
    expect(newOperationPlanForm('plan_revise', planSource())).toEqual({
      notes: '',
    });
    expect(newOperationPlanForm('plan_status', planSource())).toEqual({
      status: '',
      reason: '',
    });
    expect(newOperationPlanForm('plan_approve', planRevisionSource())).toEqual(
      {},
    );
    expect(newOperationPlanForm('plan_refresh', planRevisionSource())).toEqual(
      {},
    );
  });
  it('requires the exact current source action and manager inventory for new submissions', () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    c.values.manager_id = planOrg;
    expect(
      validateOperationPlanSubmission(c, planCreationSource(), [
        { id: planOrg, label: 'Manager' },
      ]),
    ).toEqual(c);
    expect(() =>
      validateOperationPlanSubmission(c, planCreationSource(), []),
    ).toThrow();
    expect(() =>
      validateOperationPlanSubmission(
        c,
        { ...planCreationSource(), actions: [] },
        [{ id: planOrg, label: 'Manager' }],
      ),
    ).toThrow();
  });
  it.each(OPERATION_PLAN_ACTIONS)(
    'validates %s exact primary and side-effect versions independently',
    (operation) => {
      const c = planCommand(operation),
        db = planDatabaseReceipt(c);
      expect(operationPlanDatabaseReceiptSchema.safeParse(db).success).toBe(
        true,
      );
      const receipt = {
        ok: true,
        ...c,
        submissionId: planSubmission,
        result: db.result,
      };
      expect(operationPlanReceiptSchema.safeParse(receipt).success).toBe(true);
      expect(operationPlanReceiptMatches(receipt, c, planSubmission)).toBe(
        true,
      );
      expect(
        operationPlanReceiptSchema.safeParse({
          ...receipt,
          result: { ...db.result, planVersion: db.result.planVersion + 1 },
        }).success,
      ).toBe(false);
      expect(
        operationPlanReceiptMatches(
          {
            ...receipt,
            target: { ...c.target, context: planOrg + ':' + 'd'.repeat(32) },
          },
          c,
          planSubmission,
        ),
      ).toBe(false);
    },
  );
  it('preserves historical raw originals separately from current semantic validity in receipts', () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    c.values.planned_start = 'old unfinished value';
    expect(operationPlanCommandSchema.safeParse(c).success).toBe(false);
    expect(
      operationPlanDatabaseReceiptSchema.safeParse(planDatabaseReceipt(c))
        .success,
    ).toBe(true);
    const r = planDatabaseReceipt(planCommand('plan_approve'));
    r.result.supersededRevision = {
      id: planRevision,
      version: 1,
      status: 'superseded',
    };
    expect(
      operationPlanReceiptSchema.safeParse({
        ok: true,
        ...planCommand('plan_approve'),
        submissionId: planSubmission,
        result: r.result,
      }).success,
    ).toBe(false);
    expect(
      operationPlanReceiptSchema.safeParse({
        ok: true,
        ...planCommand(),
        submissionId: planSubmission,
        result: { ...planDatabaseReceipt().result, planId },
      }).success,
    ).toBe(false);
  });
});
