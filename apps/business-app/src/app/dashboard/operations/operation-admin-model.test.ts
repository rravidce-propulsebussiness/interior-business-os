import { describe, expect, it } from 'vitest';
import {
  OPERATION_ADMIN_ACTIONS,
  operationAdminSeed,
  operationAdminInput,
  operationAdminReceiptMatches,
  parseOperationAdminRaw,
  type OperationAdminContext,
} from './operation-admin-model';
const org = 'a0000000-0000-4000-8000-000000000001',
  actor = 'a0000000-0000-4000-8000-000000000002',
  project = 'a0000000-0000-4000-8000-000000000003',
  record = 'a0000000-0000-4000-8000-000000000004',
  submission = 'a0000000-0000-4000-8000-000000000005';
const context = (
  operation: OperationAdminContext['operation'],
): OperationAdminContext => ({
  organizationId: org,
  actorId: actor,
  operation,
  projectId: operation === 'save_project_execution_members' ? project : null,
  target: { recordId: null, version: 0, source: 'a'.repeat(64) },
  record: null,
  choices: { projects: [], members: [], vendors: [] },
  access: { schemaVersion: 1, view: true, complete: true, submit: true },
});
describe('retained operation administration', () => {
  it.each(OPERATION_ADMIN_ACTIONS)(
    'retains incomplete raw preparation for %s',
    (action) => {
      const seed = operationAdminSeed(context(action));
      expect(parseOperationAdminRaw(action, seed)).toEqual(seed);
      expect(() =>
        parseOperationAdminRaw(action, { ...seed, untrusted: 'extra' }),
      ).toThrow();
      expect(() =>
        parseOperationAdminRaw(action, { ...seed, active: 'true' }),
      ).toThrow();
    },
  );
  it('keeps incomplete checklist rows without admitting them as canonical submissions', () => {
    const c = context('save_inspection_templates'),
      raw = operationAdminSeed(c);
    raw.checklist = [
      { key: ' typed key ', label: '  unfinished\n', required: true },
    ];
    expect(parseOperationAdminRaw(c.operation, raw)).toEqual(raw);
    expect(() =>
      operationAdminInput({
        operation: c.operation,
        projectId: null,
        target: c.target,
        values: raw,
      }),
    ).toThrow();
  });
  it('retains exact Unicode without accepting malformed surrogate replacement', () => {
    const c = context('save_inventory_locations'),
      raw = operationAdminSeed(c);
    raw.notes = ' padding 😀 తెలుగు ';
    expect(parseOperationAdminRaw(c.operation, raw).notes).toBe(raw.notes);
    for (const notes of ['\ud800', '\udfff', 'unfinished\0text']) {
      expect(parseOperationAdminRaw(c.operation, { ...raw, notes }).notes).toBe(
        notes,
      );
      expect(() =>
        operationAdminInput({
          operation: c.operation,
          projectId: null,
          target: c.target,
          values: { ...raw, name: 'Store', kind: 'warehouse', notes },
        }),
      ).toThrow();
    }
  });
  it('keeps immutable record version outside editable form fields', () => {
    const c = context('save_inventory_locations');
    c.target = { recordId: record, version: 4, source: 'b'.repeat(64) };
    const raw = operationAdminSeed(c);
    Object.assign(raw, { name: '  Store A  ', kind: 'warehouse', notes: '' });
    expect(
      operationAdminInput({
        operation: c.operation,
        projectId: null,
        target: c.target,
        values: raw,
      }),
    ).toEqual({
      id: record,
      version: 4,
      name: '  Store A  ',
      kind: 'warehouse',
      active: true,
      notes: '',
      site_project_id: null,
    });
    expect(() =>
      parseOperationAdminRaw(c.operation, { ...raw, version: 99 }),
    ).toThrow();
  });
  it('keeps a literal Unicode escape as text while holding actual NUL', () => {
    const c = context('save_inventory_locations');
    const command = {
      operation: c.operation,
      projectId: null,
      target: c.target,
      values: {
        ...operationAdminSeed(c),
        name: 'Warehouse',
        kind: 'warehouse',
        notes: 'Literal \\u0000 text',
      },
    };
    expect(operationAdminInput(command).notes).toBe('Literal \\u0000 text');
    expect(() =>
      operationAdminInput({
        ...command,
        values: { ...command.values, notes: 'Actual \u0000 text' },
      }),
    ).toThrow();
  });
  it('rejects cross-project member preparation', () => {
    const c = context('save_project_execution_members'),
      values = operationAdminSeed(c);
    values.user_id = actor;
    values.project_id = record;
    expect(() =>
      operationAdminInput({
        operation: c.operation,
        projectId: project,
        target: c.target,
        values,
      }),
    ).toThrow();
  });
  it('binds exact receipts to the actor, company, submission, raw original and physical version', () => {
    const c = context('save_handover_templates'),
      values = operationAdminSeed(c);
    values.name = 'Template';
    values.checklist = [{ key: 'keys', label: 'Keys', required: true }];
    const command = {
      operation: c.operation,
      projectId: null,
      target: c.target,
      values,
    };
    const receipt = {
      ok: true,
      organizationId: org,
      actorId: actor,
      submissionId: submission,
      ...command,
      result: {
        entity: 'handover_templates',
        id: record,
        version: 1,
        record: {
          id: record,
          organization_id: org,
          version: 1,
          ...operationAdminInput(command),
        },
      },
    };
    expect(
      operationAdminReceiptMatches(
        receipt,
        command,
        submission,
        `${actor}:${org}`,
      ),
    ).toBe(true);
    for (const mutation of [
      { actorId: record },
      { submissionId: record },
      { values: { ...values, name: 'Other' } },
      { result: { ...receipt.result, version: 2 } },
      { result: { ...receipt.result, version: 1.5 } },
      {
        result: {
          ...receipt.result,
          record: { ...receipt.result.record, name: 'Substituted' },
        },
      },
    ])
      expect(
        operationAdminReceiptMatches(
          { ...receipt, ...mutation },
          command,
          submission,
          `${actor}:${org}`,
        ),
      ).toBe(false);
  });
});
