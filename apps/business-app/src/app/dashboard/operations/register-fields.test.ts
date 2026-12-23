import { describe, expect, it } from 'vitest';
import { operationsEntitySchema } from '@business-os/core/operations';
import { sections } from './sections';
import { registerFields } from './register-fields';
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
