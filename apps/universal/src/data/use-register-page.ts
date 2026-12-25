import { useCallback, useEffect, useMemo, useState } from 'react';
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
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const [snapshot, setSnapshot] = useState<{
    query: typeof query;
    generation: number;
    attempt: number;
    rows: RegisterEntry<WorkspaceDraft, WorkspaceRecord>[];
    hasMore: boolean;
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
        .then(() => {
          if (!current()) throw new Error('Register scope retired');
          return readRegisterPage<WorkspaceDraft, WorkspaceRecord>(
            owner,
            query.module,
            {
              search: query.search,
              offset: query.offset,
              limit: 25,
              includeDrafts: owner.can('draft:read', query.module),
            },
            current,
          );
        })
        .then((page) => {
          if (current())
            setSnapshot({ query, generation, attempt, ...page, error: null });
        })
        .catch(() => {
          if (current())
            setSnapshot({
              query,
              generation,
              attempt,
              rows: [],
              hasMore: false,
              error: 'Local records could not be read.',
            });
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation, attempt, switching, isCurrentScope]);
  const visible =
    !switching &&
    store !== null &&
    store.isActive() &&
    isCurrentScope(store) &&
    snapshot?.query === query &&
    ((store.mode === 'fixture' && snapshot.error === null) ||
      (snapshot.generation === generation &&
        snapshot.attempt === attempt &&
        isCurrentScope(store, undefined, generation)));
  return {
    rows: visible ? snapshot.rows : [],
    hasMore: visible && snapshot.hasMore,
    error: visible ? snapshot.error : null,
    loading:
      !visible ||
      snapshot.generation !== generation ||
      snapshot.attempt !== attempt,
    retry,
  };
}
