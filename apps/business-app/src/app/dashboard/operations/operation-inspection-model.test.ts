import { describe, expect, it } from 'vitest';
import {
  operationInspectionCanonicalInput,
  operationInspectionCommandSchema,
  operationInspectionOriginalSchema,
} from './operation-inspection-command';
import {
  editOperationInspectionField,
  newOperationInspectionForm,
} from './operation-inspection-form';
import {
  composeOperationInspectionSource,
  operationInspectionContextSchema,
  operationInspectionDocumentDigest,
  operationInspectionIndex,
  operationInspectionKey,
  operationInspectionReceiptMatches,
  operationInspectionSubmission,
  operationInspectionTemplateSnapshotSchema,
  parseOperationInspectionRaw,
  reviewOperationInspection,
  sameOperationInspectionReview,
  sameOperationInspectionSource,
  validateOperationInspectionSubmission,
} from './operation-inspection-model';
import {
  inspectionContext,
  inspectionDocumentCommitment,
  inspectionDocumentWitness,
  inspectionIds,
  inspectionPreparation,
  inspectionReceiptFor,
  inspectionRecord,
  inspectionTemplate,
} from './operation-inspection.test-fixtures';
import {
  OPERATION_INSPECTION_ACTIONS,
  type OperationInspectionIdentity,
} from './operation-inspection-types';

