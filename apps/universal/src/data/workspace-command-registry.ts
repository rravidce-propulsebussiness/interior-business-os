import { sameScope } from './outbox.ts';
import { createWorkspaceCommandStore } from './workspace-command-store.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandPort,
  type WorkspaceCommandStore,
} from './workspace-command-types.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from './workspace-types.ts';

type Registration = Readonly<{
  port: WorkspaceCommandPort;
  options: WorkspaceOptions;
}> & {
  authority: WorkspaceCommandAuthority | null;
  commands: WorkspaceCommandStore | null;
};

// Runtime ownership only: no records, bearer token, lease or transport is saved
// here. Both platforms use the existing workspace persistence and write queue.
const registrations = new WeakMap<ScopedWorkspaceStore, Registration>();

/** Private composition hook called exactly once by createWorkspaceStore. It
 * grants no command access and does not initialize a second database/worker. */
export function registerWorkspaceCommandPort(
  store: ScopedWorkspaceStore,
  port: WorkspaceCommandPort,
): void {
  if (
    registrations.has(store) ||
    !sameScope(store.scope, port.options.scope) ||
    store.mode !== port.options.access.kind ||
    !store.isActive() ||
    !port.isActive()
  )
    throw new WorkspaceCommandAccessError();
  const options: WorkspaceOptions = Object.freeze({
    ...port.options,
    scope: Object.freeze({ ...port.options.scope }),
    access: Object.freeze({ ...port.options.access }),
  });
  registrations.set(store, {
    port: Object.freeze({ ...port, options }),
    options,
    authority: null,
    commands: null,
  });
}

/** A trusted authenticated adapter must first prove that this exact store was
 * installed by its live parent. Matching saved fingerprints alone is never
 * sufficient: this boundary also requires the runtime getter and clock. */
export function openWorkspaceCommandStore(
  store: ScopedWorkspaceStore,
  expected: WorkspaceOptions,
  authority: WorkspaceCommandAuthority,
): WorkspaceCommandStore {
  const registration = registrations.get(store);
  if (
    !registration ||
    !store.isActive() ||
    !registration.port.isActive() ||
    !sameScope(store.scope, expected.scope) ||
    expected.access.kind !== 'verified' ||
    registration.options.access.kind !== 'verified' ||
    expected.access.fingerprint !== registration.options.access.fingerprint ||
    expected.access.getAuthority !== registration.options.access.getAuthority ||
    expected.now !== registration.options.now ||
    typeof authority?.assertCurrent !== 'function' ||
    typeof authority?.admit !== 'function' ||
    typeof authority?.capture !== 'function'
  )
    throw new WorkspaceCommandAccessError();
  authority.assertCurrent();
  if (registration.commands) {
    if (
      registration.authority !== authority ||
      !registration.commands.isActive()
    )
      throw new WorkspaceCommandAccessError();
    return registration.commands;
  }
  const commands = createWorkspaceCommandStore(registration.port, authority);
  authority.assertCurrent();
  if (!store.isActive() || !commands.isActive())
    throw new WorkspaceCommandAccessError();
  registration.authority = authority;
  registration.commands = commands;
  return commands;
}
