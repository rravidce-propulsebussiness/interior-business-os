import { sameScope } from './outbox.ts';
import type { Scope } from './outbox.ts';
import { assertDomain, domainModules } from './record-store.ts';
import type { Domain } from './record-store.ts';
import type { WorkspaceOptions } from './workspace-types.ts';

export type WorkspaceAction =
  | 'record:read'
  | 'projection:replace'
  | 'projection:delta'
  | 'draft:read'
  | 'draft:write'
  | 'draft:recover'
  | 'settings:read'
  | 'settings:write';
export type WorkspaceGrantScope =
  | Readonly<{ kind: 'organization' }>
  | Readonly<{ kind: 'record'; id: string }>
  | Readonly<{ kind: 'branch'; branchId: string }>
  | Readonly<{ kind: 'project'; projectId: string }>;
export type WorkspaceCapability = Readonly<{
  module: string;
  domain?: Domain;
  projection?: string;
  scope: WorkspaceGrantScope;
  actions: readonly WorkspaceAction[];
}>;
// A trusted adapter must validate the authenticated server response before supplying this value.
// This shape, its fingerprint, and TypeScript types are not issuer or signature verification.
export type WorkspaceAuthority = Readonly<{
  scope: Scope;
  fingerprint: string;
  issuedAt: number;
  expiresAt: number;
  capabilities: readonly WorkspaceCapability[];
}>;
export type WorkspaceAuthorityBinding = Readonly<{
  fingerprint: string;
  // Original server observation, used only to reject older cache bindings on reopen.
  issuedAt: number;
}>;
export type StoredWorkspaceAuthorityBinding = WorkspaceAuthorityBinding &
  Readonly<{
    // Local storage ownership only. It never grants or extends server authority.
    activation: string;
    // Retain retirement history across a later fresh admission; old handles cannot revive.
    retiredThrough: string;
    revoked: boolean;
  }>;
export type WorkspaceTarget = Readonly<{
  branchId?: string;
  projectId?: string;
}>;
export type WorkspaceLeadDraftMetadata = Readonly<{
  kind: 'lead-edit-v1';
  fingerprint: string;
  enrollmentGeneration: string;
  baseVersion: number;
}>;
export type WorkspaceProjectGateDraftMetadata = Readonly<{
  kind: 'project-gate-v1';
  fingerprint: string;
  enrollmentGeneration: string;
  authorizationEpoch: string;
  projectIncarnation: string;
}>;
export type WorkspaceProjectSiteReportDraftMetadata = Readonly<{
  kind: 'project-site-report-v1';
  fingerprint: string;
  enrollmentGeneration: string;
  authorizationEpoch: string;
  projectIncarnation: string;
  reportContext: string;
}>;
export type WorkspaceLeadCreateDraftMetadata = Readonly<{
  kind: 'lead-create-v1';
  fingerprint: string;
  enrollmentGeneration: string;
  authorizationEpoch: string;
  catalogEpoch: string;
}>;
export type WorkspaceDraftMetadata =
  | WorkspaceLeadDraftMetadata
  | WorkspaceProjectGateDraftMetadata
  | WorkspaceProjectSiteReportDraftMetadata
  | WorkspaceLeadCreateDraftMetadata;
export type WorkspaceProjectGateSubmission = Readonly<{
  id: string;
  revision: number;
}>;
export type WorkspaceAuthorization = WorkspaceTarget &
  Readonly<{
    fingerprint: string;
    projection?: string;
    edit?: WorkspaceDraftMetadata;
    // Local immutable capture correlation only; never part of a server grant.
    submission?: WorkspaceProjectGateSubmission;
  }>;

const identity = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/;
const moduleName = /^[a-z][a-z0-9_-]{0,79}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const actions = new Set<WorkspaceAction>([
  'record:read',
  'projection:replace',
  'projection:delta',
  'draft:read',
  'draft:write',
  'draft:recover',
  'settings:read',
  'settings:write',
]);

