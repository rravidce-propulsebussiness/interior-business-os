import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeProtectedOriginalView,
  decodeProtectedOriginalViewVerified,
  decodeProtectedOriginalHistory,
  decodeProtectedOriginalHistoryVerified,
  decodeProtectedOriginalPage,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
} from '../protected-original-model';
import { ProtectedOriginalPanel } from '../protected-original-reader';
import { openProtectedOriginalSession } from '../protected-original-session';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  type OperationStockAction,
} from './operation-stock-types';
import { newOperationStockForm } from './operation-stock-form';
import {
  stockIds,
  stockPreparation,
  stockReceiptFor,
} from './operation-stock.test-fixtures';

function original(
  operation: OperationStockAction = 'stock_transfer',
  status: 'draft' | 'review' | 'done' = 'draft',
  projectId: string | null = stockIds.project,
) {
  const prepared = stockPreparation(operation, projectId);
  return {
    supported: true as const,
    ref: {
      family: 'operation_stock' as const,
      sourceMenu: 'a'.repeat(64),
      ...prepared.identity,
    },
    token: 'b'.repeat(64),
    status,
    target: prepared.command.target,
    values: prepared.values,
    review: prepared.review,
    source: prepared.source,
    submissionId: status === 'draft' ? null : stockIds.submission,
    receipt:
      status === 'done'
        ? stockReceiptFor(prepared.command, prepared.source)
        : null,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'Exact retained stock',
  };
}
const archive = (view: ReturnType<typeof original>) => ({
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
const history = (
  view: ReturnType<typeof original>,
  item: unknown = archive(view),
) => ({
  supported: true,
  ref: view.ref,
  history: { items: [item], nextCursor: null },
});

describe.each(OPERATION_STOCK_ACTIONS)('%s protected original', (operation) => {
  it.each(['draft', 'review', 'done'] as const)(
    'retains and renders the exact %s original',
    async (status) => {
      const input = original(operation, status),
        before = structuredClone(input);
      const view = await decodeProtectedOriginalViewVerified(input, input.ref);
      expect(view).toEqual(before);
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
      expect(html).toContain('Original stock source');
      expect(html).toContain('read-only');
      expect(input).toEqual(before);
      const link = protectedOriginalCurrentLink(input.ref);
      expect(link).toContain('?project=' + stockIds.project);
      expect(link).not.toContain(input.ref.sourceMenu);
      expect(link).not.toContain('draft=');
    },
  );
  it('looks up the original result without resubmitting or replacing its frozen input', async () => {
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
    expect(channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'checkReceipt',
    ]);
    expect(channel.exchange.mock.calls[1]![0]).toEqual({
      action: 'checkReceipt',
      ref: first.ref,
      token: first.token,
    });
    expect(sameProtectedOriginal(first, done)).toBe(true);
    done.values.reason += ' changed';
    expect(sameProtectedOriginal(first, done)).toBe(false);
  });
  it('verifies immutable receipts in history and retains a cancelled queued identity', async () => {
    const done = original(operation, 'done');
    expect(
      (await decodeProtectedOriginalHistoryVerified(history(done), done.ref))
        .items,
    ).toEqual([archive(done)]);
    const first = original(operation, 'review'),
      item = { ...archive(first), status: 'cancelled' };
    expect(
      (
        await decodeProtectedOriginalHistoryVerified(
          history(first, item),
          first.ref,
        )
      ).items[0],
    ).toEqual(item);
    expect(item.submissionId).toBe(stockIds.submission);
    for (const bad of [
      { ...item, receipt: done.receipt },
      { ...item, source: null, target: null, review: null },
    ])
      await expect(
        decodeProtectedOriginalHistoryVerified(history(first, bad), first.ref),
      ).rejects.toThrow();
  });
});

it.each(OPERATION_STOCK_COMPANY_ACTIONS)(
  'keeps null company scope for %s in exact receipt recovery',
  async (operation) => {
    const input = original(operation, 'done', null),
      view = await decodeProtectedOriginalViewVerified(input, input.ref);
    expect(view.ref).toMatchObject({ projectId: null });
    expect(view.values).toHaveProperty('project_id', '');
    expect(protectedOriginalCurrentLink(input.ref)).toBe(
      '/dashboard/operations/command/' + operation + '?scope=company',
    );
    expect(
      (await decodeProtectedOriginalHistoryVerified(history(input), input.ref))
        .items[0]!.values,
    ).toHaveProperty('project_id', '');
  },
);
it('preserves incomplete raw numbers, dates, Unicode and a separate previously selected source', async () => {
  const prepared = original('stock_count'),
    values = {
      ...newOperationStockForm('stock_count', stockIds.project),
      physical_quantity: '  000.00unfinished ',
      movement_date: '2026-',
      reason: '  Original \ud800\n🧱 text  ',
    };
  const raw = { ...prepared, values, target: null, source: null, review: null };
  expect(await decodeProtectedOriginalViewVerified(raw, raw.ref)).toEqual(raw);
  const withOldReview = { ...raw, review: prepared.review };
  expect(
    (await decodeProtectedOriginalViewVerified(withOldReview, raw.ref)).review,
  ).toEqual(prepared.review);
  const cancelled = {
    ...archive(prepared),
    values,
    target: null,
    source: null,
    review: null,
    status: 'cancelled',
  };
  expect(
    (
      await decodeProtectedOriginalHistoryVerified(
        history(prepared, cancelled),
        prepared.ref,
      )
    ).items[0],
  ).toEqual(cancelled);
});
it('requires asynchronous document verification for every completed stock original', () => {
  const view = original('stock_transfer', 'done');
  expect(() => decodeProtectedOriginalView(view, view.ref)).toThrow();
  expect(() =>
    decodeProtectedOriginalHistory(history(view), view.ref),
  ).toThrow();
});
it.each([
  'document',
  'witness',
  'source',
  'raw',
  'submission',
  'movement',
  'effects',
] as const)(
  'rejects altered %s evidence without exposing a completed result',
  async (field) => {
    const input = original('stock_transfer', 'done');
    if (!input.receipt) throw Error('fixture');
    if (field === 'document')
      input.receipt.result.record.document_snapshot.reason += ' changed';
    if (field === 'witness')
      input.receipt.result.documentWitness!.nonce = 'f'.repeat(64);
    if (field === 'source') {
      if (
        !input.source.base.documentCommitment ||
        !input.review ||
        !input.review.base.documentCommitment
      )
        throw Error('fixture');
      input.source.base.documentCommitment.sha256 = '0'.repeat(64);
      input.review.base.documentCommitment.sha256 = '0'.repeat(64);
    }
    if (field === 'raw') input.values.reason += ' changed';
    if (field === 'submission') input.submissionId = stockIds.preparation;
    if (field === 'movement')
      input.receipt.result.movements[0]!.quantity = '-1.000000';
    if (field === 'effects') input.receipt.result.effects.countRecorded = true;
    await expect(
      decodeProtectedOriginalViewVerified(input, input.ref),
    ).rejects.toThrow();
  },
);
it('closes receipt recovery when native generation changes during asynchronous checking', async () => {
  const first = original('stock_count', 'review'),
    done = original('stock_count', 'done');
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
  expect(channel.exchange).toHaveBeenCalledTimes(2);
});
it('keeps a history-only company identity without manufacturing a live preparation', async () => {
  const view = {
    ...original('stock_transfer', 'draft', null),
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
            title: 'Older company stock',
            status: 'history',
            hasHistory: true,
          },
        ],
        nextCursor: null,
      },
    }).items,
  ).toHaveLength(1);
});

