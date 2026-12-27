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
  WorkspaceCommandValidationError,
  type WorkspaceCommandAction,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceProjectGateCommandEnvelope,
  type WorkspaceProjectSiteReportCommandEnvelope,
  type WorkspaceProjectSiteReportCommandOrigin,
  type WorkspaceLeadCreateCommandEnvelope,
  type WorkspaceLeadCreateCommandOrigin,
  type WorkspaceProjectGateCommandOrigin,
  type WorkspaceLeadCreateEnqueue,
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
import {
  PROJECT_SITE_REPORT_DRAFT_MODULE,
  PROJECT_SITE_REPORT_SUBMISSION_MODULE,
  projectSiteReportDraftMatchesOrigin,
  projectSiteReportDraftHasOrigin,
} from './project-site-report-draft-data.ts';
import {
  LEAD_CREATE_DRAFT_MODULE,
  LEAD_CREATE_SUBMISSION_MODULE,
  assertLeadCreateDraftData,
  leadCreateDraftHasOrigin,
} from './lead-create-draft-data.ts';
import type {
  WorkspaceCommit,
  WorkspaceData,
  WorkspaceRow,
} from './workspace-types.ts';

const moduleKey = 'workspace-commands';
const pageSize = 64;
type CaptureEnvelope =
  | WorkspaceProjectGateCommandEnvelope
  | WorkspaceProjectSiteReportCommandEnvelope
  | WorkspaceLeadCreateCommandEnvelope;
type CaptureOrigin =
  | WorkspaceProjectGateCommandOrigin
  | WorkspaceProjectSiteReportCommandOrigin
  | WorkspaceLeadCreateCommandOrigin;
