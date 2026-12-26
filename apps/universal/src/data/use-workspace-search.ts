import { useState } from 'react';
import { useWorkspace } from './WorkspaceProvider';

// A search can contain customer names or phone numbers. Hide it on the first
// render of a replacement workspace, before any local query can reuse it.
export function useWorkspaceSearch(module: string) {
  const { store, switching } = useWorkspace();
  const [query, setQuery] = useState({ store, module, search: '', offset: 0 });
  const current =
    !switching && store && query.store === store && query.module === module;
  const search = current ? query.search : '';
  const offset = current ? query.offset : 0;
  return {
    search,
    offset,
    setSearch(value: string) {
      setQuery({ store, module, search: value.slice(0, 500), offset: 0 });
    },
    setOffset(value: number) {
      setQuery({ store, module, search, offset: Math.max(0, value) });
    },
  };
}
