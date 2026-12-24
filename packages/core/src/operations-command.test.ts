import { describe, expect, it } from 'vitest';
import { parseOperationCommand } from './operations-command';

const id = '00000000-0000-4000-8000-000000000001';
describe('operational command boundaries', () => {
  const input = {
    project_id: id,
    lot_id: id,
    source_location_id: id,
    quantity: '0.125000',
    reason: 'Installed',
    idempotency_key: id,
  };
  it('preserves exact decimal quantities and rejects numeric JSON quantities', () => {
    expect(
      parseOperationCommand({ action: 'stock_consumption', input }).input
        .quantity,
    ).toBe('0.125000');
    expect(() =>
      parseOperationCommand({
        action: 'stock_consumption',
        input: { ...input, quantity: 0.125 },
      }),
    ).toThrow();
  });
  it('rejects caller supplied ownership and permission overrides', () => {
    for (const extra of [
      { organization_id: id },
      { permission: 'inventory.adjust' },
      { cost: '100' },
    ])
      expect(() =>
        parseOperationCommand({
          action: 'stock_consumption',
          input: { ...input, ...extra },
        }),
      ).toThrow();
  });
  it('requires a positive exact command version without applying quantity limits to versions', () => {
    const milestone = {
      action: 'milestone_progress',
      input: {
        id,
        version: 1000001,
        status: 'in_progress',
        completion_percentage: '25.125000',
      },
    };
    expect(parseOperationCommand(milestone).input.version).toBe(1000001);
    for (const version of [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER])
      expect(() =>
        parseOperationCommand({
          ...milestone,
          input: { ...milestone.input, version },
        }),
      ).toThrow();
  });
  it('validates every nested approval item and bounds batch sizes', () => {
    const command = {
      action: 'request_approve',
      input: { id, version: 1, items: [{ id, approved_quantity: '2.5' }] },
    };
    expect(parseOperationCommand(command).definition.permission).toBe(
      'material_issue.approve',
    );
    expect(() =>
      parseOperationCommand({
        ...command,
        input: {
          ...command.input,
          items: [{ id, approved_quantity: '2', organization_id: id }],
        },
      }),
    ).toThrow();
    expect(() =>
      parseOperationCommand({
        ...command,
        input: {
          ...command.input,
          items: Array(101).fill(command.input.items[0]),
        },
      }),
    ).toThrow();
  });

  it('keeps the existing task form contract and exact text in the fixed task-progress definition', () => {
    const input = {
      id,
      version: 7,
      status: 'in_progress',
      completion_percentage: '025.125000',
      reason: ' Original text ',
    };
    const result = parseOperationCommand({ action: 'task_progress', input });
    expect(result.input).toEqual(input);
    expect(result.definition).toMatchObject({
      permission: 'task.manage',
      group: 'task',
      operation: 'task',
      entity: 'project_tasks',
    });
    expect(
      parseOperationCommand({
        action: 'task_progress',
        input: {
          ...input,
          status: 'blocked',
          completion_percentage: '100',
          reason: '',
        },
      }).input.status,
    ).toBe('blocked');
    expect(
      parseOperationCommand({
        action: 'task_progress',
        input: {
          ...input,
          status: 'done',
          completion_percentage: '25',
          reason: '',
        },
      }).input.completion_percentage,
    ).toBe('25');
    for (const change of [
      { completion_percentage: '100.000001' },
      { status: 'cancelled', completion_percentage: '100' },
      { reason: 'x'.repeat(3001) },
      { complete: true },
      { reason: undefined },
    ])
      expect(() =>
        parseOperationCommand({
          action: 'task_progress',
          input: { ...input, ...change },
        }),
      ).toThrow();
  });

  it('keeps the original snag creation normalization and UTF-16 field boundaries in the command directory', () => {
    const input = {
      project_id: id,
      title: '\u00a0' + '😀'.repeat(100) + '\n',
      description: '  Exact description\nSecond line  ',
      priority: 'low',
    };
    const result = parseOperationCommand({ action: 'snag_create', input });
    expect(result.input).toEqual({ ...input, title: '😀'.repeat(100) });
    expect(input.title).toBe('\u00a0' + '😀'.repeat(100) + '\n');
    expect(result.definition).toMatchObject({
      permission: 'snag.create',
      group: 'snag',
      operation: 'create',
      entity: 'project_snags',
    });
    expect(
      parseOperationCommand({
        action: 'snag_create',
        input: { ...input, description: '😀'.repeat(1500) },
      }).input.description,
    ).toBe('😀'.repeat(1500));
  });

  it('rejects wider generic limits and hidden fields for the new snag creation entry', () => {
    const input = {
      project_id: id,
      title: 'Door gap',
      description: '',
      priority: 'low',
    };
    for (const change of [
      { title: ' \n\u00a0' },
      { title: '😀'.repeat(101) },
      { description: '😀'.repeat(1500) + 'x' },
      { description: undefined },
      { priority: 'urgent' },
      { area_id: id },
      { due_date: '2026-12-24' },
      { kind: 'snag' },
    ])
      expect(
        () =>
          parseOperationCommand({
            action: 'snag_create',
            input: { ...input, ...change },
          }),
        JSON.stringify(change),
      ).toThrow();
  });
});
