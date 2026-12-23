import { describe, expect, it, vi } from 'vitest';
import { savedReportBodies } from '../app/dashboard/reports/saved-reports';
import { snapshotCsv } from '../app/dashboard/reports/snapshot-csv';

const entry = {
  id: 'one',
  kind: 'crm' as const,
  createdAt: '2026-12-22T00:00:00Z',
};
const doc = (id: string, note = 'Saved') => ({
  id,
  kind: entry.kind,
  created_at: entry.createdAt,
  data: {
    kind: entry.kind,
    filters: {},
    page: 1,
    generated_at: entry.createdAt,
    total: 1,
    rows: [{ note }],
    commercial: { hidden: true },
  },
});
describe('mobile report snapshots', () => {
  it('does not fetch snapshots without both permissions', async () => {
    const read = vi.fn(async (id: string) => doc(id));
    expect(await savedReportBodies([entry], ['crm'], false, read)).toEqual([]);
    expect(await savedReportBodies([entry], ['sales'], true, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
  it('includes only the columns and tables used by the view', async () => {
    const saved = await savedReportBodies([entry], ['crm'], true, async (id) =>
      doc(id),
    );
    expect(saved[0]).toMatchObject({
      snapshot: { id: 'one', data: { rows: [{ note: 'Saved' }] } },
    });
    expect(saved[0]).not.toHaveProperty('snapshot.data.commercial');
  });
  it('drops inaccessible, inconsistent and oversized bodies without substituting another report', async () => {
    const list = ['denied', 'id', 'kind', 'date', 'oversize', 'extra'].map(
      (id) => ({ ...entry, id }),
    );
    const read = vi.fn(async (id: string) => {
      if (id === 'denied') throw Error('Forbidden');
      if (id === 'id') return doc('other');
      if (id === 'kind') return { ...doc(id), kind: 'sales' as const };
      if (id === 'date') return { ...doc(id), created_at: 'changed' };
      return doc(id, 'ద'.repeat(100000));
    });
    expect(await savedReportBodies(list, ['crm'], true, read)).toEqual(
      list.slice(0, 5),
    );
    expect(read).toHaveBeenCalledTimes(5);
  });
  it('caps total storage without truncating a row', async () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...entry, id }));
    const saved = await savedReportBodies(list, ['crm'], true, async (id) =>
      doc(id, 'x'.repeat(240000)),
    );
    expect(saved.filter((row) => 'snapshot' in row)).toHaveLength(3);
    expect(saved.slice(3)).toEqual(list.slice(3));
  });
  it('keeps nested values, quotes and spreadsheet formula protection', () => {
    expect(
      snapshotCsv([
        { name: '=1+1', detail: { text: 'test' } },
        { name: 'line "2"', detail: null },
      ]),
    ).toBe(
      '\uFEFF"name","detail"\r\n"\'=1+1","{""text"":""test""}"\r\n"line ""2""",""',
    );
    expect(snapshotCsv([])).toBe('\uFEFF');
  });
});