export class WorkspaceAuthorityChangedError extends Error {
  constructor(
    message = 'Workspace authority is missing, changed, expired or revoked',
  ) {
    super(message);
    this.name = 'WorkspaceAuthorityChangedError';
  }
}
export class WorkspaceAccessDeniedError extends Error {
  constructor() {
    super('Workspace authority does not permit this resource or operation');
    this.name = 'WorkspaceAccessDeniedError';
  }
}
function invalid(): never {
  throw new WorkspaceAuthorityChangedError();
}
function safeTime(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
export function validateWorkspaceTarget(value: WorkspaceTarget): void {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => key !== 'branchId' && key !== 'projectId',
    ) ||
    (value.branchId !== undefined && !uuid.test(value.branchId)) ||
    (value.projectId !== undefined && !uuid.test(value.projectId))
  )
    invalid();
}
export function storedWorkspaceAuthorization(
  value: unknown,
): WorkspaceAuthorization | undefined {
  if (value === null || value === undefined) return undefined;
  const metadata = value as WorkspaceAuthorization;
  if (
    !metadata ||
    typeof metadata !== 'object' ||
    Array.isArray(metadata) ||
    Object.keys(metadata).some(
      (key) =>
        ![
          'fingerprint',
          'projection',
          'branchId',
          'projectId',
          'edit',
          'submission',
        ].includes(key),
    ) ||
    !fingerprint.test(metadata.fingerprint) ||
    (metadata.projection !== undefined && !identity.test(metadata.projection))
  )
    invalid();
  const target = {
    ...(metadata.branchId !== undefined ? { branchId: metadata.branchId } : {}),
    ...(metadata.projectId !== undefined
      ? { projectId: metadata.projectId }
      : {}),
  };
  validateWorkspaceTarget(target);
  const edit = metadata.edit;
  if (edit !== undefined) {
    if (
      !edit ||
      typeof edit !== 'object' ||
      Array.isArray(edit) ||
      !fingerprint.test(edit.fingerprint) ||
      !uuid.test(edit.enrollmentGeneration) ||
      metadata.projection !== undefined
    )
      invalid();
    if (edit.kind === 'lead-edit-v1') {
      if (
        Object.keys(edit).length !== 4 ||
        Object.keys(edit).some(
          (key) =>
            ![
              'kind',
              'fingerprint',
              'enrollmentGeneration',
              'baseVersion',
            ].includes(key),
        ) ||
        !Number.isSafeInteger(edit.baseVersion) ||
        edit.baseVersion < 1 ||
        edit.baseVersion > 2147483646 ||
        metadata.projectId !== undefined
      )
        invalid();
    } else if (edit.kind === 'project-gate-v1') {
      if (
        Object.keys(edit).length !== 5 ||
        Object.keys(edit).some(
          (key) =>
            ![
              'kind',
              'fingerprint',
              'enrollmentGeneration',
              'authorizationEpoch',
              'projectIncarnation',
            ].includes(key),
        ) ||
        !fingerprint.test(edit.authorizationEpoch) ||
        !uuid.test(edit.projectIncarnation) ||
        metadata.projectId === undefined
      )
        invalid();
    } else if (edit.kind === 'project-site-report-v1') {
      if (
        Object.keys(edit).length !== 6 ||
        Object.keys(edit).some(
          (key) =>
            ![
              'kind',
              'fingerprint',
              'enrollmentGeneration',
              'authorizationEpoch',
              'projectIncarnation',
              'reportContext',
            ].includes(key),
        ) ||
        !fingerprint.test(edit.authorizationEpoch) ||
        !uuid.test(edit.projectIncarnation) ||
        !uuid.test(edit.reportContext) ||
        metadata.projectId === undefined
      )
        invalid();
    } else if (edit.kind === 'lead-create-v1') {
      if (
        Object.keys(edit).length !== 5 ||
        Object.keys(edit).some(
          (key) =>
            ![
              'kind',
              'fingerprint',
              'enrollmentGeneration',
              'authorizationEpoch',
              'catalogEpoch',
            ].includes(key),
        ) ||
        !fingerprint.test(edit.authorizationEpoch) ||
        !fingerprint.test(edit.catalogEpoch) ||
        metadata.branchId !== undefined ||
        metadata.projectId !== undefined
      )
        invalid();
    } else invalid();
  }
  const submission = metadata.submission;
  if (
    submission !== undefined &&
    ((edit?.kind !== 'project-gate-v1' &&
      edit?.kind !== 'project-site-report-v1' &&
      edit?.kind !== 'lead-create-v1') ||
      !submission ||
      typeof submission !== 'object' ||
      Array.isArray(submission) ||
      Object.keys(submission).sort().join(',') !== 'id,revision' ||
      typeof submission.id !== 'string' ||
      !uuid.test(submission.id) ||
      !Number.isSafeInteger(submission.revision) ||
      submission.revision < 1 ||
      submission.revision > Number.MAX_SAFE_INTEGER - 2)
  )
    invalid();
  return {
    fingerprint: metadata.fingerprint,
    ...(metadata.projection !== undefined
      ? { projection: metadata.projection }
      : {}),
    ...target,
    ...(edit ? { edit: Object.freeze({ ...edit }) } : {}),
    ...(submission ? { submission: Object.freeze({ ...submission }) } : {}),
  };
}
export function validateAuthorityBinding(
  value: unknown,
): StoredWorkspaceAuthorityBinding | null {
  if (value === null || value === undefined) return null;
  const binding = value as StoredWorkspaceAuthorityBinding;
  if (!binding || typeof binding !== 'object' || Array.isArray(binding))
    invalid();
  const keys = Object.keys(binding);
  const legacy = keys.length === 2;
  const withActivation = keys.length === 4;
  const validActivation = (number: unknown): number is string =>
    typeof number === 'string' &&
    /^(?:0|[1-9][0-9]{0,18})$/.test(number) &&
    BigInt(number) <= 9223372036854775807n;
  if (
    keys.some(
      (key) =>
        ![
          'fingerprint',
          'issuedAt',
          'activation',
          'retiredThrough',
          'revoked',
        ].includes(key),
    ) ||
    (!legacy &&
      ((!withActivation && keys.length !== 5) ||
        !validActivation(binding.activation) ||
        typeof binding.revoked !== 'boolean' ||
        (!withActivation &&
          (!validActivation(binding.retiredThrough) ||
            BigInt(binding.retiredThrough) > BigInt(binding.activation))))) ||
    !fingerprint.test(binding.fingerprint) ||
    !safeTime(binding.issuedAt)
  )
    invalid();
  return {
    fingerprint: binding.fingerprint,
    issuedAt: binding.issuedAt,
    activation: legacy ? '0' : binding.activation,
    retiredThrough: legacy
      ? '0'
      : withActivation
        ? binding.revoked
          ? binding.activation
          : '0'
        : binding.retiredThrough,
    revoked: legacy ? false : binding.revoked,
  };
}
export function assertNewAuthorityBinding(
  stored: StoredWorkspaceAuthorityBinding | null,
  next: WorkspaceAuthorityBinding,
): void {
  if (
    stored &&
    (stored.fingerprint !== next.fingerprint || stored.revoked) &&
    next.issuedAt <= stored.issuedAt
  )
    throw new WorkspaceAuthorityChangedError(
      'An older authority cannot reopen this workspace cache',
    );
}
export function nextAuthorityBinding(
  stored: StoredWorkspaceAuthorityBinding | null,
  next: WorkspaceAuthorityBinding,
): StoredWorkspaceAuthorityBinding {
  assertNewAuthorityBinding(stored, next);
  const activation = BigInt(stored?.activation ?? '0') + 1n;
  if (activation > 9223372036854775807n)
    throw new WorkspaceAuthorityChangedError(
      'Workspace activation limit reached',
    );
  return {
    fingerprint: next.fingerprint,
    issuedAt: Math.max(next.issuedAt, stored?.issuedAt ?? 0),
    activation: activation.toString(),
    retiredThrough:
      stored && (stored.revoked || stored.fingerprint !== next.fingerprint)
        ? stored.activation
        : (stored?.retiredThrough ?? '0'),
    revoked: false,
  };
}

