import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspace } from './WorkspaceProvider';
import { leadFollowUpDate, leadFollowUpDue } from './lead-follow-up';
import { readRegisterPage } from './register-page';
import { createRegisterPageCache } from './register-page-cache';
import type { RegisterEntry } from './register-page';
import type {
  ScopedWorkspaceStore,
  WorkspaceDraft,
  WorkspaceRecord,
} from './workspace-types';

type Page = {
  rows: RegisterEntry<WorkspaceDraft, WorkspaceRecord>[];
  hasMore: boolean;
};
const pages = createRegisterPageCache<Page>();

function mayReuse(owner: ScopedWorkspaceStore, module: string): boolean {
  // Verified editable records can depend on shorter-lived record-level draft
  // grants. Always read those afresh instead of reusing presentation rows.
  return (
    owner.mode === 'fixture' ||
    (owner.can('record:read', module) && !owner.can('draft:read', module))
  );
}

export function useRegisterPage(
  module: string,
  search: string,
  offset: number,
  followUpThrough?: string,
) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const query = useMemo(
    () => ({ store, module, search, offset, followUpThrough }),
    [store, module, search, offset, followUpThrough],
  );
  const cacheKey = JSON.stringify([module, search, offset, followUpThrough]);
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
    let cacheableRead = false;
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
          const includeDrafts = owner.can('draft:read', query.module);
          const through = leadFollowUpDate(query.followUpThrough);
          if (
            query.followUpThrough !== undefined &&
            (!through ||
              query.module !== 'leads' ||
              owner.mode !== 'fixture' ||
              !includeDrafts)
          )
            return { rows: [], hasMore: false };
          cacheableRead = owner.mode === 'fixture' || !includeDrafts;
          return readRegisterPage<WorkspaceDraft, WorkspaceRecord>(
            owner,
            query.module,
            {
              search: query.search,
              offset: query.offset,
              limit: 25,
              includeDrafts,
              ...(through
                ? {
                    onlyDraftsMatching: (row: WorkspaceDraft) =>
                      leadFollowUpDue(
                        row.data.local_follow_up_date,
                        through,
                        row.data.local_follow_up_completed_for,
                      ),
                  }
                : {}),
            },
            current,
          );
        })
        .then((page) => {
          if (
            cacheableRead &&
            current() &&
            mayReuse(owner, query.module) &&
            current()
          )
            pages.remember(owner, generation, cacheKey, page);
          if (current())
            setSnapshot({ query, generation, attempt, ...page, error: null });
        })
        .catch(() => {
          if (current()) {
            pages.forget(owner, generation, cacheKey);
            setSnapshot({
              query,
              generation,
              attempt,
              rows: [],
              hasMore: false,
              error: 'Local records could not be read.',
            });
          }
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation, attempt, switching, isCurrentScope, cacheKey]);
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
  // Same-generation cache is used only while the normal local read is pending.
  // An explicit retry, changed generation, account switch or denied authority
  // never displays a cached protected page. A failed revalidation replaces it.
  const cached =
    !visible &&
    attempt === 0 &&
    !switching &&
    store !== null &&
    store.isActive() &&
    isCurrentScope(store, undefined, generation) &&
    mayReuse(store, module) &&
    isCurrentScope(store, undefined, generation)
      ? pages.peek(store, generation, cacheKey)
      : undefined;
  if (cached) return { ...cached, error: null, loading: false, retry };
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
