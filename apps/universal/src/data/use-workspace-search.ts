import { useState } from 'react';
import { useWorkspace } from './WorkspaceProvider';
import type { ScopedWorkspaceStore } from './workspace-types';
import { createRegisterPageCache } from './register-page-cache';

type Search = Readonly<{ search: string; offset: number }>;
const empty: Search = { search: '', offset: 0 };
const searches = createRegisterPageCache<Search>();

// A search can contain customer names or phone numbers. Only restore it in
// memory for the same active workspace and the same authorized generation.
export function useWorkspaceSearch(module: string) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const [snapshot, setSnapshot] = useState<{
    store: ScopedWorkspaceStore;
    module: string;
    query: Search;
  } | null>(null);
  const canRead = (owner: ScopedWorkspaceStore) =>
    !switching &&
    owner.isActive() &&
    isCurrentScope(owner, undefined, generation) &&
    (owner.can('record:read', module) || owner.can('draft:read', module));
  const query =
    store && canRead(store)
      ? snapshot?.store === store && snapshot.module === module
        ? snapshot.query
        : (searches.peek(store, generation, module) ?? empty)
      : empty;
  const update = (next: Search) => {
    if (!store || !canRead(store)) return;
    searches.remember(store, generation, module, next);
    setSnapshot({ store, module, query: next });
  };
  return {
    ...query,
    setSearch(value: string) {
      update({ search: value.slice(0, 500), offset: 0 });
    },
    setOffset(value: number) {
      update({ search: query.search, offset: Math.max(0, value) });
    },
  };
}
