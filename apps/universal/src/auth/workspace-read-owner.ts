import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { AuthClientError } from './errors';
import type { ScopedTokenSource } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

// Shared by the authenticated lead and exact-project transports. This module is not an issuer
// verifier: its caller must strictly decode fresh authenticated HTTP proof first.
/** An ephemeral result of this authenticated transport. It cannot be serialized
 * into a valid offline reopening grant, and grants no draft or command access. */
export type WorkspaceReadAdmission = Readonly<{
  options: WorkspaceOptions;
  recordCount: number;
  observedAt: string;
  expiresAt: string;
  assertCurrent(): void;
  install(store: ScopedWorkspaceStore): Promise<void>;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;

export type WorkspaceAuthorityOwner = {
  scope: SessionScope;
  lifecycle: AdmissionLifecycle;
  begin(): number;
  assertOwner(): void;
  assertLatest(ticket: number): void;
  assertAdmission(admission: WorkspaceReadAdmission): void;
  accept(ticket: number, next: WorkspaceReadAdmission): void;
  invalidate(): void;
  dispose(): void;
};
// One ephemeral authority owner per authentication epoch, including separate
// transport instances. This is not storage and is never used after a restart.
const authorityOwners = new WeakMap<SessionEpoch, WorkspaceAuthorityOwner>();
export function getWorkspaceAuthorityOwner(
  tokens: ScopedTokenSource,
  scope: SessionScope,
  lifecycle: AdmissionLifecycle,
): WorkspaceAuthorityOwner {
  const previous = authorityOwners.get(tokens.scope);
  if (
    previous &&
    previous.scope.epoch === scope.epoch &&
    previous.scope.userId === scope.userId &&
    previous.scope.organizationId === scope.organizationId &&
    previous.lifecycle === lifecycle
  )
    return previous;
  previous?.dispose();
  let sequence = 0;
  let closed = false;
  let current: WorkspaceReadAdmission | null = null;
  let stopScope = () => {};
  let stopLifecycle = () => {};
  const state: WorkspaceAuthorityOwner = {
    scope,
    lifecycle,
    assertOwner() {
      if (
        closed ||
        !tokens.scope.isCurrent(scope) ||
        authorityOwners.get(tokens.scope) !== state
      )
        throw new AuthClientError('SESSION_CHANGED');
    },
    begin() {
      state.assertOwner();
      if (!lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
      return ++sequence;
    },
    assertLatest(ticket) {
      state.assertOwner();
      if (ticket !== sequence || !lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
    },
    assertAdmission(admission) {
      state.assertOwner();
      if (current !== admission || !lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
      admission.assertCurrent();
    },
    accept(ticket, next) {
      try {
        state.assertLatest(ticket);
        const old = current;
        current = null;
        old?.close();
        // Retirement callbacks may start another read. Never restore the older response.
        state.assertLatest(ticket);
        next.assertCurrent();
        current = next;
      } catch (error) {
        next.close();
        throw error;
      }
    },
    invalidate() {
      sequence++;
      const old = current;
      current = null;
      old?.close();
    },
    dispose() {
      if (closed) return;
      closed = true;
      state.invalidate();
      stopScope();
      stopLifecycle();
    },
  };
  authorityOwners.set(tokens.scope, state);
  stopScope = tokens.scope.subscribe(() => {
    if (!tokens.scope.isCurrent(scope)) state.dispose();
  });
  stopLifecycle = lifecycle.subscribe(() => state.invalidate());
  return state;
}
