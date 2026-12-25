import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWorkspace } from './WorkspaceProvider';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceDraftEditor,
} from './workspace-types';

type Status = 'loading' | 'saved' | 'saving' | 'error';
type Recovery = {
  editor: WorkspaceDraftEditor;
  data: WorkspaceData;
  status: Status;
  error: string | null;
  conflict: boolean;
  settled: Promise<void>;
};
// A failed storage write cannot be durably backed up to the failed storage. Keep the raw input in
// this scope's memory so returning to the form can recover it. It is never copied to another scope.
const recoveries = new WeakMap<ScopedWorkspaceStore, Map<string, Recovery>>();
function recoveryMap(store: ScopedWorkspaceStore): Map<string, Recovery> {
  let entries = recoveries.get(store);
  if (!entries) {
    entries = new Map();
    recoveries.set(store, entries);
  }
  return entries;
}
function saveError(error: unknown): { error: string; conflict: boolean } {
  const conflict =
    error instanceof Error && error.name === 'WorkspaceDraftConflictError';
  return {
    conflict,
    error: conflict
      ? 'Another editor saved a newer draft. Your input is still here; reload the saved draft only if you want to discard your unsaved edits.'
      : 'This draft could not be saved. Your input is still here; retry after storage is available.',
  };
}

export function useDraft(module: string, id: string, defaults: WorkspaceData) {
  const { store, switching, isCurrentScope } = useWorkspace();
  const templateJson = JSON.stringify(defaults);
  const template = useMemo(
    () => JSON.parse(templateJson) as WorkspaceData,
    [templateJson],
  );
  const identity = useMemo(
    () => ({ store, module, id, template }),
    [store, module, id, template],
  );
  type Identity = typeof identity;
  type Working = {
    identity: Identity;
    data: WorkspaceData;
    ready: boolean;
    attempt: number;
    editor: WorkspaceDraftEditor | null;
  };
  type Snapshot = {
    identity: Identity;
    data: WorkspaceData;
    ready: boolean;
    status: Status;
    error: string | null;
    conflict: boolean;
  };
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const committed = useRef<Identity | null>(null);
  const working = useRef<Working | null>(null);
  const key = JSON.stringify([module, id]);

  useLayoutEffect(() => {
    committed.current = identity;
    working.current = {
      identity,
      data: identity.template,
      ready: false,
      attempt: 0,
      editor: null,
    };
    return () => {
      if (committed.current === identity) committed.current = null;
      const current = working.current;
      if (
        current?.identity === identity &&
        identity.store &&
        recoveryMap(identity.store).get(key)?.editor !== current.editor
      )
        current.editor?.close();
    };
  }, [identity, key]);

  useEffect(() => {
    let active = true;
    if (!identity.store) return;
    const owner = identity.store;
    void (async () => {
      // An async boundary also makes this loading path safe for commit-phase subscriptions.
      const recovery = await Promise.resolve(recoveryMap(owner).get(key));
      const [state, record] = recovery
        ? [null, null]
        : await Promise.all([
            owner.getDraftState(identity.module, identity.id),
            owner.get(identity.module, identity.id),
          ]);
      if (!active || committed.current !== identity || !isCurrentScope(owner))
        return;
      const data = recovery?.data ?? {
        ...identity.template,
        ...(state?.draft?.data ?? record?.data ?? {}),
      };
      const editor =
        recovery?.editor ??
        owner.createDraftEditor(
          identity.module,
          identity.id,
          state?.revision ?? null,
        );
      working.current = { identity, data, ready: true, attempt: 0, editor };
      const show = () => {
        if (
          !active ||
          committed.current !== identity ||
          working.current?.attempt !== 0
        )
          return;
        setSnapshot({
          identity,
          data,
          ready: true,
          status: recovery?.status ?? 'saved',
          error: recovery?.error ?? null,
          conflict: recovery?.conflict ?? false,
        });
      };
      show();
      if (recovery) void recovery.settled.then(show);
    })().catch((error: unknown) => {
      if (active && committed.current === identity)
        setSnapshot({
          identity,
          data: identity.template,
          ready: false,
          status: 'error',
          ...saveError(error),
        });
    });
    return () => {
      active = false;
    };
  }, [identity, key, isCurrentScope]);

  const persist = useCallback(
    (next: WorkspaceData) => {
      const current = working.current;
      if (
        !identity.store ||
        committed.current !== identity ||
        current?.identity !== identity ||
        !current.ready ||
        !current.editor ||
        !isCurrentScope(identity.store)
      )
        return;
      const attempt = current.attempt + 1;
      const editor = current.editor;
      working.current = { identity, data: next, ready: true, attempt, editor };
      setSnapshot({
        identity,
        data: next,
        ready: true,
        status: 'saving',
        error: null,
        conflict: false,
      });
      const entries = recoveryMap(identity.store);
      const recovery: Recovery = {
        editor,
        data: next,
        status: 'saving',
        error: null,
        conflict: false,
        settled: Promise.resolve(),
      };
      entries.set(key, recovery);
      let save;
      try {
        save = editor.save(next);
      } catch (error) {
        save = Promise.reject(error);
      }
      recovery.settled = save.then(
        () => {
          recovery.status = 'saved';
          if (entries.get(key) === recovery) entries.delete(key);
        },
        (error: unknown) => {
          recovery.status = 'error';
          Object.assign(recovery, saveError(error));
        },
      );
      void recovery.settled.then(() => {
        if (
          committed.current === identity &&
          working.current?.identity === identity &&
          working.current.attempt === attempt
        ) {
          setSnapshot({
            identity,
            data: next,
            ready: true,
            status: recovery.status,
            error: recovery.error,
            conflict: recovery.conflict,
          });
        }
      });
    },
    [identity, key, isCurrentScope],
  );

  const update = useCallback(
    (patch: WorkspaceData) => {
      const current = working.current;
      if (current?.identity === identity)
        persist({ ...current.data, ...patch });
    },
    [identity, persist],
  );

  const reloadSaved = useCallback(async () => {
    const current = working.current;
    const owner = identity.store;
    if (
      !owner ||
      committed.current !== identity ||
      current?.identity !== identity ||
      !isCurrentScope(owner)
    )
      return;
    const attempt = current.attempt + 1;
    working.current = { ...current, attempt, ready: false };
    setSnapshot({
      identity,
      data: current.data,
      ready: false,
      status: 'loading',
      error: null,
      conflict: false,
    });
    const sameView = () =>
      committed.current === identity &&
      working.current?.identity === identity &&
      working.current.attempt === attempt;
    const stillCurrent = () => sameView() && isCurrentScope(owner);
    const restore = (error?: unknown) => {
      if (!sameView()) return;
      const recovery = recoveryMap(owner).get(key);
      working.current = { ...current, attempt };
      setSnapshot({
        identity,
        data: current.data,
        ready: current.ready && owner.isActive(),
        status: 'error',
        ...(error || !recovery
          ? saveError(error)
          : { error: recovery.error, conflict: recovery.conflict }),
      });
    };
    try {
      const recovery = recoveryMap(owner).get(key);
      await recovery?.settled;
      const [state, record] = await Promise.all([
        owner.getDraftState(identity.module, identity.id),
        owner.get(identity.module, identity.id),
      ]);
      if (!stillCurrent()) {
        restore();
        return;
      }
      // Explicit reload discards this editor's failure barrier only after a saved value was read.
      await current.editor?.discard();
      // Once the user-authorized discard completes, finish this read-only state replacement even
      // if a voluntary switch is temporarily freezing edits. Scope/view replacement still fences it.
      if (!sameView() || !owner.isActive()) return;
      if (recoveryMap(owner).get(key) === recovery)
        recoveryMap(owner).delete(key);
      const data = {
        ...identity.template,
        ...(state?.draft?.data ?? record?.data ?? {}),
      };
      const editor = owner.createDraftEditor(
        identity.module,
        identity.id,
        state?.revision ?? null,
      );
      working.current = { identity, data, ready: true, attempt, editor };
      setSnapshot({
        identity,
        data,
        ready: true,
        status: 'saved',
        error: null,
        conflict: false,
      });
    } catch (error) {
      restore(error);
    }
  }, [identity, key, isCurrentScope]);
  const retry = useCallback(() => {
    const current = working.current;
    if (current?.identity !== identity) return;
    if (current.ready) persist(current.data);
    else void reloadSaved();
  }, [identity, persist, reloadSaved]);

  const visible = store !== null && snapshot?.identity === identity;
  return {
    data: visible ? snapshot.data : template,
    update,
    retry,
    reloadSaved,
    ready: visible && snapshot.ready && !switching,
    status: visible ? snapshot.status : ('loading' as const),
    error: visible ? snapshot.error : null,
    conflict: visible && snapshot.conflict,
  };
}