describe('retained formal inspection source and exact receipts', () => {
  it.each(OPERATION_INSPECTION_ACTIONS)(
    'accepts the complete %s contract and exact physical effect',
    async (operation) => {
      const { command, source } = inspectionPreparation(operation);
      expect(
        operationInspectionContextSchema.safeParse(inspectionContext()).success,
      ).toBe(true);
      expect(
        await operationInspectionReceiptMatches(
          inspectionReceiptFor(command, source),
          command,
          inspectionIds.submission,
          source,
        ),
      ).toBe(true);
    },
  );
  it('stores unfinished creation fields with a nullable or partial review without creating a command', () => {
    const context = inspectionContext();
    const identity: OperationInspectionIdentity = {
      operation: 'inspection_create',
      projectId: inspectionIds.project,
      mode: 'creation',
      recordId: inspectionIds.preparation,
    };
    const values = newOperationInspectionForm(
      'inspection_create',
      inspectionIds.project,
    );
    values.template_id = 'unfinished';
    values.inspection_date = '2026-';
    expect(parseOperationInspectionRaw(identity.operation, values)).toEqual(
      values,
    );
    const review = reviewOperationInspection(context, identity, values);
    expect(review?.operation).toBe('inspection_create');
    if (review?.operation !== 'inspection_create')
      throw Error('creation review');
    expect(review.fragments.template).toBeNull();
    expect(review.fragments.inspector).toBeNull();
    expect(composeOperationInspectionSource(null, values)).toBeNull();
    expect(composeOperationInspectionSource(review, values)).toBeNull();
    expect(() =>
      operationInspectionSubmission(identity, values, review),
    ).toThrow();
  });
  it('raw reference edits preserve captured evidence until an explicit selected-reference review', () => {
    const p = inspectionPreparation('inspection_create'),
      before = structuredClone(p.review);
    const edited = editOperationInspectionField(
      'inspection_create',
      p.values,
      'area_id',
      inspectionIds.area,
    )!;
    expect(sameOperationInspectionReview(p.review, before)).toBe(true);
    expect(composeOperationInspectionSource(p.review, edited)).toBeNull();
    const next = reviewOperationInspection(
      inspectionContext(),
      p.identity,
      edited,
    );
    expect(
      operationInspectionSubmission(p.identity, edited, next).command.target
        .selection?.area?.id,
    ).toBe(inspectionIds.area);
    expect(sameOperationInspectionReview(p.review, before)).toBe(true);
  });
  it.each(['\u0000', '\ud800', '\udfff'])(
    'retains unfinished non-scalar raw text %j losslessly while refusing canonical queue conversion',
    (text) => {
      const p = inspectionPreparation('inspection_create');
      const values = { ...p.values, notes: 'Before ' + text + ' after' };
      const stored = JSON.stringify(values);
      expect(JSON.parse(stored)).toEqual(values);
      expect(parseOperationInspectionRaw(p.identity.operation, values)).toEqual(
        values,
      );
      expect(() =>
        operationInspectionSubmission(p.identity, values, p.review),
      ).toThrow();
    },
  );
  it('ordinary independent creation identities share only unchanged source proofs', () => {
    const p = inspectionPreparation('inspection_create');
    const other = {
      ...p.identity,
      recordId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    };
    expect(operationInspectionKey(p.identity)).not.toBe(
      operationInspectionKey(other),
    );
    const context = inspectionContext();
    context.records.push({
      record: inspectionRecord({
        id: inspectionIds.created,
        number: 'INSP-NEW',
      }),
      save: null,
      approve: null,
      blockers: [],
    });
    const review = reviewOperationInspection(context, other, p.values);
    expect(
      sameOperationInspectionSource(
        operationInspectionSubmission(other, p.values, review).source,
        p.source,
      ),
    ).toBe(true);
  });
  it('saved actions do not require current template or inspector picker eligibility', () => {
    const p = inspectionPreparation('inspection_save'),
      context = inspectionContext();
    context.choices.templates = null;
    context.choices.inspectors = null;
    const reviewed = reviewOperationInspection(context, p.identity, p.values);
    expect(
      sameOperationInspectionSource(
        composeOperationInspectionSource(reviewed, p.values),
        p.source,
      ),
    ).toBe(true);
  });
  it('reinspection inherits the failed predecessor snapshot despite a changed active template', async () => {
    const context = inspectionContext(),
      current = context.choices.templates![0]!;
    current.proof.version = 2;
    current.body.snapshot.version = 2;
    current.body.snapshot.name = 'Changed current template';
    current.body.snapshot.checklist = [
      { key: 'different', label: 'Different current check', required: true },
    ];
    const p = inspectionPreparation('inspection_create', context);
    if (p.command.operation !== 'inspection_create') throw Error('create');
    p.command.values.predecessor_id = inspectionIds.predecessor;
    const review = reviewOperationInspection(
      context,
      p.identity,
      p.command.values,
    );
    const ready = operationInspectionSubmission(
      p.identity,
      p.command.values,
      review,
    );
    const receipt = inspectionReceiptFor(ready.command, ready.source);
    expect(receipt.result.record.template_snapshot.name).toBe(
      'Final inspection',
    );
    expect(receipt.result.record.template_snapshot.version).toBe(1);
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        ready.command,
        inspectionIds.submission,
        ready.source,
      ),
    ).toBe(true);
  });
  it('an existing child removes the predecessor grant without changing ordinary creation proof', () => {
    const p = inspectionPreparation('inspection_create'),
      context = inspectionContext();
    context.choices.predecessors = [];
    context.records.push({
      record: inspectionRecord({
        id: inspectionIds.created,
        predecessor_id: inspectionIds.predecessor,
        number: 'INSP-CHILD',
      }),
      save: null,
      approve: null,
      blockers: [],
    });
    expect(operationInspectionIndex(context)).not.toBeNull();
    expect(
      sameOperationInspectionSource(
        operationInspectionSubmission(
          p.identity,
          p.values,
          reviewOperationInspection(context, p.identity, p.values),
        ).source,
        p.source,
      ),
    ).toBe(true);
    if (!('predecessor_id' in p.values)) throw Error('create');
    p.values.predecessor_id = inspectionIds.predecessor;
    expect(() =>
      operationInspectionSubmission(
        p.identity,
        p.values,
        reviewOperationInspection(context, p.identity, p.values),
      ),
    ).toThrow();
  });
  it('rejects mixed authority fragments and incomplete inventories', () => {
    const context = inspectionContext();
    context.choices.inspectors![0]!.baseContext =
      context.records[0]!.save!.target.context;
    expect(operationInspectionIndex(context)).toBeNull();
    const missing = inspectionContext();
    missing.access.complete = false;
    expect(operationInspectionIndex(missing)).toBeNull();
  });
  it('does not treat an unavailable optional directory as an authorized-empty directory', () => {
    const context = inspectionContext();
    context.choices.areas = null;
    const p = inspectionPreparation('inspection_create', context);
    expect(
      operationInspectionSubmission(p.identity, p.values, p.review).command
        .target.selection?.area,
    ).toBeNull();
    if (!('area_id' in p.values)) throw Error('create');
    p.values.area_id = inspectionIds.area;
    expect(() =>
      operationInspectionSubmission(
        p.identity,
        p.values,
        reviewOperationInspection(context, p.identity, p.values),
      ),
    ).toThrow();
  });
  it('admits SQL-valid Unicode note lengths and preserves exact raw text', async () => {
    const p = inspectionPreparation('inspection_save');
    if (p.command.operation !== 'inspection_save') throw Error('save');
    p.command.values.notes = '😀'.repeat(10000);
    p.command.values.results[0]!.note = '😀'.repeat(3000);
    expect(operationInspectionCommandSchema.safeParse(p.command).success).toBe(
      true,
    );
    const receipt = inspectionReceiptFor(p.command, p.source);
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(true);
    p.command.values.results[0]!.note += 'x';
    expect(
      parseOperationInspectionRaw(p.command.operation, p.command.values),
    ).not.toBeNull();
    expect(operationInspectionCommandSchema.safeParse(p.command).success).toBe(
      false,
    );
  });
  it('preserves padded SQL codepoint names and checklist labels', () => {
    const template = inspectionTemplate();
    template.name = ' '.repeat(1000) + '😀'.repeat(200) + ' '.repeat(1000);
    template.checklist[0]!.label =
      ' '.repeat(1000) + '😀'.repeat(300) + ' '.repeat(1000);
    expect(operationInspectionTemplateSnapshotSchema.parse(template)).toEqual(
      template,
    );
    template.checklist[0]!.label += 'x';
    expect(
      operationInspectionTemplateSnapshotSchema.safeParse(template).success,
    ).toBe(false);
  });
  it('retains incomplete dates and oversized notes but cannot queue them', () => {
    const p = inspectionPreparation('inspection_create');
    if (p.command.operation !== 'inspection_create') throw Error('create');
    p.command.values.inspection_date = '2026-';
    p.command.values.notes = 'x'.repeat(10001);
    expect(operationInspectionOriginalSchema.safeParse(p.command).success).toBe(
      true,
    );
    expect(operationInspectionCommandSchema.safeParse(p.command).success).toBe(
      false,
    );
  });
  it('enforces the complete canonical JSONB byte envelope independently of raw storage', () => {
    const p = inspectionPreparation('inspection_save');
    if (p.command.operation !== 'inspection_save') throw Error('save');
    p.command.values.results = Array.from({ length: 100 }, (_, i) => ({
      key: 'key_' + i,
      result: 'pass',
      note: 'x'.repeat(980),
    }));
    expect(operationInspectionOriginalSchema.safeParse(p.command).success).toBe(
      true,
    );
    expect(() => operationInspectionCanonicalInput(p.command)).toThrow(
      /100,000/,
    );
  });
  it('uses frozen output order while preserving the original result input order', async () => {
    const p = inspectionPreparation('inspection_save');
    if (p.command.operation !== 'inspection_save') throw Error('save');
    p.command.values.results.reverse();
    const receipt = inspectionReceiptFor(p.command, p.source);
    expect(receipt.values).toEqual(p.command.values);
    expect(receipt.result.record.checklist.map((row) => row.key)).toEqual([
      'finish',
      'optional',
    ]);
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(true);
  });
  it.each(['passed', 'failed', 'requires_rework'] as const)(
    'requires pass or fail for required items when deciding %s',
    (status) => {
      const p = inspectionPreparation('inspection_approve');
      if (p.command.operation !== 'inspection_approve') throw Error('approve');
      p.command.values.status = status;
      p.command.values.results[0]!.result = 'na';
      expect(() =>
        validateOperationInspectionSubmission(p.command, p.source),
      ).toThrow(/required/);
    },
  );
  it('rejects an optional failure for passed but permits it for failed', () => {
    const p = inspectionPreparation('inspection_approve');
    if (p.command.operation !== 'inspection_approve') throw Error('approve');
    p.command.values.results[1]!.result = 'fail';
    expect(() =>
      validateOperationInspectionSubmission(p.command, p.source),
    ).toThrow(/cannot pass/);
    p.command.values.status = 'failed';
    expect(() =>
      validateOperationInspectionSubmission(p.command, p.source),
    ).not.toThrow();
  });
  it('blank top notes keep saved text while blank checklist notes become empty', async () => {
    const p = inspectionPreparation('inspection_save');
    if (p.command.operation !== 'inspection_save') throw Error('save');
    p.command.values.notes = '';
    p.command.values.results[0]!.note = '';
    const receipt = inspectionReceiptFor(p.command, p.source);
    expect(receipt.result.record.notes).toBe('Saved inspection notes');
    expect(receipt.result.record.checklist[0]!.note).toBe('');
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(true);
  });
  it('matches the exact revealed document text with standard SHA-256', async () => {
    expect(
      await operationInspectionDocumentDigest(inspectionDocumentWitness),
    ).toBe(inspectionDocumentCommitment.sha256);
    const p = inspectionPreparation('inspection_approve'),
      receipt = inspectionReceiptFor(p.command, p.source);
    expect(JSON.stringify(p.source)).not.toContain('Current inspector');
    expect(JSON.stringify(p.source)).not.toContain('Fixture Company');
    receipt.result.documentWitness!.inputsText += ' ';
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(false);
  });
  it('does not accept a substituted hidden document field even with a matching original envelope', async () => {
    const p = inspectionPreparation('inspection_approve'),
      receipt = inspectionReceiptFor(p.command, p.source);
    receipt.result.record.document_snapshot!.inspector =
      'A different hidden inspector';
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(false);
  });
  it('does not accept substituted original text or an unmodified record version', async () => {
    const p = inspectionPreparation('inspection_save'),
      receipt = inspectionReceiptFor(p.command, p.source);
    receipt.values.notes += ' ';
    expect(
      await operationInspectionReceiptMatches(
        receipt,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(false);
    const other = inspectionReceiptFor(p.command, p.source);
    other.result.version--;
    other.result.record.version--;
    expect(
      await operationInspectionReceiptMatches(
        other,
        p.command,
        inspectionIds.submission,
        p.source,
      ),
    ).toBe(false);
  });
});