function normalizedAuthority(
  raw: WorkspaceAuthority | null,
  scope: Scope,
): WorkspaceAuthority {
  if (
    !raw ||
    !raw.scope ||
    !sameScope(raw.scope, scope) ||
    !uuid.test(raw.scope.userId) ||
    !uuid.test(raw.scope.organizationId) ||
    !fingerprint.test(raw.fingerprint) ||
    !safeTime(raw.issuedAt) ||
    !safeTime(raw.expiresAt) ||
    raw.expiresAt <= raw.issuedAt ||
    raw.expiresAt - raw.issuedAt > 86_400_000 ||
    !Array.isArray(raw.capabilities) ||
    !raw.capabilities.length ||
    raw.capabilities.length > 1000
  )
    invalid();
  const capabilities = raw.capabilities.map(
    (capability: WorkspaceCapability): WorkspaceCapability => {
      if (
        !capability ||
        !moduleName.test(capability.module) ||
        !Array.isArray(capability.actions) ||
        !capability.actions.length ||
        capability.actions.length > actions.size ||
        new Set(capability.actions).size !== capability.actions.length ||
        capability.actions.some(
          (action: WorkspaceAction) => !actions.has(action),
        )
      )
        invalid();
      if (capability.domain !== undefined) {
        try {
          assertDomain(capability.domain);
        } catch {
          invalid();
        }
        if (domainModules[capability.domain] !== capability.module) invalid();
      }
      if (
        capability.projection !== undefined &&
        !identity.test(capability.projection)
      )
        invalid();
      if (
        capability.actions.some(
          (action: WorkspaceAction) =>
            action === 'record:read' || action.startsWith('projection:'),
        ) &&
        (!capability.domain || !capability.projection)
      )
        invalid();
      const target = capability.scope;
      if (!target || typeof target !== 'object') invalid();
      let grant: WorkspaceGrantScope;
      switch (target.kind) {
        case 'organization':
          grant = { kind: 'organization' };
          break;
        case 'record':
          if (!identity.test(target.id)) invalid();
          grant = { kind: 'record', id: target.id };
          break;
        case 'branch':
          if (!uuid.test(target.branchId)) invalid();
          grant = { kind: 'branch', branchId: target.branchId };
          break;
        case 'project':
          if (!uuid.test(target.projectId)) invalid();
          grant = { kind: 'project', projectId: target.projectId };
          break;
        default:
          invalid();
      }
      if (Object.keys(target).length !== Object.keys(grant).length) invalid();
      if (
        capability.actions.some((action: WorkspaceAction) =>
          action.startsWith('settings:'),
        ) &&
        (capability.module !== 'workspace' || target.kind !== 'organization')
      )
        invalid();
      return Object.freeze({
        module: capability.module,
        ...(capability.domain ? { domain: capability.domain } : {}),
        ...(capability.projection ? { projection: capability.projection } : {}),
        scope: Object.freeze(grant),
        actions: Object.freeze([...capability.actions].sort()),
      });
    },
  );
  return Object.freeze({
    scope: Object.freeze({ ...scope }),
    fingerprint: raw.fingerprint,
    issuedAt: raw.issuedAt,
    expiresAt: raw.expiresAt,
    capabilities: Object.freeze(capabilities),
  });
}
function policyIdentity(authority: WorkspaceAuthority): string {
  return JSON.stringify(
    authority.capabilities.map((value) => JSON.stringify(value)).sort(),
  );
}

