import { useEffect, useMemo, useState } from 'react';
import type { useWorkspace } from './WorkspaceProvider';
import type { WorkspaceDraft, WorkspaceRecord } from './workspace-types';

export function useWorkspaceRows(
  context: ReturnType<typeof useWorkspace>,
  module: string,
  search = '',
  offset = 0,
) {
  const { store, generation, switching, isCurrentScope } = context;
  const query = useMemo(
    () => ({ store, module, search, offset }),
    [store, module, search, offset],
  );
  const [snapshot, setSnapshot] = useState<{
    query: typeof query;
    generation: number;
    records: WorkspaceRecord[];
    drafts: WorkspaceDraft[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const owner = query.store;
    const current = () =>
      active &&
      owner !== null &&
      owner.isActive() &&
      isCurrentScope(owner, undefined, generation);
    if (owner && !switching) {
      void Promise.resolve()
        .then(async () => {
          if (!current()) return;
          const [records, drafts] = await Promise.all([
            owner.can('record:read', query.module)
              ? owner.list(query.module, {
                  search: query.search,
                  offset: query.offset,
                  limit: 25,
                })
              : Promise.resolve([]),
            owner.can('draft:read', query.module)
              ? owner.listDrafts(query.module, {
                  search: query.search,
                  offset: query.offset,
                  limit: 26,
                })
              : Promise.resolve([]),
          ]);
          if (current())
            setSnapshot({ query, generation, records, drafts, error: null });
        })
        .catch(() => {
          if (current())
            setSnapshot({
              query,
              generation,
              records: [],
              drafts: [],
              error: 'Local records could not be read.',
            });
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation, switching, isCurrentScope]);
  const visible =
    !switching &&
    store !== null &&
    store.isActive() &&
    isCurrentScope(store) &&
    snapshot?.query === query &&
    ((store.mode === 'fixture' && snapshot.error === null) ||
      (snapshot.generation === generation &&
        isCurrentScope(store, undefined, generation)));
  return {
    records: visible ? snapshot.records : [],
    drafts: visible ? snapshot.drafts.slice(0, 25) : [],
    moreDrafts: visible && snapshot.drafts.length > 25,
    error: visible ? snapshot.error : null,
    loading: !visible || snapshot.generation !== generation,
  };
}
