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
  WorkspaceScopedDraftHandle,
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
const admissionIdentities = new WeakMap<WorkspaceScopedDraftHandle, number>();
let admissionSequence = 0;
function admissionIdentity(admission: WorkspaceScopedDraftHandle): number {
  let identity = admissionIdentities.get(admission);
  if (identity === undefined) {
    identity = ++admissionSequence;
    admissionIdentities.set(admission, identity);
  }
  return identity;
}
function recoveryMap(store: ScopedWorkspaceStore): Map<string, Recovery> {
  let entries = recoveries.get(store);
  if (!entries) {
    entries = new Map();
    recoveries.set(store, entries);
  }
  return entries;
}
function isPrivateCapture(
  admission: WorkspaceScopedDraftHandle | undefined,
  module: string,
  id: string,
): boolean {
  return (
    !!admission &&
    'draftId' in admission &&
    admission.draftId === id &&
    ((admission.metadata.kind === 'project-gate-v1' &&
      module === 'project-gate-drafts') ||
      (admission.metadata.kind === 'project-site-report-v1' &&
        module === 'project-site-report-drafts') ||
      (admission.metadata.kind === 'lead-create-v1' &&
        module === 'lead-create-drafts'))
  );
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

export function useDraft(
  module: string,
  id: string,
  defaults: WorkspaceData,
  admission?: WorkspaceScopedDraftHandle,
) {
  const { store, switching, isCurrentScope } = useWorkspace();
  const templateJson = JSON.stringify(defaults);
  const template = useMemo(
    () => JSON.parse(templateJson) as WorkspaceData,
    [templateJson],
  );
  const identity = useMemo(
    () => ({ store, module, id, template, admission }),
    [store, module, id, template, admission],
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
  const key = JSON.stringify([
    module,
    id,
    admission ? admissionIdentity(admission) : null,
  ]);
  const initialData = useCallback(
    (saved: WorkspaceData | undefined): WorkspaceData => ({
      ...identity.template,
      ...(identity.admission
        ? Object.fromEntries(
            Object.keys(identity.template)
              .filter((field) => saved?.[field] !== undefined)
              .map((field) => [field, saved![field]!]),
          )
        : (saved ?? {})),
    }),
    [identity],
  );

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

  // A switch can fail and restore the same owner. Restart only an interrupted
  // first read; mounted editors keep their input and pending save callbacks.
  const deferOpening = switching && snapshot?.identity !== identity;
  useEffect(() => {
    let active = true;
    if (!identity.store || deferOpening) return;
    const owner = identity.store;
    void (async () => {
      // An async boundary also makes this loading path safe for commit-phase subscriptions.
      const recovery = await Promise.resolve().then(() => {
        identity.admission?.assertCurrent();
        return recoveryMap(owner).get(key);
      });
      const [state, record] = recovery
        ? [null, null]
        : await Promise.all([
            owner.getDraftState(identity.module, identity.id),
            isPrivateCapture(identity.admission, identity.module, identity.id)
              ? null
              : owner.get(identity.module, identity.id),
          ]);
      if (!active || committed.current !== identity || !isCurrentScope(owner))
        return;
      identity.admission?.assertCurrent();
      const data =
        recovery?.data ?? initialData(state?.draft?.data ?? record?.data);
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
    })().catch(() => {
      if (active && committed.current === identity)
        setSnapshot({
          identity,
          data: identity.template,
          ready: false,
          status: 'error',
          error: 'Could not load the draft. Retry when storage is available.',
          conflict: false,
        });
    });
    return () => {
      active = false;
    };
  }, [identity, key, isCurrentScope, initialData, deferOpening]);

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
        ...(!current.ready
          ? {
              error: 'Could not reload the draft. Retry loading.',
              conflict: false,
            }
          : error || !recovery
            ? saveError(error)
            : { error: recovery.error, conflict: recovery.conflict }),
      });
    };
    try {
      identity.admission?.assertCurrent();
      const recovery = recoveryMap(owner).get(key);
      await recovery?.settled;
      const [state, record] = await Promise.all([
        owner.getDraftState(identity.module, identity.id),
        isPrivateCapture(identity.admission, identity.module, identity.id)
          ? null
          : owner.get(identity.module, identity.id),
      ]);
      if (!stillCurrent()) {
        restore();
        return;
      }
      identity.admission?.assertCurrent();
      // Explicit reload discards this editor's failure barrier only after a saved value was read.
      await current.editor?.discard();
      // Once the user-authorized discard completes, finish this read-only state replacement even
      // if a voluntary switch is temporarily freezing edits. Scope/view replacement still fences it.
      if (!sameView() || !owner.isActive()) return;
      if (recoveryMap(owner).get(key) === recovery)
        recoveryMap(owner).delete(key);
      const data = initialData(state?.draft?.data ?? record?.data);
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
  }, [identity, key, isCurrentScope, initialData]);
  const discardUnsaved = useCallback(async () => {
    const owner = identity.store;
    const current = working.current;
    if (
      !owner ||
      committed.current !== identity ||
      current?.identity !== identity ||
      !isCurrentScope(owner)
    )
      return;
    const attempt = current.attempt + 1;
    working.current = { ...current, attempt, ready: false };
    const recovery = recoveryMap(owner).get(key);
    const editor = current.editor ?? recovery?.editor;
    try {
      if (recovery?.editor === editor) await recovery?.settled;
      // Explicit local cleanup only: an expired edit grant may not read or save,
      // but the user can discard this editor's isolated unsaved-memory barrier.
      // After an expired remount, recovery.editor is the only retained owner.
      // The core discard leaves persisted drafts and command originals intact.
      await editor?.discard();
      if (
        committed.current !== identity ||
        working.current?.attempt !== attempt ||
        !isCurrentScope(owner)
      )
        return;
      if (
        recoveryMap(owner).get(key) === recovery &&
        recovery?.editor === editor
      )
        recoveryMap(owner).delete(key);
      working.current = {
        identity,
        data: identity.template,
        ready: false,
        attempt,
        editor: null,
      };
      setSnapshot({
        identity,
        data: identity.template,
        ready: false,
        status: 'saved',
        error: null,
        conflict: false,
      });
    } catch (error) {
      if (
        committed.current === identity &&
        working.current?.attempt === attempt
      ) {
        working.current = { ...current, attempt };
        setSnapshot({
          identity,
          data: current.data,
          ready: current.ready,
          status: 'error',
          ...saveError(error),
        });
      }
    }
  }, [identity, key, isCurrentScope]);
  const retry = useCallback(() => {
    const current = working.current;
    if (current?.identity !== identity) return;
    if (current.ready) persist(current.data);
    else void reloadSaved();
  }, [identity, persist, reloadSaved]);

  let admissionCurrent = true;
  try {
    admission?.assertCurrent();
  } catch {
    admissionCurrent = false;
  }
  const matching = store !== null && snapshot?.identity === identity;
  const visible =
    matching && admissionCurrent && !switching && isCurrentScope(store);
  const accessEnded = matching && !admissionCurrent;
  return {
    data: visible
      ? snapshot.data
      : admission && !admissionCurrent
        ? {}
        : template,
    update,
    retry,
    reloadSaved,
    discardUnsaved,
    accessEnded,
    hasUnsavedInput: !!store && recoveryMap(store).has(key),
    ready: visible && snapshot.ready && !switching,
    status: visible
      ? snapshot.status
      : accessEnded
        ? ('error' as const)
        : ('loading' as const),
    error: visible
      ? snapshot.error
      : accessEnded
        ? 'Editing access ended. Saved drafts remain on this device.'
        : null,
    conflict: visible && snapshot.conflict,
  };
}