export function createWorkspaceAuthorityBoundary(options: WorkspaceOptions) {
  const scope = Object.freeze({ ...options.scope });
  const access = options.access;
  const fixture = access.kind === 'fixture';
  if (
    !fixture &&
    (access.kind !== 'verified' ||
      typeof access.getAuthority !== 'function' ||
      !fingerprint.test(access.fingerprint))
  )
    invalid();
  const captured = fixture
    ? null
    : normalizedAuthority(access.getAuthority(), scope);
  if (
    captured &&
    access.kind === 'verified' &&
    captured.fingerprint !== access.fingerprint
  )
    invalid();
  const policy = captured ? policyIdentity(captured) : null;
  function assertCurrent(): void {
    if (fixture) return;
    const now = (options.now ?? Date.now)();
    let current: WorkspaceAuthority;
    try {
      current = normalizedAuthority(access.getAuthority(), scope);
    } catch {
      invalid();
    }
    if (
      !safeTime(now) ||
      now < captured!.issuedAt ||
      now >= captured!.expiresAt ||
      now < current.issuedAt ||
      now >= current.expiresAt ||
      current.fingerprint !== captured!.fingerprint ||
      policyIdentity(current) !== policy
    )
      invalid();
  }
  assertCurrent();
  function allows(
    action: string,
    module: string,
    resource?: WorkspaceTarget & { id: string; projection?: string },
  ): boolean {
    assertCurrent();
    if (fixture) return true;
    return captured!.capabilities.some((capability) => {
      if (
        capability.module !== module ||
        !capability.actions.includes(action as WorkspaceAction)
      )
        return false;
      if (
        resource?.projection !== undefined &&
        capability.projection !== resource.projection
      )
        return false;
      if (!resource) return true; // Module preflight only; returned rows are checked independently.
      switch (capability.scope.kind) {
        case 'organization':
          return true;
        case 'record':
          return capability.scope.id === resource.id;
        case 'branch':
          return capability.scope.branchId === resource.branchId;
        case 'project':
          return capability.scope.projectId === resource.projectId;
      }
    });
  }
  return {
    binding: captured
      ? Object.freeze({
          fingerprint: captured.fingerprint,
          issuedAt: captured.issuedAt,
        })
      : null,
    assertCurrent,
    allows,
    assert(
      action: WorkspaceAction,
      module: string,
      resource?: WorkspaceTarget & { id: string; projection?: string },
    ) {
      if (!allows(action, module, resource))
        throw new WorkspaceAccessDeniedError();
    },
    assertProjection(
      action: WorkspaceAction,
      module: string,
      projection: string,
    ) {
      assertCurrent();
      if (
        !fixture &&
        !captured!.capabilities.some(
          (capability) =>
            capability.module === module &&
            capability.projection === projection &&
            capability.actions.includes(action),
        )
      )
        throw new WorkspaceAccessDeniedError();
    },
  };
}
