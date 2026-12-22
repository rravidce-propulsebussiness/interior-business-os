import { describe, expect, it } from 'vitest';
import { recordChanges, recordInventory } from './mobile-records';
describe('mobile record transfers', () => {
  it('sends only edits, inserts and removals across page reordering', () => {
    const props = {
      nested: {
        leads: Array.from({ length: 3000 }, (_, id) => ({ id, amount: id })),
      },
    };
    const first = recordChanges('a', 'leads', { props }, []);
    const versions = first.batches[0]!.order as string[];
    const leads = props.nested.leads.slice(1).reverse();
    leads[0] = { id: 2999, amount: 4000 };
    leads.push({ id: 3000, amount: 0 });
    const next = recordChanges(
      'a',
      'leads',
      { props: { nested: { leads } } },
      versions,
    );
    expect(Object.keys(next.changes)).toHaveLength(2);
    expect(next.removed).toEqual([0, 2999]);
    expect(next.batches[0]!.order[1]).toBe(2998);
    expect(
      Object.keys(recordChanges('b', 'leads', { props }, versions).changes),
    ).toHaveLength(3000);
    expect(
      Object.keys(recordChanges('a', 'projects', { props }, versions).changes),
    ).toHaveLength(3000);
    expect(
      recordChanges('a', 'leads', { props: {} }, versions).removed,
    ).toHaveLength(3000);
  });
  it('bounds the caller inventory', () => {
    expect(recordInventory(['bad'])).toBeNull();
    expect(recordInventory(Array(12001).fill('a'.repeat(64)))).toBeNull();
    expect(recordInventory([])).toEqual([]);
  });
});
