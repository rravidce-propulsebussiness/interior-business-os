// Preserve server ordering without launching an unbounded number of RPCs.
export async function orderedBatches<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
) {
  const values: R[] = [];
  for (let i = 0; i < items.length; i += 4)
    values.push(...(await Promise.all(items.slice(i, i + 4).map(run))));
  return values;
}

type Page<T> = { rows: T[]; total: number; page: number };
export async function completePages<T extends { id?: unknown }>(
  read: (page: number) => Promise<Page<T>>,
  max = 5000,
) {
  const first = await read(1);
  const total = first.total;
  if (!Number.isSafeInteger(total) || total < 0 || total > max)
    throw Error('Invalid mobile register size');
  const rows: T[] = [];
  const seen = new Set<string>();
  function append(part: Page<T>, page: number) {
    if (
      part.page !== page ||
      part.total !== total ||
      part.rows.length !== Math.min(25, total - rows.length)
    )
      throw Error('Register changed during sync');
    for (const row of part.rows) {
      if (typeof row.id !== 'string' || !row.id || seen.has(row.id))
        throw Error('Invalid register record');
      seen.add(row.id);
      rows.push(row);
    }
  }
  append(first, 1);
  for (let start = 2; start <= Math.ceil(total / 25); start += 4) {
    const pages = Array.from(
      { length: Math.min(4, Math.ceil(total / 25) - start + 1) },
      (_, i) => start + i,
    );
    const parts = await Promise.all(pages.map(read));
    parts.forEach((part, i) => append(part, start + i));
  }
  return rows;
}
