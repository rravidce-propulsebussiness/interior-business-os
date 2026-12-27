import { sameScope } from './outbox.ts';
import {
  LEAD_CREATE_DRAFT_MODULE,
  LEAD_CREATE_SUBMISSION_MODULE,
  assertLeadCreateDraftData,
} from './lead-create-draft-data.ts';
import {
  PROJECT_GATE_DRAFT_MODULE,
  PROJECT_GATE_SUBMISSION_MODULE,
  assertProjectGateDraftData,
} from './project-gate-draft-data.ts';
import {
  PROJECT_SITE_REPORT_DRAFT_MODULE,
  PROJECT_SITE_REPORT_SUBMISSION_MODULE,
  assertProjectSiteReportDraftData,
} from './project-site-report-draft-data.ts';
import { registerWorkspaceCommandPort } from './workspace-command-registry.ts';
import type { WorkspaceCompletedDraftSeed } from './workspace-command-types.ts';
import {
  assertOrdinaryDraftMutation,
  parseCompletedDraft,
} from './workspace-draft-completion.ts';
import {
  createWorkspaceAuthorityBoundary,
  storedWorkspaceAuthorization,
  validateWorkspaceTarget,
  WorkspaceAccessDeniedError,
  WorkspaceAuthorityChangedError,
} from './workspace-authority.ts';
import type {
  WorkspaceAuthorization,
  WorkspaceTarget,
} from './workspace-authority.ts';
import { validateDraftWrite } from './draft-store.ts';
import { assertDraftExpected } from './workspace-projection.ts';
import {
  assertDomain,
  domainModules,
  validateDelta,
  validateProjectionPage,
  validateSnapshot,
} from './record-store.ts';
import type { VerifiedSnapshot, VerifiedDelta } from './record-store.ts';
import type {
  JsonValue,
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceStoreChange,
  WorkspaceDraft,
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceProjectionCommit,
  WorkspaceQuery,
  WorkspaceRecord,
  WorkspaceRow,
  WorkspaceWrite,
  WorkspaceLeadDraftAdmission,
  WorkspaceDraftAdmissionHandle,
  WorkspaceProjectGateDraftAdmission,
  WorkspaceProjectGateDraftHandle,
  WorkspaceProjectGateDraftScopeAdmission,
  WorkspaceProjectGateDraftDirectory,
  WorkspaceProjectSiteReportDraftAdmission,
  WorkspaceProjectSiteReportDraftHandle,
  WorkspaceProjectSiteReportDraftScopeAdmission,
  WorkspaceLeadCreateDraftAdmission,
  WorkspaceLeadCreateDraftHandle,
  WorkspaceLeadCreateDraftDirectoryAdmission,
  WorkspaceLeadCreateDraftDirectory,
} from './workspace-types.ts';

const identity = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/;
const moduleName = /^[a-z][a-z0-9_-]{0,79}$/;
const leadDraftFields = new Set(['name', 'phone', 'location', 'notes']);
type DraftGrant = {
  module: string;
  id: string;
  authorization: WorkspaceAuthorization;
  assertCurrent(): void;
  retire(notify?: boolean): void;
};

function sameDraftAuthorization(
  left: WorkspaceAuthorization | undefined,
  right: WorkspaceAuthorization,
): boolean {
  return (
    !!left?.edit &&
    !!right.edit &&
    left.fingerprint === right.fingerprint &&
    left.projection === undefined &&
    left.projectId === right.projectId &&
    left.branchId === right.branchId &&
    left.edit.kind === right.edit.kind &&
    left.edit.fingerprint === right.edit.fingerprint &&
    left.edit.enrollmentGeneration === right.edit.enrollmentGeneration &&
    (left.edit.kind === 'lead-edit-v1' && right.edit.kind === 'lead-edit-v1'
      ? left.edit.baseVersion === right.edit.baseVersion
      : left.edit.kind === 'lead-create-v1' &&
          right.edit.kind === 'lead-create-v1'
        ? left.edit.authorizationEpoch === right.edit.authorizationEpoch &&
          left.edit.catalogEpoch === right.edit.catalogEpoch
        : left.edit.kind === 'project-site-report-v1' &&
            right.edit.kind === 'project-site-report-v1'
          ? left.edit.authorizationEpoch === right.edit.authorizationEpoch &&
            left.edit.projectIncarnation === right.edit.projectIncarnation &&
            left.edit.reportContext === right.edit.reportContext
          : left.edit.kind === 'project-gate-v1' &&
            right.edit.kind === 'project-gate-v1' &&
            left.edit.authorizationEpoch === right.edit.authorizationEpoch &&
            left.edit.projectIncarnation === right.edit.projectIncarnation)
  );
}

export function assertWorkspaceOptions(options: WorkspaceOptions): void {
  if (
    typeof options.scope?.userId !== 'string' ||
    typeof options.scope.organizationId !== 'string' ||
    !identity.test(options.scope.userId) ||
    !identity.test(options.scope.organizationId)
  ) {
    throw new Error('Invalid workspace scope');
  }
  if (
    options.access.kind !== 'fixture' &&
    (options.access.kind !== 'verified' ||
      typeof options.access.getAuthority !== 'function')
  ) {
    throw new Error(
      'Verified access policy or explicit fixture mode is required',
    );
  }
  createWorkspaceAuthorityBoundary(options);
}

function assertIdentity(module: string, id?: string): void {
  if (
    module === 'workspace-commands' ||
    module === PROJECT_GATE_SUBMISSION_MODULE ||
    module === PROJECT_SITE_REPORT_SUBMISSION_MODULE ||
    module === LEAD_CREATE_SUBMISSION_MODULE
  )
    throw new WorkspaceAccessDeniedError();
  if (
    typeof module !== 'string' ||
    !moduleName.test(module) ||
    (id !== undefined && (typeof id !== 'string' || !identity.test(id)))
  ) {
    throw new Error('Invalid workspace record identity');
  }
}

function canonical(value: JsonValue, seen: Set<object>): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || seen.has(value))
    throw new Error('Draft must contain finite JSON data');
  seen.add(value);
  let result: JsonValue;
  if (Array.isArray(value)) result = value.map((item) => canonical(item, seen));
  else {
    if (
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    ) {
      throw new Error('Workspace data must be plain JSON');
    }
    const record: { [key: string]: JsonValue } = Object.create(null) as {
      [key: string]: JsonValue;
    };
    for (const key of Object.keys(value).sort())
      record[key] = canonical(value[key]!, seen);
    result = record;
  }
  seen.delete(value);
  return result;
}

function encodeData(data: WorkspaceData): string {
  if (!data || Array.isArray(data) || typeof data !== 'object')
    throw new Error('Expected a JSON record');
  const json = JSON.stringify(canonical(data, new Set()));
  if (json.length > 1_048_576)
    throw new Error(
      'Record exceeds local workspace size limit; store attachments separately',
    );
  return json;
}

// Backend calls this within its transaction. Equal revisions must represent the same server state.
export function shouldApplyWorkspaceRow(
  before: WorkspaceRow | null,
  after: WorkspaceRow,
): boolean {
  if (after.kind === 'draft' || !before) return true;
  if (before.feed || after.feed)
    throw new Error(
      'Domain projections require the feed checkpoint transaction',
    );
  if (after.revision < before.revision) return false;
  if (after.revision > before.revision) return true;
  if (
    before.deleted !== after.deleted ||
    before.status !== after.status ||
    before.json !== after.json
  ) {
    throw new Error('Conflicting server states for the same record revision');
  }
  return false;
}

