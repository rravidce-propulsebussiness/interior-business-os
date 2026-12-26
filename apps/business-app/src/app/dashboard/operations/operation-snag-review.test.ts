import { describe, expect, it } from 'vitest';
import {
  operationSnagLink,
  operationSnagReviewUrl,
  projectOperationSnagReview,
  sameOperationSnagAuthority,
} from './operation-snag-review';
import {
  operationSnagContextSchema,
  operationSnagEmptyChoices,
  operationSnagSubmission,
} from './operation-snag-model';
import {
  snagContext,
  snagIdentity,
  snagIds,
  snagReadyView,
  snagUiId,
  snagUiToken,
  snagWorkspace,
} from './operation-snag-ui.test-fixtures';
describe('explicit snag source navigation and coherent refresh', () => {
  it('pins command action project mode and independent identity without accepting ambiguous selectors', () => {
    for (const identity of [snagIdentity(), snagIdentity('snag_assign')]) {
      const url = 'https://example.test' + operationSnagLink(identity);
      expect(operationSnagReviewUrl(url, identity)).toBe(true);
      for (const suffix of [
        '&project=' + identity.projectId,
        '&id=' + identity.recordId,
        '&unknown=1',
        '#other',
      ])
        expect(operationSnagReviewUrl(url + suffix, identity)).toBe(false);
    }
    const record = snagIdentity('snag_closed');
    expect(
      operationSnagReviewUrl(
        'https://example.test/dashboard/operations/project_snags/' +
          record.recordId,
        record,
      ),
    ).toBe(true);
    expect(
      operationSnagReviewUrl(
        'https://example.test/dashboard/operations/project_snags/' +
          record.recordId +
          '?project=' +
          record.projectId,
        record,
      ),
    ).toBe(false);
  });
  it('retains the selected creation source across an unrelated inserted snag without granting its new writers', () => {
    const before = snagWorkspace(),
      after = structuredClone(before),
      identity = snagIdentity(),
      ready = snagReadyView(identity, before);
    after.records.push(
      snagContext({ id: snagUiId(88), number: 'SNAG-0088' }).records[0]!,
    );
    const projected = projectOperationSnagReview(before, after, identity)!;
    expect(projected.records.at(-1)!.actions).toEqual([]);
    expect(
      operationSnagSubmission(identity, ready.values!, ready.review!).source,
    ).toEqual(ready.source);
    expect(before.records).toHaveLength(6);
    expect(projected.records).toHaveLength(7);
  });
  it('updates shared assignment authority coherently rather than splicing old neighbor grants into new choices', () => {
    const before = snagWorkspace(),
      after = structuredClone(before),
      token = snagUiToken(700);
    after.assignmentContext = token;
    for (const category of ['members', 'vendors'] as const)
      for (const fragment of after.choices[category] ?? [])
        fragment.baseContext = token;
    for (const entry of after.records)
      for (const action of entry.actions)
        if (action.operation === 'snag_assign') {
          action.baseContext = token;
          for (const fragment of Object.values(action.keptReferences))
            if (fragment) fragment.baseContext = token;
        }
    const projected = projectOperationSnagReview(
      before,
      after,
      snagIdentity('snag_assign'),
    )!;
    expect(operationSnagContextSchema.parse(projected).assignmentContext).toBe(
      token,
    );
    expect(
      projected.records[0]!.actions.find(
        (action) => action.operation === 'snag_assign',
      )!.baseContext,
    ).toBe(token);
    expect(before.assignmentContext).not.toBe(token);
  });
  it('withdraws writers while keeping the current readable record and independent preparation scope', () => {
    const before = snagWorkspace(),
      after = structuredClone(before);
    after.records[0]!.actions = [];
    const projected = projectOperationSnagReview(
      before,
      after,
      snagIdentity('snag_assign'),
    )!;
    expect(projected.records[0]!.record).toEqual(before.records[0]!.record);
    expect(projected.records[0]!.actions).toEqual([]);
    const incomplete = {
      ...after,
      access: {
        schemaVersion: 1 as const,
        complete: false,
        view: true,
        submit: false,
      },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: operationSnagEmptyChoices(),
      reason: 'Current source incomplete.',
    };
    expect(
      projectOperationSnagReview(before, incomplete, snagIdentity()),
    ).toEqual(incomplete);
  });
  it('does not gain directory, creation or foreign-scope authority through source refresh', () => {
    const before = snagWorkspace(),
      after = structuredClone(before),
      identity = snagIdentity();
    before.choices.members = null;
    expect(projectOperationSnagReview(before, after, identity)).toBeNull();
    const noCreate = snagWorkspace();
    noCreate.creation!.canCreate = false;
    expect(projectOperationSnagReview(noCreate, after, identity)).toBeNull();
    expect(
      projectOperationSnagReview(
        snagWorkspace(),
        { ...after, actorId: snagIds.peer },
        identity,
      ),
    ).toBeNull();
    expect(
      sameOperationSnagAuthority(
        { props: { snagWorkspace: after } },
        { props: { snagWorkspace: after } },
        identity,
      ),
    ).toBe(true);
  });
});
