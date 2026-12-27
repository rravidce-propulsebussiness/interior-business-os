import { createHash } from 'node:crypto';

export function recordInventory(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > 12000 ||
    value.some(
      (entry) => typeof entry !== 'string' || !/^[0-9a-f]{64}$/.test(entry),
    )
  )
    return null;
  return value;
}

// Send a fresh, authorized ordering and only changed row bodies. No caller
// supplied identifier participates in the database lookup or authorization.
export function recordChanges(
  scope: string,
  moduleName: string,
  options: object,
  previous: string[],
) {
  const cached = new Map(previous.map((key, i) => [key, i]));
  const changes: Record<string, unknown> = Object.create(null);
  const retained = new Set<number>();
  const batches: { path: string[]; order: (number | string)[] }[] = [];
  const view = JSON.parse(JSON.stringify(options));
  function visit(item: Record<string, unknown>, path: string[]) {
    if (path.length > 5) return;
    for (const [field, rows] of Object.entries(item)) {
      const next = [...path, field];
      if (!Array.isArray(rows)) {
        if (rows && typeof rows === 'object')
          visit(rows as Record<string, unknown>, next);
        continue;
      }
      if (
        !rows.length ||
        !rows.every(
          (row) => row && typeof row === 'object' && !Array.isArray(row),
        )
      )
        continue;
      const order = rows.map((row) => {
        const version = createHash('sha256')
          .update(JSON.stringify([scope, moduleName, next, row]))
          .digest('hex');
        const index = cached.get(version);
        if (index !== undefined) {
          retained.add(index);
          return index;
        }
        changes[version] = row;
        return version;
      });
      batches.push({ path: next, order });
      item[field] = [];
    }
  }
  visit(view.props, ['props']);
  return {
    options: view,
    batches,
    changes,
    removed: previous.flatMap((_, i) => (retained.has(i) ? [] : [i])),
  };
}

// Versions are scoped to the authorized query and ordered exactly like the
// encrypted batches. No user data is stored in a process-wide cache.
const WIDTH = 64;
export function blockDigests(keys: string[]) {
  const result: string[] = [];
  for (let i = 0; i < Math.min(12000, keys.length); i += WIDTH) {
    result.push(
      createHash('sha256')
        .update(keys.slice(i, Math.min(i + WIDTH, 12000)).join(''))
        .digest('hex'),
    );
  }
  return result;
}

export function currentVersions(
  scope: string,
  moduleName: string,
  options: object,
) {
  const { batches } = recordChanges(scope, moduleName, options, []);
  return batches.flatMap((batch) => batch.order as string[]).slice(0, 12000);
}

export function expandInventory(blocks: unknown, current: string[]) {
  if (
    !Array.isArray(blocks) ||
    !blocks.length ||
    blocks.length > Math.ceil(12000 / WIDTH)
  )
    return null;
  const digests = blockDigests(current);
  const prior: string[] = [];
  for (const [i, entry] of blocks.entries()) {
    let keys: string[] | null;
    if (typeof entry === 'string') {
      if (entry !== digests[i]) return null;
      keys = current.slice(i * WIDTH, (i + 1) * WIDTH);
    } else keys = recordInventory(entry);
    if (
      !keys ||
      !keys.length ||
      keys.length > WIDTH ||
      (i < blocks.length - 1 && keys.length !== WIDTH) ||
      prior.length + keys.length > 12000
    )
      return null;
    prior.push(...keys);
  }
  return prior;
}
