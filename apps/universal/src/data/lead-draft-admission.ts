import type { ScopedLeadEditAdmission } from '../auth/lead-edit-admission-transport.ts';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport.ts';
import { sameScope } from './outbox.ts';
import { WorkspaceAccessDeniedError } from './workspace-authority.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceDraftAdmissionHandle,
} from './workspace-types.ts';

/** Installs only a runtime draft overlay in the existing scoped store. It
 * does not open a database, change read authority, persist a lease or enqueue
 * a command. The transport's live identity check is required on every use. */
export function admitLeadDraft(
  store: ScopedWorkspaceStore,
  parent: LeadReadV2Admission,
  edit: ScopedLeadEditAdmission,
): WorkspaceDraftAdmissionHandle {
  edit.assertParent(parent);
  parent.assertInstalled(store);
  const proof = edit.proof();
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
  const target = proof.authority.target;
  const capability = proof.authority.capabilities[0];
  if (
    capability.domain !== 'lead' ||
    capability.operation !== 'lead_edit' ||
    capability.scope.kind !== 'record' ||
    capability.scope.id !== target.leadId ||
    capability.scope.branchId !== target.branchId ||
    capability.baseVersion !== target.currentVersion ||
    proof.baseline.leadId !== target.leadId ||
    proof.baseline.baseVersion !== target.currentVersion ||
    capability.actions.join(',') !== 'draft:read,draft:write,command:create' ||
    capability.fields.join(',') !== 'name,phone,location,notes'
  )
    throw new WorkspaceAccessDeniedError();
  const assertCurrent = () => {
    parent.assertInstalled(store);
    edit.assertParent(parent);
    if (!store.isActive()) throw new WorkspaceAccessDeniedError();
  };
  const handle = store.admitLeadDraft(
    Object.freeze({
      readOptions: parent.options,
      leadId: target.leadId,
      branchId: target.branchId,
      metadata: Object.freeze({
        kind: 'lead-edit-v1' as const,
        fingerprint: proof.authority.fingerprint,
        enrollmentGeneration: proof.authority.editEnrollment.generation,
        baseVersion: target.currentVersion,
      }),
      assertCurrent,
      subscribeRetirement(listener: () => void) {
        const stopEdit = edit.subscribeRetirement(listener);
        const stopParent = parent.subscribeRetirement(listener);
        return () => {
          stopEdit();
          stopParent();
        };
      },
    }),
  );
  try {
    handle.assertCurrent();
    return handle;
  } catch (error) {
    handle.close();
    throw error;
  }
}
