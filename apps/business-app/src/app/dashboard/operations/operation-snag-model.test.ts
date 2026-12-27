import { describe, expect, it } from 'vitest';
import {
  operationSnagCanonicalInput,
  operationSnagOriginalSchema,
} from './operation-snag-command';
import {
  composeOperationSnagSource,
  operationSnagContextSchema,
  operationSnagReceiptMatches,
  operationSnagReviewBelongs,
  operationSnagSubmission,
  parseOperationSnagRaw,
  reviewOperationSnag,
} from './operation-snag-model';
import { OPERATION_SNAG_ACTIONS } from './operation-snag-types';
import {
  snagContext,
  snagIdentity,
  snagIds,
  snagPreparation,
  snagReceiptFor,
} from './operation-snag.test-fixtures';
describe('retained canonical snag contracts', () => {
  for (const operation of OPERATION_SNAG_ACTIONS)
    it(`validates exact ${operation} effects`, async () => {
      const prepared = snagPreparation(operation),
        receipt = snagReceiptFor(prepared);
      expect(
        await operationSnagReceiptMatches(
          receipt,
          prepared.command,
          snagIds.submission,
          prepared.source,
        ),
      ).toBe(true);
      if (operation === 'snag_create') {
        expect(receipt.result.id).not.toBe(prepared.identity.recordId);
        expect(receipt.result.id).not.toBe(snagIds.submission);
      }
      expect(
        await operationSnagReceiptMatches(
          {
            ...receipt,
            result: {
              ...receipt.result,
              record: { ...receipt.result.record, title: 'corrupt' },
            },
          },
          prepared.command,
          snagIds.submission,
          prepared.source,
        ),
      ).toBe(false);
    });
  it('retains raw title and uses the existing JS trim and UTF-16 creation limits', () => {
    const prepared = snagPreparation();
    expect(prepared.command.values).toHaveProperty('title', ' \tDoor gap\n ');
    expect(operationSnagCanonicalInput(prepared.command).title).toBe(
      'Door gap',
    );
    const values = {
      project_id: snagIds.project,
      title: '😀'.repeat(100),
      description: '',
      priority: 'low',
    };
    expect(() =>
      operationSnagSubmission(prepared.identity, values, prepared.review),
    ).not.toThrow();
    expect(() =>
      operationSnagSubmission(
        prepared.identity,
        { ...values, title: values.title + 'x' },
        prepared.review,
      ),
    ).toThrow();
  });
  it('keeps unfinished raw strings and only rejects unsupported scalars at queue', () => {
    const prepared = snagPreparation(),
      values = {
        project_id: '',
        title: '\ud800\0',
        description: '',
        priority: '',
      };
    expect(parseOperationSnagRaw('snag_create', values)).toEqual(values);
    expect(() =>
      operationSnagSubmission(prepared.identity, values, prepared.review),
    ).toThrow();
  });
  it('bounds raw long fields at exactly 32768 UTF-16 units including supplementary characters', () => {
    const values = {
      project_id: snagIds.project,
      title: '😀'.repeat(16384),
      description: '',
      priority: 'low',
    };
    expect(values.title.length).toBe(32768);
    expect(parseOperationSnagRaw('snag_create', values)).toEqual(values);
    expect(
      parseOperationSnagRaw('snag_create', {
        ...values,
        title: values.title + 'x',
      }),
    ).toBeNull();
    const transition = {
      status: 'in_progress',
      resolution: values.title,
      verification: '',
    };
    expect(parseOperationSnagRaw('snag_in_progress', transition)).toEqual(
      transition,
    );
    expect(
      parseOperationSnagRaw('snag_in_progress', {
        ...transition,
        resolution: transition.resolution + 'x',
      }),
    ).toBeNull();
  });
  it('bounds raw short fields at exactly 128 UTF-16 units before reference validation', () => {
    const values = { assigned_to: '😀'.repeat(64), vendor_id: '' };
    expect(values.assigned_to.length).toBe(128);
    expect(parseOperationSnagRaw('snag_assign', values)).toEqual(values);
    expect(
      parseOperationSnagRaw('snag_assign', {
        ...values,
        assigned_to: values.assigned_to + 'x',
      }),
    ).toBeNull();
  });
  it('keeps optional blank evidence and stores nonblank whitespace exactly', async () => {
    const prepared = snagPreparation('snag_in_progress', {
      values: {
        status: 'in_progress',
        resolution: '',
        verification: ' \t kept \n',
      },
    });
    expect(operationSnagCanonicalInput(prepared.command)).not.toHaveProperty(
      'resolution',
    );
    const receipt = snagReceiptFor(prepared);
    expect(receipt.result.record.resolution).toBe('Original resolution');
    expect(receipt.result.record.verification).toBe(' \t kept \n');
    expect(
      await operationSnagReceiptMatches(
        receipt,
        prepared.command,
        snagIds.submission,
        prepared.source,
      ),
    ).toBe(true);
  });
  it('requires current evidence using both generic JS whitespace and canonical ASCII trim', () => {
    const prepared = snagPreparation('snag_ready_for_review');
    for (const resolution of ['', '  a  ', '\u00a0'.repeat(3)])
      expect(() =>
        operationSnagSubmission(
          prepared.identity,
          { status: 'ready_for_review', resolution, verification: '' },
          prepared.review,
        ),
      ).toThrow();
    expect(() =>
      operationSnagSubmission(
        prepared.identity,
        { status: 'ready_for_review', resolution: '\ta\t', verification: '' },
        prepared.review,
      ),
    ).not.toThrow();
  });
  it('bounds canonical JSONB evidence input, independently from durable raw', () => {
    const prepared = snagPreparation('snag_in_progress'),
      values = {
        status: 'in_progress',
        resolution: 'a'.repeat(10000),
        verification: 'b'.repeat(10000),
      };
    expect(parseOperationSnagRaw(prepared.identity.operation, values)).toEqual(
      values,
    );
    expect(() =>
      operationSnagSubmission(prepared.identity, values, prepared.review),
    ).toThrow('20,000');
  });
  it.each(['resolution', 'verification'] as const)(
    'preserves the existing 10000-code-point canonical %s limit',
    (field) => {
      const prepared = snagPreparation('snag_in_progress'),
        evidence = 'x'.repeat(9900) + '😀'.repeat(100),
        values = {
          status: 'in_progress',
          resolution: '',
          verification: '',
          [field]: evidence,
        };
      expect(evidence.length).toBe(10100);
      expect(Array.from(evidence)).toHaveLength(10000);
      expect(
        parseOperationSnagRaw(prepared.identity.operation, values),
      ).toEqual(values);
      const submission = operationSnagSubmission(
        prepared.identity,
        values,
        prepared.review,
      );
      expect(operationSnagCanonicalInput(submission.command)[field]).toBe(
        evidence,
      );
      expect(() =>
        operationSnagSubmission(
          prepared.identity,
          { ...values, [field]: evidence + 'x' },
          prepared.review,
        ),
      ).toThrow('10,000');
    },
  );
  it('keeps an assignment review partial when an old member is ineligible', () => {
    const context = snagContext({ assigned_to: snagIds.peer }),
      assign = context.records[0]!.actions.find(
        (action) => action.operation === 'snag_assign',
      )!;
    if (assign.operation !== 'snag_assign') throw Error('assign expected');
    assign.keptReferences.member = null;
    context.choices.members = [];
    const identity = snagIdentity('snag_assign'),
      values = { assigned_to: snagIds.peer, vendor_id: '' },
      review = reviewOperationSnag(context, identity, values);
    expect(operationSnagReviewBelongs(identity, review)).toBe(true);
    expect(composeOperationSnagSource(review, values)).toBeNull();
    expect(
      parseOperationSnagRaw('snag_assign', {
        assigned_to: 'unfinished',
        vendor_id: '',
      }),
    ).toEqual({ assigned_to: 'unfinished', vendor_id: '' });
  });
  it('uses a kept reference without exposing a peer name or granting the directory', async () => {
    const context = snagContext({ assigned_to: snagIds.peer });
    context.choices.members = null;
    context.choices.vendors = null;
    const prepared = snagPreparation('snag_assign', {
      context,
      values: { assigned_to: snagIds.peer, vendor_id: '' },
    });
    expect(
      prepared.source.operation === 'snag_assign' &&
        prepared.source.fragments.member?.body.label,
    ).toBeNull();
    expect(
      await operationSnagReceiptMatches(
        snagReceiptFor(prepared),
        prepared.command,
        snagIds.submission,
        prepared.source,
      ),
    ).toBe(true);
  });
  it('binds kept references to the exact original field and record version', () => {
    const context = snagContext({ assigned_to: snagIds.peer }),
      action = context.records[0]!.actions.find(
        (item) => item.operation === 'snag_assign',
      )!;
    if (action.operation !== 'snag_assign' || !action.keptReferences.member)
      throw Error('kept expected');
    action.keptReferences.member.proof.id = snagIds.actor;
    expect(operationSnagContextSchema.safeParse(context).success).toBe(false);
  });
  it('rejects a fabricated peer-name directory', () => {
    const context = snagContext();
    context.choices.members![0]!.proof.id = snagIds.peer;
    expect(operationSnagContextSchema.safeParse(context).success).toBe(false);
  });
  it('leaves transitions independent of unavailable assignment directories', () => {
    const context = snagContext({
      status: 'closed',
      assigned_to: snagIds.peer,
    });
    context.assignmentContext = null;
    context.choices = { members: null, vendors: null };
    expect(() => snagPreparation('snag_reopened', { context })).not.toThrow();
  });
  it('verifies both private Boolean outcomes and rejects substituted witnesses', async () => {
    const prepared = snagPreparation('snag_create', { postHandover: true }),
      receipt = snagReceiptFor(prepared);
    expect(
      await operationSnagReceiptMatches(
        receipt,
        prepared.command,
        snagIds.submission,
        prepared.source,
      ),
    ).toBe(true);
    receipt.result.postHandoverWitness!.inputsText = '{"post_handover":false}';
    expect(
      await operationSnagReceiptMatches(
        receipt,
        prepared.command,
        snagIds.submission,
        prepared.source,
      ),
    ).toBe(false);
  });
  it('preserves exact raw originals for lookup even when new-write validation fails', () => {
    const prepared = snagPreparation();
    if (prepared.command.operation !== 'snag_create')
      throw Error('Creation expected');
    const raw = {
      ...prepared.command,
      values: {
        project_id: snagIds.project,
        title: '',
        description: '',
        priority: '',
      },
    };
    expect(operationSnagOriginalSchema.safeParse(raw).success).toBe(true);
    expect(() => operationSnagCanonicalInput(raw)).toThrow();
  });
  it('does not narrow historical record text to new field limits', () => {
    const context = snagContext({
      status: 'assigned',
      title: 'x'.repeat(20000),
      description: 'y'.repeat(20000),
      resolution: 'z'.repeat(22000),
    });
    expect(() =>
      snagPreparation('snag_in_progress', {
        context,
        values: { status: 'in_progress', resolution: '', verification: '' },
      }),
    ).not.toThrow();
  });
});
