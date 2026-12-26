import type { ScopedWorkspaceStore } from './workspace-types.ts';

type Source = Pick<ScopedWorkspaceStore, 'get'>;

// Record revisions describe local storage. Only the explicit business version
// can identify the source of a command.
export async function readOperationSource(
  store: Source,
  entity: string,
  id: string,
) {
  if (!entity || !id) throw Error('Select a source record.');
  const row = await store.get(entity, id);
  const version = row?.data.version;
  if (
    !row ||
    row.module !== entity ||
    row.id !== id ||
    row.confirmation !== 'server' ||
    (row.data.id !== undefined && row.data.id !== id) ||
    (typeof version !== 'number' && typeof version !== 'string') ||
    !/^[1-9]\d*$/.test(String(version)) ||
    !Number.isSafeInteger(Number(version)) ||
    Number(version) >= Number.MAX_SAFE_INTEGER
  )
    throw Error('The record has no usable source version.');
  return { link: { id, version: String(version) }, data: row.data };
}

export async function operationSource(
  store: Source,
  entity: string,
  id: string,
) {
  return (await readOperationSource(store, entity, id)).link;
}

export async function verifyOperationSource(
  store: Source,
  entity: string,
  data: Readonly<Record<string, unknown>>,
) {
  if (typeof data.id !== 'string' || typeof data.version !== 'string')
    return false;
  const source = await operationSource(store, entity, data.id);
  return source.version === data.version;
}

type ReferenceField = {
  key: string;
  reference?: string;
  children?: readonly ReferenceField[];
};

// Run after schema validation so malformed rows never trigger lookups.
export async function missingReferences(
  store: Source,
  fields: readonly ReferenceField[],
  data: Readonly<Record<string, unknown>>,
  current: () => boolean,
) {
  const issues: Record<string, string> = {};
  const known = new Map<string, boolean>();
  async function visit(
    items: readonly ReferenceField[],
    values: Readonly<Record<string, unknown>>,
    prefix: string,
  ): Promise<void> {
    for (const { key, reference, children } of items) {
      if (!current()) return;
      const path = prefix + key;
      const value = values[key];
      if (children && Array.isArray(value)) {
        for (const [index, row] of value.entries()) {
          if (!current()) return;
          await visit(children, row, path + '.' + index + '.');
        }
      }
      if (!reference || typeof value !== 'string' || !value) continue;
      const token = reference + ':' + value;
      if (!known.has(token)) {
        try {
          const row = await store.get(reference, value);
          known.set(
            token,
            row?.module === reference &&
              row.id === value &&
              row.confirmation === 'server',
          );
        } catch {
          known.set(token, false);
        }
      }
      if (!known.get(token))
        issues[path] = 'Select an available record in this workspace.';
    }
  }
  await visit(fields, data, '');
  return issues;
}
