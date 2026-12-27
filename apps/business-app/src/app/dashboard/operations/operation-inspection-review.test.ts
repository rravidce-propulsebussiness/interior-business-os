import { describe, expect, it } from 'vitest';
import {
  operationInspectionContextSchema,
  operationInspectionEmptyChoices,
  reviewOperationInspection,
} from './operation-inspection-model';
import {
  operationInspectionLink,
  operationInspectionReviewUrl,
  projectOperationInspectionReview,
  sameOperationInspectionAuthority,
} from './operation-inspection-review';
import { inspectionPredecessorRecord } from './operation-inspection.test-fixtures';
import {
  inspectionIdentity,
  inspectionIds,
  inspectionUiId,
  inspectionUiToken,
  inspectionValues,
  inspectionWorkspace,
} from './operation-inspection-ui.test-fixtures';

describe('inspection source navigation and projection', () => {
  it('pins creation and canonical record routes, with only a creation predecessor hint', () => {
    const creation = inspectionIdentity(),
      record = inspectionIdentity('inspection_save');
    expect(
      operationInspectionReviewUrl(
        'https://local.test' +
          operationInspectionLink(creation, inspectionIds.predecessor),
        creation,
      ),
    ).toBe(true);
    expect(
      operationInspectionReviewUrl(
        'https://local.test' + operationInspectionLink(record),
        record,
      ),
    ).toBe(true);
    expect(
      operationInspectionReviewUrl(
        'https://local.test/dashboard/operations/project_inspections/' +
          record.recordId,
        record,
      ),
    ).toBe(true);
    for (const suffix of [
      '&project=' + creation.projectId,
      '&plan=' + inspectionUiId(3),
      '#other',
      '&predecessor=unfinished',
    ])
      expect(
        operationInspectionReviewUrl(
          'https://local.test' + operationInspectionLink(creation) + suffix,
          creation,
        ),
      ).toBe(false);
    expect(() =>
      operationInspectionLink(record, inspectionIds.predecessor),
    ).toThrow();
  });

  it('updates exactly the selected canonical record and preserves neighboring bodies and targets', () => {
    const before = inspectionWorkspace(),
      after = structuredClone(before),
      identity = inspectionIdentity('inspection_save'),
      selected = after.records[0]!,
      neighbor = after.records[2]!;
    selected.record.version++;
    selected.record.notes = 'Current selected record';
    selected.save!.target.version++;
    selected.approve!.target.version++;
    selected.save!.target.context = inspectionUiToken(700);
    neighbor.record.version++;
    neighbor.record.notes = 'Unrelated new body';
    neighbor.save!.target.version++;
    neighbor.approve!.target.version++;
    const original = structuredClone(before),
      projected = projectOperationInspectionReview(before, after, identity)!;
    expect(operationInspectionContextSchema.safeParse(projected).success).toBe(
      true,
    );
    expect(projected.records[0]).toEqual(selected);
    expect(projected.records[2]).toEqual(before.records[2]);
    expect(before).toEqual(original);
    expect(after.records[2]!.record.notes).toBe('Unrelated new body');
  });

  it('keeps independent ordinary creation review stable while pruning new predecessor records outside the retained projection', () => {
    const before = inspectionWorkspace(),
      after = structuredClone(before),
      identity = inspectionIdentity(),
      values = inspectionValues(identity, before),
      added = inspectionPredecessorRecord();
    added.id = inspectionUiId(600);
    added.number = 'INSP-NEW-FAILED';
    added.document_snapshot!.number = added.number;
    after.records.push({
      record: added,
      save: null,
      approve: null,
      blockers: [],
    });
    after.choices.predecessors!.push({
      baseContext: after.creation!.context,
      eligible: true,
      proof: {
        kind: 'predecessor',
        id: added.id,
        version: added.version,
        context: inspectionUiToken(601),
      },
      body: {
        number: added.number,
        status: 'failed',
        templateId: added.template_id,
        templateSnapshot: added.template_snapshot,
        isFinal: added.is_final,
        mandatory: added.mandatory,
        leaf: true,
      },
    });
    expect(operationInspectionContextSchema.safeParse(after).success).toBe(
      true,
    );
    const projected = projectOperationInspectionReview(
      before,
      after,
      identity,
    )!;
    expect(projected.records).toEqual(before.records);
    expect(projected.choices.predecessors).toEqual(before.choices.predecessors);
    expect(reviewOperationInspection(projected, identity, values)).toEqual(
      reviewOperationInspection(before, identity, values),
    );
  });

  it('withdraws a predecessor leaf after a new child without importing the child or rewriting the original', () => {
    const before = inspectionWorkspace(),
      after = structuredClone(before),
      child = structuredClone(after.records[0]!);
    child.record.id = inspectionUiId(610);
    child.record.predecessor_id = inspectionIds.predecessor;
    child.save!.target.inspectionId = child.record.id;
    child.approve!.target.inspectionId = child.record.id;
    after.records.push(child);
    after.choices.predecessors = [];
    const projected = projectOperationInspectionReview(
      before,
      after,
      inspectionIdentity(),
    )!;
    expect(projected.choices.predecessors).toEqual([]);
    expect(projected.records).toEqual(before.records);
  });

  it('shows an independently readable incomplete context without acquiring or erasing retained originals', () => {
    const before = inspectionWorkspace(),
      after = {
        ...before,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        creation: null,
        records: [],
        choices: operationInspectionEmptyChoices(),
        reason: 'Current source exceeds its bounded read.',
      };
    expect(
      projectOperationInspectionReview(before, after, inspectionIdentity()),
    ).toEqual(after);
    expect(
      sameOperationInspectionAuthority(
        { props: before },
        { props: after },
        inspectionIdentity(),
      ),
    ).toBe(true);
    expect(
      projectOperationInspectionReview(after, before, inspectionIdentity()),
    ).toBeNull();
  });

  it('rejects scope changes, reference-directory expansion and borrowed or revoked neighboring grants', () => {
    const before = inspectionWorkspace(),
      identity = inspectionIdentity('inspection_save');
    expect(
      projectOperationInspectionReview(
        before,
        { ...before, actorId: inspectionUiId(900) },
        identity,
      ),
    ).toBeNull();
    const narrow = structuredClone(before);
    narrow.choices.areas = null;
    expect(
      projectOperationInspectionReview(narrow, before, identity),
    ).toBeNull();
    const revoked = structuredClone(before);
    revoked.records[2]!.approve = null;
    expect(
      projectOperationInspectionReview(before, revoked, identity),
    ).toBeNull();
    const noApproval = structuredClone(before);
    noApproval.records[0]!.approve = null;
    expect(
      projectOperationInspectionReview(noApproval, before, identity),
    ).toBeNull();
  });
});
