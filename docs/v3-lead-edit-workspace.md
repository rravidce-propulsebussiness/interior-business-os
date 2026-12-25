# Lead editing in the shared local workspace

This integration connects the exact-record staging admission to the existing
universal workspace. The shared React Native / React Native Web lead detail
screen can prepare one existing lead's name, phone, location and notes, retain
an immutable submission, and explicitly check a previous server receipt.
It is a development lane. It does not enable a production organization, add
another synchronization engine, establish all-module parity or replace the
existing Business application.

## Ownership and the local database

`WorkspaceSession.getStagingReadAdmission(store)` returns only the exact live
V2 admission installed in the current staging store. The session repeats its
owner checks after the admission's installed-store check. The runtime handle
is never put in a snapshot, settings row, persisted proof or URL.

`openLeadEditWorkspace` caches one coordinator per installed store. It reuses
the existing `createSyncWorker` state machine. The private command registry
opens a view over the same `WorkspacePersistence`, serialized write tail, CAS
revisions, encryption and flush/failure tracking that the UI already uses.
It creates no additional database connection, outbox table, timer or worker.
The older `SqliteOutbox` fixture adapter remains in retained transport tests;
it is not opened by the verified lead UI.

Commands occupy the reserved `workspace-commands` module in the existing
workspace rows. Their encrypted envelope retains the exact original body and
read/edit fingerprint, enrollment generation, lead, branch and base version.
The row's current-read header is distinct from that immutable origin. Explicit
historical receipt recovery can acknowledge a sent command under a fresh read
owner without rewriting the original origin.

## Draft lifetime and privacy

The base read capability remains immutable. `admitLeadDraft` adds a live overlay
for one lead, its exact branch/base and the four raw string fields. No generic
module creation, settings, attachment, export, command or old-draft recovery
capability follows from that overlay. Generic record editing and the register's
new-local-draft action remain fixture-only.

Opening the editor requests fresh `command` admission. The initial draft is
seeded from that response's exact baseline, using the existing draft editor and
CAS path. A different or missing origin is hidden and cannot be overwritten,
deleted or treated as a fresh revision. Failure to seed discards only that seed
editor's temporary failure identity; it never removes an older saved draft.

Draft persistence preserves incomplete strings, whitespace, line breaks and
Unicode while the user types. Submission validation is separate. Browser
envelope version 4 authenticates the added edit metadata; existing version-3
authentication remains byte-compatible and cannot carry new edit metadata.

`useDraft` keys in-memory recovery by the exact runtime draft handle as well as
store/module/record. After access ends, it returns no private data or private
baseline defaults. A replacement handle cannot reuse failed input from a prior
handle. The explicit discard action clears only the original editor's unsaved
memory and failure identity, after its work settles. It does not delete a saved
draft or any command. Failed discard retains that recovery state.

The store's `hasEverAdmittedEdit` flag is monotonic. Draft admission and accepted
command transitions, including historical receipt confirmation, permanently
exclude the owner from the special disposable read-only-cache failure shortcut.
A failed unadmitted call does not manufacture this history.

## Submission behavior

The user presses Submit after local draft saves settle. Validation preserves
the four values and constructs a UUID and serialized original only once. The
command is durable before any HTTP dispatch. Repeated taps reuse that same
in-flight operation and original. Once prepared, the screen shows the original
submission values; later draft input cannot mutate the queued body.

Reopening an editor scans existing command rows in bounded 64-row indexed
pages, with a private continuation reset at the beginning. It retains at most
the matching current-origin submission, not an in-memory copy of all commands.
Historical recovery permission for that lead is closed before this discovery,
so it cannot make an old origin look current. Multiple unresolved matching
originals block admission for review. A cancelled, never-sent intent does not
prevent a new explicit intent.

An existing original may contain JSON whitespace, key ordering or escape
spelling different from the current serializer. The controller compares the
four decoded scalar values when the user sends that saved submission, then
uses the retained original body unchanged. It never recreates the body or ID
from the latest draft or server record.

