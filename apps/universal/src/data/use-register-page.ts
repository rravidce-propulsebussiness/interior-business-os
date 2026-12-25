import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from './WorkspaceProvider';
import { readRegisterPage } from './register-page';
import type { RegisterEntry } from './register-page';
import type { WorkspaceDraft, WorkspaceRecord } from './workspace-types';

export function useRegisterPage(
  module: string,
  search: string,
  offset: number,
) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const query = useMemo(
    () => ({ store, module, search, offset }),
    [store, module, search, offset],
  );
  const [snapshot, setSnapshot] = useState<{
    query: typeof query;
    generation: number;
    rows: RegisterEntry<WorkspaceDraft, WorkspaceRecord>[];
    hasMore: boolean;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const owner = query.store;
    const current = () =>
      active && owner !== null && owner.isActive() && isCurrentScope(owner);
    if (owner && !switching) {
      void readRegisterPage<WorkspaceDraft, WorkspaceRecord>(
        owner,
        query.module,
        {
          search: query.search,
          offset: query.offset,
          limit: 25,
          includeDrafts: owner.can('draft:read', query.module),
        },
        current,
      )
        .then((page) => {
          if (current())
            setSnapshot({ query, generation, ...page, error: null });
        })
        .catch(() => {
          if (current())
            setSnapshot({
              query,
              generation,
              rows: [],
              hasMore: false,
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
    snapshot?.query === query;
  return {
    rows: visible ? snapshot.rows : [],
    hasMore: visible && snapshot.hasMore,
    error: visible ? snapshot.error : null,
    loading: !visible || snapshot.generation !== generation,
  };
}
