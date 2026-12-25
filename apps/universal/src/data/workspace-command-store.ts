import {
  cancelUndispatched,
  claim as claimEntry,
  confirm as confirmEntry,
  holdUnknown,
  newEntry,
  retryProvenUncommitted as retryEntry,
  sameOriginal,
  sameScope,
} from './outbox.ts';
import type { Command, Entry, ExactReceipt } from './outbox.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAction,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceCommandOrigin,
  type WorkspaceCommandPort,
  type WorkspaceCommandStore,
} from './workspace-command-types.ts';
import {
  draftMatchesOrigin,
  makeCompletedDraft,
  parseCompletedDraft,
} from './workspace-draft-completion.ts';
import type {
  WorkspaceCommit,
  WorkspaceData,
  WorkspaceRow,
} from './workspace-types.ts';

const moduleKey = 'workspace-commands';
const pageSize = 64;
// Storage bounds, not permission grants or a second business validator. The
// trusted authority applies the canonical lead-edit schema and receipt rules.
const originalMaxBytes = 32768;
const receiptMaxBytes = 131072;
const envelopeMaxBytes = 262144;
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

function invalid(): never {
  throw new Error('Invalid retained workspace command');
}
function exactObject(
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
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) invalid();
  return value;
}
function safeInteger(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    invalid();
  return value;
}
function boundedText(value: unknown, maxBytes: number): string {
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
function original(value: unknown): Command {
  const command = exactObject(value, ['scope', 'id', 'operation', 'body']);
  const owner = exactObject(command.scope, ['userId', 'organizationId']);
  if (command.operation !== 'lead_edit') invalid();
  const body = boundedText(command.body, originalMaxBytes);
  const parsed = exactObject(JSON.parse(body), [
    'leadId',
    'baseVersion',
    'fields',
  ]);
  identifier(parsed.leadId);
  if (safeInteger(parsed.baseVersion, 1) > maxBaseVersion) invalid();
  const fields = exactObject(parsed.fields, [
    'name',
    'phone',
    'location',
    'notes',
  ]);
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
function entry(value: unknown): Entry {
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
function origin(value: unknown, command?: Command): WorkspaceCommandOrigin {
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
  return Object.freeze({
    kind: 'lead-edit-v1',
    readFingerprint: metadata.readFingerprint,
    editFingerprint: metadata.editFingerprint,
    enrollmentGeneration: identifier(metadata.enrollmentGeneration),
    leadId: identifier(metadata.leadId),
    branchId: metadata.branchId === null ? null : identifier(metadata.branchId),
    baseVersion,
  });
}
function sameOrigin(a: WorkspaceCommandOrigin, b: WorkspaceCommandOrigin) {
  return (
    a.kind === b.kind &&
    a.readFingerprint === b.readFingerprint &&
    a.editFingerprint === b.editFingerprint &&
    a.enrollmentGeneration === b.enrollmentGeneration &&
    a.leadId === b.leadId &&
    a.branchId === b.branchId &&
    a.baseVersion === b.baseVersion
  );
}
function envelope(value: unknown): WorkspaceCommandEnvelope {
  const version =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>).version
      : undefined;
  const retained = exactObject(
    value,
    version === 2
      ? ['version', 'entry', 'origin', 'submittedDraft']
      : ['version', 'entry', 'origin'],
  );
  if (retained.version !== 1 && retained.version !== 2) invalid();
  const retainedEntry = entry(retained.entry);
  const retainedOrigin = origin(retained.origin, retainedEntry);
  if (retained.version === 1)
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
  return Object.freeze({
    version: 2,
    entry: retainedEntry,
    origin: retainedOrigin,
    submittedDraft,
  });
}
function sameEntry(a: Entry, b: Entry) {
  return (
    sameOriginal(a, b) &&
    a.state === b.state &&
    a.attempts === b.attempts &&
    a.nextAttemptAt === b.nextAttemptAt &&
    a.receipt === b.receipt
  );
}
function sameEnvelope(
  a: WorkspaceCommandEnvelope,
  b: WorkspaceCommandEnvelope,
) {
  return (
    sameEntry(a.entry, b.entry) &&
    sameOrigin(a.origin, b.origin) &&
    a.version === b.version &&
    (a.version === 1 ||
      (b.version === 2 &&
        a.submittedDraft?.revision === b.submittedDraft?.revision))
  );
}
function immutableRow(row: WorkspaceRow): WorkspaceRow {
  return Object.freeze({
    ...row,
    ...(row.feed ? { feed: Object.freeze({ ...row.feed }) } : {}),
    ...(row.authorization
      ? {
          authorization: Object.freeze({
            ...row.authorization,
            ...(row.authorization.edit
              ? { edit: Object.freeze({ ...row.authorization.edit }) }
              : {}),
          }),
        }
      : {}),
  });
}
function fieldsFor(command: Command): WorkspaceData {
  return (JSON.parse(command.body) as { fields: WorkspaceData }).fields;
}

/** Private adapter over the existing workspace queue, CAS and encrypted row
 * path. It owns no connection, timer, transport, durable lease or replay loop. */
export function createWorkspaceCommandStore(
  port: WorkspaceCommandPort,
  authority: WorkspaceCommandAuthority,
): WorkspaceCommandStore {
  const options = port.options;
  const scope = Object.freeze({ ...options.scope });
  const access = options.access;
  if (access.kind !== 'verified' || !fingerprint.test(access.fingerprint))
    throw new WorkspaceCommandAccessError();
  const currentFingerprint = access.fingerprint;
  identifier(scope.userId);
  identifier(scope.organizationId);
  const now = options.now ?? Date.now;
  let nextAfter: string | undefined;
  let inspectAfter: string | undefined;
  let nextTail: Promise<unknown> = Promise.resolve();
  let inspectTail: Promise<unknown> = Promise.resolve();

  function current(): void {
    if (!port.isActive()) throw new WorkspaceCommandAccessError();
    authority.assertCurrent();
  }
  function combine(...guards: (WorkspaceCommandGuard | undefined)[]) {
    return () => {
      current();
      for (const guard of guards) guard?.();
      current();
    };
  }
  function decode(row: WorkspaceRow): WorkspaceCommandEnvelope {
    if (
      row.kind !== 'draft' ||
      row.module !== moduleKey ||
      row.deleted !== 0 ||
      row.feed !== undefined ||
      safeInteger(row.revision, 1) < 1 ||
      safeInteger(row.updatedAt) < 0
    )
      invalid();
    const authorization = exactObject(row.authorization, ['fingerprint']);
    if (
      typeof authorization.fingerprint !== 'string' ||
      !fingerprint.test(authorization.fingerprint)
    )
      invalid();
    const retained = envelope(
      JSON.parse(boundedText(row.json, envelopeMaxBytes)),
    );
    if (
      row.id !== retained.entry.id ||
      row.status !== retained.entry.state ||
      !sameScope(retained.entry.scope, scope)
    )
      invalid();
    return retained;
  }
  function makeRow(retained: WorkspaceCommandEnvelope, revision: number) {
    return {
      kind: 'draft' as const,
      module: moduleKey,
      id: retained.entry.id,
      status: retained.entry.state,
      revision: safeInteger(revision, 1),
      updatedAt: safeInteger(now()),
      deleted: 0 as const,
      // Origin stays encrypted in json. This header binds only the current
      // reader, allowing separately authorized historical receipt recovery.
      authorization: { fingerprint: currentFingerprint },
      json: boundedText(JSON.stringify(retained), envelopeMaxBytes),
    };
  }
  async function persist(
    retained: WorkspaceCommandEnvelope,
    expectedRevision: number | null,
    guard: WorkspaceCommandGuard,
    extra: Omit<WorkspaceCommit, 'writes'> = {},
  ) {
    guard();
    const row = makeRow(retained, (expectedRevision ?? 0) + 1);
    await port.persistence.commit(
      { ...extra, writes: [{ type: 'draft', row, expectedRevision }] },
      guard,
    );
    guard();
  }
  const failureIdentity = (id: string) => JSON.stringify(['command', id]);

  function transition(
    id: string,
    action: WorkspaceCommandAction,
    advance: (before: Entry) => Entry,
    callerGuard?: WorkspaceCommandGuard,
  ): Promise<Entry> {
    let capturedGuard = combine(callerGuard);
    // The private pre-read does not expose an original. Capture the exact
    // operation grant before this work joins the serialized durable queue.
    const pending = port
      .read(
        async () => {
          capturedGuard();
          identifier(id);
          const before = await port.persistence.get('draft', moduleKey, id);
          capturedGuard();
          if (!before) throw new Error('Retained workspace command is missing');
          const retained = decode(before);
          const next = entry(advance(retained.entry));
          if (!sameOriginal(retained.entry, next)) invalid();
          capturedGuard = combine(
            authority.capture(action, retained, next),
            callerGuard,
          );
          capturedGuard();
          // Historical receipt recovery also admits a durable command
          // transition. It cannot leave this owner classified as disposable
          // read-only cache if the subsequent preparation/write fails.
          port.noteEditingAdmitted();
          let complete: WorkspaceCommandGuard | null = null;
          if (
            action === 'confirm' &&
            retained.version === 2 &&
            retained.submittedDraft
          ) {
            try {
              complete =
                authority.captureDraftCompletion?.(retained, next) ?? null;
            } catch (error) {
              if (!(error instanceof WorkspaceCommandAccessError)) throw error;
            }
          }
          const input = complete
            ? port.captureDraftInput(retained.origin.leadId)
            : () => false;
          const eligible = () => {
            if (!complete || !input()) return false;
            try {
              complete();
              return input();
            } catch {
              return false;
            }
          };
          return { before, retained, next, guard: capturedGuard, eligible };
        },
        () => capturedGuard(),
      )
      .then((prepared) => {
        prepared.guard();
        return port.write(
          failureIdentity(id),
          async (guard) => {
            guard();
            const latest = await port.persistence.get('draft', moduleKey, id);
            guard();
            if (!latest || latest.revision !== prepared.before.revision)
              throw new Error('Stale retained workspace command revision');
            const retained = decode(latest);
            if (!sameEnvelope(retained, prepared.retained))
              throw new Error('Stale retained workspace command original');
            let completeDraft: WorkspaceCommit['completeDraft'];
            if (
              prepared.eligible() &&
              retained.version === 2 &&
              retained.submittedDraft
            ) {
              const draft = await port.persistence.get(
                'draft',
                'leads',
                retained.origin.leadId,
              );
              guard();
              if (
                draft &&
                draft.revision === retained.submittedDraft.revision &&
                draftMatchesOrigin(
                  draft,
                  retained.origin,
                  fieldsFor(retained.entry),
                ) &&
                prepared.eligible()
              ) {
                const expected = immutableRow(draft);
                completeDraft = {
                  expected,
                  row: makeCompletedDraft(
                    expected,
                    retained.entry.id,
                    retained.submittedDraft.revision,
                    safeInteger(now()),
                  ),
                  eligible: prepared.eligible,
                };
              }
            }
            if (!sameEntry(retained.entry, prepared.next) || completeDraft) {
              await persist(
                Object.freeze({ ...retained, entry: prepared.next }),
                latest.revision,
                guard,
                completeDraft ? { completeDraft } : {},
              );
            }
            guard();
            return prepared.next;
          },
          prepared.guard,
        );
      });
    // Register preparation immediately in the same workspace drain. It does
    // not become a second write queue or move the exact grant capture below
    // the durable enqueue boundary; the complete promise includes that write.
    return port.track(failureIdentity(id), pending);
  }

  current();
  return {
    isActive() {
      try {
        current();
        return true;
      } catch {
        return false;
      }
    },
    get(id) {
      let guard = combine();
      return port.read(
        async () => {
          guard();
          identifier(id);
          const row = await port.persistence.get('draft', moduleKey, id);
          guard();
          if (!row) return null;
          const retained = decode(row);
          guard = combine(authority.capture('read', retained));
          guard();
          return retained.entry;
        },
        () => guard(),
      );
    },
    enqueue(command, callerGuard) {
      try {
        current();
        callerGuard?.();
        const copied = original(command);
        if (!sameScope(copied.scope, scope))
          throw new WorkspaceCommandAccessError();
        const admission = authority.admit(copied);
        const retained = envelope({
          version: 2,
          entry: newEntry(copied),
          origin: admission.origin,
          submittedDraft: null,
        });
        if (retained.origin.readFingerprint !== currentFingerprint)
          throw new WorkspaceCommandAccessError();
        const admitted = combine(admission.assertCurrent, callerGuard);
        admitted();
        port.noteEditingAdmitted();
        let finalGuard = admitted;
        return port.write(
          failureIdentity(copied.id),
          async (guard) => {
            const before = await port.persistence.get(
              'draft',
              moduleKey,
              copied.id,
            );
            guard();
            let result = before ? decode(before) : retained;
            if (
              !sameOriginal(result.entry, copied) ||
              !sameOrigin(result.origin, retained.origin)
            )
              throw new Error(
                'Command identity already retains another original or origin',
              );
            let assertedDraft: WorkspaceRow | undefined;
            if (!before) {
              const draft = await port.persistence.get(
                'draft',
                'leads',
                result.origin.leadId,
              );
              guard();
              if (
                draft &&
                draftMatchesOrigin(draft, result.origin, fieldsFor(copied))
              ) {
                assertedDraft = immutableRow(draft);
                result = envelope({
                  ...result,
                  version: 2,
                  submittedDraft: { revision: draft.revision },
                });
              }
            }
            finalGuard = combine(admitted, authority.capture('read', result));
            guard();
            if (!before)
              await persist(
                result,
                null,
                guard,
                assertedDraft ? { assertRows: [assertedDraft] } : {},
              );
            guard();
            return result.entry;
          },
          () => finalGuard(),
        );
      } catch (error) {
        return Promise.reject(error);
      }
    },
    next(at) {
      const scan = nextTail.then(() => {
        let guard = combine();
        return port.read(
          async () => {
            guard();
            safeInteger(at);
            const rows = await port.persistence.list('draft', moduleKey, {
              limit: pageSize,
              offset: 0,
              status: 'queued',
              ...(nextAfter ? { after: nextAfter } : {}),
            });
            guard();
            for (const [index, row] of rows.entries()) {
              const retained = decode(row);
              current();
              if (retained.entry.nextAttemptAt > at) continue;
              try {
                const candidate = combine(
                  authority.capture('dispatch', retained),
                );
                candidate();
                guard = candidate;
              } catch (error) {
                if (error instanceof WorkspaceCommandAccessError) continue;
                throw error;
              }
              nextAfter =
                rows.length < pageSize && index === rows.length - 1
                  ? undefined
                  : row.id;
              guard();
              return retained.entry;
            }
            nextAfter = rows.length === pageSize ? rows.at(-1)!.id : undefined;
            return null;
          },
          () => guard(),
        );
      });
      nextTail = scan.catch(() => undefined);
      return scan;
    },
    claim(id, at, guard) {
      return transition(
        id,
        'dispatch',
        (before) => {
          safeInteger(at);
          return claimEntry(before, scope, at);
        },
        guard,
      );
    },
    hold(id, attempt, guard) {
      return transition(
        id,
        'hold',
        (before) => {
          if (safeInteger(attempt, 1) !== before.attempts)
            throw new Error('Stale retained workspace command attempt');
          return holdUnknown(before);
        },
        guard,
      );
    },
    retryProvenUncommitted(id, attempt, at, guard) {
      return transition(
        id,
        'retry',
        (before) => {
          if (safeInteger(attempt, 1) !== before.attempts)
            throw new Error('Stale retained workspace command attempt');
          return retryEntry(before, at);
        },
        guard,
      );
    },
    cancel(id, guard) {
      return transition(id, 'cancel', cancelUndispatched, guard);
    },
    confirm(receipt, guard) {
      try {
        const exact = exactObject(receipt, [
          'scope',
          'id',
          'operation',
          'body',
          'receipt',
        ]);
        const copied: ExactReceipt = Object.freeze({
          ...original({
            scope: exact.scope,
            id: exact.id,
            operation: exact.operation,
            body: exact.body,
          }),
          receipt: boundedText(exact.receipt, receiptMaxBytes),
        });
        return transition(
          copied.id,
          'confirm',
          (before) => confirmEntry(before, copied),
          guard,
        );
      } catch (error) {
        return Promise.reject(error);
      }
    },
    beginDraftAfterConfirmation(leadId, callerGuard) {
      let guard = combine(callerGuard);
      const pending = port
        .read(
          async () => {
            guard();
            identifier(leadId);
            const saved = await port.persistence.get('draft', 'leads', leadId);
            guard();
            if (!saved) return null;
            const marker = parseCompletedDraft(saved);
            if (!marker) return null;
            const expected = immutableRow(saved);
            const commandRow = await port.persistence.get(
              'draft',
              moduleKey,
              marker.submissionId,
            );
            guard();
            if (!commandRow) invalid();
            const retained = decode(commandRow);
            if (
              retained.version !== 2 ||
              !retained.submittedDraft ||
              retained.entry.state !== 'confirmed' ||
              retained.origin.leadId !== leadId ||
              retained.submittedDraft.revision !==
                marker.submittedDraftRevision ||
              expected.revision !== retained.submittedDraft.revision + 1
            )
              invalid();
            const previousAuthorization = expected.authorization;
            if (
              !previousAuthorization?.edit ||
              previousAuthorization.projection !== undefined ||
              previousAuthorization.projectId !== undefined ||
              !sameOrigin(
                retained.origin,
                origin({
                  kind: previousAuthorization.edit.kind,
                  readFingerprint: previousAuthorization.fingerprint,
                  editFingerprint: previousAuthorization.edit.fingerprint,
                  enrollmentGeneration:
                    previousAuthorization.edit.enrollmentGeneration,
                  leadId: expected.id,
                  branchId: previousAuthorization.branchId ?? null,
                  baseVersion: previousAuthorization.edit.baseVersion,
                }),
              )
            )
              invalid();
            if (!authority.captureDraftHandoff)
              throw new WorkspaceCommandAccessError();
            const handoff = authority.captureDraftHandoff(retained);
            const fresh = origin(handoff.origin);
            const rawFields = exactObject(handoff.fields, [
              'name',
              'phone',
              'location',
              'notes',
            ]);
            if (
              Object.values(rawFields).some(
                (field) => typeof field !== 'string',
              ) ||
              fresh.readFingerprint !== currentFingerprint ||
              fresh.readFingerprint !== retained.origin.readFingerprint ||
              fresh.enrollmentGeneration !==
                retained.origin.enrollmentGeneration ||
              fresh.leadId !== retained.origin.leadId ||
              fresh.branchId !== retained.origin.branchId ||
              fresh.baseVersion !== retained.origin.baseVersion + 1 ||
              typeof handoff.assertCurrent !== 'function'
            )
              throw new WorkspaceCommandAccessError();
            const fields = Object.freeze({ ...rawFields }) as WorkspaceData;
            const assertHandoff = handoff.assertCurrent.bind(handoff);
            guard = combine(callerGuard, assertHandoff);
            guard();
            port.noteEditingAdmitted();
            return {
              expected,
              confirmation: immutableRow(commandRow),
              freshAuthorization: Object.freeze({
                fingerprint: fresh.readFingerprint,
                ...(fresh.branchId === null
                  ? {}
                  : { branchId: fresh.branchId }),
                edit: Object.freeze({
                  kind: 'lead-edit-v1' as const,
                  fingerprint: fresh.editFingerprint,
                  enrollmentGeneration: fresh.enrollmentGeneration,
                  baseVersion: fresh.baseVersion,
                }),
              }),
              fields,
            };
          },
          () => guard(),
        )
        .then(async (prepared) => {
          guard();
          if (!prepared) return false;
          await port.seedCompletedDraft(prepared, guard);
          guard();
          return true;
        });
      return port.trackDraftCompletion(leadId, pending).then((completed) => {
        guard();
        return completed;
      });
    },
    inspectNext(restart) {
      const scan = inspectTail.then(() => {
        if (restart !== undefined && typeof restart !== 'boolean')
          throw new Error('Invalid private command inspection restart');
        if (restart) inspectAfter = undefined;
        const guards: WorkspaceCommandGuard[] = [];
        const guard = () => combine(...guards)();
        return port.read(async () => {
          guard();
          const rows = await port.persistence.list('draft', moduleKey, {
            limit: pageSize,
            offset: 0,
            ...(inspectAfter ? { after: inspectAfter } : {}),
          });
          guard();
          const entries: Entry[] = [];
          for (const row of rows) {
            const retained = decode(row);
            current();
            try {
              const captured = authority.capture('read', retained);
              captured();
              guards.push(captured);
            } catch (error) {
              if (error instanceof WorkspaceCommandAccessError) continue;
              throw error;
            }
            entries.push(retained.entry);
          }
          const done = rows.length < pageSize;
          inspectAfter = done ? undefined : rows.at(-1)!.id;
          guard();
          return Object.freeze({ entries: Object.freeze(entries), done });
        }, guard);
      });
      inspectTail = scan.catch(() => undefined);
      return scan;
    },
  };
}
