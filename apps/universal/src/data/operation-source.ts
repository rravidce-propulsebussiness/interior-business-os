import type {
  ScopedWorkspaceStore,
  WorkspaceRecord,
} from './workspace-types.ts';

type Source = Pick<ScopedWorkspaceStore, 'get'>;

export function matchesReference(
  row: WorkspaceRecord | null,
  entity: string,
  id: string,
): row is WorkspaceRecord {
  return (
    !!row &&
    !!entity &&
    !!id &&
    row.module === entity &&
    row.id === id &&
    row.confirmation === 'server' &&
    !!row.data &&
    (row.data.id === undefined || row.data.id === id)
  );
}

// Record revisions describe local storage. Only the explicit business version
// can identify the source of a command.
export async function readOperationSource(
  store: Source,
  entity: string,
  id: string,
) {
  if (!entity || !id) throw Error('Select a source record.');
  const row = await store.get(entity, id);
  if (!matchesReference(row, entity, id))
    throw Error('The record has no usable source version.');
  const version = row.data.version;
  if (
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
      const token = JSON.stringify([reference, value]);
      if (!known.has(token)) {
        try {
          const row = await store.get(reference, value);
          known.set(token, matchesReference(row, reference, value));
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

// Reassigning a draft must not copy another defect's repair or sign-off.
export function snagNeedsSeparateDraft(
  data: Readonly<Record<string, unknown>>,
  next: { id: string; version: string },
) {
  if (!data.id || (data.id === next.id && data.version === next.version))
    return false;
  return ['assigned_to', 'vendor_id', 'resolution', 'verification'].some(
    (key) => !!data[key],
  );
}

export function workNeedsSeparateDraft(
  data: Readonly<Record<string, unknown>>,
  next: { id: string; version: string },
) {
  if (!data.id || (data.id === next.id && data.version === next.version))
    return false;
  return [
    'quantity',
    'area_id',
    'measurement_date',
    'note',
    'reason',
    'completed_percentage',
    'accepted_percentage',
  ].some((key) => !!data[key]);
}

export function requestNeedsSeparateDraft(
  data: Readonly<Record<string, unknown>>,
  next: { id: string; version: string },
) {
  return (
    !!data.id &&
    (data.id !== next.id || data.version !== next.version) &&
    (!!data.reason || (Array.isArray(data.items) && data.items.length > 0))
  );
}
