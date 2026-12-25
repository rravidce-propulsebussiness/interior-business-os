import {
  boundedText,
  envelope,
  entry,
  exactObject,
  identifier,
  invalid,
  original,
  origin,
  safeInteger,
  sameEntry,
  sameEnvelope,
  sameOrigin,
} from './workspace-command-codec.ts';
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
  type WorkspaceProjectGateCommandEnvelope,
  type WorkspaceCommandPort,
  type WorkspaceCommandStore,
} from './workspace-command-types.ts';
import {
  draftMatchesOrigin,
  makeCompletedDraft,
  parseCompletedDraft,
  sameWorkspaceRowImage,
} from './workspace-draft-completion.ts';
import {
  PROJECT_GATE_DRAFT_MODULE,
  PROJECT_GATE_SUBMISSION_MODULE,
  projectGateDraftMatchesOrigin,
  projectGateDraftHasOrigin,
} from './project-gate-draft-data.ts';
import type {
  WorkspaceCommit,
  WorkspaceData,
  WorkspaceRow,
} from './workspace-types.ts';

const moduleKey = 'workspace-commands';
const pageSize = 64;
// Storage bounds, not permission grants or a second business validator. The
// trusted authority applies the canonical lead-edit schema and receipt rules.
const envelopeMaxBytes = 262144;
const receiptMaxBytes = 131072;
const fingerprint = /^[0-9a-f]{64}$/;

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
  const body = JSON.parse(command.body) as {
    fields?: WorkspaceData;
    values?: WorkspaceData;
  };
  return (command.operation === 'lead_edit' ? body.fields : body.values)!;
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
    capture?: Readonly<{
      binding: WorkspaceRow;
      draft: WorkspaceRow;
      expectedRevision: number;
    }>,
  ) {
    guard();
    const row = makeRow(retained, (expectedRevision ?? 0) + 1);
    await port.persistence.commit(
      {
        ...extra,
        writes: [
          { type: 'draft', row, expectedRevision },
          ...(capture
            ? [
                {
                  type: 'draft' as const,
                  row: capture.binding,
                  expectedRevision: null,
                },
                {
                  type: 'draft' as const,
                  row: capture.draft,
                  expectedRevision: capture.expectedRevision,
                },
              ]
            : []),
        ],
      },
      guard,
    );
    guard();
  }
  function makeGateBinding(
    retained: WorkspaceProjectGateCommandEnvelope,
  ): WorkspaceRow {
    return {
      kind: 'draft',
      module: PROJECT_GATE_SUBMISSION_MODULE,
      id: retained.origin.draftId,
      status: 'bound',
      revision: 1,
      updatedAt: safeInteger(now()),
      deleted: 0,
      authorization: { fingerprint: retained.origin.readFingerprint },
      json: JSON.stringify({
        version: 1,
        draftId: retained.origin.draftId,
        submissionId: retained.entry.id,
        submittedDraftRevision: retained.submittedDraft.revision,
        origin: retained.origin,
      }),
    };
  }
  async function gateBinding(
    retained: WorkspaceCommandEnvelope,
    guard: WorkspaceCommandGuard,
  ): Promise<WorkspaceRow | undefined> {
    if (retained.version !== 3) return undefined;
    const row = await port.persistence.get(
      'draft',
      PROJECT_GATE_SUBMISSION_MODULE,
      retained.origin.draftId,
    );
    guard();
    if (
      !row ||
      row.kind !== 'draft' ||
      row.module !== PROJECT_GATE_SUBMISSION_MODULE ||
      row.id !== retained.origin.draftId ||
      row.status !== 'bound' ||
      row.revision !== 1 ||
      row.deleted !== 0 ||
      row.feed !== undefined ||
      row.authorization?.fingerprint !== retained.origin.readFingerprint ||
      Object.keys(row.authorization).length !== 1
    )
      invalid();
    const value = exactObject(
      JSON.parse(boundedText(row.json, envelopeMaxBytes)),
      [
        'version',
        'draftId',
        'submissionId',
        'submittedDraftRevision',
        'origin',
      ],
    );
    if (
      value.version !== 1 ||
      value.draftId !== retained.origin.draftId ||
      value.submissionId !== retained.entry.id ||
      value.submittedDraftRevision !== retained.submittedDraft.revision ||
      !sameOrigin(origin(value.origin, retained.entry), retained.origin)
    )
      invalid();
    const draft = await port.persistence.get(
      'draft',
      PROJECT_GATE_DRAFT_MODULE,
      retained.origin.draftId,
    );
    guard();
    if (
      !projectGateDraftHasOrigin(draft, retained.origin) ||
      draft?.authorization?.submission?.id !== retained.entry.id ||
      draft.authorization.submission.revision !==
        retained.submittedDraft.revision
    )
      invalid();
    return immutableRow(row);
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
          const binding = await gateBinding(retained, capturedGuard);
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
          const input =
            complete && retained.version === 2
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
          return {
            before,
            retained,
            next,
            guard: capturedGuard,
            eligible,
            binding,
          };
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
                {
                  ...(completeDraft ? { completeDraft } : {}),
                  ...(prepared.binding
                    ? { assertRows: [prepared.binding] }
                    : {}),
                },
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
          await gateBinding(retained, guard);
          guard = combine(authority.capture('read', retained));
          guard();
          return retained.entry;
        },
        () => guard(),
      );
    },
    submissionForDraft(draftId, callerGuard) {
      let guard = combine(callerGuard);
      return port.read(
        async () => {
          guard();
          identifier(draftId);
          if (!authority.captureDraftLookup)
            throw new WorkspaceCommandAccessError();
          const lookup = authority.captureDraftLookup(draftId);
          const expectedOrigin = origin(lookup.origin);
          if (
            expectedOrigin.kind !== 'project-gate-v1' ||
            expectedOrigin.draftId !== draftId ||
            expectedOrigin.readFingerprint !== currentFingerprint ||
            typeof lookup.assertCurrent !== 'function'
          )
            throw new WorkspaceCommandAccessError();
          guard = combine(callerGuard, lookup.assertCurrent);
          guard();
          const binding = await port.persistence.get(
            'draft',
            PROJECT_GATE_SUBMISSION_MODULE,
            draftId,
          );
          guard();
          if (!binding) {
            const draft = await port.persistence.get(
              'draft',
              PROJECT_GATE_DRAFT_MODULE,
              draftId,
            );
            guard();
            if (
              draft &&
              (!projectGateDraftHasOrigin(draft, expectedOrigin) ||
                draft.authorization?.submission)
            )
              throw new WorkspaceCommandAccessError();
            return null;
          }
          const value = exactObject(
            JSON.parse(boundedText(binding.json, envelopeMaxBytes)),
            [
              'version',
              'draftId',
              'submissionId',
              'submittedDraftRevision',
              'origin',
            ],
          );
          if (!sameOrigin(origin(value.origin), expectedOrigin))
            throw new WorkspaceCommandAccessError();
          const command = await port.persistence.get(
            'draft',
            moduleKey,
            identifier(value.submissionId),
          );
          guard();
          if (!command) invalid();
          const retained = decode(command);
          if (
            retained.version !== 3 ||
            !sameOrigin(retained.origin, expectedOrigin)
          )
            throw new WorkspaceCommandAccessError();
          const checkedBinding = await gateBinding(retained, guard);
          if (
            !checkedBinding ||
            !sameWorkspaceRowImage(binding, checkedBinding)
          )
            invalid();
          guard();
          return retained.entry.id;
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
        const admittedOrigin = origin(admission.origin, copied);
        if (admittedOrigin.readFingerprint !== currentFingerprint)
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
            let result: WorkspaceCommandEnvelope;
            let assertedDraft: WorkspaceRow | undefined;
            let capture:
              | Readonly<{
                  binding: WorkspaceRow;
                  draft: WorkspaceRow;
                  expectedRevision: number;
                }>
              | undefined;
            if (before) {
              result = decode(before);
              if (
                !sameOriginal(result.entry, copied) ||
                !sameOrigin(result.origin, admittedOrigin)
              )
                throw new Error(
                  'Command identity already retains another original or origin',
                );
              await gateBinding(result, guard);
            } else if (admittedOrigin.kind === 'project-gate-v1') {
              const previousBinding = await port.persistence.get(
                'draft',
                PROJECT_GATE_SUBMISSION_MODULE,
                admittedOrigin.draftId,
              );
              guard();
              if (previousBinding)
                throw new Error(
                  'This gate capture already owns a submission identity',
                );
              const saved = await port.persistence.get(
                'draft',
                PROJECT_GATE_DRAFT_MODULE,
                admittedOrigin.draftId,
              );
              guard();
              if (
                !saved ||
                !projectGateDraftMatchesOrigin(
                  saved,
                  admittedOrigin,
                  fieldsFor(copied),
                )
              )
                throw new WorkspaceCommandAccessError();
              assertedDraft = immutableRow(saved);
              result = envelope({
                version: 3,
                entry: newEntry(copied),
                origin: admittedOrigin,
                submittedDraft: { revision: saved.revision },
              });
              if (result.version !== 3) invalid();
              capture = {
                binding: makeGateBinding(result),
                expectedRevision: saved.revision,
                draft: immutableRow({
                  ...saved,
                  revision: safeInteger(saved.revision + 1, 1),
                  updatedAt: safeInteger(now()),
                  authorization: {
                    ...saved.authorization!,
                    submission: Object.freeze({
                      id: copied.id,
                      revision: saved.revision,
                    }),
                  },
                }),
              };
            } else {
              result = envelope({
                version: 2,
                entry: newEntry(copied),
                origin: admittedOrigin,
                submittedDraft: null,
              });
              const saved = await port.persistence.get(
                'draft',
                'leads',
                admittedOrigin.leadId,
              );
              guard();
              if (
                saved &&
                draftMatchesOrigin(saved, admittedOrigin, fieldsFor(copied))
              ) {
                assertedDraft = immutableRow(saved);
                result = envelope({
                  ...result,
                  submittedDraft: { revision: saved.revision },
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
                capture,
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
              await gateBinding(retained, guard);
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
              previousAuthorization?.edit?.kind !== 'lead-edit-v1' ||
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
            if (fresh.kind !== 'lead-edit-v1')
              throw new WorkspaceCommandAccessError();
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
            await gateBinding(retained, guard);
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
