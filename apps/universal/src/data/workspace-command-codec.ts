import { sameOriginal } from './outbox.ts';
import type { Command, Entry } from './outbox.ts';
import type {
  WorkspaceCommandEnvelope,
  WorkspaceCommandOrigin,
  WorkspaceLeadCommandOrigin,
  WorkspaceProjectGateCommandOrigin,
  WorkspaceProjectSiteReportCommandOrigin,
  WorkspaceLeadCreateCommandOrigin,
} from './workspace-command-types.ts';

// Local retained-image validation only. Live adapters independently validate
// the canonical operation contract and current server-issued capabilities.
const originalMaxBytes = 32768;
const receiptMaxBytes = 131072;
const maxBaseVersion = 2147483646;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fingerprint = /^[0-9a-f]{64}$/;
const states = new Set([
  'queued',
  'sending',
  'unknown',
  'confirmed',
  'rejected',
  'cancelled',
]);

export function invalid(): never {
  throw new Error('Invalid retained workspace command');
}
export function exactObject(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    invalid();
  return value as Record<string, unknown>;
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) invalid();
  return value;
}
export function safeInteger(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    invalid();
  return value;
}
export function boundedText(value: unknown, maxBytes: number): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > maxBytes ||
    typeof TextEncoder !== 'function'
  )
    invalid();
  // TextEncoder replaces lone surrogates. Reject them instead of retaining a
  // string whose encoded bytes would differ from its original code points.
  for (const character of value) {
    const point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) invalid();
  }
  if (new TextEncoder().encode(value).byteLength > maxBytes) invalid();
  return value;
}
export function original(value: unknown): Command {
  const command = exactObject(value, ['scope', 'id', 'operation', 'body']);
  const owner = exactObject(command.scope, ['userId', 'organizationId']);
  if (
    command.operation !== 'lead_edit' &&
    command.operation !== 'gate_add' &&
    command.operation !== 'site_report' &&
    command.operation !== 'lead_create'
  )
    invalid();
  const body = boundedText(
    command.body,
    command.operation === 'lead_edit'
      ? originalMaxBytes
      : command.operation === 'lead_create'
        ? 65536
        : 131072,
  );
  let fields: Record<string, unknown> = {};
  if (command.operation === 'lead_edit') {
    const parsed = exactObject(JSON.parse(body), [
      'leadId',
      'baseVersion',
      'fields',
    ]);
    identifier(parsed.leadId);
    if (safeInteger(parsed.baseVersion, 1) > maxBaseVersion) invalid();
    fields = exactObject(parsed.fields, ['name', 'phone', 'location', 'notes']);
  } else if (command.operation === 'gate_add') {
    if (body.length > 65536) invalid();
    const parsed = exactObject(JSON.parse(body), [
      'operation',
      'projectId',
      'target',
      'values',
    ]);
    if (parsed.operation !== 'gate_add') invalid();
    identifier(parsed.projectId);
    exactObject(parsed.target, []);
    fields = exactObject(parsed.values, ['kind', 'description', 'notes']);
  } else if (command.operation === 'site_report') {
    if (body.length > 65536) invalid();
    const parsed = exactObject(JSON.parse(body), [
      'operation',
      'projectId',
      'target',
      'values',
    ]);
    if (parsed.operation !== 'site_report') invalid();
    identifier(parsed.projectId);
    const target = exactObject(parsed.target, ['context']);
    identifier(target.context);
    fields = exactObject(parsed.values, [
      'report_date',
      'worker_count',
      'completed_work',
      'tomorrow_plan',
      'tomorrow_workers',
      'blockers',
      'checks_done',
      'checks_required',
    ]);
  } else {
    // Shape/bounds only. The live create policy uses the canonical intake
    // parser and current catalog before an original can leave this boundary.
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      invalid();
    const value = parsed as Record<string, unknown>;
    if (
      value.branch_id !== null ||
      'id' in value ||
      'version' in value ||
      'assigned_to' in value ||
      typeof value.name !== 'string' ||
      typeof value.phone !== 'string'
    )
      invalid();
  }
  if (Object.values(fields).some((field) => typeof field !== 'string'))
    invalid();
  return Object.freeze({
    scope: Object.freeze({
      userId: identifier(owner.userId),
      organizationId: identifier(owner.organizationId),
    }),
    id: identifier(command.id),
    operation: command.operation,
    body,
  });
}
export function entry(value: unknown): Entry {
  const valueObject = exactObject(value, [
    'scope',
    'id',
    'operation',
    'body',
    'state',
    'attempts',
    'nextAttemptAt',
    'receipt',
  ]);
  const command = original({
    scope: valueObject.scope,
    id: valueObject.id,
    operation: valueObject.operation,
    body: valueObject.body,
  });
  const attempts = safeInteger(valueObject.attempts);
  const nextAttemptAt = safeInteger(valueObject.nextAttemptAt);
  if (typeof valueObject.state !== 'string' || !states.has(valueObject.state))
    invalid();
  const state = valueObject.state as Entry['state'];
  if (
    (['sending', 'unknown', 'confirmed', 'rejected'].includes(state) &&
      attempts < 1) ||
    (state === 'cancelled' && attempts !== 0)
  )
    invalid();
  const receipt =
    state === 'confirmed'
      ? boundedText(valueObject.receipt, receiptMaxBytes)
      : null;
  if (state !== 'confirmed' && valueObject.receipt !== null) invalid();
  if (receipt !== null) {
    // The policy validates the canonical receipt and its exact command binding.
    // A persisted receipt must at least remain bounded, well-formed JSON.
    JSON.parse(receipt);
  }
  return Object.freeze({ ...command, state, attempts, nextAttemptAt, receipt });
}
export function origin(
  value: unknown,
  command?: Command,
): WorkspaceCommandOrigin {
  if (
    value &&
    typeof value === 'object' &&
    (value as { kind?: unknown }).kind === 'project-site-report-v1'
  ) {
    const metadata = exactObject(value, [
      'kind',
      'readFingerprint',
      'authorityFingerprint',
      'authorizationEpoch',
      'enrollmentGeneration',
      'projectId',
      'branchId',
      'projectIncarnation',
      'draftId',
      'reportContext',
    ]);
    const body = command
      ? (JSON.parse(command.body) as {
          projectId?: unknown;
          target?: { context?: unknown };
        })
      : null;
    if (
      typeof metadata.readFingerprint !== 'string' ||
      !fingerprint.test(metadata.readFingerprint) ||
      typeof metadata.authorityFingerprint !== 'string' ||
      !fingerprint.test(metadata.authorityFingerprint) ||
      typeof metadata.authorizationEpoch !== 'string' ||
      !fingerprint.test(metadata.authorizationEpoch) ||
      (command &&
        (command.operation !== 'site_report' ||
          body?.projectId !== metadata.projectId ||
          body?.target?.context !== metadata.reportContext ||
          command.id === metadata.draftId))
    )
      invalid();
    const result: WorkspaceProjectSiteReportCommandOrigin = {
      kind: 'project-site-report-v1',
      readFingerprint: metadata.readFingerprint,
      authorityFingerprint: metadata.authorityFingerprint,
      authorizationEpoch: metadata.authorizationEpoch,
      enrollmentGeneration: identifier(metadata.enrollmentGeneration),
      projectId: identifier(metadata.projectId),
      branchId:
        metadata.branchId === null ? null : identifier(metadata.branchId),
      projectIncarnation: identifier(metadata.projectIncarnation),
      draftId: identifier(metadata.draftId),
      reportContext: identifier(metadata.reportContext),
    };
    return Object.freeze(result);
  }
  if (
    value &&
    typeof value === 'object' &&
    (value as { kind?: unknown }).kind === 'lead-create-v1'
  ) {
    const metadata = exactObject(value, [
      'kind',
      'draftId',
      'branchId',
      'readFingerprint',
      'authorityFingerprint',
      'authorizationEpoch',
      'catalogEpoch',
      'enrollmentGeneration',
    ]);
    for (const key of [
      'readFingerprint',
      'authorityFingerprint',
      'authorizationEpoch',
      'catalogEpoch',
    ])
      if (
        typeof metadata[key] !== 'string' ||
        !fingerprint.test(metadata[key] as string)
      )
        invalid();
    if (
      metadata.branchId !== null ||
      (command &&
        (command.operation !== 'lead_create' ||
          command.id === metadata.draftId))
    )
      invalid();
    const result: WorkspaceLeadCreateCommandOrigin = {
      kind: 'lead-create-v1',
      draftId: identifier(metadata.draftId),
      branchId: null,
      readFingerprint: metadata.readFingerprint as string,
      authorityFingerprint: metadata.authorityFingerprint as string,
      authorizationEpoch: metadata.authorizationEpoch as string,
      catalogEpoch: metadata.catalogEpoch as string,
      enrollmentGeneration: identifier(metadata.enrollmentGeneration),
    };
    return Object.freeze(result);
  }
  if (
    value &&
    typeof value === 'object' &&
    (value as { kind?: unknown }).kind === 'project-gate-v1'
  ) {
    const metadata = exactObject(value, [
      'kind',
      'readFingerprint',
      'authorityFingerprint',
      'authorizationEpoch',
      'enrollmentGeneration',
      'projectId',
      'branchId',
      'projectIncarnation',
      'draftId',
    ]);
    if (
      typeof metadata.readFingerprint !== 'string' ||
      !fingerprint.test(metadata.readFingerprint) ||
      typeof metadata.authorityFingerprint !== 'string' ||
      !fingerprint.test(metadata.authorityFingerprint) ||
      typeof metadata.authorizationEpoch !== 'string' ||
      !fingerprint.test(metadata.authorizationEpoch) ||
      (command &&
        (command.operation !== 'gate_add' ||
          (JSON.parse(command.body) as { projectId: string }).projectId !==
            metadata.projectId ||
          command.id === metadata.draftId))
    )
      invalid();
    const result: WorkspaceProjectGateCommandOrigin = {
      kind: 'project-gate-v1',
      readFingerprint: metadata.readFingerprint,
      authorityFingerprint: metadata.authorityFingerprint,
      authorizationEpoch: metadata.authorizationEpoch,
      enrollmentGeneration: identifier(metadata.enrollmentGeneration),
      projectId: identifier(metadata.projectId),
      branchId:
        metadata.branchId === null ? null : identifier(metadata.branchId),
      projectIncarnation: identifier(metadata.projectIncarnation),
      draftId: identifier(metadata.draftId),
    };
    return Object.freeze(result);
  }
  const metadata = exactObject(value, [
    'kind',
    'readFingerprint',
    'editFingerprint',
    'enrollmentGeneration',
    'leadId',
    'branchId',
    'baseVersion',
  ]);
  const body = command
    ? (JSON.parse(command.body) as { leadId: string; baseVersion: number })
    : null;
  if (
    metadata.kind !== 'lead-edit-v1' ||
    (command !== undefined && command.operation !== 'lead_edit') ||
    typeof metadata.readFingerprint !== 'string' ||
    !fingerprint.test(metadata.readFingerprint) ||
    typeof metadata.editFingerprint !== 'string' ||
    !fingerprint.test(metadata.editFingerprint) ||
    (body !== null &&
      (metadata.leadId !== body.leadId ||
        metadata.baseVersion !== body.baseVersion))
  )
    invalid();
  const baseVersion = safeInteger(metadata.baseVersion, 1);
  if (baseVersion > maxBaseVersion) invalid();
  const result: WorkspaceLeadCommandOrigin = {
    kind: 'lead-edit-v1',
    readFingerprint: metadata.readFingerprint,
    editFingerprint: metadata.editFingerprint,
    enrollmentGeneration: identifier(metadata.enrollmentGeneration),
    leadId: identifier(metadata.leadId),
    branchId: metadata.branchId === null ? null : identifier(metadata.branchId),
    baseVersion,
  };
  return Object.freeze(result);
}
export function sameOrigin(
  a: WorkspaceCommandOrigin,
  b: WorkspaceCommandOrigin,
) {
  const common =
    a.kind === b.kind &&
    a.readFingerprint === b.readFingerprint &&
    a.enrollmentGeneration === b.enrollmentGeneration &&
    a.branchId === b.branchId;
  if (!common) return false;
  if (a.kind === 'lead-edit-v1' && b.kind === 'lead-edit-v1')
    return (
      a.editFingerprint === b.editFingerprint &&
      a.leadId === b.leadId &&
      a.baseVersion === b.baseVersion
    );
  if (a.kind === 'lead-create-v1' && b.kind === 'lead-create-v1')
    return (
      a.authorityFingerprint === b.authorityFingerprint &&
      a.authorizationEpoch === b.authorizationEpoch &&
      a.catalogEpoch === b.catalogEpoch &&
      a.draftId === b.draftId
    );
  if (
    a.kind === 'project-site-report-v1' &&
    b.kind === 'project-site-report-v1'
  )
    return (
      a.authorityFingerprint === b.authorityFingerprint &&
      a.authorizationEpoch === b.authorizationEpoch &&
      a.projectId === b.projectId &&
      a.projectIncarnation === b.projectIncarnation &&
      a.reportContext === b.reportContext &&
      a.draftId === b.draftId
    );
  return (
    a.kind === 'project-gate-v1' &&
    b.kind === 'project-gate-v1' &&
    a.authorityFingerprint === b.authorityFingerprint &&
    a.authorizationEpoch === b.authorizationEpoch &&
    a.projectId === b.projectId &&
    a.projectIncarnation === b.projectIncarnation &&
    a.draftId === b.draftId
  );
}
export function envelope(value: unknown): WorkspaceCommandEnvelope {
  const version =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>).version
      : undefined;
  const retained = exactObject(
    value,
    version === 2 || version === 3 || version === 4 || version === 5
      ? ['version', 'entry', 'origin', 'submittedDraft']
      : ['version', 'entry', 'origin'],
  );
  if (
    retained.version !== 1 &&
    retained.version !== 2 &&
    retained.version !== 3 &&
    retained.version !== 4 &&
    retained.version !== 5
  )
    invalid();
  const retainedEntry = entry(retained.entry);
  const retainedOrigin = origin(retained.origin, retainedEntry);
  if (
    (retained.version === 1 || retained.version === 2) &&
    retainedOrigin.kind !== 'lead-edit-v1'
  )
    invalid();
  if (retained.version === 3 && retainedOrigin.kind !== 'project-gate-v1')
    invalid();
  if (retained.version === 4 && retainedOrigin.kind !== 'lead-create-v1')
    invalid();
  if (
    retained.version === 5 &&
    retainedOrigin.kind !== 'project-site-report-v1'
  )
    invalid();
  if (retained.version === 1 && retainedOrigin.kind === 'lead-edit-v1')
    return Object.freeze({
      version: 1,
      entry: retainedEntry,
      origin: retainedOrigin,
    });
  let submittedDraft: Readonly<{ revision: number }> | null = null;
  if (retained.submittedDraft !== null) {
    const link = exactObject(retained.submittedDraft, ['revision']);
    const revision = safeInteger(link.revision, 1);
    if (revision > Number.MAX_SAFE_INTEGER - 2) invalid();
    submittedDraft = Object.freeze({ revision });
  }
  if (retained.version === 3) {
    if (!submittedDraft || retainedOrigin.kind !== 'project-gate-v1') invalid();
    return Object.freeze({
      version: 3,
      entry: retainedEntry,
      origin: retainedOrigin,
      submittedDraft,
    });
  }
  if (retained.version === 4) {
    if (!submittedDraft || retainedOrigin.kind !== 'lead-create-v1') invalid();
    return Object.freeze({
      version: 4,
      entry: retainedEntry,
      origin: retainedOrigin,
      submittedDraft,
    });
  }
  if (retained.version === 5) {
    if (!submittedDraft || retainedOrigin.kind !== 'project-site-report-v1')
      invalid();
    return Object.freeze({
      version: 5,
      entry: retainedEntry,
      origin: retainedOrigin,
      submittedDraft,
    });
  }
  if (retainedOrigin.kind !== 'lead-edit-v1') invalid();
  return Object.freeze({
    version: 2,
    entry: retainedEntry,
    origin: retainedOrigin,
    submittedDraft,
  });
}
export function sameEntry(a: Entry, b: Entry) {
  return (
    sameOriginal(a, b) &&
    a.state === b.state &&
    a.attempts === b.attempts &&
    a.nextAttemptAt === b.nextAttemptAt &&
    a.receipt === b.receipt
  );
}
export function sameEnvelope(
  a: WorkspaceCommandEnvelope,
  b: WorkspaceCommandEnvelope,
) {
  return (
    sameEntry(a.entry, b.entry) &&
    sameOrigin(a.origin, b.origin) &&
    a.version === b.version &&
    (a.version === 1 ||
      (b.version !== 1 &&
        a.submittedDraft?.revision === b.submittedDraft?.revision))
  );
}
