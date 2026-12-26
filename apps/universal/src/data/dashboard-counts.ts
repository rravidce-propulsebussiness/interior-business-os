export type DashboardCounts = Readonly<{
  leads: number;
  projects: number;
  customers: number;
  drafts: number;
}>;
type Kind = 'record' | 'draft';
type Query = Readonly<{ limit: number; after?: string }>;
type Identity = Readonly<{ id: string }>;
export type DashboardSource = {
  isActive(): boolean;
  can(action: 'record:read' | 'draft:read', module: string): boolean;
  list(module: string, query: Query): Promise<readonly Identity[]>;
  listDrafts(module: string, query: Query): Promise<readonly Identity[]>;
};
const modules = ['leads', 'projects', 'customers'] as const;
const batchSize = 200;

export function dashboardAccess(source: DashboardSource): string {
  return modules
    .map(
      (key) =>
        Number(source.can('record:read', key)) +
        2 * Number(source.can('draft:read', key)),
    )
    .join('');
}

export async function readDashboardCounts(
  source: DashboardSource,
  current: () => boolean,
): Promise<DashboardCounts> {
  const guard = () => {
    if (!current() || !source.isActive())
      throw new Error('Dashboard scope retired');
  };
  const count = async (kind: Kind, module: string): Promise<number> => {
    guard();
    const action = kind === 'record' ? 'record:read' : 'draft:read';
    if (!source.can(action, module)) return 0;
    let after: string | undefined;
    let total = 0;
    for (;;) {
      guard();
      if (!source.can(action, module))
        throw new Error('Dashboard access changed');
      const query = { limit: batchSize, after };
      const rows = await (kind === 'record'
        ? source.list(module, query)
        : source.listDrafts(module, query));
      guard();
      if (!source.can(action, module))
        throw new Error('Dashboard access changed');
      if (rows.length > batchSize) throw new Error('Invalid dashboard page');
      for (const row of rows) {
        if (!row.id || (after !== undefined && row.id <= after))
          throw new Error('Invalid dashboard page progression');
        after = row.id;
        total++;
      }
      if (rows.length < batchSize) return total;
    }
  };
  guard();
  const access = dashboardAccess(source);
  const counts = { leads: 0, projects: 0, customers: 0, drafts: 0 };
  for (const moduleKey of modules) {
    counts[moduleKey] = await count('record', moduleKey);
    counts.drafts += await count('draft', moduleKey);
  }
  guard();
  if (dashboardAccess(source) !== access)
    throw new Error('Dashboard access changed');
  return Object.freeze(counts);
}

type Entry = {
  access: string;
  generation: number;
  value: DashboardCounts | null;
  pending: Promise<DashboardCounts>;
};
// Cache only counts, never business records. The store object is the ownership
// boundary; generations invalidate cached values and unfinished scans.
export function createDashboardCountCache() {
  const entries = new WeakMap<DashboardSource, Entry>();
  return {
    peek(source: DashboardSource, generation: number, current: () => boolean) {
      const entry = entries.get(source);
      return current() &&
        source.isActive() &&
        entry?.generation === generation &&
        entry.access === dashboardAccess(source)
        ? entry.value
        : null;
    },
    load(
      source: DashboardSource,
      generation: number,
      current: () => boolean,
    ): Promise<DashboardCounts> {
      if (!current() || !source.isActive())
        return Promise.reject(new Error('Dashboard scope retired'));
      const existing = entries.get(source);
      const access = dashboardAccess(source);
      if (existing?.generation === generation && existing.access === access)
        return existing.pending;
      const entry: Entry = {
        access,
        generation,
        value: null,
        pending: Promise.resolve().then(async () => {
          const valid = () => current() && entries.get(source) === entry;
          try {
            const counts = await readDashboardCounts(source, valid);
            if (!valid() || !source.isActive())
              throw new Error('Dashboard scope retired');
            if (dashboardAccess(source) !== access)
              throw new Error('Dashboard access changed');
            entry.value = counts;
            return counts;
          } catch (error) {
            if (entries.get(source) === entry) entries.delete(source);
            throw error;
          }
        }),
      };
      entries.set(source, entry);
      return entry.pending;
    },
  };
}
