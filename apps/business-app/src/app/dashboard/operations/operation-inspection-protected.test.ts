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
  OPERATION_INSPECTION_ACTIONS,
  type OperationInspectionAction,
} from './operation-inspection-types';
import {
  inspectionIds,
  inspectionPreparation,
  inspectionReceiptFor,
} from './operation-inspection.test-fixtures';

function original(
  operation: OperationInspectionAction = 'inspection_create',
  status: 'draft' | 'review' | 'done' = 'draft',
) {
  const prepared = inspectionPreparation(operation);
  return {
    supported: true as const,
    ref: {
      family: 'operation_inspection' as const,
      sourceMenu: 'a'.repeat(64),
      ...prepared.identity,
    },
    token: 'b'.repeat(64),
    status,
    target: prepared.command.target,
    values: prepared.values,
    review: prepared.review,
    source: prepared.source,
    submissionId: status === 'draft' ? null : inspectionIds.submission,
    receipt:
      status === 'done'
        ? inspectionReceiptFor(prepared.command, prepared.source)
        : null,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'Exact retained inspection',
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

describe.each(OPERATION_INSPECTION_ACTIONS)(
  '%s retained original reader',
  (operation) => {
    it.each(['draft', 'review', 'done'] as const)(
      'verifies the exact %s original and renders its frozen source without changing input',
      async (status) => {
        const input = original(operation, status),
          before = structuredClone(input);
        const view = await decodeProtectedOriginalViewVerified(
          input,
          input.ref,
        );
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
        expect(html).toContain('read-only');
        expect(html).toContain('Original inspection source');
        expect(input).toEqual(before);
        expect(protectedOriginalCurrentLink(input.ref)).not.toContain(
          input.ref.sourceMenu,
        );
      },
    );
    it('keeps original receipt lookup separate from command submission and preserves every reviewed input', async () => {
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
      done.values.notes = 'replaced original';
      expect(sameProtectedOriginal(first, done)).toBe(false);
    });
    it('validates retained history through the same immutable receipt path', async () => {
      const view = original(operation, 'done'),
        item = historyItem(view);
      const page = await decodeProtectedOriginalHistoryVerified(
        {
          supported: true,
          ref: view.ref,
          history: { items: [item], nextCursor: null },
        },
        view.ref,
      );
      expect(page.items).toEqual([item]);
    });
    it('preserves a cancelled queued original and its submission ID without allowing receipt evidence or an incomplete command', async () => {
      const view = original(operation, 'review'),
        item = { ...historyItem(view), status: 'cancelled' as const },
        reply = {
          supported: true,
          ref: view.ref,
          history: { items: [item], nextCursor: null },
        },
        before = structuredClone(reply);
      const page = await decodeProtectedOriginalHistoryVerified(
        reply,
        view.ref,
      );
      expect(page.items).toEqual([item]);
      expect(page.items[0]!.submissionId).toBe(inspectionIds.submission);
      expect(reply).toEqual(before);
      await expect(
        decodeProtectedOriginalHistoryVerified(
          {
            ...reply,
            history: {
              ...reply.history,
              items: [
                { ...item, receipt: original(operation, 'done').receipt },
              ],
            },
          },
          view.ref,
        ),
      ).rejects.toThrow(/could not be verified/);
      await expect(
        decodeProtectedOriginalHistoryVerified(
          {
            ...reply,
            history: {
              ...reply.history,
              items: [{ ...item, review: null, source: null, target: null }],
            },
          },
          view.ref,
        ),
      ).rejects.toThrow(/could not be verified/);
    });
  },
);

it('keeps an unfinished creation readable with no reviewed selection or complete command', async () => {
  const prepared = original();
  const raw = {
    project_id: inspectionIds.project,
    template_id: ' unfinished ',
    predecessor_id: '',
    area_id: '',
    work_package_id: '',
    inspector_id: '',
    inspection_date: '2026-',
    notes: '  Exact raw notes  ',
  };
  const input = {
    ...prepared,
    values: raw,
    review: null,
    source: null,
    target: null,
  };
  expect(await decodeProtectedOriginalViewVerified(input, input.ref)).toEqual(
    input,
  );
  const item = {
    ...historyItem(prepared),
    values: raw,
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
          history: { items: [item], nextCursor: null },
        },
        input.ref,
      )
    ).items,
  ).toEqual([item]);
});
it('retains a former selection separately after raw references change', async () => {
  const prepared = original();
  if (!('template_id' in prepared.values)) throw Error('fixture');
  const input = {
    ...prepared,
    values: { ...prepared.values, template_id: '' },
    target: null,
    source: null,
  };
  const view = await decodeProtectedOriginalViewVerified(input, input.ref);
  expect(view.review).toEqual(prepared.review);
  expect(view.target).toBeNull();
});
it('does not expose a completed inspection through a synchronous decoder before witness verification', () => {
  const view = original('inspection_approve', 'done');
  expect(() => decodeProtectedOriginalView(view, view.ref)).toThrow(
    /could not be verified/,
  );
});
it.each(['document', 'witness', 'source', 'raw', 'submission'] as const)(
  'rejects altered approval %s evidence',
  async (field) => {
    const view = original('inspection_approve', 'done');
    const input = structuredClone(view);
    if (
      !input.receipt ||
      !input.source ||
      input.source.operation !== 'inspection_approve'
    )
      throw Error('fixture');
    if (field === 'document')
      input.receipt.result.record.document_snapshot!.notes =
        'Changed approved document';
    if (field === 'witness')
      input.receipt.result.documentWitness!.nonce = 'b'.repeat(64);
    if (field === 'source') {
      input.source.documentCommitment.sha256 = '0'.repeat(64);
      if (input.review?.operation === 'inspection_approve')
        input.review.documentCommitment.sha256 = '0'.repeat(64);
    }
    if (field === 'raw') input.values.notes = 'another command';
    if (field === 'submission')
      input.submissionId =
        inspectionIds.preparation as typeof inspectionIds.submission;
    await expect(
      decodeProtectedOriginalViewVerified(input, input.ref),
    ).rejects.toThrow();
  },
);
it('closes the reader when native authorization changes during asynchronous receipt checking', async () => {
  const first = original('inspection_approve', 'review'),
    done = original('inspection_approve', 'done');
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
  expect(() => session.view).toThrow(/could not be verified/);
  expect(channel.exchange).toHaveBeenCalledTimes(2);
});
it('retains a history-only inspection identity without inventing a live draft', async () => {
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
            title: 'Older inspection',
            status: 'history',
            hasHistory: true,
          },
        ],
        nextCursor: null,
      },
    }).items,
  ).toHaveLength(1);
});
it.each(['legacy_inspection_creation', 'legacy_inspection_record'] as const)(
  'keeps %s raw evidence read-only without manufacturing a canonical receipt',
  async (family) => {
    const input = {
      ...original(),
      ref: {
        family,
        sourceMenu: 'a'.repeat(64),
        projectId: inspectionIds.project,
        key: inspectionIds.submission,
      },
      status: 'review',
      target: null,
      values: null,
      submissionId: inspectionIds.submission,
      receipt: null,
      attachments: null,
      source: undefined,
      review: undefined,
      canRestore: false as const,
      canRequeue: false as const,
      canCheckReceipt: false,
      hasHistory: false,
      legacyInput: {
        section:
          family === 'legacy_inspection_creation'
            ? 'operation_create'
            : 'operations',
        projectId: inspectionIds.project,
        values: {
          action:
            family === 'legacy_inspection_creation'
              ? 'inspection_create'
              : 'inspection_save',
          input: {
            project_id: inspectionIds.project,
            notes: '  Legacy text  ',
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
    const view = await decodeProtectedOriginalViewVerified(input, input.ref);
    expect(view.legacyInput).toEqual(input.legacyInput);
    expect(view.receipt).toBeNull();
    if (family === 'legacy_inspection_creation') {
      const emptyOptionalProject = {
        ...input,
        legacyInput: {
          ...input.legacyInput,
          values: {
            ...input.legacyInput.values,
            input: { ...input.legacyInput.values.input, project_id: null },
          },
        },
      };
      const parsed = await decodeProtectedOriginalViewVerified(
        emptyOptionalProject,
        input.ref,
      );
      expect(parsed.legacyInput).toEqual(emptyOptionalProject.legacyInput);
      expect(parsed.legacyInput?.values.input.project_id).toBeNull();
      await expect(
        decodeProtectedOriginalViewVerified(
          {
            ...emptyOptionalProject,
            legacyInput: {
              ...emptyOptionalProject.legacyInput,
              projectId: undefined,
            },
          },
          input.ref,
        ),
      ).rejects.toThrow(/could not be verified/);
    }
    await expect(
      decodeProtectedOriginalViewVerified(
        { ...input, canCheckReceipt: true },
        input.ref,
      ),
    ).rejects.toThrow();
  },
);

it.each(['inspection_save', 'inspection_approve'] as const)(
  'reads the real id-only legacy %s envelope under its independently proven project without rewriting it',
  async (action) => {
    const ref = {
      family: 'legacy_inspection_record' as const,
      sourceMenu: 'a'.repeat(64),
      projectId: inspectionIds.project,
      key: inspectionIds.submission,
    };
    const source = {
      ...original(),
      ref,
      status: 'review',
      target: null,
      values: null,
      receipt: null,
      attachments: null,
      submissionId: inspectionIds.submission,
      source: undefined,
      review: undefined,
      canRestore: false as const,
      canRequeue: false as const,
      canCheckReceipt: false,
      hasHistory: false,
      legacyAcknowledgment: {
        kind: 'stored_legacy_evidence',
        remoteId: null,
        acknowledgedVersion: null,
        receipt: null,
      },
    };
    for (const id of [
      inspectionIds.inspection,
      'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    ]) {
      const legacyInput = {
        section: 'operations',
        values: {
          action,
          input: {
            id,
            version: 3,
            results: [
              { key: 'finish', result: 'pass', note: '  Original note  ' },
            ],
            notes: '  Original raw text  ',
            ...(action === 'inspection_approve' ? { status: 'passed' } : {}),
          },
        },
      };
      const input = { ...source, legacyInput },
        before = structuredClone(legacyInput);
      const parsed = await decodeProtectedOriginalViewVerified(input, ref);
      expect(parsed.legacyInput).toEqual(before);
      expect(input.legacyInput).toEqual(before);
      for (const changed of [
        { ...legacyInput, projectId: inspectionIds.predecessor },
        {
          ...legacyInput,
          values: {
            ...legacyInput.values,
            input: {
              ...legacyInput.values.input,
              project_id: inspectionIds.predecessor,
            },
          },
        },
        {
          ...legacyInput,
          values: {
            ...legacyInput.values,
            input: { ...legacyInput.values.input, id: 'invalid' },
          },
        },
      ])
        await expect(
          decodeProtectedOriginalViewVerified(
            { ...source, legacyInput: changed },
            ref,
          ),
        ).rejects.toThrow();
    }
  },
);
