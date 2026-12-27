import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeProtectedOriginalView,
  decodeProtectedOriginalViewVerified,
  decodeProtectedOriginalHistoryVerified,
  decodeProtectedOriginalPage,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
} from '../protected-original-model';
import { ProtectedOriginalPanel } from '../protected-original-reader';
import { openProtectedOriginalSession } from '../protected-original-session';
import {
  OPERATION_SNAG_ACTIONS,
  type OperationSnagAction,
} from './operation-snag-types';
import {
  snagIds,
  snagPreparation,
  snagReceiptFor,
} from './operation-snag.test-fixtures';
function original(
  operation: OperationSnagAction = 'snag_create',
  status: 'draft' | 'review' | 'done' = 'draft',
) {
  const prepared = snagPreparation(operation);
  return {
    supported: true as const,
    ref: {
      family: 'operation_snag' as const,
      sourceMenu: 'a'.repeat(64),
      ...prepared.identity,
    },
    token: 'b'.repeat(64),
    status,
    target: prepared.command.target,
    values: prepared.values,
    review: prepared.review,
    source: prepared.source,
    submissionId: status === 'draft' ? null : snagIds.submission,
    receipt: status === 'done' ? snagReceiptFor(prepared) : null,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'Exact retained snag',
  };
}
const historyItem = (view: ReturnType<typeof original>) => ({
  id: 'c'.repeat(64),
  status: view.status as 'draft' | 'done',
  target: view.target,
  values: view.values,
  review: view.review,
  source: view.source,
  submissionId: view.submissionId,
  receipt: view.receipt,
  attachments: null,
});
describe.each(OPERATION_SNAG_ACTIONS)('%s protected original', (operation) => {
  it.each(['draft', 'review', 'done'] as const)(
    'preserves the %s record and exact saved evidence',
    async (status) => {
      const input = original(operation, status),
        before = structuredClone(input);
      const view = await decodeProtectedOriginalViewVerified(input, input.ref);
      expect(view).toEqual(before);
      expect(input).toEqual(before);
      const html = renderToStaticMarkup(
        createElement(ProtectedOriginalPanel, {
          view,
          copies: [],
          historyLoaded: false,
          next: null,
          busy: false,
          read: () => {},
          checkReceipt: () => {},
          history: () => {},
        }),
      );
      expect(html).toContain('read-only');
      expect(html.toLowerCase()).toContain('original snag');
      expect(protectedOriginalCurrentLink(input.ref)).not.toContain(
        input.ref.sourceMenu,
      );
    },
  );
  it('looks up the original outcome without mutation or replacement input', async () => {
    const first = original(operation, 'review'),
      done = original(operation, 'done');
    const channel = {
      exchange: vi
        .fn()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce({ ...done, receiptRequested: true }),
    };
    const session = await openProtectedOriginalSession(first.ref, channel);
    await session.checkReceipt();
    expect(session.view.status).toBe('done');
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'checkReceipt']);
    expect(channel.exchange.mock.calls[1]![0]).toEqual({
      action: 'checkReceipt',
      ref: first.ref,
      token: first.token,
    });
    expect(sameProtectedOriginal(first, done)).toBe(true);
    const replaced = {
      ...done,
      values: { ...done.values, project_id: snagIds.vendor },
    };
    expect(sameProtectedOriginal(first, replaced as typeof done)).toBe(false);
  });
  it('verifies immutable completed history and preserves cancelled queued originals without receipts', async () => {
    const done = original(operation, 'done'),
      confirmed = historyItem(done);
    const page = await decodeProtectedOriginalHistoryVerified(
      {
        supported: true,
        ref: done.ref,
        history: { items: [confirmed], nextCursor: null },
      },
      done.ref,
    );
    expect(page.items).toEqual([confirmed]);
    const held = original(operation, 'review'),
      cancelled = { ...historyItem(held), status: 'cancelled' };
    const reply = {
      supported: true,
      ref: held.ref,
      history: { items: [cancelled], nextCursor: null },
    };
    expect(
      (await decodeProtectedOriginalHistoryVerified(reply, held.ref)).items,
    ).toEqual([cancelled]);
    await expect(
      decodeProtectedOriginalHistoryVerified(
        {
          ...reply,
          history: {
            items: [{ ...cancelled, receipt: done.receipt }],
            nextCursor: null,
          },
        },
        held.ref,
      ),
    ).rejects.toThrow();
    await expect(
      decodeProtectedOriginalHistoryVerified(
        {
          ...reply,
          history: {
            items: [{ ...cancelled, review: null, source: null, target: null }],
            nextCursor: null,
          },
        },
        held.ref,
      ),
    ).rejects.toThrow();
  });
});
it('keeps a raw creation readable without a reviewed source, including unfinished Unicode', async () => {
  const input = {
    ...original(),
    values: {
      project_id: snagIds.project,
      title: '  incomplete\ud800',
      description: '  original\n',
      priority: 'undecided',
    },
    review: null,
    source: null,
    target: null,
  };
  expect(await decodeProtectedOriginalViewVerified(input, input.ref)).toEqual(
    input,
  );
  const archived = {
    ...historyItem(original()),
    values: input.values,
    review: null,
    source: null,
    target: null,
    status: 'cancelled',
  };
  expect(
    (
      await decodeProtectedOriginalHistoryVerified(
        {
          supported: true,
          ref: input.ref,
          history: { items: [archived], nextCursor: null },
        },
        input.ref,
      )
    ).items,
  ).toEqual([archived]);
});
it('retains a row-pinned partial assignment review when its raw selection changes', async () => {
  const prior = original('snag_assign');
  const input = {
    ...prior,
    values: { assigned_to: ' unfinished ', vendor_id: '' },
    source: null,
    target: null,
  };
  const view = await decodeProtectedOriginalViewVerified(input, input.ref);
  expect(view.review).toEqual(prior.review);
  expect(view.source).toBeNull();
  expect(view.target).toBeNull();
  await expect(
    decodeProtectedOriginalViewVerified(
      { ...input, ref: { ...input.ref, recordId: snagIds.peer } },
      { ...input.ref, recordId: snagIds.peer },
    ),
  ).rejects.toThrow();
});
it('keeps a record raw draft readable when no current action review can be captured', async () => {
  const input = {
    ...original('snag_assign'),
    values: { assigned_to: '', vendor_id: '' },
    review: null,
    source: null,
    target: null,
  };
  expect(await decodeProtectedOriginalViewVerified(input, input.ref)).toEqual(
    input,
  );
});
it('requires async receipt verification before exposing completed originals', () => {
  const view = original('snag_create', 'done');
  expect(() => decodeProtectedOriginalView(view, view.ref)).toThrow();
});
it.each(['post_handover', 'nonce', 'source', 'title', 'submission'] as const)(
  'rejects changed creation %s evidence',
  async (field) => {
    const input = structuredClone(original('snag_create', 'done'));
    if (
      !input.receipt ||
      input.source.operation !== 'snag_create' ||
      input.review?.operation !== 'snag_create' ||
      !('title' in input.values)
    )
      throw Error('fixture');
    if (field === 'post_handover')
      input.receipt.result.record.post_handover =
        !input.receipt.result.record.post_handover;
    if (field === 'nonce')
      input.receipt.result.postHandoverWitness!.nonce = 'c'.repeat(64);
    if (field === 'source') {
      input.source.base.postHandoverCommitment.sha256 = '0'.repeat(64);
      input.review.base.postHandoverCommitment.sha256 = '0'.repeat(64);
    }
    if (field === 'title') input.values.title = 'replaced';
    if (field === 'submission')
      input.submissionId = snagIds.peer as typeof snagIds.submission;
    await expect(
      decodeProtectedOriginalViewVerified(input, input.ref),
    ).rejects.toThrow();
  },
);
it.each([
  'version',
  'assigned_to',
  'resolution',
  'verification',
  'status',
  'project_id',
] as const)('rejects a changed transition %s result', async (field) => {
  const input = structuredClone(original('snag_closed', 'done'));
  if (!input.receipt) throw Error('fixture');
  const row = input.receipt.result.record;
  if (field === 'version') row.version += 1;
  else if (field === 'assigned_to') row.assigned_to = snagIds.peer;
  else if (field === 'status') row.status = 'reopened';
  else if (field === 'project_id') row.project_id = snagIds.peer;
  else row[field] = 'replacement evidence';
  await expect(
    decodeProtectedOriginalViewVerified(input, input.ref),
  ).rejects.toThrow();
});
it('closes protected data if native authority changes during receipt verification', async () => {
  const first = original('snag_create', 'review'),
    done = original('snag_create', 'done');
  const channel = {
    exchange: vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ ...done, receiptRequested: true }),
    confirmCurrent: vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Error('workspace changed')),
  };
  const session = await openProtectedOriginalSession(first.ref, channel);
  await expect(session.checkReceipt()).rejects.toThrow(/not confirmed/);
  expect(() => session.view).toThrow();
});
it('retains history-only identity without fabricating a live command', async () => {
  const view = {
    ...original(),
    status: 'history',
    target: null,
    values: null,
    review: null,
    source: null,
    submissionId: null,
    receipt: null,
    canCheckReceipt: false,
  };
  expect(await decodeProtectedOriginalViewVerified(view, view.ref)).toEqual(
    view,
  );
  expect(
    decodeProtectedOriginalPage({
      supported: true,
      saved: {
        items: [
          {
            ref: view.ref,
            title: 'Earlier snag',
            status: 'history',
            hasHistory: true,
          },
        ],
        nextCursor: null,
      },
    }).items,
  ).toHaveLength(1);
});
function legacy() {
  const { source: _source, review: _review, ...base } = original();
  void _source;
  void _review;
  return {
    ...base,
    ref: {
      family: 'legacy_snag_record' as const,
      sourceMenu: 'a'.repeat(64),
      projectId: snagIds.project,
      key: snagIds.submission,
    },
    status: 'review',
    target: null,
    values: null,
    submissionId: snagIds.submission,
    receipt: null,
    canRestore: false as const,
    canRequeue: false as const,
    canCheckReceipt: false,
    hasHistory: false,
    legacyInput: {
      section: 'operations',
      values: {
        action: 'snag_verified',
        input: {
          id: snagIds.record.toUpperCase(),
          version: 7,
          verification: '  original evidence  ',
        },
      },
    },
    legacyAcknowledgment: {
      kind: 'stored_legacy_evidence',
      remoteId: null,
      acknowledgedVersion: null,
      receipt: null,
    },
  };
}
it('preserves an actual id-only legacy command without adding project fields or canonical receipt identity', async () => {
  const input = legacy(),
    before = structuredClone(input);
  const view = await decodeProtectedOriginalViewVerified(input, input.ref);
  expect(view.legacyInput).toEqual(before.legacyInput);
  expect(input).toEqual(before);
  expect(view.receipt).toBeNull();
  expect(view.legacyInput).not.toHaveProperty('projectId');
  expect(view.legacyInput).not.toHaveProperty('values.input.project_id');
  expect(protectedOriginalCurrentLink(input.ref)).toBe(
    '/dashboard/operations/project_snags?project=' + snagIds.project,
  );
});
it.each([
  'foreign-project',
  'null-project',
  'missing-id',
  'unknown-action',
  'invented-creation',
  'restore',
  'receipt',
] as const)(
  'holds malformed legacy %s without reclassifying it',
  async (change) => {
    const value = legacy();
    let input: unknown = value;
    if (change === 'foreign-project')
      input = {
        ...value,
        legacyInput: {
          ...value.legacyInput,
          values: {
            ...value.legacyInput.values,
            input: {
              ...value.legacyInput.values.input,
              project_id: snagIds.peer,
            },
          },
        },
      };
    if (change === 'null-project')
      input = {
        ...value,
        legacyInput: {
          ...value.legacyInput,
          values: {
            ...value.legacyInput.values,
            input: { ...value.legacyInput.values.input, project_id: null },
          },
        },
      };
    if (change === 'missing-id')
      input = {
        ...value,
        legacyInput: {
          ...value.legacyInput,
          values: { ...value.legacyInput.values, input: { version: 7 } },
        },
      };
    if (change === 'unknown-action')
      input = {
        ...value,
        legacyInput: {
          ...value.legacyInput,
          values: { ...value.legacyInput.values, action: 'snag_delete' },
        },
      };
    if (change === 'invented-creation')
      input = {
        ...value,
        legacyInput: {
          ...value.legacyInput,
          section: 'operation_create',
          values: {
            action: 'snag_create',
            input: { project_id: snagIds.project },
          },
        },
      };
    if (change === 'restore') input = { ...value, canRestore: true };
    if (change === 'receipt')
      input = { ...value, receipt: original('snag_verified', 'done').receipt };
    await expect(
      decodeProtectedOriginalViewVerified(input, value.ref),
    ).rejects.toThrow();
  },
);
