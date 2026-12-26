import type { ScopedWorkspaceStore } from './workspace-types.ts';

type Source = Pick<ScopedWorkspaceStore, 'get'>;

// Record revisions describe local storage. Only the explicit business version
// can identify the source of a command.
export async function operationSource(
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
  return { id, version: String(version) };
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
