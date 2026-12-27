import { expect, it } from 'vitest';
import { collectRegister } from '../app/dashboard/operations/collect-register';

it('paginates a complete scoped register and excludes unrelated fields', async () => {
  const rows = Array.from({ length: 52 }, (_, i) => ({
    id: String(i),
    description: 'Synthetic',
    secret: 'private',
    notes: { private: true },
  }));
  const records = await collectRegister(async (page) => ({
    page,
    total: rows.length,
    rows: rows.slice((page - 1) * 25, page * 25),
  }));
  expect(records).toHaveLength(52);
  expect(records[51]).toEqual({ id: '51', description: 'Synthetic' });
});

it('never reconciles a truncated or shifted register as deletions', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: String(i) }));
  for (const total of [1, 26, 50, 501]) {
    await expect(
      collectRegister(async (page) => ({ page, total, rows })),
    ).rejects.toThrow();
  }
  await expect(
    collectRegister(async (page) => ({
      page,
      total: 26,
      rows: page === 1 ? rows : [],
    })),
  ).rejects.toThrow();
  await expect(
    collectRegister(async (page) => ({
      page,
      total: page === 1 ? 26 : 25,
      rows: page === 1 ? rows : [],
    })),
  ).rejects.toThrow();
});

it('preserves ordered results past the former 500-row boundary', async () => {
  const rows = Array.from({ length: 1026 }, (_, i) => ({ id: String(i) }));
  let active = 0,
    peak = 0;
  expect(
    await collectRegister(async (page) => {
      active++;
      peak = Math.max(active, peak);
      await Promise.resolve();
      active--;
      return {
        page,
        total: rows.length,
        rows: rows.slice((page - 1) * 25, page * 25),
      };
    }),
  ).toEqual(rows);
  expect(peak).toBe(4);
});