export function createWorkspaceStore(
  persistence: WorkspacePersistence,
  options: WorkspaceOptions,
): ScopedWorkspaceStore {
  assertWorkspaceOptions(options);
  const scope = Object.freeze({ ...options.scope });
  const access = Object.freeze({ ...options.access });
  const now = options.now ?? Date.now;
  const authority = createWorkspaceAuthorityBoundary({
    ...options,
    scope,
    access,
  });
  let retired = false;
  let tail: Promise<unknown> = Promise.resolve();
  let closing: Promise<void> | undefined;
  let revokeRequested = false;
  let editorSequence = 0;
  let completionSequence = 0;
  let everAdmittedEdit = false;
  const draftGrants = new Map<string, DraftGrant>();
  const gateDraftDirectories = new Set<() => void>();
  const listeners = new Set<(change?: WorkspaceStoreChange) => void>();
  const pendingWrites = new Set<Promise<unknown>>();
  const pendingWriteIdentities = new Map<Promise<unknown>, string>();
  const failedWrites = new Map<string, unknown>();
  const draftInputVersions = new Map<string, number>();
  const draftAttemptVersions = new Map<string, number>();
  const draftKey = (module: string, id: string) => JSON.stringify([module, id]);
  function inputIdentity(identity: string): string | null {
    let parts: unknown;
    try {
      parts = JSON.parse(identity);
    } catch {
      return null;
    }
    if (!Array.isArray(parts)) return null;
    if (parts[0] === 'draft' && parts.length === 3)
      return draftKey(String(parts[1]), String(parts[2]));
    if (parts[0] === 'editor' && parts.length === 4)
      return draftKey(String(parts[2]), String(parts[3]));
    return null;
  }
  function acceptDraftInput(module: string, id: string, identity: string) {
    const key = draftKey(module, id);
    const version = (draftInputVersions.get(key) ?? 0) + 1;
    const attempt = (draftAttemptVersions.get(identity) ?? 0) + 1;
    if (!Number.isSafeInteger(version) || !Number.isSafeInteger(attempt))
      throw new Error('Draft input generation limit reached');
    draftInputVersions.set(key, version);
    draftAttemptVersions.set(identity, attempt);
  }
  function captureDraftInput(leadId: string): () => boolean {
    guard();
    assertIdentity('leads', leadId);
    const key = draftKey('leads', leadId);
    const version = draftInputVersions.get(key) ?? 0;
    const clear = () =>
      ![...pendingWriteIdentities.values(), ...failedWrites.keys()].some(
        (identity) => inputIdentity(identity) === key,
      );
    const initiallyClear = clear();
    return () => {
      guard();
      return (
        initiallyClear &&
        (draftInputVersions.get(key) ?? 0) === version &&
        clear()
      );
    };
  }
  function notify(change?: WorkspaceStoreChange): void {
    for (const listener of listeners) {
      try {
        listener(change);
      } catch {
        /* Isolated observer. */
      }
    }
  }
  function failAuthority(error: unknown): void {
    if (error instanceof WorkspaceAuthorityChangedError) {
      revokeRequested = true;
      void close().catch(() => undefined);
    }
  }
  function guard(): void {
    if (retired) throw new Error('Workspace scope is closed');
    try {
      authority.assertCurrent();
    } catch (error) {
      failAuthority(error);
      throw error;
    }
  }
  function timestamp(): number {
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0)
      throw new Error('Invalid workspace clock');
    return time;
  }
  const stopExternal = persistence.subscribeExternal?.(() => {
    try {
      guard();
    } catch {
      return;
    }
    notify();
  });
  async function read<T>(
    operation: () => Promise<T>,
    finalGuard?: () => void,
  ): Promise<T> {
    try {
      guard();
      const result = await operation();
      guard();
      finalGuard?.();
      return result;
    } catch (error) {
      failAuthority(error);
      throw error;
    }
  }
  function track<T>(
    identity: string,
    result: Promise<T>,
    nonDurableValidation?: (error: unknown) => boolean,
  ): Promise<T> {
    // Tracking extends only the drain/failure barrier. It must not change tail:
    // a tracked preparation can later enqueue its durable work through write.
    pendingWrites.add(result);
    pendingWriteIdentities.set(result, identity);
    const draftAttempt = draftAttemptVersions.get(identity);
    void result.then(
      () => {
        pendingWrites.delete(result);
        pendingWriteIdentities.delete(result);
        // An earlier successful write cannot acknowledge a later invalid or
        // expired input attempt which failed before it could join the queue.
        if (draftAttempt === draftAttemptVersions.get(identity))
          failedWrites.delete(identity);
      },
      (error) => {
        pendingWrites.delete(result);
        pendingWriteIdentities.delete(result);
        // A classified pre-commit intake validation is not a failed durable
        // command. Do not delete a previous failure with this identity either.
        let validationOnly = false;
        try {
          validationOnly = nonDurableValidation?.(error) === true;
        } catch {
          // Classification is private and conservative if its caller fails.
        }
        if (!validationOnly) failedWrites.set(identity, error);
        failAuthority(error);
      },
    );
    return result;
  }
  function completionAttemptIdentity(leadId: string): string {
    const sequence = completionSequence + 1;
    if (!Number.isSafeInteger(sequence))
      throw new Error('Draft completion attempt limit reached');
    completionSequence = sequence;
    return JSON.stringify(['draft-completion-attempt', sequence, leadId]);
  }
  function trackDraftCompletion<T>(
    leadId: string,
    preparation: Promise<T>,
  ): Promise<T> {
    const identity = completionAttemptIdentity(leadId);
    const accepted = track(identity, preparation);
    // Only a server-derived baseline attempt uses this private path. It has
    // no unsaved user input to acknowledge and must allow a later explicit
    // fresh-admission retry. Keep it in the drain until settlement, then clear
    // this unique attempt alone; raw editors and commands keep their barriers.
    return accepted.then(
      (value) => {
        failedWrites.delete(identity);
        return value;
      },
      (error) => {
        failedWrites.delete(identity);
        throw error;
      },
    );
  }
  function write<T>(
    identity: string,
    operation: (check: () => void) => Promise<T>,
    extraGuard?: () => void,
    nonDurableValidation?: (error: unknown) => boolean,
  ): Promise<T> {
    // Serialize per instance; backend transactions arbitrate other connections/tabs.
    const result = tail.then(async () => {
      const check = () => {
        guard();
        extraGuard?.();
      };
      check();
      const value = await operation(check);
      check();
      notify(
        access.kind === 'fixture' &&
          inputIdentity(identity) === draftKey('preferences', 'last-navigation')
          ? 'navigation-preference'
          : undefined,
      );
      check();
      return value;
    });
    track(identity, result, nonDurableValidation);
    tail = result.catch(() => undefined);
    return result;
  }
  function record(row: WorkspaceRow): WorkspaceRecord {
    return {
      scope,
      module: row.module,
      id: row.id,
      status: row.status,
      revision: row.feed ? null : row.revision,
      ...(row.feed ? { checkpoint: { ...row.feed } } : {}),
      updatedAt: row.updatedAt,
      data: JSON.parse(row.json) as WorkspaceData,
      confirmation: 'server',
    };
  }
  function draft(row: WorkspaceRow): WorkspaceDraft {
    return {
      scope,
      module: row.module,
      id: row.id,
      revision: row.revision,
      updatedAt: row.updatedAt,
      data: JSON.parse(row.json) as WorkspaceData,
      confirmation: 'local-draft',
    };
  }
  function resource(row: WorkspaceRow) {
    return {
      id: row.id,
      ...(row.authorization?.branchId
        ? { branchId: row.authorization.branchId }
        : {}),
      ...(row.authorization?.projectId
        ? { projectId: row.authorization.projectId }
        : {}),
      ...(row.kind === 'record' && row.authorization?.projection
        ? { projection: row.authorization.projection }
        : {}),
    };
  }
  function activeDraftGrant(
    module: string,
    id: string,
  ): DraftGrant | undefined {
    if (
      (module !== 'leads' &&
        module !== PROJECT_GATE_DRAFT_MODULE &&
        module !== PROJECT_SITE_REPORT_DRAFT_MODULE &&
        module !== LEAD_CREATE_DRAFT_MODULE) ||
      access.kind !== 'verified'
    )
      return undefined;
    const grant = draftGrants.get(draftKey(module, id));
    if (!grant) return undefined;
    try {
      grant.assertCurrent();
      return grant;
    } catch {
      return undefined;
    }
  }
  function mayUseDraftGrant(
    action: string,
    module: string,
    target?: WorkspaceTarget & { id?: string; projection?: string },
  ): boolean {
    if (
      (action !== 'draft:read' && action !== 'draft:write') ||
      (module !== 'leads' &&
        module !== PROJECT_GATE_DRAFT_MODULE &&
        module !== PROJECT_SITE_REPORT_DRAFT_MODULE &&
        module !== LEAD_CREATE_DRAFT_MODULE)
    )
      return false;
    if (target) {
      if (!target.id || target.projection !== undefined) return false;
      const grant = activeDraftGrant(module, target.id);
      return (
        !!grant &&
        (target.projectId === undefined ||
          target.projectId === grant.authorization.projectId) &&
        (target.branchId === undefined ||
          target.branchId === grant.authorization.branchId)
      );
    }
    return [...draftGrants.values()].some(
      (grant) =>
        grant.module === module && !!activeDraftGrant(module, grant.id),
    );
  }
  function draftReadGuard(
    module: string,
    id?: string,
    used?: Set<DraftGrant>,
  ): void {
    guard();
    if (
      !authority.allows('draft:read', module) &&
      !authority.allows('draft:recover', module) &&
      !mayUseDraftGrant(
        'draft:read',
        module,
        id === undefined ? undefined : { id },
      )
    )
      throw new WorkspaceAccessDeniedError();
    for (const grant of used ?? []) grant.assertCurrent();
  }
  function captureDraftWrite(module: string, id: string): DraftGrant | null {
    guard();
    const grant = activeDraftGrant(module, id);
    if (grant) return grant;
    authority.assert('draft:write', module);
    return null;
  }
  function validateLeadDraftData(data: WorkspaceData): void {
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      Object.keys(data).some(
        (key) => !leadDraftFields.has(key) || typeof data[key] !== 'string',
      )
    )
      throw new Error(
        'Lead drafts contain only raw name, phone, location and notes fields',
      );
  }
  function prepareDraftAdmission(
    input:
      | WorkspaceLeadDraftAdmission
      | WorkspaceProjectGateDraftScopeAdmission
      | WorkspaceProjectSiteReportDraftScopeAdmission
      | WorkspaceLeadCreateDraftAdmission,
    module: string,
    projectId?: string,
  ) {
    guard();
    if (
      access.kind !== 'verified' ||
      input?.readOptions?.access.kind !== 'verified' ||
      input.readOptions.access.getAuthority !== access.getAuthority ||
      input.readOptions.access.fingerprint !== access.fingerprint ||
      input.readOptions.now !== options.now ||
      !sameScope(input.readOptions.scope, scope) ||
      typeof input.assertCurrent !== 'function' ||
      typeof input.subscribeRetirement !== 'function' ||
      (input.branchId !== null && typeof input.branchId !== 'string')
    )
      throw new WorkspaceAccessDeniedError();
    const assertAdmission = input.assertCurrent.bind(input);
    const subscribeRetirement = input.subscribeRetirement.bind(input);
    assertAdmission();
    const authorization = Object.freeze(
      storedWorkspaceAuthorization({
        fingerprint: access.fingerprint,
        ...(input.branchId === null ? {} : { branchId: input.branchId }),
        ...(projectId === undefined ? {} : { projectId }),
        edit: input.metadata,
      })!,
    );
    if (
      !authorization.edit ||
      (module === 'leads'
        ? authorization.edit.kind !== 'lead-edit-v1'
        : module === LEAD_CREATE_DRAFT_MODULE
          ? authorization.edit.kind !== 'lead-create-v1'
          : module === PROJECT_SITE_REPORT_DRAFT_MODULE
            ? authorization.edit.kind !== 'project-site-report-v1'
            : module !== PROJECT_GATE_DRAFT_MODULE ||
              authorization.edit.kind !== 'project-gate-v1')
    )
      throw new WorkspaceAccessDeniedError();
    return { authorization, assertAdmission, subscribeRetirement };
  }
  function installDraftGrant(
    input:
      | WorkspaceLeadDraftAdmission
      | WorkspaceProjectGateDraftAdmission
      | WorkspaceProjectSiteReportDraftAdmission
      | WorkspaceLeadCreateDraftAdmission,
    module: string,
    id: string,
    projectId?: string,
  ): DraftGrant {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    )
      throw new WorkspaceAccessDeniedError();
    const { authorization, assertAdmission, subscribeRetirement } =
      prepareDraftAdmission(input, module, projectId);
    const key = draftKey(module, id);
    let closed = false;
    let stop = () => {};
    const grant: DraftGrant = {
      module,
      id,
      authorization,
      assertCurrent() {
        guard();
        if (closed || draftGrants.get(key) !== grant)
          throw new WorkspaceAccessDeniedError();
        try {
          assertAdmission();
          guard();
          if (closed || draftGrants.get(key) !== grant)
            throw new WorkspaceAccessDeniedError();
        } catch {
          grant.retire();
          throw new WorkspaceAccessDeniedError();
        }
      },
      retire(announce = true) {
        if (closed) return;
        closed = true;
        stop();
        if (draftGrants.get(key) === grant) draftGrants.delete(key);
        if (announce) notify();
      },
    };
    // Set before publishing any edit affordance, including synchronous observers.
    everAdmittedEdit = true;
    draftGrants.get(key)?.retire(false);
    draftGrants.set(key, grant);
    try {
      const unsubscribe = subscribeRetirement(() => grant.retire());
      if (closed) {
        unsubscribe();
        throw new WorkspaceAccessDeniedError();
      }
      stop = unsubscribe;
      grant.assertCurrent();
      notify();
      grant.assertCurrent();
      return grant;
    } catch (error) {
      grant.retire();
      throw error;
    }
  }
  function admitLeadDraft(
    input: WorkspaceLeadDraftAdmission,
  ): WorkspaceDraftAdmissionHandle {
    const grant = installDraftGrant(input, 'leads', input?.leadId);
    if (grant.authorization.edit?.kind !== 'lead-edit-v1')
      throw new WorkspaceAccessDeniedError();
    return Object.freeze({
      leadId: grant.id,
      metadata: grant.authorization.edit,
      assertCurrent: grant.assertCurrent,
      close: () => grant.retire(),
    });
  }
  function admitProjectGateDraft(
    input: WorkspaceProjectGateDraftAdmission,
  ): WorkspaceProjectGateDraftHandle {
    guard();
    const project = {
      id: input?.projectId,
      projectId: input?.projectId,
      projection: 'project-gate-header-v1',
      ...(input?.branchId ? { branchId: input.branchId } : {}),
    };
    authority.assert('record:read', 'projects', project);
    authority.assert('projection:replace', 'projects', project);
    const grant = installDraftGrant(
      input,
      PROJECT_GATE_DRAFT_MODULE,
      input?.draftId,
      input?.projectId,
    );
    if (
      grant.authorization.edit?.kind !== 'project-gate-v1' ||
      !grant.authorization.projectId
    )
      throw new WorkspaceAccessDeniedError();
    return Object.freeze({
      draftId: grant.id,
      projectId: grant.authorization.projectId,
      metadata: grant.authorization.edit,
      assertCurrent: grant.assertCurrent,
      close: () => grant.retire(),
    });
  }
  function admitProjectSiteReportDraft(
    input: WorkspaceProjectSiteReportDraftAdmission,
  ): WorkspaceProjectSiteReportDraftHandle {
    guard();
    const project = {
      id: input?.projectId,
      projectId: input?.projectId,
      projection: 'project-gate-header-v1',
      ...(input?.branchId ? { branchId: input.branchId } : {}),
    };
    authority.assert('record:read', 'projects', project);
    authority.assert('projection:replace', 'projects', project);
    const grant = installDraftGrant(
      input,
      PROJECT_SITE_REPORT_DRAFT_MODULE,
      input?.draftId,
      input?.projectId,
    );
    if (
      grant.authorization.edit?.kind !== 'project-site-report-v1' ||
      !grant.authorization.projectId
    )
      throw new WorkspaceAccessDeniedError();
    return Object.freeze({
      draftId: grant.id,
      projectId: grant.authorization.projectId,
      metadata: grant.authorization.edit,
      assertCurrent: grant.assertCurrent,
      close: () => grant.retire(),
    });
  }
  function discoverProjectCaptureDrafts(
    input:
      | WorkspaceProjectGateDraftScopeAdmission
      | WorkspaceProjectSiteReportDraftScopeAdmission,
    module:
      | typeof PROJECT_GATE_DRAFT_MODULE
      | typeof PROJECT_SITE_REPORT_DRAFT_MODULE,
  ): WorkspaceProjectGateDraftDirectory {
    const { authorization, assertAdmission, subscribeRetirement } =
      prepareDraftAdmission(input, module, input?.projectId);
    const project = {
      id: input.projectId,
      projectId: input.projectId,
      projection: 'project-gate-header-v1',
      ...(input.branchId === null ? {} : { branchId: input.branchId }),
    };
    let closed = false;
    let stop = () => {};
    let after: string | undefined;
    let done = false;
    let pageTail: Promise<unknown> = Promise.resolve();
    const closeDirectory = () => {
      if (closed) return;
      closed = true;
      gateDraftDirectories.delete(closeDirectory);
      stop();
    };
    const assertCurrent = () => {
      try {
        guard();
        if (closed) throw new WorkspaceAccessDeniedError();
        assertAdmission();
        authority.assert('record:read', 'projects', project);
        authority.assert('projection:replace', 'projects', project);
        guard();
        if (closed) throw new WorkspaceAccessDeniedError();
      } catch {
        closeDirectory();
        throw new WorkspaceAccessDeniedError();
      }
    };
    assertCurrent();
    gateDraftDirectories.add(closeDirectory);
    try {
      const unsubscribe = subscribeRetirement(closeDirectory);
      if (closed) {
        unsubscribe();
        throw new WorkspaceAccessDeniedError();
      }
      stop = unsubscribe;
      assertCurrent();
    } catch (error) {
      closeDirectory();
      throw error;
    }
    return Object.freeze({
      assertCurrent,
      close: closeDirectory,
      nextPage() {
        const pending = pageTail
          .then(() =>
            read(async () => {
              assertCurrent();
              if (done)
                return Object.freeze({
                  ids: Object.freeze([] as string[]),
                  done: true,
                });
              const rows = await persistence.list('draft', module, {
                limit: 64,
                offset: 0,
                ...(after === undefined ? {} : { after }),
              });
              assertCurrent();
              if (rows.length > 64)
                throw new Error('Invalid project draft discovery page');
              let previous = after ?? '';
              const ids: string[] = [];
              for (const row of rows) {
                if (
                  row.kind !== 'draft' ||
                  row.module !== module ||
                  row.deleted !== 0 ||
                  row.id <= previous ||
                  !identity.test(row.id)
                )
                  throw new Error('Invalid project draft discovery page');
                previous = row.id;
                if (sameDraftAuthorization(row.authorization, authorization))
                  ids.push(row.id);
              }
              assertCurrent();
              if (rows.length) after = previous;
              done = rows.length < 64;
              return Object.freeze({ ids: Object.freeze(ids), done });
            }, assertCurrent),
          )
          .then((page) => {
            assertCurrent();
            return page;
          });
        pageTail = pending.catch(() => undefined);
        return pending;
      },
    });
  }
  function discoverProjectGateDrafts(
    input: WorkspaceProjectGateDraftScopeAdmission,
  ): WorkspaceProjectGateDraftDirectory {
    return discoverProjectCaptureDrafts(input, PROJECT_GATE_DRAFT_MODULE);
  }
  function discoverProjectSiteReportDrafts(
    input: WorkspaceProjectSiteReportDraftScopeAdmission,
  ): WorkspaceProjectGateDraftDirectory {
    return discoverProjectCaptureDrafts(
      input,
      PROJECT_SITE_REPORT_DRAFT_MODULE,
    );
  }
  function admitLeadCreateDraft(
    input: WorkspaceLeadCreateDraftAdmission,
  ): WorkspaceLeadCreateDraftHandle {
    guard();
    // An empty internal resource ID matches only the organization capability.
    authority.assert('record:read', 'leads', {
      id: '',
      projection: 'lead-root-v1',
    });
    authority.assert('projection:replace', 'leads', {
      id: '',
      projection: 'lead-root-v1',
    });
    if (input?.branchId !== null) throw new WorkspaceAccessDeniedError();
    const grant = installDraftGrant(
      input,
      LEAD_CREATE_DRAFT_MODULE,
      input?.draftId,
    );
    if (grant.authorization.edit?.kind !== 'lead-create-v1')
      throw new WorkspaceAccessDeniedError();
    return Object.freeze({
      draftId: grant.id,
      metadata: grant.authorization.edit,
      assertCurrent: grant.assertCurrent,
      close: () => grant.retire(),
    });
  }
  function discoverLeadCreateDrafts(
    input: WorkspaceLeadCreateDraftDirectoryAdmission,
  ): WorkspaceLeadCreateDraftDirectory {
    guard();
    if (
      access.kind !== 'verified' ||
      input?.readOptions?.access.kind !== 'verified' ||
      input.readOptions.access.getAuthority !== access.getAuthority ||
      input.readOptions.access.fingerprint !== access.fingerprint ||
      input.readOptions.now !== options.now ||
      !sameScope(input.readOptions.scope, scope) ||
      typeof input.assertCurrent !== 'function' ||
      typeof input.subscribeRetirement !== 'function' ||
      !/^[a-f0-9]{64}$/.test(input.authorizationEpoch) ||
      !/^[a-f0-9]{64}$/.test(input.catalogEpoch) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        input.enrollmentGeneration,
      )
    )
      throw new WorkspaceAccessDeniedError();
    const assertAdmission = input.assertCurrent.bind(input);
    const subscribeRetirement = input.subscribeRetirement.bind(input);
    const captured = Object.freeze({
      fingerprint: access.fingerprint,
      authorizationEpoch: input.authorizationEpoch,
      catalogEpoch: input.catalogEpoch,
      enrollmentGeneration: input.enrollmentGeneration,
    });
    let closed = false;
    let stop = () => {};
    let after: string | undefined;
    let done = false;
    let pageTail: Promise<unknown> = Promise.resolve();
    const closeDirectory = () => {
      if (closed) return;
      closed = true;
      gateDraftDirectories.delete(closeDirectory);
      stop();
    };
    const assertCurrent = () => {
      try {
        guard();
        if (closed) throw new WorkspaceAccessDeniedError();
        assertAdmission();
        authority.assert('record:read', 'leads', {
          id: '',
          projection: 'lead-root-v1',
        });
        authority.assert('projection:replace', 'leads', {
          id: '',
          projection: 'lead-root-v1',
        });
        guard();
        if (closed) throw new WorkspaceAccessDeniedError();
      } catch {
        closeDirectory();
        throw new WorkspaceAccessDeniedError();
      }
    };
    assertCurrent();
    gateDraftDirectories.add(closeDirectory);
    try {
      const unsubscribe = subscribeRetirement(closeDirectory);
      if (closed) {
        unsubscribe();
        throw new WorkspaceAccessDeniedError();
      }
      stop = unsubscribe;
      assertCurrent();
    } catch (error) {
      closeDirectory();
      throw error;
    }
    return Object.freeze({
      assertCurrent,
      close: closeDirectory,
      nextPage() {
        const pending = pageTail
          .then(() =>
            read(async () => {
              assertCurrent();
              if (done)
                return Object.freeze({
                  ids: Object.freeze([] as string[]),
                  done: true,
                });
              const rows = await persistence.list(
                'draft',
                LEAD_CREATE_DRAFT_MODULE,
                {
                  limit: 64,
                  offset: 0,
                  ...(after === undefined ? {} : { after }),
                },
              );
              assertCurrent();
              if (rows.length > 64)
                throw new Error('Invalid lead capture discovery page');
              let previous = after ?? '';
              const ids: string[] = [];
              for (const row of rows) {
                if (
                  row.kind !== 'draft' ||
                  row.module !== LEAD_CREATE_DRAFT_MODULE ||
                  row.deleted !== 0 ||
                  row.id <= previous ||
                  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
                    row.id,
                  )
                )
                  throw new Error('Invalid lead capture discovery page');
                previous = row.id;
                const auth = row.authorization;
                // Directory authority permits IDs under this current stable tuple,
                // not raw access under another capture's purpose fingerprint.
                if (
                  auth?.fingerprint === captured.fingerprint &&
                  auth.projection === undefined &&
                  auth.branchId === undefined &&
                  auth.projectId === undefined &&
                  auth.edit?.kind === 'lead-create-v1' &&
                  auth.edit.authorizationEpoch ===
                    captured.authorizationEpoch &&
                  auth.edit.catalogEpoch === captured.catalogEpoch &&
                  auth.edit.enrollmentGeneration ===
                    captured.enrollmentGeneration
                )
                  ids.push(row.id);
              }
              assertCurrent();
              if (rows.length) after = previous;
              done = rows.length < 64;
              return Object.freeze({ ids: Object.freeze(ids), done });
            }, assertCurrent),
          )
          .then((page) => {
            assertCurrent();
            return page;
          });
        pageTail = pending.catch(() => undefined);
        return pending;
      },
    });
  }
  function mayReadRow(row: WorkspaceRow, used?: Set<DraftGrant>): boolean {
    guard();
    if (access.kind === 'fixture') return true;
    if (row.kind === 'record') {
      if (
        row.authorization?.fingerprint !== authority.binding!.fingerprint ||
        !row.authorization.projection
      )
        return false;
      return authority.allows('record:read', row.module, resource(row));
    }
    if (row.authorization?.edit) {
      const grant = activeDraftGrant(row.module, row.id);
      if (
        !grant ||
        !sameDraftAuthorization(row.authorization, grant.authorization)
      )
        return false;
      used?.add(grant);
      return true;
    }
    return authority.allows(
      row.authorization?.fingerprint === authority.binding!.fingerprint
        ? 'draft:read'
        : 'draft:recover',
      row.module,
      resource(row),
    );
  }
  function assertReadRow(row: WorkspaceRow): void {
    if (!mayReadRow(row)) throw new WorkspaceAccessDeniedError();
  }
  function assertModuleRead(kind: WorkspaceRow['kind'], module: string): void {
    guard();
    if (kind === 'record') authority.assert('record:read', module);
    else draftReadGuard(module);
  }
  async function draftAuthorization(
    module: string,
    id: string,
    before: WorkspaceRow | null,
    grant: DraftGrant | null = null,
  ): Promise<WorkspaceAuthorization | undefined> {
    assertOrdinaryDraftMutation(before);
    if (access.kind === 'fixture') return undefined;
    if (grant) {
      grant.assertCurrent();
      if (
        module !== grant.module ||
        id !== grant.id ||
        (before &&
          !sameDraftAuthorization(before.authorization, grant.authorization))
      )
        throw new WorkspaceAccessDeniedError();
      return before?.authorization?.submission
        ? Object.freeze({
            ...grant.authorization,
            submission: before.authorization.submission,
          })
        : grant.authorization;
    }
    if (before?.authorization?.edit) throw new WorkspaceAccessDeniedError();
    let origin = before?.authorization;
    if (!before) {
      const confirmed = await persistence.get('record', module, id);
      guard();
      if (
        confirmed &&
        !confirmed.deleted &&
        confirmed.authorization?.fingerprint === authority.binding!.fingerprint
      ) {
        assertReadRow(confirmed);
        origin = confirmed.authorization;
      }
    }
    const target = {
      ...(origin?.branchId ? { branchId: origin.branchId } : {}),
      ...(origin?.projectId ? { projectId: origin.projectId } : {}),
    };
    if (
      before &&
      before.authorization?.fingerprint !== authority.binding!.fingerprint
    )
      authority.assert('draft:recover', module, { id, ...target });
    authority.assert('draft:write', module, { id, ...target });
    return { fingerprint: authority.binding!.fingerprint, ...target };
  }
  async function listRows(
    kind: WorkspaceRow['kind'],
    module: string,
    query: WorkspaceQuery = {},
    used?: Set<DraftGrant>,
  ): Promise<WorkspaceRow[]> {
    assertIdentity(module, query.after);
    assertModuleRead(kind, module);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const { status, idPrefix, order } = query;
    let after = query.after;
    assertIdentity(module, idPrefix);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 500 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (query.search?.length ?? 0) > 500 ||
      (order !== undefined && order !== 'asc' && order !== 'desc') ||
      (idPrefix !== undefined &&
        after !== undefined &&
        !after.startsWith(idPrefix))
    ) {
      throw new Error('Invalid local pagination');
    }
    const search = query.search?.trim().toLocaleLowerCase();
    if (!search && access.kind === 'fixture')
      return persistence.list(kind, module, {
        limit,
        offset,
        status,
        idPrefix,
        order,
        after,
      });
    const result: WorkspaceRow[] = [];
    let matches = 0;
    while (result.length < limit) {
      guard();
      // Both backends seek within their existing scoped module/status index. Keep payload
      // batches bounded and never revisit the scanned prefix when search or grants filter it.
      const batch = Math.min(200, Math.max(50, limit - result.length));
      const page = await persistence.list(kind, module, {
        limit: batch,
        offset: 0,
        status,
        idPrefix,
        order,
        after,
      });
      for (const row of page) {
        if (!mayReadRow(row, used)) continue;
        if (
          search &&
          !row.json.toLocaleLowerCase().includes(search) &&
          !row.id.toLocaleLowerCase().includes(search)
        )
          continue;
        if (matches++ >= offset) result.push(row);
        if (result.length === limit) break;
      }
      if (page.length < batch) break;
      const next = page.at(-1)!.id;
      if (
        after !== undefined &&
        (order === 'desc' ? next >= after : next <= after)
      )
        throw new Error('Invalid local page progression');
      after = next;
    }
    return result;
  }
  function saveDraft(
    module: string,
    id: string,
    data: WorkspaceData,
    expected: () => number | null,
    writeIdentity: string,
    committed?: (revision: number) => void,
    captured?: { grant: DraftGrant | null },
  ): Promise<WorkspaceDraft> {
    try {
      assertIdentity(module, id);
    } catch (error) {
      if (error instanceof WorkspaceAccessDeniedError)
        return Promise.reject(error);
      throw error;
    }
    acceptDraftInput(module, id, writeIdentity);
    let json: string;
    let grant: DraftGrant | null;
    try {
      grant = captured ? captured.grant : captureDraftWrite(module, id);
      grant?.assertCurrent();
    } catch (error) {
      // An editor accepted under a live grant can still hold unsaved input
      // when that grant expires. Preserve its explicit discard/recovery
      // barrier even if the next save cannot enter the durable queue.
      if (captured?.grant) failedWrites.set(writeIdentity, error);
      return Promise.reject(error);
    }
    try {
      if (grant?.authorization.edit?.kind === 'lead-edit-v1')
        validateLeadDraftData(data);
      else if (grant?.authorization.edit?.kind === 'project-gate-v1')
        assertProjectGateDraftData(data);
      else if (grant?.authorization.edit?.kind === 'project-site-report-v1')
        assertProjectSiteReportDraftData(data);
      else if (grant?.authorization.edit?.kind === 'lead-create-v1')
        assertLeadCreateDraftData(data);
      json = encodeData(data);
      validateDraftWrite(expected(), json);
    } catch (error) {
      failedWrites.set(writeIdentity, error);
      throw error;
    }
    try {
      guard();
      if (!grant) authority.assert('draft:write', module);
    } catch (error) {
      return Promise.reject(error);
    }
    return write(
      writeIdentity,
      async (check) => {
        const expectedRevision = expected();
        const before = await persistence.get('draft', module, id);
        check();
        const authorization = await draftAuthorization(
          module,
          id,
          before,
          grant,
        );
        assertDraftExpected(before, expectedRevision);
        const revision = (before?.revision ?? 0) + 1;
        if (!Number.isSafeInteger(revision))
          throw new Error('Draft revision limit reached');
        const row: WorkspaceRow = {
          kind: 'draft',
          module,
          id,
          json,
          status: 'draft',
          revision,
          updatedAt: timestamp(),
          deleted: 0,
          ...(authorization ? { authorization } : {}),
        };
        const authorize = () => {
          check();
          if (grant) grant.assertCurrent();
          else authority.assert('draft:write', module, resource(row));
          if (
            before &&
            access.kind === 'verified' &&
            before.authorization?.fingerprint !== authority.binding!.fingerprint
          )
            authority.assert('draft:recover', module, resource(row));
        };
        await persistence.commit(
          { writes: [{ type: 'draft', row, expectedRevision }] },
          authorize,
        );
        check();
        committed?.(revision);
        return draft(row);
      },
      grant ? grant.assertCurrent : undefined,
    );
  }
  async function seedCompletedDraft(
    input: WorkspaceCompletedDraftSeed,
    assertCurrent: () => void,
  ): Promise<void> {
    guard();
    assertCurrent();
    const before = input.expected;
    const marker = parseCompletedDraft(before);
    const fresh = storedWorkspaceAuthorization(input.freshAuthorization);
    const grant = activeDraftGrant('leads', before.id);
    if (
      access.kind !== 'verified' ||
      !marker ||
      fresh?.edit?.kind !== 'lead-edit-v1' ||
      before.authorization?.edit?.kind !== 'lead-edit-v1' ||
      !grant ||
      !sameDraftAuthorization(fresh, grant.authorization) ||
      fresh.fingerprint !== before.authorization.fingerprint ||
      fresh.branchId !== before.authorization.branchId ||
      fresh.projection !== undefined ||
      fresh.projectId !== undefined ||
      fresh.edit.enrollmentGeneration !==
        before.authorization.edit.enrollmentGeneration ||
      fresh.edit.baseVersion !== before.authorization.edit.baseVersion + 1 ||
      input.confirmation.kind !== 'draft' ||
      input.confirmation.module !== 'workspace-commands' ||
      input.confirmation.id !== marker.submissionId ||
      input.confirmation.deleted !== 0 ||
      input.confirmation.status !== 'confirmed'
    )
      throw new WorkspaceAccessDeniedError();
    validateLeadDraftData(input.fields);
    if (
      Object.keys(input.fields).sort().join(',') !== 'location,name,notes,phone'
    )
      throw new WorkspaceAccessDeniedError();
    const json = encodeData(input.fields);
    const revision = before.revision + 1;
    validateDraftWrite(before.revision, json);
    if (!Number.isSafeInteger(revision))
      throw new Error('Draft revision limit reached');
    const inputClear = captureDraftInput(before.id);
    const checkAdmission = () => {
      assertCurrent();
      grant.assertCurrent();
      if (!inputClear())
        throw new Error('Lead input needs attention before a new draft');
    };
    checkAdmission();
    const identity = completionAttemptIdentity(before.id);
    try {
      await write(
        identity,
        async (check) => {
          checkAdmission();
          const row: WorkspaceRow = {
            kind: 'draft',
            module: 'leads',
            id: before.id,
            status: 'draft',
            deleted: 0,
            revision,
            updatedAt: timestamp(),
            json,
            authorization: grant.authorization,
          };
          await persistence.commit(
            {
              writes: [
                { type: 'draft', row, expectedRevision: before.revision },
              ],
              assertRows: [before, input.confirmation],
            },
            () => {
              check();
              checkAdmission();
            },
          );
        },
        checkAdmission,
      );
    } finally {
      // A failed derived baseline preserves the marker/receipt or the already
      // committed fresh row. It cannot clear any editor/command failure or
      // prevent a later explicit admission from retrying its own baseline.
      failedWrites.delete(identity);
    }
  }
  function prepareProjection(
    batch: VerifiedSnapshot | VerifiedDelta,
    kind: 'snapshot' | 'delta',
  ): Exclude<WorkspaceProjectionCommit, { kind: 'invalidate' }> {
    guard();
    if (kind === 'delta') validateDelta(batch as VerifiedDelta, scope);
    else validateSnapshot(batch, scope);
    const moduleKey = domainModules[batch.domain];
    const action =
      kind === 'snapshot' ? 'projection:replace' : 'projection:delta';
    if (access.kind === 'verified') {
      if (
        batch.authorityFingerprint !== authority.binding!.fingerprint ||
        !batch.projection
      )
        throw new WorkspaceAccessDeniedError();
      authority.assertProjection(action, moduleKey, batch.projection);
    }
    const next = Object.freeze({ ...batch.next });
    const updatedAt = timestamp();
    return {
      kind,
      domain: batch.domain,
      expected: batch.expected ? { ...batch.expected } : null,
      next,
      updatedAt,
      ...(access.kind === 'verified'
        ? {
            authorization: {
              fingerprint: authority.binding!.fingerprint,
              projection: batch.projection!,
            },
          }
        : {}),
      deleteIds:
        kind === 'delta' ? [...(batch as VerifiedDelta).deleteIds] : [],
      rows: batch.records.map((item) => {
        const target: WorkspaceTarget = { ...item.target };
        validateWorkspaceTarget(target);
        if (batch.domain === 'project') {
          if (target.projectId !== undefined && target.projectId !== item.id)
            throw new WorkspaceAccessDeniedError();
        }
        const resolvedTarget =
          batch.domain === 'project'
            ? { ...target, projectId: item.id }
            : target;
        if (access.kind === 'verified')
          authority.assert(action, moduleKey, {
            id: item.id,
            projection: batch.projection!,
            ...resolvedTarget,
          });
        const data = JSON.parse(item.body) as WorkspaceData;
        const status =
          typeof data.status === 'string' &&
          data.status.length > 0 &&
          data.status.length <= 100
            ? data.status
            : 'confirmed';
        return {
          kind: 'record',
          module: domainModules[batch.domain],
          id: item.id,
          json: encodeData(data),
          status,
          revision: 0,
          feed: next,
          updatedAt,
          deleted: 0,
          ...(access.kind === 'verified'
            ? {
                authorization: {
                  fingerprint: authority.binding!.fingerprint,
                  projection: batch.projection!,
                  ...resolvedTarget,
                },
              }
            : {}),
        };
      }),
    };
  }
  async function commitProjection(
    projection: Exclude<WorkspaceProjectionCommit, { kind: 'invalidate' }>,
    action: 'projection:replace' | 'projection:delta',
    check: () => void,
    authorityGuard?: () => void,
  ): Promise<void> {
    const deletionTargets: (WorkspaceTarget & {
      id: string;
      projection?: string;
    })[] = [];
    // Only removals need stored targets; backend image and cursor checks remain.
    if (
      projection.authorization &&
      (projection.kind === 'snapshot' || projection.deleteIds.length > 0)
    ) {
      const before = await persistence.getProjection(projection.domain);
      check();
      const incoming = new Set(projection.rows.map((row) => row.id));
      const removed =
        projection.kind === 'snapshot'
          ? before.rows
              .filter((row) => !incoming.has(row.id))
              .map((row) => row.id)
          : projection.deleteIds;
      for (const id of removed) {
        const row = before.rows.find((item) => item.id === id);
        deletionTargets.push(
          row
            ? resource(row)
            : { id, projection: projection.authorization.projection },
        );
      }
    }
    await persistence.commit({ writes: [], projection }, () => {
      check();
      if (projection.authorization) {
        const moduleKey = domainModules[projection.domain];
        authority.assertProjection(
          action,
          moduleKey,
          projection.authorization.projection!,
        );
        for (const row of projection.rows)
          authority.assert(action, moduleKey, resource(row));
        for (const target of deletionTargets)
          authority.assert(action, moduleKey, target);
      }
      authorityGuard?.();
    });
  }
  function retire(): void {
    if (retired) return;
    retired = true;
    for (const grant of [...draftGrants.values()]) grant.retire(false);
    for (const closeDirectory of [...gateDraftDirectories]) closeDirectory();
    persistence.retire?.(revokeRequested);
    stopExternal?.();
    notify();
    listeners.clear();
  }
  function close(): Promise<void> {
    retire();
    return (closing ??= tail.then(async () => {
      try {
        if (revokeRequested)
          await persistence.revoke(() => {
            if (!retired)
              throw new Error('Revocation cleanup requires retirement');
          });
      } finally {
        await persistence.close();
      }
    }));
  }
  const store: ScopedWorkspaceStore = {
    scope,
    mode: access.kind,
    get hasEverAdmittedEdit() {
      return everAdmittedEdit;
    },
    admitLeadDraft,
    admitLeadCreateDraft,
    discoverLeadCreateDrafts,
    admitProjectGateDraft,
    discoverProjectGateDrafts,
    admitProjectSiteReportDraft,
    discoverProjectSiteReportDrafts,
    can(action, module, target) {
      try {
        guard();
        if (
          module === 'workspace-commands' ||
          module === PROJECT_GATE_SUBMISSION_MODULE ||
          module === PROJECT_SITE_REPORT_SUBMISSION_MODULE ||
          module === LEAD_CREATE_SUBMISSION_MODULE
        )
          return false;
        if (access.kind === 'fixture') return true;
      } catch {
        return false;
      }
      try {
        assertIdentity(module, target?.id);
        if (target)
          validateWorkspaceTarget({
            ...(target.branchId !== undefined
              ? { branchId: target.branchId }
              : {}),
            ...(target.projectId !== undefined
              ? { projectId: target.projectId }
              : {}),
          });
      } catch {
        return false;
      }
      try {
        return (
          mayUseDraftGrant(action, module, target) ||
          authority.allows(
            action,
            module,
            target ? { ...target, id: target.id ?? '' } : undefined,
          )
        );
      } catch (error) {
        failAuthority(error);
        return false;
      }
    },
    list: (module, query) =>
      read(async () => (await listRows('record', module, query)).map(record)),
    get: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        assertModuleRead('record', module);
        const row = await persistence.get('record', module, id);
        return row && !row.deleted && mayReadRow(row) ? record(row) : null;
      }),
    saveDraft(module, id, data, expectedRevision) {
      return saveDraft(
        module,
        id,
        data,
        () => expectedRevision,
        JSON.stringify(['draft', module, id]),
      );
    },
    createDraftEditor(module, id, expectedRevision) {
      assertIdentity(module, id);
      validateDraftWrite(expectedRevision, '{}');
      const captured = { grant: captureDraftWrite(module, id) };
      let base = expectedRevision;
      let closed = false;
      let pending: Promise<unknown> = Promise.resolve();
      const editorIdentity = JSON.stringify([
        'editor',
        ++editorSequence,
        module,
        id,
      ]);
      return {
        save(data) {
          if (closed)
            return Promise.reject(new Error('Draft editor is closed'));
          // Enqueue now, not in a detached promise chain: workspace.flush sees every accepted edit.
          const result = saveDraft(
            module,
            id,
            data,
            () => base,
            editorIdentity,
            (revision) => {
              base = revision;
            },
            captured,
          );
          // A later rejection before queueing must not replace an earlier
          // accepted save in this editor's explicit-discard drain.
          pending = Promise.allSettled([pending, result]).then(() => undefined);
          return result;
        },
        async discard() {
          closed = true;
          await pending;
          guard();
          // Explicitly discarding this editor's unsaved recovery state does not
          // delete its persisted draft or grant access after edit retirement.
          if (!captured.grant) authority.assert('draft:write', module);
          failedWrites.delete(editorIdentity);
        },
        close() {
          closed = true;
        },
      };
    },
    getDraft(module, id) {
      const used = new Set<DraftGrant>();
      return read(
        async () => {
          assertIdentity(module, id);
          draftReadGuard(module, id);
          const row = await persistence.get('draft', module, id);
          return row && !row.deleted && mayReadRow(row, used)
            ? draft(row)
            : null;
        },
        () => draftReadGuard(module, id, used),
      );
    },
    getDraftState(module, id) {
      const used = new Set<DraftGrant>();
      return read(
        async () => {
          assertIdentity(module, id);
          draftReadGuard(module, id);
          const row = await persistence.get('draft', module, id);
          if (row && !mayReadRow(row, used))
            return { draft: null, revision: null };
          return {
            draft: row && !row.deleted ? draft(row) : null,
            revision: row?.revision ?? null,
          };
        },
        () => draftReadGuard(module, id, used),
      );
    },
    listDrafts(module, query) {
      const used = new Set<DraftGrant>();
      return read(
        async () => (await listRows('draft', module, query, used)).map(draft),
        () => draftReadGuard(module, undefined, used),
      );
    },
    deleteDraft(module, id, expectedRevision) {
      try {
        assertIdentity(module, id);
      } catch (error) {
        if (error instanceof WorkspaceAccessDeniedError)
          return Promise.reject(error);
        throw error;
      }
      validateDraftWrite(expectedRevision, '{}');
      let grant: DraftGrant | null;
      try {
        grant = captureDraftWrite(module, id);
      } catch (error) {
        return Promise.reject(error);
      }
      const writeIdentity = JSON.stringify(['draft', module, id]);
      acceptDraftInput(module, id, writeIdentity);
      return write(
        writeIdentity,
        async (check) => {
          const before = await persistence.get('draft', module, id);
          check();
          const authorization = await draftAuthorization(
            module,
            id,
            before,
            grant,
          );
          assertDraftExpected(before, expectedRevision);
          const revision = (before?.revision ?? 0) + 1;
          if (!Number.isSafeInteger(revision))
            throw new Error('Draft revision limit reached');
          const row: WorkspaceRow = {
            kind: 'draft',
            module,
            id,
            json: '{}',
            status: 'deleted',
            revision,
            updatedAt: timestamp(),
            deleted: 1,
            ...(authorization ? { authorization } : {}),
          };
          // Retain a revisioned tombstone to prevent delete/recreate ABA overwrites by a stale editor.
          await persistence.commit(
            { writes: [{ type: 'draft', row, expectedRevision }] },
            () => {
              check();
              if (grant) grant.assertCurrent();
              else authority.assert('draft:write', module, resource(row));
              if (
                before &&
                access.kind === 'verified' &&
                before.authorization?.fingerprint !==
                  authority.binding!.fingerprint
              )
                authority.assert('draft:recover', module, resource(row));
            },
          );
        },
        grant ? grant.assertCurrent : undefined,
      );
    },
    applyChangeBatch(batch) {
      if (access.kind !== 'fixture')
        return Promise.reject(
          new Error(
            'Legacy change batches are fixture-only; verified access requires domain feed contracts',
          ),
        );
      if (!sameScope(batch.scope, scope))
        return Promise.reject(new Error('Change batch scope mismatch'));
      if (
        (batch.expectedCursor !== null &&
          typeof batch.expectedCursor !== 'string') ||
        typeof batch.nextCursor !== 'string' ||
        !batch.nextCursor.length ||
        batch.nextCursor.length > 4096 ||
        (batch.expectedCursor?.length ?? 0) > 4096 ||
        batch.changes.length > 1000
      ) {
        return Promise.reject(new Error('Invalid change batch'));
      }
      const updatedAt = timestamp();
      const writes: WorkspaceWrite[] = batch.changes.map((change) => {
        assertIdentity(change.module, change.id);
        if (!Number.isSafeInteger(change.revision) || change.revision < 0)
          throw new Error('Invalid server revision');
        const status =
          change.kind === 'upsert' ? (change.status ?? 'confirmed') : 'deleted';
        if (typeof status !== 'string' || !status.length || status.length > 100)
          throw new Error('Invalid record status');
        return {
          type: 'put',
          row: {
            kind: 'record',
            module: change.module,
            id: change.id,
            revision: change.revision,
            updatedAt,
            status,
            deleted: change.kind === 'delete' ? 1 : 0,
            json: change.kind === 'upsert' ? encodeData(change.data) : '{}',
          },
        };
      });
      const cursor = { expected: batch.expectedCursor, next: batch.nextCursor };
      return write('sync', (check) =>
        persistence.commit({ writes, cursor }, check),
      );
    },
    getCursor: () =>
      read(() => {
        if (access.kind !== 'fixture') throw new WorkspaceAccessDeniedError();
        return persistence.getCursor();
      }),
    cursor: (domain) =>
      read(async () => {
        assertDomain(domain);
        authority.assert('record:read', domainModules[domain]);
        const cursor = await persistence.getDomainCursor(domain);
        return cursor ? { ...cursor } : null;
      }),
    async replaceSnapshot(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'snapshot');
      await write('feed:' + projection.domain, (check) =>
        commitProjection(
          projection,
          'projection:replace',
          check,
          authorityGuard,
        ),
      );
    },
    async applyDelta(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'delta');
      await write('feed:' + projection.domain, (check) =>
        commitProjection(projection, 'projection:delta', check, authorityGuard),
      );
    },
    async invalidate(domain, authorityGuard) {
      guard();
      assertDomain(domain);
      authority.assert('projection:replace', domainModules[domain]);
      await write('feed:' + domain, async (check) => {
        const cursor = await persistence.getDomainCursor(domain);
        await persistence.commit(
          {
            writes: [],
            projection: { kind: 'invalidate', domain, expected: cursor },
          },
          () => {
            check();
            authority.assert('projection:replace', domainModules[domain]);
            authorityGuard?.();
          },
        );
      });
    },
    page: (domain, after, limit = 50) =>
      read(async () => {
        validateProjectionPage(domain, after, limit);
        const moduleKey = domainModules[domain];
        assertModuleRead('record', moduleKey);
        const rows: WorkspaceRow[] = [];
        let offset = 0;
        while (rows.length < limit) {
          const page = await persistence.list('record', moduleKey, {
            offset,
            limit: access.kind === 'fixture' ? limit : 200,
            after: after ?? '',
          });
          for (const row of page) {
            if (mayReadRow(row)) rows.push(row);
            if (rows.length === limit) break;
          }
          offset += page.length;
          if (access.kind === 'fixture' || page.length < 200) break;
        }
        return rows.map((row) => ({ id: row.id, body: row.json }));
      }),
    getSettings: () =>
      read(() => {
        authority.assert('settings:read', 'workspace', { id: 'settings' });
        return persistence.getSettings();
      }),
    setSyncEnabled(enabled) {
      if (typeof enabled !== 'boolean')
        return Promise.reject(new Error('Invalid sync setting'));
      try {
        guard();
        authority.assert('settings:write', 'workspace', { id: 'settings' });
      } catch (error) {
        return Promise.reject(error);
      }
      return write('settings', (check) =>
        persistence.commit({ writes: [], syncEnabled: enabled }, () => {
          check();
          authority.assert('settings:write', 'workspace', { id: 'settings' });
        }),
      );
    },
    subscribe(listener) {
      guard();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isActive() {
      try {
        guard();
        return true;
      } catch {
        return false;
      }
    },
    async flush() {
      guard();
      // Capture before awaiting. Work queued after this call belongs to the next drain.
      const accepted = [...pendingWrites];
      const currentTail = tail;
      await Promise.all([currentTail, ...accepted]);
      guard();
      if (failedWrites.size)
        throw new Error(
          'A previous local write failed; save or discard that draft before closing the workspace',
        );
    },
    close,
    revoke() {
      revokeRequested = true;
      return close();
    },
  };
  Object.defineProperty(store, 'hasEverAdmittedEdit', { configurable: false });
  registerWorkspaceCommandPort(store, {
    options: { ...options, scope, access },
    persistence,
    isActive: () => store.isActive(),
    noteEditingAdmitted() {
      guard();
      everAdmittedEdit = true;
    },
    read,
    write,
    track,
    trackDraftCompletion,
    captureDraftInput,
    seedCompletedDraft,
  });
  return store;
}
