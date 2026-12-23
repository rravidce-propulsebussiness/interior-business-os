import { describe, expect, it } from 'vitest';
import { operationsEntitySchema } from '@business-os/core/operations';
import { sections } from './sections';
import { registerFields, relatedRecord } from './register-fields';
import { collectRegister, visible } from './collect-register';

describe('saved operations registers', () => {
  it('covers every website operations entity once', () => {
    expect([...sections].sort()).toEqual(
      [...operationsEntitySchema.options].sort(),
    );
  });

  it('limits cost fields to the specific cost register', async () => {
    const read = async () => ({
      rows: [{ id: 'lot', total_cost: '400', currency: 'INR', snapshot: {} }],
      total: 1,
      page: 1,
    });
    const saved = (name: string) =>
      collectRegister(read, new Set([...visible, ...registerFields(name)]));
    expect(await saved('inventory_lots')).toEqual([{ id: 'lot' }]);
    expect(await saved('inventory_lot_costs')).toEqual([
      { id: 'lot', total_cost: '400', currency: 'INR' },
    ]);
    expect(registerFields('constructor')).toEqual([]);
  });
});

it('links only declared relationships with valid record IDs', () => {
  const id = '11111111-1111-4111-8111-111111111119';
  expect(relatedRecord('inventory_movements', 'lot_id', id)).toBe(
    '/dashboard/operations/inventory_lots/' + id,
  );
  expect(relatedRecord('task_dependencies', 'predecessor_id', id)).toBe(
    '/dashboard/operations/project_tasks/' + id,
  );
  expect(relatedRecord('task_dependencies', 'lot_id', id)).toBeNull();
  expect(relatedRecord('inventory_counts', 'lot_id', '../x')).toBeNull();
  expect(relatedRecord('inventory_counts', 'constructor', id)).toBeNull();
});
