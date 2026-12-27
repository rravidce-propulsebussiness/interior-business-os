import type { UniversalProjectGateAdmission } from '@business-os/core/universal-project-gate-admission';
import { sameScope } from './outbox.ts';
import { WorkspaceAccessDeniedError } from './workspace-authority.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
  WorkspaceProjectGateDraftHandle,
  WorkspaceProjectGateDraftScopeAdmission,
  WorkspaceProjectGateDraftDirectory,
} from './workspace-types.ts';

/** Trusted live ports supplied by the authenticated adapter. A decoded JSON
 * object, matching fingerprint or saved metadata cannot implement this proof. */
export interface WorkspaceProjectGateReadParent {
  readonly options: WorkspaceOptions;
  assertInstalled(store: ScopedWorkspaceStore): void;
  subscribeRetirement(listener: () => void): () => void;
}
export interface WorkspaceProjectGateAdmissionHandle {
  assertCurrent(): void;
  assertParent(parent: WorkspaceProjectGateReadParent): void;
  proof(): UniversalProjectGateAdmission;
  subscribeRetirement(listener: () => void): () => void;
}

function captureProjectGateScope(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectGateAdmissionHandle,
): WorkspaceProjectGateDraftScopeAdmission {
  parent.assertInstalled(store);
  admission.assertParent(parent);
  admission.assertCurrent();
  const proof = admission.proof();
  const authority = proof.authority;
  const read = authority.readAuthority;
  const target = authority.target;
  const capability = authority.capabilities[0];
  if (
    proof.purpose !== 'command' ||
    store.mode !== 'verified' ||
    parent.options.access.kind !== 'verified' ||
    !sameScope(store.scope, parent.options.scope) ||
    !sameScope(proof.scope, store.scope) ||
    read.fingerprint !== parent.options.access.fingerprint ||
    read.issuer !== 'business-os/universal-project-gate-header-read-v1' ||
    authority.issuer !== 'business-os/universal-project-gate-admission-v1' ||
    read.target.projectId !== target.projectId ||
    read.target.branchId !== target.branchId ||
    read.target.projectIncarnation !== target.projectIncarnation ||
    target.status !== 'active' ||
    target.siteStage !== 'execution' ||
    !authority.access.submit ||
    capability.domain !== 'project' ||
    capability.operation !== 'gate_add' ||
    capability.scope.kind !== 'project' ||
    capability.scope.projectId !== target.projectId ||
    capability.scope.branchId !== target.branchId ||
    capability.actions.join(',') !== 'draft:read,draft:write,command:create' ||
    !('fields' in capability) ||
    capability.fields.join(',') !== 'kind,description,notes' ||
    read.capabilities.length !== 1 ||
    read.capabilities[0].projection !== 'project-gate-header-v1' ||
    read.capabilities[0].domain !== 'project' ||
    read.capabilities[0].scope.kind !== 'project' ||
    read.capabilities[0].scope.projectId !== target.projectId ||
    read.capabilities[0].scope.branchId !== target.branchId ||
    read.capabilities[0].actions.join(',') !== 'record:read,projection:replace'
  )
    throw new WorkspaceAccessDeniedError();
  const captured = JSON.stringify([
    proof.requestId,
    proof.purpose,
    authority.fingerprint,
    read.fingerprint,
    read.epochs.authorization,
    read.epochs.staging,
    read.enrollment.generation,
    target.projectId,
    target.branchId,
    target.projectIncarnation,
    target.status,
    target.siteStage,
    authority.observedAt,
    authority.expiresAt,
  ]);
  const assertCurrent = () => {
    parent.assertInstalled(store);
    admission.assertParent(parent);
    admission.assertCurrent();
    const next = admission.proof();
    const nextAuthority = next.authority;
    const nextRead = nextAuthority.readAuthority;
    const nextTarget = nextAuthority.target;
    if (
      captured !==
      JSON.stringify([
        next.requestId,
        next.purpose,
        nextAuthority.fingerprint,
        nextRead.fingerprint,
        nextRead.epochs.authorization,
        nextRead.epochs.staging,
        nextRead.enrollment.generation,
        nextTarget.projectId,
        nextTarget.branchId,
        nextTarget.projectIncarnation,
        nextTarget.status,
        nextTarget.siteStage,
        nextAuthority.observedAt,
        nextAuthority.expiresAt,
      ])
    )
      throw new WorkspaceAccessDeniedError();
    parent.assertInstalled(store);
  };
  const capturedScope = Object.freeze({
    readOptions: parent.options,
    projectId: target.projectId,
    branchId: target.branchId,
    metadata: Object.freeze({
      kind: 'project-gate-v1',
      fingerprint: authority.fingerprint,
      enrollmentGeneration: read.enrollment.generation,
      authorizationEpoch: read.epochs.authorization,
      projectIncarnation: target.projectIncarnation,
    }),
    assertCurrent,
    subscribeRetirement(listener: () => void) {
      const stopAdmission = admission.subscribeRetirement(listener);
      try {
        const stopParent = parent.subscribeRetirement(listener);
        return () => {
          stopAdmission();
          stopParent();
        };
      } catch (error) {
        stopAdmission();
        throw error;
      }
    },
  });
  assertCurrent();
  return capturedScope;
}

/** Adds only the exact capture's draft overlay. It opens no store, does not
 * rewrite immutable read authority, and provides no command permission. */
export function admitProjectGateDraft(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectGateAdmissionHandle,
  draftId: string,
): WorkspaceProjectGateDraftHandle {
  const handle = store.admitProjectGateDraft({
    ...captureProjectGateScope(store, parent, admission),
    draftId,
  });
  try {
    handle.assertCurrent();
    return handle;
  } catch (error) {
    handle.close();
    throw error;
  }
}

export type ProjectGateDraftDirectory = WorkspaceProjectGateDraftDirectory;

/** Bounded ID discovery for a fresh command-purpose exact-project proof.
 * IDs convey no draft contents or dispatch rights. Every selected capture
 * still requires its own overlay and immutable submission point lookup. */
export function discoverProjectGateDrafts(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectGateAdmissionHandle,
): ProjectGateDraftDirectory {
  return store.discoverProjectGateDrafts(
    captureProjectGateScope(store, parent, admission),
  );
}