function captureModules(value: CaptureOrigin) {
  return value.kind === 'project-gate-v1'
    ? {
        draft: PROJECT_GATE_DRAFT_MODULE,
        binding: PROJECT_GATE_SUBMISSION_MODULE,
      }
    : value.kind === 'project-site-report-v1'
      ? {
          draft: PROJECT_SITE_REPORT_DRAFT_MODULE,
          binding: PROJECT_SITE_REPORT_SUBMISSION_MODULE,
        }
      : {
          draft: LEAD_CREATE_DRAFT_MODULE,
          binding: LEAD_CREATE_SUBMISSION_MODULE,
        };
}
function captureHasOrigin(row: WorkspaceRow | null, value: CaptureOrigin) {
  return value.kind === 'project-gate-v1'
    ? projectGateDraftHasOrigin(row, value)
    : value.kind === 'project-site-report-v1'
      ? projectSiteReportDraftHasOrigin(row, value)
      : leadCreateDraftHasOrigin(row, value);
}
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
  const inspectAfter = new Map<string, string>();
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
  function makeCaptureBinding(retained: CaptureEnvelope): WorkspaceRow {
    return {
      kind: 'draft',
      module: captureModules(retained.origin).binding,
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
  async function captureBinding(
    retained: WorkspaceCommandEnvelope,
    guard: WorkspaceCommandGuard,
  ): Promise<WorkspaceRow | undefined> {
    if (
      retained.version !== 3 &&
      retained.version !== 4 &&
      retained.version !== 5
    )
      return undefined;
    const modules = captureModules(retained.origin);
    const row = await port.persistence.get(
      'draft',
      modules.binding,
      retained.origin.draftId,
    );
    guard();
    if (
      !row ||
      row.kind !== 'draft' ||
      row.module !== modules.binding ||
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
      modules.draft,
      retained.origin.draftId,
    );
    guard();
    if (
      !captureHasOrigin(draft, retained.origin) ||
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
          const binding = await captureBinding(retained, capturedGuard);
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

  function submissionForCapture(
    draftId: string,
    family: 'project-gate-v1' | 'project-site-report-v1' | 'lead-create-v1',
    callerGuard?: WorkspaceCommandGuard,
  ) {
    let guard = combine(callerGuard);
    return port.read(
      async () => {
        guard();
        identifier(draftId);
        const lookup =
          family === 'project-gate-v1'
            ? authority.captureDraftLookup?.(draftId)
            : family === 'project-site-report-v1'
              ? authority.captureSiteReportDraftLookup?.(draftId)
              : authority.captureLeadCreateDraftLookup?.(draftId);
        if (!lookup) throw new WorkspaceCommandAccessError();
        const expectedOrigin = origin(lookup.origin);
        if (
          expectedOrigin.kind !== family ||
          (expectedOrigin.kind !== 'project-gate-v1' &&
            expectedOrigin.kind !== 'project-site-report-v1' &&
            expectedOrigin.kind !== 'lead-create-v1') ||
          expectedOrigin.draftId !== draftId ||
          expectedOrigin.readFingerprint !== currentFingerprint ||
          typeof lookup.assertCurrent !== 'function'
        )
          throw new WorkspaceCommandAccessError();
        const modules = captureModules(expectedOrigin);
        guard = combine(callerGuard, lookup.assertCurrent);
        guard();
        const binding = await port.persistence.get(
          'draft',
          modules.binding,
          draftId,
        );
        guard();
        if (!binding) {
          const draft = await port.persistence.get(
            'draft',
            modules.draft,
            draftId,
          );
          guard();
          if (
            draft &&
            (!captureHasOrigin(draft, expectedOrigin) ||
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
          (family === 'project-gate-v1'
            ? retained.version !== 3
            : family === 'project-site-report-v1'
              ? retained.version !== 5
              : retained.version !== 4) ||
          !sameOrigin(retained.origin, expectedOrigin)
        )
          throw new WorkspaceCommandAccessError();
        const checkedBinding = await captureBinding(retained, guard);
        if (!checkedBinding || !sameWorkspaceRowImage(binding, checkedBinding))
          invalid();
        guard();
        return retained.entry.id;
      },
      () => guard(),
    );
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
          await captureBinding(retained, guard);
          guard = combine(authority.capture('read', retained));
          guard();
          return retained.entry;
        },
        () => guard(),
      );
    },
    submissionForDraft(draftId, callerGuard) {
      return submissionForCapture(draftId, 'project-gate-v1', callerGuard);
    },
    submissionForCreateDraft(draftId, callerGuard) {
      return submissionForCapture(draftId, 'lead-create-v1', callerGuard);
    },
    submissionForSiteReportDraft(draftId, callerGuard) {
      return submissionForCapture(
        draftId,
        'project-site-report-v1',
        callerGuard,
      );
    },
    enqueueLeadCreate(input, callerGuard) {
      try {
        current();
        callerGuard?.();
        const rawInput = exactObject(input, [
          'draftId',
          'submissionId',
          'expectedRevision',
        ]);
        const capturedInput: WorkspaceLeadCreateEnqueue = Object.freeze({
          draftId: identifier(rawInput.draftId),
          submissionId: identifier(rawInput.submissionId),
          expectedRevision: safeInteger(rawInput.expectedRevision, 1),
        });
        if (
          capturedInput.draftId === capturedInput.submissionId ||
          capturedInput.expectedRevision > Number.MAX_SAFE_INTEGER - 2 ||
          !authority.captureLeadCreate
        )
          throw new WorkspaceCommandAccessError();
        const preparation = authority.captureLeadCreate(capturedInput);
        const capturedOrigin = origin(preparation.origin);
        if (
          capturedOrigin.kind !== 'lead-create-v1' ||
          capturedOrigin.draftId !== capturedInput.draftId ||
          capturedOrigin.readFingerprint !== currentFingerprint ||
          typeof preparation.prepare !== 'function'
        )
          throw new WorkspaceCommandAccessError();
        const prepare = preparation.prepare.bind(preparation);
        const admitted = combine(callerGuard, preparation.assertCurrent);
        admitted();
        port.noteEditingAdmitted();
        let finalGuard = admitted;
        let validationFailure: unknown;
        let hasValidationFailure = false;
        return port.write(
          failureIdentity(capturedInput.submissionId),
          async (guard) => {
            const before = await port.persistence.get(
              'draft',
              moduleKey,
              capturedInput.submissionId,
            );
            guard();
            if (before) {
              const retained = decode(before);
              if (
                retained.version !== 4 ||
                !sameOrigin(retained.origin, capturedOrigin)
              )
                throw new WorkspaceCommandAccessError();
              await captureBinding(retained, guard);
              finalGuard = combine(
                admitted,
                authority.capture('read', retained),
              );
              guard();
              return retained.entry;
            }
            const binding = await port.persistence.get(
              'draft',
              LEAD_CREATE_SUBMISSION_MODULE,
              capturedInput.draftId,
            );
            guard();
            if (binding)
              throw new Error(
                'This lead capture already owns a submission identity',
              );
            const saved = await port.persistence.get(
              'draft',
              LEAD_CREATE_DRAFT_MODULE,
              capturedInput.draftId,
            );
            guard();
            if (
              !saved ||
              !leadCreateDraftHasOrigin(saved, capturedOrigin) ||
              saved.deleted !== 0 ||
              saved.authorization?.submission ||
              saved.revision !== capturedInput.expectedRevision
            )
              throw new WorkspaceCommandAccessError();
            const raw = JSON.parse(saved.json) as WorkspaceData;
            assertLeadCreateDraftData(raw);
            let prepared: Command;
            try {
              prepared = prepare(raw);
            } catch (error) {
              if (error instanceof WorkspaceCommandValidationError) {
                guard();
                validationFailure = error;
                hasValidationFailure = true;
              }
              throw error;
            }
            const copied = original(prepared);
            if (
              copied.operation !== 'lead_create' ||
              copied.id !== capturedInput.submissionId ||
              !sameScope(copied.scope, scope)
            )
              throw new WorkspaceCommandAccessError();
            const retained = envelope({
              version: 4,
              entry: newEntry(copied),
              origin: capturedOrigin,
              submittedDraft: { revision: saved.revision },
            });
            if (retained.version !== 4) invalid();
            finalGuard = combine(admitted, authority.capture('read', retained));
            guard();
            await persist(
              retained,
              null,
              guard,
              { assertRows: [immutableRow(saved)] },
              {
                binding: makeCaptureBinding(retained),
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
              },
            );
            guard();
            return retained.entry;
          },
          () => finalGuard(),
          (error) => hasValidationFailure && error === validationFailure,
        );
      } catch (error) {
        return Promise.reject(error);
      }
    },
    discoverLeadCreateReceipts() {
      current();
      if (!authority.captureLeadCreateReceiptDirectory)
        throw new WorkspaceCommandAccessError();
      const captured = authority.captureLeadCreateReceiptDirectory();
      const check = combine(captured.assertCurrent);
      const accepts = captured.accepts.bind(captured);
      let closed = false;
      let stop = () => {};
      let after: string | undefined;
      let done = false;
      let pageTail: Promise<unknown> = Promise.resolve();
      const close = () => {
        if (closed) return;
        closed = true;
        stop();
      };
      const assertCurrent = () => {
        try {
          if (closed) throw new WorkspaceCommandAccessError();
          check();
          if (closed) throw new WorkspaceCommandAccessError();
        } catch {
          close();
          throw new WorkspaceCommandAccessError();
        }
      };
      assertCurrent();
      try {
        const unsubscribe = captured.subscribeRetirement(close);
        if (closed) {
          unsubscribe();
          throw new WorkspaceCommandAccessError();
        }
        stop = unsubscribe;
        assertCurrent();
      } catch (error) {
        close();
        throw error;
      }
      return Object.freeze({
        assertCurrent,
        close,
        nextPage() {
          const pending = pageTail
            .then(() =>
              port.read(async () => {
                assertCurrent();
                if (done)
                  return Object.freeze({
                    ids: Object.freeze(
                      [] as { draftId: string; submissionId: string }[],
                    ),
                    done: true,
                  });
                const rows = await port.persistence.list('draft', moduleKey, {
                  limit: pageSize,
                  offset: 0,
                  ...(after === undefined ? {} : { after }),
                });
                assertCurrent();
                if (rows.length > pageSize) invalid();
                let previous = after ?? '';
                const ids: { draftId: string; submissionId: string }[] = [];
                for (const row of rows) {
                  if (row.id <= previous) invalid();
                  previous = row.id;
                  const value = decode(row);
                  if (value.version !== 4 || !accepts(value)) continue;
                  if (
                    !['sending', 'unknown', 'confirmed'].includes(
                      value.entry.state,
                    ) ||
                    value.entry.attempts !== 1
                  )
                    invalid();
                  await captureBinding(value, assertCurrent);
                  assertCurrent();
                  ids.push(
                    Object.freeze({
                      draftId: value.origin.draftId,
                      submissionId: value.entry.id,
                    }),
                  );
                }
                assertCurrent();
                if (rows.length) after = previous;
                done = rows.length < pageSize;
                return Object.freeze({ ids: Object.freeze(ids), done });
              }, assertCurrent),
            )
            .then((value) => {
              assertCurrent();
              return value;
            });
          pageTail = pending.catch(() => undefined);
          return pending;
        },
      });
    },
    enqueue(command, callerGuard) {
      try {
        current();
        callerGuard?.();
        const copied = original(command);
        if (copied.operation === 'lead_create')
          throw new WorkspaceCommandAccessError();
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
              await captureBinding(result, guard);
            } else if (
              admittedOrigin.kind === 'project-gate-v1' ||
              admittedOrigin.kind === 'project-site-report-v1'
            ) {
              const modules = captureModules(admittedOrigin);
              const previousBinding = await port.persistence.get(
                'draft',
                modules.binding,
                admittedOrigin.draftId,
              );
              guard();
              if (previousBinding)
                throw new Error(
                  'This project capture already owns a submission identity',
                );
              const saved = await port.persistence.get(
                'draft',
                modules.draft,
                admittedOrigin.draftId,
              );
              guard();
              if (
                !saved ||
                !(admittedOrigin.kind === 'project-gate-v1'
                  ? projectGateDraftMatchesOrigin(
                      saved,
                      admittedOrigin,
                      fieldsFor(copied),
                    )
                  : projectSiteReportDraftMatchesOrigin(
                      saved,
                      admittedOrigin,
                      fieldsFor(copied),
                    ))
              )
                throw new WorkspaceCommandAccessError();
              assertedDraft = immutableRow(saved);
              result = envelope({
                version: admittedOrigin.kind === 'project-gate-v1' ? 3 : 5,
                entry: newEntry(copied),
                origin: admittedOrigin,
                submittedDraft: { revision: saved.revision },
              });
              if (result.version !== 3 && result.version !== 5) invalid();
              capture = {
                binding: makeCaptureBinding(result),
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
              if (admittedOrigin.kind !== 'lead-edit-v1')
                throw new WorkspaceCommandAccessError();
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
              await captureBinding(retained, guard);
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
    inspectNext(restart, operation) {
      const scan = inspectTail.then(() => {
        if (restart !== undefined && typeof restart !== 'boolean')
          throw new Error('Invalid private command inspection restart');
        if (
          operation !== undefined &&
          operation !== 'gate_add' &&
          operation !== 'site_report'
        )
          throw new Error('Invalid private command inspection family');
        const inspection = operation ?? 'all';
        if (restart) inspectAfter.delete(inspection);
        const after = inspectAfter.get(inspection);
        const guards: WorkspaceCommandGuard[] = [];
        const guard = () => combine(...guards)();
        return port.read(async () => {
          guard();
          const rows = await port.persistence.list('draft', moduleKey, {
            limit: pageSize,
            offset: 0,
            ...(after ? { after } : {}),
          });
          guard();
          const entries: Entry[] = [];
          for (const row of rows) {
            const retained = decode(row);
            if (
              operation !== undefined &&
              retained.entry.operation !== operation
            )
              continue;
            await captureBinding(retained, guard);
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
          if (done) inspectAfter.delete(inspection);
          else inspectAfter.set(inspection, rows.at(-1)!.id);
          guard();
          return Object.freeze({ entries: Object.freeze(entries), done });
        }, guard);
      });
      inspectTail = scan.catch(() => undefined);
      return scan;
    },
  };
}
