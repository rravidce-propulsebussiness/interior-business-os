import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeProtectedOriginalView,
  decodeProtectedOriginalHistory,
  decodeProtectedOriginalPage,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
} from '../protected-original-model';
import { ProtectedOriginalPanel } from '../protected-original-reader';
import { openProtectedOriginalSession } from '../protected-original-session';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import {
  structureId,
  structureIdentity,
  structurePlan,
  structureProject,
  structureReceipt,
  structureSubmission,
  structureView,
} from './operation-structure-ui.test-fixtures';
import type { OperationStructureAction } from './operation-structure-types';
function original(
  operation: OperationStructureAction = 'save_project_tasks',
  status: 'draft' | 'review' | 'done' = 'draft',
  mode: 'record' | 'creation' = 'record',
) {
  const view = structureView(structureIdentity(operation, mode));
  return {
    supported: true as const,
    ref: {
      family: 'operation_structure' as const,
      sourceMenu: 'a'.repeat(64),
      operation,
      projectId: view.projectId,
      planId: view.planId,
      mode,
      recordId: view.recordId,
    },
    token: 'b'.repeat(64),
    status,
    target: view.target,
    values: view.values,
    source: view.source,
    submissionId: status === 'draft' ? null : structureSubmission,
    receipt: status === 'done' ? structureReceipt(view) : null,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'Exact original record only',
  };
}
function legacy(
  family:
    | 'legacy_structure_creation'
    | 'legacy_structure_record' = 'legacy_structure_record',
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done' = 'review',
) {
  return {
    supported: true as const,
    ref: {
      family,
      sourceMenu: 'a'.repeat(64),
      entity: 'project_tasks' as const,
      projectId: structureProject,
      key: structureSubmission,
    },
    token: 'b'.repeat(64),
    status,
    target: null,
    values: null,
    receipt: null,
    attachments: null,
    submissionId: structureSubmission,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: false,
    canRestore: false as const,
    canRequeue: false as const,
    hasHistory: false,
    legacyInput: {
      section:
        family === 'legacy_structure_creation'
          ? 'operation_create'
          : 'operations',
      values: {
        action: 'save_project_tasks',
        input: {
          project_id: structureProject,
          plan_id: structurePlan,
          title: '  Original legacy task  ',
          weight: '0001.0000007',
          planned_start: '2026-02-',
        },
      },
    },
    legacyAcknowledgment:
      status === 'done'
        ? {
            kind: 'stored_legacy_evidence' as const,
            remoteId: structureId(100),
            acknowledgedVersion: 3,
            receipt: { stored: 'legacy only' },
          }
        : null,
    message: 'Stored evidence only',
  };
}
describe('structure originals remain private and immutable across menus', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'retains %s with only its original entity record and field policy',
    (operation) => {
      const view = original(operation),
        decoded = decodeProtectedOriginalView(view, view.ref);
      expect(decoded.source).toEqual(view.source);
      expect(Object.keys(decoded.source!)).toEqual([
        'entity',
        'record',
        'fieldPolicy',
      ]);
      for (const metadata of [
        'choices',
        'plan',
        'draftRevision',
        'keptReferences',
        'target',
      ]) {
        expect(() =>
          decodeProtectedOriginalView(
            { ...view, source: { ...view.source, [metadata]: {} } },
            view.ref,
          ),
        ).toThrow();
      }
      for (const field of [
        'currentSource',
        'currentChoices',
        'managers',
        'templates',
      ])
        expect(() =>
          decodeProtectedOriginalView({ ...view, [field]: [] }, view.ref),
        ).toThrow();
    },
  );
  it('preserves invalid raw dates and decimal strings without exposing current labels or adopting old local creation identity', () => {
    const view = original('save_project_tasks', 'draft', 'creation');
    if (!view.values || !('weight' in view.values)) throw Error();
    view.values.weight = '0001.0000007';
    if (!('planned_start' in view.values)) throw Error();
    view.values.planned_start = '2026-02-';
    expect(decodeProtectedOriginalView(view, view.ref).values).toEqual(
      view.values,
    );
    const link = protectedOriginalCurrentLink(view.ref);
    expect(link).toBe(
      '/dashboard/operations/command/save_project_tasks?project=' +
        structureProject +
        '&plan=' +
        structurePlan,
    );
    expect(link).not.toContain('draft=');
    const html = renderToStaticMarkup(
      createElement(ProtectedOriginalPanel, {
        view: decodeProtectedOriginalView(view, view.ref),
        copies: [],
        historyLoaded: false,
        next: null,
        busy: false,
        read: vi.fn(),
        history: vi.fn(),
        checkReceipt: vi.fn(),
      }),
    );
    expect(html).toContain('0001.0000007');
    expect(html).toContain('2026-02-');
    expect(html).not.toContain('Current eligible member');
    expect(html).not.toContain('Queue');
  });
  it('binds receipt to exact original physical effects and preserves immutable provenance when status changes', () => {
    const pending = original('dependency_remove', 'review'),
      done = original('dependency_remove', 'done');
    expect(sameProtectedOriginal(pending, done)).toBe(true);
    expect(decodeProtectedOriginalView(done, done.ref).receipt).toEqual(
      done.receipt,
    );
    const changed = structuredClone(done);
    if (!changed.receipt || !('title' in changed.receipt.result.record))
      throw Error();
    changed.receipt.result.record.title =
      'Silently changed another physical field';
    expect(() => decodeProtectedOriginalView(changed, changed.ref)).toThrow();
    changed.source.record!.notes = 'Replaced saved source';
    expect(sameProtectedOriginal(done, changed)).toBe(false);
    expect(() =>
      decodeProtectedOriginalView(
        { ...done, ref: { ...done.ref, planId: structureId(999) } },
        done.ref,
      ),
    ).toThrow();
  });
  it('keeps minimal source in every verified done archive and permits history-only null live source', () => {
    const view = original('save_project_tasks', 'done'),
      item = {
        id: 'c'.repeat(64),
        status: 'done',
        target: view.target,
        values: view.values,
        source: view.source,
        submissionId: view.submissionId,
        receipt: view.receipt,
        attachments: null,
      };
    const page = {
      supported: true,
      ref: view.ref,
      history: { items: [item], nextCursor: null },
    };
    expect(
      decodeProtectedOriginalHistory(page, view.ref).items[0]!.source,
    ).toEqual(view.source);
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          ...page,
          history: { items: [{ ...item, source: null }], nextCursor: null },
        },
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalHistory(
        {
          ...page,
          history: { items: [{ ...item, receipt: null }], nextCursor: null },
        },
        view.ref,
      ),
    ).toThrow();
    const only = {
      ...view,
      status: 'history',
      target: null,
      values: null,
      source: null,
      submissionId: null,
      receipt: null,
      canCheckReceipt: false,
    };
    expect(decodeProtectedOriginalView(only, view.ref).source).toBeNull();
    expect(() =>
      decodeProtectedOriginalView({ ...only, source: view.source }, view.ref),
    ).toThrow();
  });
  it.each(['legacy_structure_creation', 'legacy_structure_record'] as const)(
    'preserves provable %s without inventing a canonical target or receipt',
    (family) => {
      for (const status of [
        'draft',
        'pending',
        'sending',
        'review',
        'done',
      ] as const) {
        const view = legacy(family, status),
          decoded = decodeProtectedOriginalView(view, view.ref);
        expect(decoded.legacyInput).toEqual(view.legacyInput);
        expect(decoded.receipt).toBeNull();
        expect(decoded.target).toBeNull();
        expect(
          decodeProtectedOriginalPage({
            supported: true,
            saved: {
              items: [
                {
                  ref: view.ref,
                  title: 'Legacy task',
                  status,
                  hasHistory: false,
                },
              ],
              nextCursor: null,
            },
          }).items,
        ).toHaveLength(1);
        for (const flag of [
          'canCheckReceipt',
          'canRestore',
          'canRequeue',
          'hasHistory',
        ])
          expect(() =>
            decodeProtectedOriginalView({ ...view, [flag]: true }, view.ref),
          ).toThrow();
        expect(() =>
          decodeProtectedOriginalView({ ...view, source: null }, view.ref),
        ).toThrow();
      }
    },
  );
  it('rejects foreign, missing and conflicting legacy project evidence and family/action relabeling', () => {
    const view = legacy();
    const changed = (
      input: Record<string, unknown>,
      section = view.legacyInput.section,
      action = view.legacyInput.values.action,
    ) => ({
      ...view,
      legacyInput: { ...view.legacyInput, section, values: { action, input } },
    });
    expect(() =>
      decodeProtectedOriginalView(
        changed({ project_id: structureId(1000) }),
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        changed({ title: 'Missing project evidence' }),
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        changed(view.legacyInput.values.input, 'operation_create'),
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        changed(
          view.legacyInput.values.input,
          'operations',
          'save_work_packages',
        ),
        view.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...changed({
            ...view.legacyInput.values.input,
            project_id: structureId(1000),
          }),
          legacyInput: {
            ...view.legacyInput,
            projectId: structureProject,
            values: {
              action: 'save_project_tasks',
              input: { project_id: structureId(1000) },
            },
          },
        },
        view.ref,
      ),
    ).toThrow();
  });
  it('after a lost explicit receipt response only rereads the exact original; never mutates or retries dispatch', async () => {
    let current = original('dependency_add', 'review');
    const exchange = vi.fn(async (request: Record<string, unknown>) => {
      if (request.action === 'checkReceipt') {
        current = original('dependency_add', 'done');
        throw Error('lost response');
      }
      return structuredClone(current);
    });
    const session = await openProtectedOriginalSession(current.ref, {
      exchange,
    });
    await expect(session.checkReceipt()).rejects.toThrow();
    await expect(session.checkReceipt()).rejects.toThrow();
    const reopened = await openProtectedOriginalSession(current.ref, {
      exchange,
    });
    expect(reopened.view.receipt).toEqual(current.receipt);
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
});