The existing worker receives only the explicitly selected command ID. Another
open lead's queued update cannot be sent as a side effect. Connectivity is
checked before dispatch; a command queued while offline stays on the device
until an explicit send is possible under current authority. There is no
background submission loop in this stage.

Every accepted preparation joins the existing flush/failure barrier before
its asynchronous pre-read. The private `track` hook does not advance the write
tail, allowing preparation to join `write` later without deadlock. An enqueue
failure is retried using the same original before flushing, so only its own
command failure identity can clear. Other failed writes still block dispatch.

## Uncertainty and receipt recovery

The state machine remains queued → sending → confirmed or unknown. Only a
never-dispatched queued command can be cancelled. Sending and unknown entries
are never retried merely because a response or receipt is absent.

Check Previous Submissions requests fresh `receipt-recovery` admission for the
same lead. Its bounded list exposes only authorized sending, unknown or
confirmed originals. A receipt check calls the existing read-only receipt
endpoint with the stored original. No current draft or replacement body is
substituted. A missing receipt leaves the original unresolved. A matching
canonical receipt can confirm it; a new base version or matching field values
cannot establish success or non-commit by themselves.

The command authority captures exact live grants for each action. Renewal
cannot rescue an operation accepted under an earlier handle. The verified UI
also supplies a captured request guard to the existing HTTP transport. It is
checked across token acquisition, HTTP, response-body reads and return; grant
retirement aborts the pending request. Aborting after delivery remains uncertain
and never rolls back or guesses the server outcome.

Update activation is held while an explicit workflow runs. The hold is acquired
before observers see the operation begin. Owner and captured-grant checks run
again after hold release and completion notifications, which may themselves
retire access. Durable receipts remain stored even when a late public result
must be suppressed. Confirmed record refresh uses the existing V2 feed; the
editor does not write a guessed confirmed projection.

## Executable evidence

The production paths are composed in actual SQLite tests with the real read
admission, edit admission, request-guarded transport, registry and worker. The
HTTP provider responses are synthetic; the database and client implementations
are real. Separate actual Chromium suites exercise encrypted IndexedDB,
React recovery and the rendered shared editor.

Relevant suites:

- `auth/lead-edit-workspace.test.ts`: complete client/workspace composition,
  exact originals across reopening, duplicate taps, targeted dispatch, offline
  queues, unknown receipts, failure barriers and final observer retirement.
- `auth/lead-edit-command-authority.test.ts`: purpose, origin and action matrix,
  plus real installed-admission → registry → SQLite compositions.
- `data/workspace-command-store.test.mjs`: exact persisted envelopes, CAS,
  bounded scans, retirement, shared flush and receipt-recovery classification.
- `data/lead-draft-admission.test.mjs` and `platform/lead-drafts.browser.mjs`:
  raw fields, exact origin, encrypted metadata and captured editor lifetime.
- `platform/lead-draft-memory.browser.mjs`: actual React expiry, late read,
  explicit discard and failed-memory isolation.
- `data/sync-worker-return.test.mjs`: final owner checks and denied transitions
  without altering a durable receipt or inventing a retry.

Current run counts, source identity and observed native results are recorded
separately in `v3/acceptance-evidence.json`. Counts from overlapping focused and
integrated suites must not be added together as distinct tests.

## Remaining acceptance work

The existing staging switches and allowlists remain closed by default; this
change enrolls no tenant. Hosted admission, native SQLCipher behavior, physical
devices and production signing/update activation still require their own proof.

The ephemeral admission retains the original server deadline, at most 300
seconds, and retires on lifecycle/session changes. It is not a long-lived
offline authorization lease and cannot be reopened from a saved proof. A draft
from a changed enrollment or target remains preserved and inaccessible; this
stage adds no cross-origin recovery or automatic rebase. Further edits after a
committed base changes require a separately proven completion/recovery policy.

This lane covers four fields of an existing lead. New leads, other lead fields,
other command families, full domain-normalized storage, attachment delivery,
complete module/action parity, native calling/notifications and production
release remain separate implementation and acceptance work.
