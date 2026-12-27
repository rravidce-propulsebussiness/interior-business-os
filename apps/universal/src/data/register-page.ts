type Identified = Readonly<{ id: string }>;
type Query = Readonly<{
  search?: string;
  limit?: number;
  offset?: number;
  includeDrafts?: boolean;
}>;
type SourceQuery = Query & Readonly<{ after?: string }>;
type Source<D extends Identified, R extends Identified> = {
  listDrafts(module: string, query: SourceQuery): Promise<D[]>;
  list(module: string, query: SourceQuery): Promise<R[]>;
  getDraft(module: string, id: string): Promise<D | null>;
};
export type RegisterEntry<D extends Identified, R extends Identified> =
  { kind: 'draft'; row: D } | { kind: 'record'; row: R };

// SQLite and IndexedDB return rows in ascending order by the same ASCII ID.
function isAscendingPage(rows: readonly Identified[], after?: string): boolean {
  let previous = after;
  for (const { id } of rows) {
    if (
      typeof id !== 'string' ||
      !id ||
      (previous !== undefined && id <= previous)
    )
      return false;
    previous = id;
  }
  return true;
}

// Drafts take precedence across the entire register, not just the current page.
// Use a single authorized page for read-only lists; merge editable drafts with
// confirmed records in bounded ID-keyset batches, never two independent offsets.
// Callers invalidate the query when the workspace owner or durable generation changes.
export async function readRegisterPage<
  D extends Identified,
  R extends Identified,
>(
  source: Source<D, R>,
  module: string,
  query: Query & { onlyDraftsMatching?: (row: D) => boolean } = {},
  current: () => boolean = () => true,
): Promise<{ rows: RegisterEntry<D, R>[]; hasMore: boolean }> {
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 25;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (query.search?.length ?? 0) > 500 ||
    (query.includeDrafts === false && query.onlyDraftsMatching !== undefined)
  ) {
    throw Error('Invalid register pagination');
  }
  const check = () => {
    if (!current()) throw Error('Register query retired');
  };
  if (query.includeDrafts === false) {
    // The store applies authorization and search before its logical offset.
    // Request one extra row to detect the next page without rescanning the
    // visible prefix through multiple separately serialized local reads.
    check();
    const page = await source.list(module, {
      search: query.search,
      offset,
      limit: limit + 1,
    });
    check();
    if (page.length > limit + 1 || !isAscendingPage(page))
      throw Error('Invalid confirmed page');
    return {
      rows: page.slice(0, limit).map((row) => ({ kind: 'record', row })),
      hasMore: page.length > limit,
    };
  }
  const rows: RegisterEntry<D, R>[] = [];
  const seen = new Set<string>();
  let visible = 0;
  const take = (entry: RegisterEntry<D, R>) => {
    seen.add(entry.row.id);
    if (visible++ >= offset) rows.push(entry);
    return rows.length > limit;
  };
  const result = () => ({
    rows: rows.slice(0, limit),
    hasMore: rows.length > limit,
  });
  const batch = 50;
  let after: string | undefined;
  for (;;) {
    check();
    const page = await source.listDrafts(module, {
      search: query.search,
      limit: batch,
      after,
    });
    check();
    if (page.length > batch) throw Error('Invalid draft page size');
    if (!isAscendingPage(page, after))
      throw Error('Invalid draft page progression');
    for (const row of page) {
      if (
        (!query.onlyDraftsMatching || query.onlyDraftsMatching(row)) &&
        take({ kind: 'draft', row })
      )
        return result();
    }
    if (page.length < batch) break;
    after = page.at(-1)!.id;
  }
  if (query.onlyDraftsMatching) return result();
  after = undefined;
  for (;;) {
    check();
    const page = await source.list(module, {
      search: query.search,
      limit: batch,
      after,
    });
    check();
    if (page.length > batch) throw Error('Invalid confirmed page size');
    if (!isAscendingPage(page, after))
      throw Error('Invalid confirmed page progression');
    for (const row of page) {
      if (seen.has(row.id)) continue;
      // A changed draft may not match the search, but must still shadow its old record.
      check();
      const draft = await source.getDraft(module, row.id);
      check();
      if (draft) continue;
      if (take({ kind: 'record', row })) return result();
    }
    if (page.length < batch) break;
    after = page.at(-1)!.id;
  }
  return result();
}
