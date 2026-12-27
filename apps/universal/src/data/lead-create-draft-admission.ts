import {
  decodeUniversalLeadCreateAdmission,
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreatePurpose,
} from '@business-os/core/universal-lead-create-admission';
import { canonicalLeadCreateValue } from '@business-os/core/universal-lead-create';
import type { ScopedLeadCreateAdmission } from '../auth/lead-create-admission-transport.ts';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport.ts';
import { sameScope } from './outbox.ts';
import { WorkspaceAccessDeniedError } from './workspace-authority.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceLeadCreateDraftHandle,
  WorkspaceLeadCreateDraftDirectory,
} from './workspace-types.ts';

function denied(): never {
  throw new WorkspaceAccessDeniedError();
}
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) frozen(item);
    Object.freeze(value);
  }
  return value;
}
/** Internal live-proof capture shared by the draft and command adapters. The
 * immutable copy is correlation only; every use rechecks the exact runtime
 * parent, installed store and child, including the original timestamps. */
export function captureLeadCreateAdmission(
  store: ScopedWorkspaceStore,
  parent: LeadReadV2Admission,
  child: ScopedLeadCreateAdmission,
  purpose: UniversalLeadCreatePurpose,
) {
  parent.assertInstalled(store);
  child.assertParent(parent);
  child.assertCurrent();
  const supplied = child.proof();
  if (supplied.purpose !== purpose) denied();
  const proof: UniversalLeadCreateAdmission = frozen(
    decodeUniversalLeadCreateAdmission(supplied, {
      version: 1,
      requestId: supplied.requestId,
      scope: parent.options.scope,
      ...(supplied.purpose === 'command' ||
      supplied.purpose === 'receipt-recovery'
        ? {
            purpose: supplied.purpose,
            draftId: supplied.authority.target.draftId,
          }
        : { purpose: supplied.purpose }),
    }),
  );
  const read = proof.authority.readAuthority;
  if (
    store.mode !== 'verified' ||
    parent.options.access.kind !== 'verified' ||
    !sameScope(store.scope, parent.options.scope) ||
    !sameScope(proof.scope, store.scope) ||
    read.issuer !== 'business-os/universal-lead-read-v2' ||
    read.fingerprint !== parent.options.access.fingerprint ||
    read.capabilities.length !== 1 ||
    read.capabilities[0].domain !== 'lead' ||
    read.capabilities[0].projection !== 'lead-root-v1' ||
    read.capabilities[0].scope.kind !== 'organization' ||
    read.capabilities[0].read !== true
  )
    denied();
  const identity = canonicalLeadCreateValue(proof);
  let retired = false;
  const assertCurrent = () => {
    try {
      if (retired) denied();
      parent.assertInstalled(store);
      child.assertParent(parent);
      child.assertCurrent();
      if (canonicalLeadCreateValue(child.proof()) !== identity) denied();
      parent.assertInstalled(store);
      if (retired) denied();
    } catch {
      retired = true;
      denied();
    }
  };
  assertCurrent();
  return Object.freeze({
    proof,
    assertCurrent,
    subscribeRetirement(listener: () => void) {
      const notify = () => {
        retired = true;
        listener();
      };
      if (retired) {
        listener();
        return () => {};
      }
      const stopChild = child.subscribeRetirement(notify);
      try {
        const stopParent = parent.subscribeRetirement(notify);
        return () => {
          stopChild();
          stopParent();
        };
      } catch (error) {
        stopChild();
        retired = true;
        throw error;
      }
    },
  });
}

export function admitLeadCreateDraft(
  store: ScopedWorkspaceStore,
  parent: LeadReadV2Admission,
  child: ScopedLeadCreateAdmission,
): WorkspaceLeadCreateDraftHandle {
  const captured = captureLeadCreateAdmission(store, parent, child, 'command');
  const proof = captured.proof;
  if (proof.purpose !== 'command') denied();
  const authority = proof.authority;
  const handle = store.admitLeadCreateDraft(
    Object.freeze({
      readOptions: parent.options,
      draftId: authority.target.draftId,
      branchId: null,
      metadata: Object.freeze({
        kind: 'lead-create-v1' as const,
        fingerprint: authority.fingerprint,
        enrollmentGeneration: authority.createEnrollment.generation,
        authorizationEpoch: authority.readAuthority.epochs.authorization,
        catalogEpoch: authority.catalogEpoch,
      }),
      assertCurrent: captured.assertCurrent,
      subscribeRetirement: captured.subscribeRetirement,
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
export type LeadCreateDraftDirectory = WorkspaceLeadCreateDraftDirectory;

/** IDs only under explicit directory authority. A fresh exact-capture child
 * remains mandatory before any raw draft or immutable command can be read. */
export function discoverLeadCreateDrafts(
  store: ScopedWorkspaceStore,
  parent: LeadReadV2Admission,
  child: ScopedLeadCreateAdmission,
): LeadCreateDraftDirectory {
  const captured = captureLeadCreateAdmission(
    store,
    parent,
    child,
    'draft-directory',
  );
  const authority = captured.proof.authority;
  return store.discoverLeadCreateDrafts(
    Object.freeze({
      readOptions: parent.options,
      authorizationEpoch: authority.readAuthority.epochs.authorization,
      catalogEpoch: authority.catalogEpoch,
      enrollmentGeneration: authority.createEnrollment.generation,
      assertCurrent: captured.assertCurrent,
      subscribeRetirement: captured.subscribeRetirement,
    }),
  );
}