it.each([stockIds.project, null])(
  'retains staged legacy scope %s with its independent row and command keys',
  async (projectId) => {
    const command = {
      idempotency_key: stockIds.submission,
      reason: '  Exact legacy reason  ',
      quantity: '0002.500000',
      ...(projectId ? { project_id: projectId } : {}),
    };
    const input = {
      ...original(),
      ref: {
        family: 'legacy_stock_record' as const,
        sourceMenu: 'a'.repeat(64),
        projectId,
        key: stockIds.preparation,
      },
      status: 'review',
      target: null,
      values: null,
      submissionId: stockIds.preparation,
      receipt: null,
      attachments: null,
      source: undefined,
      review: undefined,
      canRestore: false as const,
      canRequeue: false as const,
      canCheckReceipt: false,
      hasHistory: false,
      legacyInput: {
        section: 'operations',
        projectId,
        values: { action: 'stock_transfer', input: command },
      },
      legacyAcknowledgment: {
        kind: 'stored_legacy_evidence',
        remoteId: null,
        acknowledgedVersion: null,
        receipt: null,
      },
    };
    const before = structuredClone(input),
      view = await decodeProtectedOriginalViewVerified(input, input.ref);
    expect(view).toEqual(before);
    expect(view.submissionId).not.toBe(
      view.legacyInput!.values.input.idempotency_key,
    );
    for (const invalid of [
      { ...input, canCheckReceipt: true },
      { ...input, canRequeue: true },
      {
        ...input,
        legacyInput: {
          ...input.legacyInput,
          values: {
            ...input.legacyInput.values,
            input: { ...command, idempotency_key: 'bad' },
          },
        },
      },
      {
        ...input,
        legacyInput: {
          ...input.legacyInput,
          values: {
            ...input.legacyInput.values,
            input: { ...command, project_id: stockIds.actor },
          },
        },
      },
      ...(projectId
        ? [
            {
              ...input,
              legacyInput: {
                ...input.legacyInput,
                values: {
                  ...input.legacyInput.values,
                  input: { ...command, project_id: null },
                },
              },
            },
          ]
        : [
            {
              ...input,
              legacyInput: {
                ...input.legacyInput,
                values: {
                  ...input.legacyInput.values,
                  action: 'stock_consumption',
                },
              },
            },
          ]),
    ])
      await expect(
        decodeProtectedOriginalViewVerified(invalid, input.ref),
      ).rejects.toThrow();
    expect(input).toEqual(before);
  },
);
