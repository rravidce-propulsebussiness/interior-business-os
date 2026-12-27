import {
  canonicalProjectSiteReportValue,
  decodeUniversalProjectSiteReportAdmission,
  type UniversalProjectSiteReportAdmission,
} from '@business-os/core/universal-project-site-report-admission';
import { sameScope } from './outbox.ts';
import type { WorkspaceProjectGateReadParent } from './project-gate-draft-admission.ts';
import { WorkspaceAccessDeniedError } from './workspace-authority.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceProjectSiteReportDraftHandle,
  WorkspaceProjectSiteReportDraftScopeAdmission,
  WorkspaceProjectGateDraftDirectory,
} from './workspace-types.ts';

export type WorkspaceProjectSiteReportReadParent =
  WorkspaceProjectGateReadParent;

/** Trusted live port only. Context JSON, an old fingerprint or a persisted
 * draft cannot implement the authenticated transport's runtime parent bind. */
export interface WorkspaceProjectSiteReportAdmissionHandle {
  assertCurrent(): void;
  assertParent(parent: WorkspaceProjectGateReadParent): void;
  proof(): UniversalProjectSiteReportAdmission;
  subscribeRetirement(listener: () => void): () => void;
}

function captureProjectSiteReportScope(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectSiteReportAdmissionHandle,
): WorkspaceProjectSiteReportDraftScopeAdmission {
  parent.assertInstalled(store);
  admission.assertParent(parent);
  admission.assertCurrent();
  const raw = admission.proof();
  const proof = decodeUniversalProjectSiteReportAdmission(raw, {
    version: 1,
    requestId: raw.requestId,
    scope: parent.options.scope,
    projectId: raw.authority.target.projectId,
    purpose: 'command',
  });
  if (
    proof.purpose !== 'command' ||
    store.mode !== 'verified' ||
    parent.options.access.kind !== 'verified' ||
    !sameScope(store.scope, parent.options.scope) ||
    !sameScope(proof.scope, store.scope) ||
    proof.authority.readAuthority.fingerprint !==
      parent.options.access.fingerprint
  )
    throw new WorkspaceAccessDeniedError();
  const authority = proof.authority;
  const read = authority.readAuthority;
  const target = authority.target;
  const identity = canonicalProjectSiteReportValue(proof);
  const assertCurrent = () => {
    parent.assertInstalled(store);
    admission.assertParent(parent);
    admission.assertCurrent();
    if (canonicalProjectSiteReportValue(admission.proof()) !== identity)
      throw new WorkspaceAccessDeniedError();
    parent.assertInstalled(store);
  };
  const captured = Object.freeze({
    readOptions: parent.options,
    projectId: target.projectId,
    branchId: target.branchId,
    metadata: Object.freeze({
      kind: 'project-site-report-v1' as const,
      fingerprint: authority.fingerprint,
      enrollmentGeneration: authority.enrollment.generation,
      authorizationEpoch: read.epochs.authorization,
      projectIncarnation: target.projectIncarnation,
      reportContext: authority.reportTarget.context,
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
  return captured;
}

export function admitProjectSiteReportDraft(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectSiteReportAdmissionHandle,
  draftId: string,
): WorkspaceProjectSiteReportDraftHandle {
  const handle = store.admitProjectSiteReportDraft({
    ...captureProjectSiteReportScope(store, parent, admission),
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

export type ProjectSiteReportDraftDirectory =
  WorkspaceProjectGateDraftDirectory;

/** Metadata-only bounded discovery under a fresh command child. A selected
 * capture still needs its exact raw-draft overlay and submission lookup. */
export function discoverProjectSiteReportDrafts(
  store: ScopedWorkspaceStore,
  parent: WorkspaceProjectGateReadParent,
  admission: WorkspaceProjectSiteReportAdmissionHandle,
): ProjectSiteReportDraftDirectory {
  return store.discoverProjectSiteReportDrafts(
    captureProjectSiteReportScope(store, parent, admission),
  );
}
