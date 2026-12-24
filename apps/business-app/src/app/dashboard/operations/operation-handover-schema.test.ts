import { describe, expect, it } from 'vitest';
import {
  newOperationHandoverForm,
  operationHandoverCommandSchema,
  operationHandoverDateValid,
  operationHandoverOriginalSchema,
  operationHandoverReceiptMatches,
  operationHandoverReceiptSchema,
  operationHandoverSourceSchema,
  validateOperationHandoverSubmission,
} from './operation-handover-schema';
import {
  handoverApproval,
  handoverCreate,
  handoverCreationSource,
  handoverDatabaseReceipt,
  handoverId,
  handoverPayload,
  handoverSave,
  handoverSource,
  handoverSubmission,
} from './operation-handover.test-fixtures';
import type { OperationHandoverCommand } from './operation-handover-types';

function receipt(c: OperationHandoverCommand = handoverCreate()) {
  const d = handoverDatabaseReceipt(c);
  return {
    ok: true,
    operation: d.operation,
    projectId: d.project_id,
    target: d.target,
    values: d.values,
    submissionId: d.submission_id,
    result: d.result,
  };
}
describe('retained handover originals and current submission review', () => {
  it('retains unfinished raw strings independently from semantic submission', () => {
    const c = handoverSave();
    c.values.results = [];
    c.values.handover_date = '2026-1';
    c.values.internal_notes = String.fromCharCode(0, 0xd800) + ' exact draft ';
    expect(operationHandoverOriginalSchema.parse(c)).toEqual(c);
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    const creation = handoverCreate();
    creation.values = { plan_id: '', template_id: 'unfinished' };
    expect(operationHandoverOriginalSchema.parse(creation)).toEqual(creation);
    expect(operationHandoverCommandSchema.safeParse(creation).success).toBe(
      false,
    );
  });
  it('preserves raw order whitespace and UUID spelling at submission', () => {
    const c = handoverSave();
    c.values.results.reverse();
    c.values.customer_notes = '  Exact raw line\nSecond line\t';
    expect(validateOperationHandoverSubmission(c, handoverSource())).toEqual(c);
    const creation = handoverCreate();
    creation.values.template_id = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
    const templates = handoverPayload().templates.map((template) => ({
      ...template,
      id: creation.values.template_id.toLowerCase(),
    }));
    expect(
      validateOperationHandoverSubmission(
        creation,
        handoverCreationSource(),
        templates,
      ),
    ).toEqual(creation);
  });
  it.each(['operation', 'projectId', 'target', 'values'])(
    'strictly rejects missing %s and surplus identity fields',
    (field) => {
      const c: Record<string, unknown> = { ...handoverCreate() };
      delete c[field];
      expect(operationHandoverOriginalSchema.safeParse(c).success).toBe(false);
      expect(
        operationHandoverOriginalSchema.safeParse({
          ...handoverCreate(),
          extra: true,
        }).success,
      ).toBe(false);
    },
  );
  it('binds create identity to its plan and an unoccupied target', () => {
    const c = handoverCreate();
    expect(
      operationHandoverCommandSchema.safeParse({
        ...c,
        values: { ...c.values, plan_id: handoverId },
      }).success,
    ).toBe(false);
    expect(
      operationHandoverOriginalSchema.safeParse({
        ...c,
        target: { ...c.target, handoverId, version: 1 },
      }).success,
    ).toBe(false);
    expect(() =>
      validateOperationHandoverSubmission(c, handoverCreationSource(), []),
    ).toThrow();
  });
  it.each([
    '0000-01-01',
    '2025-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-12',
    '2026-01-00',
    '2026-1-01',
    '2026-01-01 ',
    '10000-01-01',
  ])('rejects invalid calendar date %s', (date) => {
    expect(operationHandoverDateValid(date)).toBe(false);
    const c = handoverSave();
    c.values.handover_date = date;
    expect(operationHandoverOriginalSchema.safeParse(c).success).toBe(true);
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
  });
  it.each(['0001-01-01', '2000-02-29', '2028-02-29', '9999-12-31'])(
    'accepts valid complete date %s',
    (date) => {
      expect(operationHandoverDateValid(date)).toBe(true);
      const c = handoverSave();
      c.values.handover_date = date;
      expect(operationHandoverCommandSchema.safeParse(c).success).toBe(true);
    },
  );
  it('checks effective preserved warranty dates when only one raw date is supplied', () => {
    const s = handoverSource();
    s.values.warranty_start = '2026-12-23';
    s.values.warranty_end = '2027-12-23';
    const c = handoverSave();
    c.values.warranty_start = '2028-01-01';
    c.values.warranty_end = '';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(true);
    expect(() => validateOperationHandoverSubmission(c, s)).toThrow(
      /Blank dates keep/,
    );
    c.values.warranty_start = '';
    c.values.warranty_end = '';
    expect(validateOperationHandoverSubmission(c, s)).toEqual(c);
  });
  it('binds every frozen checklist key and required flag without normalizing raw results', () => {
    const s = handoverSource(),
      c = handoverApproval();
    expect(validateOperationHandoverSubmission(c, s)).toEqual(c);
    for (const rows of [
      [],
      c.values.results.slice(1),
      [c.values.results[0]!, c.values.results[0]!],
      [{ ...c.values.results[0]!, key: 'invented' }, c.values.results[1]!],
    ])
      expect(() =>
        validateOperationHandoverSubmission(
          { ...c, values: { ...c.values, results: rows } },
          s,
        ),
      ).toThrow();
    c.values.results[0]!.result = 'na';
    expect(() => validateOperationHandoverSubmission(c, s)).toThrow(
      /frozen checklist/,
    );
    c.values.results[0]!.result = 'pass';
    c.values.results[1]!.result = 'fail';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
  });
  it('counts approval review Unicode code points after space-only trimming', () => {
    const c = handoverApproval();
    c.values.commercial_review = '  😀😀  ';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    c.values.commercial_review = '  😀😀😀  ';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(true);
    c.values.commercial_review = '\t\t\t';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(true);
  });
  it('limits raw retention separately from the semantic code-point and envelope limits', () => {
    const c = handoverSave();
    c.values.results[0]!.note = 'x'.repeat(3001);
    expect(operationHandoverOriginalSchema.safeParse(c).success).toBe(true);
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    c.values.results[0]!.note = '';
    c.values.internal_notes = 'x'.repeat(10001);
    expect(operationHandoverOriginalSchema.safeParse(c).success).toBe(true);
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    c.values.internal_notes = '😀'.repeat(4000);
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    c.values.internal_notes = 'x'.repeat(16001);
    expect(operationHandoverOriginalSchema.safeParse(c).success).toBe(false);
  });
  it('requires the exact current plan version source and action while seeding independent copies', () => {
    const s = handoverSource(),
      c = handoverSave();
    expect(() =>
      validateOperationHandoverSubmission(c, {
        ...s,
        target: { ...s.target, planVersion: 6 },
      }),
    ).toThrow();
    expect(() =>
      validateOperationHandoverSubmission(c, { ...s, actions: [] }),
    ).toThrow();
    const seeded = newOperationHandoverForm('handover_save', s);
    expect(seeded).toEqual(s.values);
    if (!('results' in seeded)) throw Error();
    seeded.results[0]!.note = 'changed';
    expect(s.values.results[0]!.note).toBe('');
    expect(
      newOperationHandoverForm('handover_create', handoverCreationSource()),
    ).toEqual({
      plan_id: handoverCreationSource().target.planId,
      template_id: '',
    });
  });
  it('retains full read-only source evidence but rejects contradictory source permissions and readiness', () => {
    const s = handoverSource();
    s.actions = [];
    expect(operationHandoverSourceSchema.parse(s)).toEqual(s);
    expect(
      operationHandoverSourceSchema.safeParse({
        ...s,
        values: { ...s.values, results: [] },
      }).success,
    ).toBe(false);
    expect(
      operationHandoverSourceSchema.safeParse({
        ...s,
        status: 'approved',
        actions: ['handover_save'],
      }).success,
    ).toBe(false);
    expect(
      operationHandoverSourceSchema.safeParse({
        ...s,
        actions: ['handover_approve'],
        readiness: { ...s.readiness, tasks_complete: false, ready: false },
      }).success,
    ).toBe(false);
    expect(
      operationHandoverSourceSchema.safeParse({
        ...s,
        datePolicy: { blankDateBehavior: 'clear', canClearDates: true },
      }).success,
    ).toBe(false);
  });
  it('keeps original proof separate from today’s semantic submission rules', () => {
    const c = handoverSave();
    c.values.handover_date = 'historical unfinished value';
    expect(operationHandoverCommandSchema.safeParse(c).success).toBe(false);
    expect(
      operationHandoverReceiptMatches(receipt(c), c, handoverSubmission),
    ).toBe(true);
  });
  it('requires exact result versions for both handover and physical plan', () => {
    for (const c of [handoverCreate(), handoverSave(), handoverApproval()]) {
      const r = receipt(c);
      expect(operationHandoverReceiptSchema.safeParse(r).success).toBe(true);
      for (const result of [
        { ...r.result, version: r.result.version + 1 },
        { ...r.result, planVersion: r.result.planVersion + 1 },
        { ...r.result, planId: handoverId },
        { ...r.result, entity: 'payments' },
      ])
        expect(
          operationHandoverReceiptSchema.safeParse({ ...r, result }).success,
        ).toBe(false);
    }
    const c = handoverApproval(),
      r = receipt(c);
    expect(
      operationHandoverReceiptSchema.safeParse({
        ...r,
        result: { ...r.result, planStatus: 'punch_list' },
      }).success,
    ).toBe(false);
  });
  it('requires exact original action raw values array order and submission identity', () => {
    const c = handoverSave(),
      r = receipt(c);
    expect(operationHandoverReceiptMatches(r, c, handoverSubmission)).toBe(
      true,
    );
    expect(operationHandoverReceiptMatches(r, c, handoverId)).toBe(false);
    expect(
      operationHandoverReceiptMatches(
        {
          ...r,
          values: {
            ...c.values,
            customer_notes: c.values.customer_notes.trim(),
          },
        },
        c,
        handoverSubmission,
      ),
    ).toBe(false);
    expect(
      operationHandoverReceiptMatches(
        {
          ...r,
          values: { ...c.values, results: [...c.values.results].reverse() },
        },
        c,
        handoverSubmission,
      ),
    ).toBe(false);
    expect(
      operationHandoverReceiptMatches(
        {
          ...r,
          target: { ...r.target, context: handoverId + ':' + 'b'.repeat(32) },
        },
        c,
        handoverSubmission,
      ),
    ).toBe(false);
  });
});
